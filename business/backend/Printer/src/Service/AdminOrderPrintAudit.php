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
        $orders = $query->getQuery()->getArrayResult();
        if (count($orders) > self::ORDER_LIMIT) {
            throw new \InvalidArgumentException('range_too_broad');
        }
        $items = [];
        $budget = self::EVIDENCE_LIMIT;
        $candidates = $this->reprintCandidates($orders, $budget);
        foreach (array_chunk($orders, 100) as $chunk) {
            array_push($items, ...$this->reconcile($chunk, $candidates, $kind, false, $budget));
        }
        return ['items' => $items, 'from' => $from->format('Y-m-d'), 'to' => $to->format('Y-m-d'), 'timeZone' => $from->getTimezone()->getName()];
    }

    /** @param InputBag<string> $input
     * @return array<string, mixed> */
    public function detail(string $uuid, InputBag $input): array
    {
        $row = $this->orders()->andWhere('o.uuid = :uuid')->setParameter('uuid', strtolower($uuid))->getQuery()->getOneOrNullResult();
        if ($row === null) {
            throw new NotFoundHttpException('Trade order is not available for print audit.');
        }
        $budget = self::EVIDENCE_LIMIT;
        $result = $this->reconcile([$row], $this->reprintCandidates([$row], $budget), $this->kind($input), true, $budget)[0] ?? null;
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
     * @param array<string, list<string>> $candidates
     * @return list<array<string, mixed>> */
    private function reconcile(array $orders, array $candidates, string $kind, bool $detail, int &$budget): array
    {
        $uuids = array_column($orders, 'uuid');
        $stores = array_column($orders, 'storeUuid', 'uuid');
        $requests = $jobs = $jobKeys = $items = $rules = $templateIds = $deviceIds = $storeEntities = $templates = $devices = $orderEntities = [];
        $query = $this->em->createQueryBuilder()->select('r.uuid', 'r.orderUuid', 'r.storeUuid', 'r.caseKey', 'r.requestKey',
            'r.trigger', 'r.configuration', 'r.status', 'r.printData')
            ->from(PrinterOrderRequest::class, 'r')->where('r.orderUuid IN (:orders)')->setParameter('orders', $uuids)->orderBy('r.id', 'ASC');
        foreach ($this->evidence($query, $budget) as $row) {
            if ($stores[$row['orderUuid']] === $row['storeUuid']) {
                $jobKeys[PrinterOrderRequest::jobKey($row['requestKey'])] = $row['orderUuid'];
                $templateIds[] = $row['configuration']['templateUuid'] ?? '';
                $deviceIds[] = $row['configuration']['deviceUuid'] ?? '';
                $requests[$row['orderUuid']][] = $row;
            }
        }
        $needsSnapshots = false;
        foreach ($uuids as $uuid) {
            foreach ($candidates[$uuid] ?? [] as $key) {
                if (!isset($jobKeys[$key])) {
                    $jobKeys[$key] = $uuid;
                    $needsSnapshots = true;
                }
            }
        }
        $baseJobs = $this->em->createQueryBuilder()->select('j.uuid', 'j.idempotencyKey', 'j.ruleUuid',
            'j.storeUuid', 'j.kind', 'j.copies', 'j.status', 'j.providerOrderId', 'j.errorCode', 'j.createdAt',
            'd.uuid AS deviceUuid', 'd.name AS deviceName')->from(PrinterJob::class, 'j')->innerJoin('j.device', 'd')->orderBy('j.id', 'ASC');
        if ($needsSnapshots) {
            $baseJobs->addSelect('j.templateSnapshot', 'j.dataSnapshot');
        }
        foreach (array_chunk(array_keys($jobKeys), 400) as $keys) {
            $query = (clone $baseJobs)->where('j.idempotencyKey IN (:keys)')->setParameter('keys', $keys);
            foreach ($this->evidence($query, $budget) as $row) {
                $jobs[$jobKeys[$row['idempotencyKey']]][] = $row;
            }
        }
        $storeIds = array_values(array_unique($stores));
        foreach ($this->em->getRepository(PrinterOrderRule::class)->findBy(['storeUuid' => $storeIds, 'enabled' => true], ['id' => 'ASC']) as $rule) {
            $rules[$rule->getStoreUuid()][] = $rule;
            $templateIds[] = $rule->getTemplateUuid();
            $deviceIds[] = $rule->getDeviceUuid();
        }
        foreach (array_chunk(array_unique($templateIds), 400) as $ids) {
            foreach ($this->em->getRepository(PrinterTemplate::class)->findBy(['uuid' => $ids]) as $template) {
                $templates[$template->getUuid()] = $template;
            }
        }
        foreach (array_chunk(array_unique($deviceIds), 400) as $ids) {
            foreach ($this->em->getRepository(PrinterDevice::class)->findBy(['uuid' => $ids]) as $device) {
                $devices[$device->getUuid()] = $device;
            }
        }
        if ($rules !== []) {
            foreach ($this->em->getRepository(Store::class)->findBy(['uuid' => array_keys($rules)]) as $store) {
                $storeEntities[$store->getUuid()] = $store;
            }
            foreach ($this->em->getRepository(Order::class)->findBy(['uuid' => $uuids]) as $order) {
                $orderEntities[$order->getUuid()] = $order;
            }
        }
        foreach ($orders as $order) {
            $uuid = $order['uuid'];
            $storeUuid = $order['storeUuid'];
            $recorded = $requests[$uuid] ?? [];
            foreach ($recorded as &$request) {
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
                ? $this->estimate->hints($orderEntities[$uuid], $storeEntities[$storeUuid], $order['acceptance'], $rules[$storeUuid], $templates, $recorded)
                : [];
            $audit = $this->reconciliation->compare($recorded, $jobs[$uuid] ?? [], $hints, $kind, $detail);
            if ($audit !== null) {
                $order['createdAt'] = $order['createdAt']->format(DATE_ATOM);
                $order['paidAt'] = $order['paidAt']?->format(DATE_ATOM);
                $items[] = ['order' => $order, 'audit' => $audit];
            }
        }
        return $items;
    }

    /** Rule-linked jobs without an exact request match may be reprints or unmatched originals.
     * @param list<array<string, mixed>> $orders
     * @return array<string, list<string>> */
    private function reprintCandidates(array $orders, int &$budget): array
    {
        $result = [];
        $db = $this->em->getConnection();
        $jsonUuid = "JSON_EXTRACT(data_snapshot, '$.order.uuid')";
        if ($db->getDatabasePlatform() instanceof AbstractMySQLPlatform) {
            $jsonUuid = "JSON_UNQUOTE($jsonUuid)";
        }
        foreach (array_chunk($orders, 400) as $chunk) {
            $earliest = min(array_column($chunk, 'createdAt'))->format('Y-m-d H:i:s');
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

    /** @return list<array<string, mixed>> */
    private function evidence(QueryBuilder $query, int &$budget): array
    {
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
