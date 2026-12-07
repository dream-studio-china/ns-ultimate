<?php

declare(strict_types=1);

namespace NsUltimate\Business\Printer\Service;

use App\Core\Utils\UUID;
use App\Store\Entity\Store;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderStoreLifecycle;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Printer\Entity\PrinterDevice;
use NsUltimate\Business\Printer\Entity\PrinterJob;
use NsUltimate\Business\Printer\Entity\PrinterOrderRequest;
use NsUltimate\Business\Printer\Entity\PrinterOrderRule;
use NsUltimate\Business\Printer\Entity\PrinterTemplate;
use Symfony\Component\HttpFoundation\InputBag;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

final class AdminOrderPrintAudit
{
    private const ORDER_LIMIT = 1000;
    private const EVIDENCE_LIMIT = 12000;
    private const ORDER_BATCH = 800;
    private const KEY_BATCH = 400;

    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly OrderPrintReconciliation $reconciliation,
        private readonly CurrentOrderPrintEstimate $estimate,
    ) {}

    /** @param InputBag<string> $input
     * @return array<string, mixed> */
    public function stores(InputBag $input): array
    {
        $search = trim((string) $input->get('q', ''));
        if (strlen($search) > 160) {
            throw new \InvalidArgumentException('invalid_filters');
        }
        $query = $this->em->createQueryBuilder()->select('s.uuid', 's.name', 's.code')->from(Store::class, 's')
            ->orderBy('s.name', 'ASC')->addOrderBy('s.id', 'ASC')->setMaxResults(30);
        if ($search !== '') {
            $query->where("s.name LIKE :search ESCAPE '!' OR s.code LIKE :search ESCAPE '!' OR s.uuid = :uuid")
                ->setParameter('search', '%'.strtr($search, ['!' => '!!', '%' => '!%', '_' => '!_']).'%')
                ->setParameter('uuid', $search);
        }
        return ['items' => $query->getQuery()->getArrayResult()];
    }

    /** @param InputBag<string> $input
     * @return array<string, mixed> */
    public function overview(InputBag $input): array
    {
        $today = (new \DateTimeImmutable())->format('Y-m-d');
        $from = $this->date((string) $input->get('from', $today));
        $to = $this->date((string) $input->get('to', $today));
        if ($from > $to || $from->diff($to)->days > 30) {
            throw new \InvalidArgumentException('invalid_range');
        }
        $kind = $this->kind($input);
        $store = (string) $input->get('store', '');
        if ($store !== '' && !UUID::is_valid($store)) {
            throw new \InvalidArgumentException('invalid_filters');
        }
        $query = $this->orders()->andWhere('o.createdAt >= :from AND o.createdAt < :to')
            ->setParameter('from', $from)->setParameter('to', $to->modify('+1 day'))
            ->orderBy('o.createdAt', 'DESC')->addOrderBy('o.id', 'DESC')->setMaxResults(self::ORDER_LIMIT + 1);
        if ($store !== '') {
            $query->andWhere('l.storeUuid = :store')->setParameter('store', strtolower($store));
        }
        /** @var list<array<string, mixed>> $orders */
        $orders = $query->getQuery()->getArrayResult();
        if (count($orders) > self::ORDER_LIMIT) {
            throw new \InvalidArgumentException('range_too_broad');
        }
        $budget = self::EVIDENCE_LIMIT;
        $items = $this->reconcile($orders, $kind, false, $budget);
        return ['items' => $items, 'from' => $from->format('Y-m-d'), 'to' => $to->format('Y-m-d'), 'timeZone' => $from->getTimezone()->getName()];
    }

    /** @param InputBag<string> $input
     * @return array<string, mixed> */
    public function detail(string $uuid, InputBag $input): array
    {
        /** @var non-empty-array<array<string, mixed>> $row */
        $row = $this->orders()->andWhere('o.uuid = :uuid')->setParameter('uuid', strtolower($uuid))->getQuery()->getOneOrNullResult();
        if ($row === null) {
            throw new NotFoundHttpException('Trade order is not available for print audit.');
        }
        $budget = self::EVIDENCE_LIMIT;
        $result = $this->reconcile([$row], $this->kind($input), true, $budget)[0] ?? null;
        if ($result === null) {
            throw new NotFoundHttpException('Trade order has no audit evidence for this print type.');
        }
        $order = $this->em->getRepository(Order::class)->find($row['id']);
        $items = [];
        if ($order instanceof Order) {
            foreach ($order->getItems() as $item) {
                $items[] = [
                    'name' => $item->getProductSnapshot()['name'] ?? $item->getSpecificationTitle(),
                    'specification' => $item->getSpecSnapshot()['name'] ?? null,
                    'quantity' => $item->getQuantity(),
                ];
            }
        }
        return [...$result, 'items' => $items];
    }

    private function orders(): QueryBuilder
    {
        return $this->em->createQueryBuilder()
            ->select('o.uuid', 'o.id', 'o.status', 'o.createdAt', 'o.paidAt', 'o.totalAmount', 'o.currency',
                'l.storeUuid', 'l.acceptanceStatus AS acceptance', 's.name AS storeName')
            ->from(Order::class, 'o')->innerJoin(OrderStoreLifecycle::class, 'l', 'WITH', 'l.tradeOrderUuid = o.uuid')
            ->leftJoin(Store::class, 's', 'WITH', 's.uuid = l.storeUuid');
    }

    /**
     * @param list<array<string, mixed>> $orders
     * @return list<array<string, mixed>> */
    private function reconcile(array $orders, string $kind, bool $detail, int &$budget): array
    {
        if ($orders === []) {
            return [];
        }
        $candidates = $this->reprintCandidates($orders, $budget);
        $stores = array_column($orders, 'storeUuid', 'uuid');
        $requests = $this->requests($stores, $detail, $budget);
        $jobKeys = $templateIds = $deviceIds = [];
        foreach ($requests as $orderUuid => $recorded) {
            foreach ($recorded as $row) {
                $jobKeys[PrinterOrderRequest::jobKey($row['requestKey'])] = $orderUuid;
                $templateIds[] = $row['configuration']['templateUuid'] ?? '';
                $deviceIds[] = $row['configuration']['deviceUuid'] ?? '';
            }
        }
        $additionalKeys = [];
        foreach ($candidates as $uuid => $keys) {
            foreach ($keys as $key) {
                if (!isset($jobKeys[$key])) {
                    $additionalKeys[$key] = $uuid;
                }
            }
        }
        $exactJobs = $this->jobs($jobKeys, false, $budget);
        $additionalJobs = $this->jobs($additionalKeys, true, $budget);
        $snapshots = $detail ? [] : $this->requestSnapshots($requests, $additionalJobs);

        $items = $rules = $storeEntities = $templates = $devices = $orderEntities = [];
        $storeIds = array_values(array_unique($stores));
        foreach (array_chunk($storeIds, self::ORDER_BATCH) as $ids) {
            foreach ($this->em->getRepository(PrinterOrderRule::class)->findBy(['storeUuid' => $ids, 'enabled' => true], ['id' => 'ASC']) as $rule) {
                $rules[$rule->getStoreUuid()][] = $rule;
                $templateIds[] = $rule->getTemplateUuid();
            }
        }
        foreach (array_chunk(array_unique($templateIds), self::KEY_BATCH) as $ids) {
            foreach ($this->em->getRepository(PrinterTemplate::class)->findBy(['uuid' => $ids]) as $template) {
                $templates[$template->getUuid()] = $template;
            }
        }
        foreach (array_chunk(array_unique($deviceIds), self::KEY_BATCH) as $ids) {
            foreach ($this->em->getRepository(PrinterDevice::class)->findBy(['uuid' => $ids]) as $device) {
                $devices[$device->getUuid()] = $device;
            }
        }
        if ($rules !== []) {
            foreach (array_chunk(array_keys($rules), self::ORDER_BATCH) as $ids) {
                foreach ($this->em->getRepository(Store::class)->findBy(['uuid' => $ids]) as $store) {
                    $storeEntities[$store->getUuid()] = $store;
                }
            }
            $eligibleUuids = array_keys(array_intersect($stores, array_keys($storeEntities)));
            foreach (array_chunk($eligibleUuids, self::ORDER_BATCH) as $ids) {
                foreach ($this->em->getRepository(Order::class)->findBy(['uuid' => $ids]) as $order) {
                    $orderEntities[$order->getUuid()] = $order;
                }
            }
        }
        foreach ($orders as $order) {
            $uuid = $order['uuid'];
            $storeUuid = $order['storeUuid'];
            $recorded = $requests[$uuid] ?? [];
            foreach ($recorded as &$request) {
                $snapshot = $snapshots[$request['uuid']] ?? null;
                if ($snapshot !== null) {
                    $request['printData'] = $snapshot['printData'];
                    $request['configuration'] = $snapshot['configuration'] ?? $request['configuration'];
                }
                $config = &$request['configuration'];
                $template = $templates[$config['templateUuid'] ?? ''] ?? null;
                $device = $devices[$config['deviceUuid'] ?? ''] ?? null;
                $request['configuredKind'] = $template?->getKind() ?? $device?->getKind();
                $config['templateName'] = $template?->getName();
                $config['deviceName'] = $device?->getName();
                unset($config);
            }
            unset($request);
            $hints = isset($storeEntities[$storeUuid], $orderEntities[$uuid])
                ? $this->estimate->hints($orderEntities[$uuid], $storeEntities[$storeUuid], $order['acceptance'], $rules[$storeUuid], $templates, $recorded, $kind)
                : [];
            $jobs = ($exactJobs[$uuid] ?? []) + ($additionalJobs[$uuid] ?? []);
            ksort($jobs, SORT_NUMERIC);
            $audit = $this->reconciliation->compare($recorded, array_values($jobs), $hints, $kind, $detail);
            if ($audit !== null) {
                $order['createdAt'] = $order['createdAt']->format(DATE_ATOM);
                $order['paidAt'] = $order['paidAt']?->format(DATE_ATOM);
                $items[] = ['order' => $order, 'audit' => $audit];
            }
        }
        return $items;
    }

    /**
     * @param array<string, string> $stores
     * @return array<string, list<array<string, mixed>>>
     */
    private function requests(array $stores, bool $detail, int &$budget): array
    {
        if (!$detail) {
            return $this->requestSummaries($stores, $budget);
        }
        $result = [];
        $base = $this->em->createQueryBuilder()->select('r.uuid', 'r.orderUuid', 'r.storeUuid', 'r.caseKey', 'r.requestKey',
            'r.trigger', 'r.configuration', 'r.status', 'r.printData')
            ->from(PrinterOrderRequest::class, 'r')->where('r.orderUuid IN (:orders)')->orderBy('r.id', 'ASC');
        foreach (array_chunk(array_keys($stores), self::ORDER_BATCH) as $ids) {
            $query = (clone $base)->setParameter('orders', $ids);
            foreach ($this->evidence($query, $budget) as $row) {
                if ($stores[$row['orderUuid']] === $row['storeUuid']) {
                    $result[$row['orderUuid']][] = $row;
                }
            }
        }
        return $result;
    }

    /**
     * @param array<string, string> $stores
     * @return array<string, list<array<string, mixed>>>
     */
    private function requestSummaries(array $stores, int &$budget): array
    {
        $result = [];
        $db = $this->em->getConnection();
        $device = $this->jsonText('configuration', '$.deviceUuid');
        $template = $this->jsonText('configuration', '$.templateUuid');
        $kind = $this->jsonText('configuration', '$.templateSnapshot.kind');
        $copies = "JSON_EXTRACT(configuration, '$.copies')";
        $mysql = $db->getDatabasePlatform() instanceof AbstractMySQLPlatform;
        // order_uuid is not indexed. Use large, bounded batches so a report does not rescan per display chunk.
        foreach (array_chunk(array_keys($stores), self::ORDER_BATCH) as $ids) {
            $limit = $budget + 1;
            $rows = $db->fetchAllAssociative(
                "SELECT uuid, order_uuid, store_uuid, case_key, request_key, event_trigger, status,
                        $device AS device_uuid, $template AS template_uuid, $kind AS output_kind, $copies AS copies
                 FROM printer_order_request WHERE order_uuid IN (?) ORDER BY id LIMIT $limit",
                [$ids], [ArrayParameterType::STRING],
            );
            $budget -= count($rows);
            if ($budget < 0) {
                throw new \InvalidArgumentException('range_too_broad');
            }
            foreach ($rows as $row) {
                $uuid = $row['order_uuid'];
                if ($stores[$uuid] !== $row['store_uuid']) {
                    continue;
                }
                // MySQL returns JSON text; SQLite returns the scalar directly.
                $copyCount = $mysql && $row['copies'] !== null ? json_decode((string) $row['copies'], true, flags: JSON_THROW_ON_ERROR) : $row['copies'];
                $result[$uuid][] = [
                    'uuid' => $row['uuid'], 'orderUuid' => $uuid, 'storeUuid' => $row['store_uuid'], 'caseKey' => $row['case_key'],
                    'requestKey' => $row['request_key'], 'trigger' => $row['event_trigger'], 'status' => $row['status'],
                    'configuration' => [
                        'deviceUuid' => $row['device_uuid'] === 'null' ? null : $row['device_uuid'],
                        'templateUuid' => $row['template_uuid'] === 'null' ? null : $row['template_uuid'],
                        'copies' => $copyCount,
                        'templateSnapshot' => ['kind' => $row['output_kind'] === 'null' ? null : $row['output_kind']],
                    ],
                ];
            }
        }
        return $result;
    }

    /**
     * @param array<string, string> $keysToOrder
     * @return array<string, array<int, array<string, mixed>>>
     */
    private function jobs(array $keysToOrder, bool $snapshots, int &$budget): array
    {
        $result = [];
        $base = $this->em->createQueryBuilder()->select('j.id', 'j.uuid', 'j.idempotencyKey', 'j.ruleUuid',
            'j.storeUuid', 'j.kind', 'j.copies', 'j.status', 'j.providerOrderId', 'j.errorCode', 'j.createdAt',
            'd.uuid AS deviceUuid', 'd.name AS deviceName')
            ->from(PrinterJob::class, 'j')->innerJoin('j.device', 'd')->where('j.idempotencyKey IN (:keys)');
        if ($snapshots) {
            $base->addSelect('j.templateSnapshot', 'j.dataSnapshot');
        }
        foreach (array_chunk(array_keys($keysToOrder), self::KEY_BATCH) as $keys) {
            $query = (clone $base)->setParameter('keys', $keys);
            foreach ($this->evidence($query, $budget) as $row) {
                $result[$keysToOrder[$row['idempotencyKey']]][$row['id']] = $row;
            }
        }
        return $result;
    }

    /**
     * Overview needs full snapshots only for an unmatched job, or item data to detect an output-limit failure.
     * These follow-up reads use the unique request UUID index; their rows were already counted.
     *
     * @param array<string, list<array<string, mixed>>> $requests
     * @param array<string, array<int, array<string, mixed>>> $additionalJobs
     * @return array<string, array<string, mixed>>
     */
    private function requestSnapshots(array $requests, array $additionalJobs): array
    {
        $ids = $failed = $result = [];
        foreach ($requests as $orderUuid => $rows) {
            foreach ($rows as $row) {
                if (isset($additionalJobs[$orderUuid])) {
                    $ids[] = $row['uuid'];
                } elseif ($row['status'] === PrinterOrderRequest::STATUS_FAILED) {
                    $failed[] = $row['uuid'];
                }
            }
        }
        $base = $this->em->createQueryBuilder()->select('r.uuid', 'r.printData')->from(PrinterOrderRequest::class, 'r')->where('r.uuid IN (:ids)');
        foreach (array_chunk($ids, self::KEY_BATCH) as $chunk) {
            $rows = (clone $base)->addSelect('r.configuration')->setParameter('ids', $chunk)->getQuery()->getArrayResult();
            $result += array_column($rows, null, 'uuid');
        }
        foreach (array_chunk($failed, self::KEY_BATCH) as $chunk) {
            $rows = (clone $base)->setParameter('ids', $chunk)->getQuery()->getArrayResult();
            $result += array_column($rows, null, 'uuid');
        }
        return $result;
    }

    /** Rule-linked jobs without an exact request match may be reprints or unmatched originals.
     * @param list<array<string, mixed>> $orders
     * @return array<string, list<string>> */
    private function reprintCandidates(array $orders, int &$budget): array
    {
        $result = [];
        $db = $this->em->getConnection();
        $jsonUuid = $this->jsonText('data_snapshot', '$.order.uuid');
        foreach (array_chunk($orders, self::KEY_BATCH) as $chunk) {
            /** @var non-empty-list<\DateTimeImmutable> $created */
            $created = array_column($chunk, 'createdAt');
            $earliest = min($created)->format('Y-m-d H:i:s');
            $stores = array_column($chunk, 'storeUuid', 'uuid');
            $limit = $budget + 1;
            $rows = $db->fetchAllAssociative(
                "SELECT idempotency_key, store_uuid, $jsonUuid AS order_uuid FROM printer_job
                    WHERE store_uuid IN (?) AND created_at >= ? AND rule_uuid IS NOT NULL
                    AND $jsonUuid IN (?) LIMIT $limit",
                [array_values(array_unique($stores)), $earliest, array_keys($stores)],
                [ArrayParameterType::STRING, ParameterType::STRING, ArrayParameterType::STRING],
            );
            $budget -= count($rows);
            if ($budget < 0) {
                throw new \InvalidArgumentException('range_too_broad');
            }
            foreach ($rows as $row) {
                if ($stores[$row['order_uuid']] === $row['store_uuid']) {
                    $result[$row['order_uuid']][] = $row['idempotency_key'];
                }
            }
        }
        return $result;
    }

    /** Only fixed, internal column names and JSON paths are passed here. */
    private function jsonText(string $column, string $path): string
    {
        $expression = "JSON_EXTRACT($column, '$path')";
        return $this->em->getConnection()->getDatabasePlatform() instanceof AbstractMySQLPlatform
            ? "JSON_UNQUOTE($expression)"
            : $expression;
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function evidence(QueryBuilder $query, int &$budget): array
    {
        /** @var list<array<string, mixed>> $rows */
        $rows = $query->setMaxResults($budget + 1)->getQuery()->getArrayResult();
        $budget -= count($rows);
        if ($budget < 0) {
            throw new \InvalidArgumentException('range_too_broad');
        }
        return $rows;
    }

    /** @param InputBag<string> $input */
    private function kind(InputBag $input): string
    {
        $kind = (string) $input->get('kind', '');
        if (!in_array($kind, ['', PrinterDevice::KIND_RECEIPT, PrinterDevice::KIND_LABEL], true)) {
            throw new \InvalidArgumentException('invalid_filters');
        }
        return $kind;
    }

    private function date(string $value): \DateTimeImmutable
    {
        $date = \DateTimeImmutable::createFromFormat('!Y-m-d', $value);
        if ($date === false || $date->format('Y-m-d') !== $value) {
            throw new \InvalidArgumentException('invalid_range');
        }
        return $date;
    }
}
