<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Service;

use App\Core\Utils\UUID;
use App\Inventory\Entity\Reservation;
use App\Payment\Entity\Invoice;
use App\Store\Entity\Store;
use App\Store\Entity\StoreOrder;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderItem;
use App\Trade\Entity\OrderStoreLifecycle;
use App\Trade\Entity\TradeOutboxMessage;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Counter\Entity\Counter;
use NsUltimate\Business\Counter\Entity\CounterSession;
use NsUltimate\Business\Counter\Entity\OrderCounter;
use NsUltimate\Business\Counter\Entity\OrderMerge;
use NsUltimate\Business\Promotion\Service\OrderPromotionSnapshot;
use Symfony\Component\HttpFoundation\InputBag;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * Store-scoped Trade order history, independent of active counter sessions.
 * Filters and pagination run in the database; related data is loaded in bounded
 * set-based queries for the current page.
 *
 * @phpstan-type TradeOrderFilters array{
 *     page: int,
 *     limit: int,
 *     statuses: list<string>,
 *     paymentStatuses: list<string>,
 *     counterUuid: ?string,
 *     counterCode: ?string,
 *     start: ?\DateTimeImmutable,
 *     endExclusive: ?\DateTimeImmutable,
 *     q: ?string
 * }
 * @phpstan-type OrderContext array{
 *     lifecycle: OrderStoreLifecycle,
 *     storeOrder: ?StoreOrder,
 *     invoice: ?Invoice,
 *     itemOriginalAmount: int,
 *     mergedIntoOrderUuid: ?string,
 *     mergedSourceOrderUuids: list<string>,
 *     counter: ?Counter,
 *     session: ?CounterSession,
 *     batchNumber: ?string,
 *     canCancel: bool,
 *     cancelBlockedReason: ?string
 * }
 */
final class StoreTradeOrders
{
    private const STATUSES = [
        Order::STATUS_DRAFT, Order::STATUS_PENDING, Order::STATUS_CONFIRMED,
        Order::STATUS_PAID, Order::STATUS_FULFILLED, Order::STATUS_COMPLETED,
        Order::STATUS_CANCELLED, Order::STATUS_REFUNDED, 'merged',
    ];

    private const PAYMENT_STATUSES = [
        Invoice::STATUS_PENDING, Invoice::STATUS_PAYING, Invoice::STATUS_PAID,
        Invoice::STATUS_FAILED, Invoice::STATUS_CANCELLED,
        Invoice::STATUS_PARTIAL_REFUNDED, Invoice::STATUS_REFUNDED,
    ];

    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly CounterOrderCancelEligibility $cancelEligibility,
    ) {}

    /**
     * @param InputBag<string> $input
     * @return array{items: list<array<string, mixed>>, page: int, limit: int, total: int, hasNext: bool}
     */
    public function list(Store $store, InputBag $input): array
    {
        $filters = $this->filters($input, $store);
        $includeItems = $this->includeItems($input);
        $query = $this->filteredQuery($store, $filters);
        $count = clone $query;
        $total = (int) $count->select('COUNT(o.id)')->resetDQLPart('orderBy')->getQuery()->getSingleScalarResult();
        /** @var list<Order> $orders */
        $orders = $query->orderBy('o.createdAt', 'DESC')->addOrderBy('o.id', 'DESC')
            ->setFirstResult(($filters['page'] - 1) * $filters['limit'])
            ->setMaxResults($filters['limit'])
            ->getQuery()->getResult();
        $context = $this->context($store, $orders);
        $items = array_map(fn(Order $order): array => $this->row($store, $order, $context[$order->getUuid()], false, $includeItems), $orders);

        return [
            'items' => $items,
            'page' => $filters['page'],
            'limit' => $filters['limit'],
            'total' => $total,
            'hasNext' => $filters['page'] * $filters['limit'] < $total,
        ];
    }

    /** @return array<string, mixed> */
    public function detail(Store $store, string $tradeOrderUuid): array
    {
        if (!UUID::is_valid($tradeOrderUuid)) throw new HttpException(404, 'order_not_found');
        $order = $this->em->createQueryBuilder()->select('o')->from(Order::class, 'o')
            ->innerJoin(OrderStoreLifecycle::class, 'l', 'WITH', 'l.tradeOrderUuid = o.uuid AND l.storeUuid = :store')
            ->where('o.uuid = :order')
            ->setParameter('store', $store->getUuid())
            ->setParameter('order', strtolower($tradeOrderUuid))
            ->getQuery()->getOneOrNullResult();
        if (!$order instanceof Order) throw new HttpException(404, 'order_not_found');
        $context = $this->context($store, [$order]);

        return $this->row($store, $order, $context[$order->getUuid()], true);
    }

    /**
     * @param InputBag<string> $input
     * @return TradeOrderFilters
     */
    private function filters(InputBag $input, Store $store): array
    {
        $page = $this->integer($this->raw($input, 'page') ?? '1', 1, 100000);
        $limit = $this->integer($this->raw($input, 'limit') ?? '30', 1, 100);
        $statuses = $this->listFilter($this->raw($input, 'status'), self::STATUSES);
        $paymentStatuses = $this->listFilter($this->raw($input, 'paymentStatus'), self::PAYMENT_STATUSES);

        $counterUuid = $this->raw($input, 'counterUuid');
        if ($counterUuid !== null && $counterUuid !== '') {
            if (!UUID::is_valid($counterUuid)) throw new HttpException(422, 'invalid_query');
            $counterUuid = strtolower($counterUuid);
        } else {
            $counterUuid = null;
        }
        $counterCode = $this->raw($input, 'counterCode');
        if ($counterCode !== null && $counterCode !== '') {
            if (mb_strlen($counterCode) > 50) throw new HttpException(422, 'invalid_query');
        } else {
            $counterCode = null;
        }

        $startDate = $this->raw($input, 'startDate');
        $endDate = $this->raw($input, 'endDate');
        $startDate = $startDate === null || $startDate === '' ? null : $startDate;
        $endDate = $endDate === null || $endDate === '' ? null : $endDate;
        foreach ([$startDate, $endDate] as $date) {
            if ($date !== null) $this->assertDate($date);
        }
        if ($startDate !== null && $endDate !== null && $startDate > $endDate) throw new HttpException(422, 'invalid_query');
        try {
            $timezone = new \DateTimeZone($store->getTimezone());
        } catch (\Throwable) {
            throw new HttpException(409, 'invalid_store_timezone');
        }
        $start = $startDate === null ? null : $this->dayBoundary($startDate, $timezone, false);
        $endExclusive = $endDate === null ? null : $this->dayBoundary($endDate, $timezone, true);

        $q = $this->raw($input, 'q');
        if ($q !== null && $q !== '') {
            if (mb_strlen($q) > 100 || !UUID::is_valid($q)) throw new HttpException(422, 'invalid_query');
            $q = strtolower($q);
        } else {
            $q = null;
        }

        return [
            'page' => $page,
            'limit' => $limit,
            'statuses' => $statuses,
            'paymentStatuses' => $paymentStatuses,
            'counterUuid' => $counterUuid,
            'counterCode' => $counterCode,
            'start' => $start,
            'endExclusive' => $endExclusive,
            'q' => $q,
        ];
    }

    private function includeItems(InputBag $input): bool
    {
        $value = $this->raw($input, 'includeItems');
        if ($value === null || $value === '' || $value === '0' || $value === 'false') return false;
        if ($value === '1' || $value === 'true') return true;
        throw new HttpException(422, 'invalid_query');
    }

    /** @param InputBag<string> $input */
    private function raw(InputBag $input, string $key): ?string
    {
        $all = $input->all();
        if (!array_key_exists($key, $all)) return null;
        $value = $all[$key];
        if (!is_string($value)) throw new HttpException(422, 'invalid_query');
        $value = trim($value);
        if (mb_strlen($value) > 255) throw new HttpException(422, 'invalid_query');

        return $value;
    }

    private function integer(string $value, int $minimum, int $maximum): int
    {
        $parsed = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => $minimum, 'max_range' => $maximum]]);
        if ($parsed === false) throw new HttpException(422, 'invalid_query');

        return $parsed;
    }

    /** @param list<string> $allowed
     * @return list<string> */
    private function listFilter(?string $raw, array $allowed): array
    {
        if ($raw === null || $raw === '') return [];
        $values = array_map('trim', explode(',', $raw));
        foreach ($values as $value) {
            if ($value === '' || !in_array($value, $allowed, true)) throw new HttpException(422, 'invalid_query');
        }

        return array_values(array_unique($values));
    }

    private function assertDate(string $value): void
    {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/D', $value)) throw new HttpException(422, 'invalid_query');
        $parsed = \DateTimeImmutable::createFromFormat('!Y-m-d', $value, new \DateTimeZone('UTC'));
        if ($parsed === false || $parsed->format('Y-m-d') !== $value) throw new HttpException(422, 'invalid_query');
    }

    private function dayBoundary(string $date, \DateTimeZone $timezone, bool $endExclusive): \DateTimeImmutable
    {
        if ($endExclusive) {
            // Compute the next calendar date before applying the Store timezone.
            // Adding a day to a local midnight shifts the boundary on DST transitions.
            $date = (new \DateTimeImmutable($date.' 00:00:00', new \DateTimeZone('UTC')))
                ->modify('+1 day')->format('Y-m-d');
        }
        $local = new \DateTimeImmutable($date.' 00:00:00', $timezone);
        $utc = $local->setTimezone(new \DateTimeZone('UTC'));

        // Doctrine stores naive datetimes in the application default timezone.
        return $utc->setTimezone(new \DateTimeZone(date_default_timezone_get()));
    }

    /** @param TradeOrderFilters $filters */
    private function filteredQuery(Store $store, array $filters): QueryBuilder
    {
        $query = $this->em->createQueryBuilder()->select('o')->from(Order::class, 'o')
            ->innerJoin(OrderStoreLifecycle::class, 'l', 'WITH', 'l.tradeOrderUuid = o.uuid AND l.storeUuid = :storeUuid')
            ->leftJoin(StoreOrder::class, 'so', 'WITH', 'so.tradeOrderUuid = o.uuid AND so.store = :storeEntity')
            ->setParameter('storeUuid', $store->getUuid())
            ->setParameter('storeEntity', $store);
        if ($filters['statuses'] !== []) {
            $query->andWhere('o.status IN (:statuses)')->setParameter('statuses', $filters['statuses']);
        }
        if ($filters['paymentStatuses'] !== []) {
            $query->andWhere('o.paymentStatus IN (:paymentStatuses)')->setParameter('paymentStatuses', $filters['paymentStatuses']);
        }
        if ($filters['start'] !== null) {
            $query->andWhere('o.createdAt >= :start')->setParameter('start', $filters['start'], 'datetime_immutable');
        }
        if ($filters['endExclusive'] !== null) {
            $query->andWhere('o.createdAt < :endExclusive')->setParameter('endExclusive', $filters['endExclusive'], 'datetime_immutable');
        }
        if ($filters['q'] !== null) {
            $query->andWhere('(o.uuid = :q OR so.uuid = :q)')->setParameter('q', $filters['q']);
        }
        if ($filters['counterUuid'] !== null || $filters['counterCode'] !== null) {
            $sub = $this->em->createQueryBuilder()->select('1')->from(OrderCounter::class, 'filterBinding')
                ->innerJoin(Counter::class, 'filterCounter', 'WITH', 'filterCounter.id = IDENTITY(filterBinding.counter) AND filterCounter.storeUuid = :filterStore')
                ->where('filterBinding.tradeOrderUuid = o.uuid AND filterBinding.storeUuid = :filterStore')
                ->setParameter('filterStore', $store->getUuid());
            if ($filters['counterUuid'] !== null) {
                $sub->andWhere('filterCounter.uuid = :filterCounterUuid')->setParameter('filterCounterUuid', $filters['counterUuid']);
            }
            if ($filters['counterCode'] !== null) {
                $sub->andWhere('filterCounter.code = :filterCounterCode')->setParameter('filterCounterCode', $filters['counterCode']);
            }
            $query->andWhere('EXISTS ('.$sub->getDQL().')');
            foreach ($sub->getParameters() as $parameter) {
                $query->setParameter($parameter->getName(), $parameter->getValue(), $parameter->getType());
            }
        }

        return $query;
    }

    /**
     * @param list<Order> $orders
     * @return array<string, OrderContext>
     */
    private function context(Store $store, array $orders): array
    {
        if ($orders === []) return [];
        $orderUuids = array_map(static fn(Order $order): string => $order->getUuid(), $orders);
        $storeUuid = $store->getUuid();

        /** @var array<string, OrderStoreLifecycle> $lifecycles */
        $lifecycles = [];
        foreach ($this->em->getRepository(OrderStoreLifecycle::class)->findBy(['tradeOrderUuid' => $orderUuids]) as $lifecycle) {
            $lifecycles[$lifecycle->getTradeOrderUuid()] = $lifecycle;
        }

        /** @var array<string, StoreOrder> $storeOrders */
        $storeOrders = [];
        foreach ($this->em->createQueryBuilder()->select('so', 's')->from(StoreOrder::class, 'so')
            ->innerJoin('so.store', 's')->where('so.tradeOrderUuid IN (:orders) AND s.uuid = :store')
            ->setParameter('orders', $orderUuids)->setParameter('store', $storeUuid)
            ->getQuery()->getResult() as $storeOrder) {
            if ($storeOrder instanceof StoreOrder) $storeOrders[$storeOrder->getTradeOrderUuid()] = $storeOrder;
        }

        /** @var array<string, Invoice> $invoices */
        $invoices = [];
        $invoiceUuids = array_values(array_unique(array_filter(
            array_map(static fn(Order $order): ?string => $order->getInvoiceId(), $orders),
            static fn(?string $uuid): bool => is_string($uuid) && $uuid !== '',
        )));
        if ($invoiceUuids !== []) {
            foreach ($this->em->getRepository(Invoice::class)->findBy(['uuid' => $invoiceUuids]) as $invoice) {
                $invoices[$invoice->getUuid()] = $invoice;
            }
        }

        $itemOriginal = array_fill_keys($orderUuids, 0);
        foreach ($this->em->createQueryBuilder()
            ->select('o.uuid AS orderUuid', 'item.unitPrice AS unitPrice', 'item.quantity AS quantity')
            ->from(OrderItem::class, 'item')->innerJoin('item.order', 'o')
            ->where('o.uuid IN (:orders)')->setParameter('orders', $orderUuids)
            ->getQuery()->getArrayResult() as $itemRow) {
            $itemOriginal[(string) $itemRow['orderUuid']] += ((int) $itemRow['unitPrice']) * ((int) $itemRow['quantity']);
        }

        $mergedInto = array_fill_keys($orderUuids, null);
        $mergedSources = array_fill_keys($orderUuids, []);
        $mergeSourceCount = array_fill_keys($orderUuids, 0);
        $linkRows = $this->em->createQueryBuilder()
            ->select('m.sourceOrderUuid AS sourceOrderUuid', 'm.targetOrderUuid AS targetOrderUuid')
            ->from(OrderMerge::class, 'm')
            ->where('m.sourceOrderUuid IN (:orders) OR m.targetOrderUuid IN (:orders)')
            ->setParameter('orders', $orderUuids)
            ->orderBy('m.sourceOrderUuid', 'ASC')->addOrderBy('m.id', 'ASC')
            ->getQuery()->getArrayResult();
        $linkOrderIds = array_values(array_unique(array_merge(
            array_column($linkRows, 'sourceOrderUuid'),
            array_column($linkRows, 'targetOrderUuid'),
        )));
        $otherLinkIds = array_values(array_diff($linkOrderIds, $orderUuids));
        if ($otherLinkIds !== []) {
            foreach ($this->em->getRepository(OrderStoreLifecycle::class)->findBy(['tradeOrderUuid' => $otherLinkIds]) as $lifecycle) {
                $lifecycles[$lifecycle->getTradeOrderUuid()] = $lifecycle;
            }
        }
        $orderUuidSet = array_fill_keys($orderUuids, true);
        foreach ($linkRows as $link) {
            $source = (string) $link['sourceOrderUuid'];
            $target = (string) $link['targetOrderUuid'];
            if (isset($orderUuidSet[$source])) ++$mergeSourceCount[$source];
            if (($lifecycles[$source] ?? null)?->getStoreUuid() !== $storeUuid
                || ($lifecycles[$target] ?? null)?->getStoreUuid() !== $storeUuid) continue;
            if (array_key_exists($source, $mergedInto)) $mergedInto[$source] = $target;
            if (array_key_exists($target, $mergedSources)) $mergedSources[$target][] = $source;
        }

        /** @var array<string, list<OrderCounter>> $bindingsByOrder */
        $bindingsByOrder = array_fill_keys($orderUuids, []);
        /** @var array<string, OrderCounter> $primaryBindings */
        $primaryBindings = [];
        foreach ($this->em->createQueryBuilder()->select('b', 'c', 's')->from(OrderCounter::class, 'b')
            ->innerJoin('b.counter', 'c')->leftJoin('b.counterSession', 's')
            ->where('b.tradeOrderUuid IN (:orders)')->setParameter('orders', $orderUuids)
            ->orderBy('b.createdAt', 'ASC')->addOrderBy('b.id', 'ASC')
            ->getQuery()->getResult() as $binding) {
            if (!$binding instanceof OrderCounter) continue;
            $uuid = $binding->getTradeOrderUuid();
            if (!array_key_exists($uuid, $bindingsByOrder)) continue;
            $bindingsByOrder[$uuid][] = $binding;
            $counter = $binding->getCounter();
            if (!isset($primaryBindings[$uuid])
                && $binding->getStoreUuid() === $storeUuid
                && $counter instanceof Counter
                && $counter->getStoreUuid() === $storeUuid) {
                $primaryBindings[$uuid] = $binding;
            }
        }

        $sessionIds = [];
        $primaryBindingIds = [];
        foreach ($primaryBindings as $binding) {
            $session = $binding->getCounterSession();
            if ($session instanceof CounterSession && $session->getId() !== null && $binding->getId() !== null) {
                $sessionIds[$session->getId()] = true;
                $primaryBindingIds[] = $binding->getId();
            }
        }
        $batchByBindingId = [];
        if ($sessionIds !== []) {
            $rows = $this->em->getConnection()->fetchAllAssociative(
                'SELECT ranked.id AS id, ranked.batch_ordinal AS batch_ordinal
                 FROM (
                     SELECT b.id AS id,
                            ROW_NUMBER() OVER (
                                PARTITION BY b.counter_session_id
                                ORDER BY b.created_at ASC, b.id ASC
                            ) AS batch_ordinal
                     FROM counter_order b
                     WHERE b.counter_session_id IN (?)
                 ) ranked
                 WHERE ranked.id IN (?)',
                [array_keys($sessionIds), $primaryBindingIds],
                [ArrayParameterType::INTEGER, ArrayParameterType::INTEGER],
            );
            foreach ($rows as $row) {
                $batchByBindingId[(int) $row['id']] = str_pad((string) (int) $row['batch_ordinal'], 2, '0', STR_PAD_LEFT);
            }
        }

        $reservationCounts = array_fill_keys($orderUuids, 0);
        foreach ($this->em->createQueryBuilder()
            ->select('r.tradeOrderUuid AS orderUuid', 'COUNT(r.id) AS reservationCount')
            ->from(Reservation::class, 'r')->where('r.tradeOrderUuid IN (:orders)')
            ->setParameter('orders', $orderUuids)->groupBy('r.tradeOrderUuid')
            ->getQuery()->getArrayResult() as $row) {
            $reservationCounts[(string) $row['orderUuid']] = (int) $row['reservationCount'];
        }
        $createdStoreSnapshots = [];
        foreach ($this->em->createQueryBuilder()->select('m')->from(TradeOutboxMessage::class, 'm')
            ->where('m.aggregateId IN (:orders) AND m.topic = :topic')
            ->setParameter('orders', $orderUuids)->setParameter('topic', 'trade.order.created.v1')
            ->orderBy('m.id', 'ASC')->getQuery()->getResult() as $event) {
            if (!$event instanceof TradeOutboxMessage) continue;
            $uuid = $event->getAggregateId();
            if (array_key_exists($uuid, $createdStoreSnapshots)) continue;
            $snapshot = $event->getPayload()['store'] ?? null;
            $createdStoreSnapshots[$uuid] = is_array($snapshot) ? $snapshot : null;
        }

        $context = [];
        foreach ($orders as $order) {
            $uuid = $order->getUuid();
            $lifecycle = $lifecycles[$uuid] ?? null;
            if (!$lifecycle instanceof OrderStoreLifecycle) throw new HttpException(409, 'order_scope_conflict');
            $storeOrder = $storeOrders[$uuid] ?? null;
            $primary = $primaryBindings[$uuid] ?? null;
            $session = $primary?->getCounterSession();
            $facts = [
                'reservationCount' => $reservationCounts[$uuid],
                'bindingCount' => count($bindingsByOrder[$uuid]),
                'mergeSourceCount' => $mergeSourceCount[$uuid],
                'createdStoreSnapshot' => $createdStoreSnapshots[$uuid] ?? null,
            ];
            $blockedReason = $this->cancelEligibility->cancelBlockedReason(
                $order, $lifecycle, $storeOrder, $facts, true, $session instanceof CounterSession ? $session : null,
            );
            $context[$uuid] = [
                'lifecycle' => $lifecycle,
                'storeOrder' => $storeOrder,
                'invoice' => $this->linkedInvoice($order, $invoices),
                'itemOriginalAmount' => $itemOriginal[$uuid],
                'mergedIntoOrderUuid' => $mergedInto[$uuid],
                'mergedSourceOrderUuids' => $mergedSources[$uuid],
                'counter' => $primary?->getCounter(),
                'session' => $session instanceof CounterSession ? $session : null,
                'batchNumber' => $primary?->getId() !== null && $session instanceof CounterSession
                    ? ($batchByBindingId[$primary->getId()] ?? null) : null,
                'canCancel' => $blockedReason === null,
                'cancelBlockedReason' => $blockedReason,
            ];
        }

        return $context;
    }

    /** @param array<string, Invoice> $invoices */
    private function linkedInvoice(Order $order, array $invoices): ?Invoice
    {
        $invoiceUuid = $order->getInvoiceId();
        if ($invoiceUuid === null) return null;
        $invoice = $invoices[$invoiceUuid] ?? null;
        if (!$invoice instanceof Invoice
            || $invoice->getSourceType() !== 'trade_order'
            || $invoice->getSourceId() !== $order->getUuid()
            || $invoice->getScene() !== Invoice::SCENE_ORDER
            || $invoice->getAmount() !== $order->getTotalAmount()
            || $invoice->getCurrency() !== $order->getCurrency()) return null;

        return $invoice;
    }

    /** @param OrderContext $context
     * @return array<string, mixed> */
    private function row(Store $store, Order $order, array $context, bool $detail, bool $includeItems = false): array
    {
        $lifecycle = $context['lifecycle'];
        $storeOrder = $context['storeOrder'];
        $invoice = $context['invoice'];
        $metadata = $order->getMetadata() ?? [];
        $diningModeUuid = $this->metadataText($metadata['diningModeUuid'] ?? null);
        $diningModeName = $this->metadataText($metadata['diningModeName'] ?? null);
        $discount = OrderPromotionSnapshot::summary($order->getMetadata(), $order->getTotalAmount(), $context['itemOriginalAmount']);
        $counter = $context['counter'];
        $session = $context['session'];
        $row = [
            'tradeOrderUuid' => $order->getUuid(),
            'storeOrderUuid' => $storeOrder?->getUuid() ?? $lifecycle->getStoreOrderUuid(),
            'status' => $order->getStatus(),
            'paymentStatus' => $order->getPaymentStatus(),
            'paymentMethod' => $order->getPaymentMethod(),
            'operationalStatus' => $storeOrder?->getOperationalStatus(),
            'currency' => $order->getCurrency(),
            'totalAmount' => $order->getTotalAmount(),
            ...$discount,
            'refundedAmount' => $invoice?->getRefundedAmount() ?? 0,
            'hasInvoice' => $invoice instanceof Invoice,
            'invoiceUuid' => $invoice?->getUuid(),
            'invoiceStatus' => $invoice?->getStatus(),
            'createdAt' => $order->getCreatedAt()->format(DATE_ATOM),
            'paidAt' => $order->getPaidAt()?->format(DATE_ATOM),
            'completedAt' => $order->getCompletedAt()?->format(DATE_ATOM),
            'cancelledAt' => $order->getCancelledAt()?->format(DATE_ATOM),
            'refundedAt' => $order->getRefundedAt()?->format(DATE_ATOM),
            'counter' => $counter instanceof Counter ? [
                'uuid' => $counter->getUuid(),
                'code' => $counter->getCode(),
                'name' => $counter->getName(),
            ] : null,
            'counterSessionUuid' => $session?->getUuid(),
            'batchNumber' => $context['batchNumber'],
            'diningModeUuid' => $diningModeUuid,
            'diningModeName' => $diningModeName,
            'mergedIntoOrderUuid' => $context['mergedIntoOrderUuid'],
            'mergedSourceOrderUuids' => $context['mergedSourceOrderUuids'],
            'canCancel' => $context['canCancel'],
            'cancelBlockedReason' => $context['cancelBlockedReason'],
        ];
        $items = null;
        if ($detail || $includeItems) {
            $orderItems = $order->getItems()->toArray();
            usort($orderItems, static fn(OrderItem $left, OrderItem $right): int => ($left->getId() ?? 0) <=> ($right->getId() ?? 0));
            $items = array_map(static function (OrderItem $item): array {
                $product = $item->getProductSnapshot();
                $productName = is_array($product) && is_string($product['name'] ?? null) ? $product['name'] : '';
                return [
                    'specificationUuid' => $item->getSpecificationUuid(),
                    'productName' => $productName,
                    'specificationName' => $item->getSpecificationTitle() ?? '',
                    'quantity' => $item->getQuantity(),
                    'unitPrice' => $item->getUnitPrice(),
                    'amount' => $item->getPrice(),
                ];
            }, $orderItems);
        }
        if (!$detail) {
            if ($items !== null) $row['items'] = $items;
            return $row;
        }

        $restrictedMetadata = [];
        if ($diningModeUuid !== null) $restrictedMetadata['diningModeUuid'] = $diningModeUuid;
        if ($diningModeName !== null) $restrictedMetadata['diningModeName'] = $diningModeName;
        $row['notes'] = $order->getNotes();
        $row['metadata'] = $restrictedMetadata === [] ? null : $restrictedMetadata;
        $row['items'] = $items ?? [];
        $row['invoice'] = $invoice instanceof Invoice ? [
            'uuid' => $invoice->getUuid(),
            'status' => $invoice->getStatus(),
            'amount' => $invoice->getAmount(),
            'currency' => $invoice->getCurrency(),
            'payment' => $invoice->getPayment(),
            'refundedAmount' => $invoice->getRefundedAmount(),
            'paidAt' => $invoice->getPaidAt()?->format(DATE_ATOM),
            'refundedAt' => $invoice->getRefundedAt()?->format(DATE_ATOM),
        ] : null;

        return $row;
    }

    private function metadataText(mixed $value): ?string
    {
        if (!is_string($value)) return null;
        $value = trim($value);

        return $value === '' ? null : $value;
    }
}
