<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Service;

use App\Trade\Entity\Order;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Counter\Entity\OrderCounter;

/** Derives the add-on flag from durable session bindings without persisting derived state. */
final class CounterOrderAddOnResolver
{
    public function __construct(private readonly EntityManagerInterface $em) {}

    public function isAdd(OrderCounter $binding, ?Order $order = null): bool
    {
        $sessionId = $binding->getCounterSession()?->getId();
        $bindingId = $binding->getId();
        if ($sessionId === null || $bindingId === null) {
            return false;
        }
        $replacedHint = $order?->getMetadata()['replacedOrderUuid'] ?? null;
        return $this->resolve(
            $sessionId,
            $binding->getStoreUuid(),
            $bindingId,
            $binding->getTradeOrderUuid(),
            [],
            $order !== null && !is_string($replacedHint),
        );
    }

    /** @param array<string, true> $seen */
    private function resolve(
        int $sessionId,
        string $storeUuid,
        int $bindingId,
        string $orderUuid,
        array $seen,
        bool $skipReplacementLookup = false,
    ): bool {
        if (isset($seen[$orderUuid])) {
            return false;
        }
        $seen[$orderUuid] = true;
        $connection = $this->em->getConnection();

        $replacedOrderUuid = $skipReplacementLookup ? null : $this->replacedOrderUuid($storeUuid, $orderUuid);
        if ($replacedOrderUuid !== null) {
            $sourceBindingId = $this->bindingId($sessionId, $storeUuid, $replacedOrderUuid);
            return $sourceBindingId !== null
                && $this->resolve($sessionId, $storeUuid, $sourceBindingId, $replacedOrderUuid, $seen);
        }

        $mergeSources = $connection->fetchFirstColumn(
            'SELECT source_order_uuid FROM counter_order_merge WHERE target_order_uuid = ? ORDER BY id ASC',
            [$orderUuid],
        );
        if ($mergeSources !== []) {
            foreach ($mergeSources as $sourceUuid) {
                if (!is_string($sourceUuid)) {
                    return false;
                }
                $sourceBindingId = $this->bindingId($sessionId, $storeUuid, $sourceUuid);
                if ($sourceBindingId === null
                    || !$this->resolve($sessionId, $storeUuid, $sourceBindingId, $sourceUuid, $seen)) {
                    return false;
                }
            }
            return true;
        }

        return (bool) $connection->fetchOne(
            'SELECT 1 FROM counter_order WHERE counter_session_id = ? AND store_uuid = ? AND id < ? LIMIT 1',
            [$sessionId, $storeUuid, $bindingId],
        );
    }

    private function replacedOrderUuid(string $storeUuid, string $orderUuid): ?string
    {
        $results = $this->em->getConnection()->fetchFirstColumn(
            'SELECT result FROM store_staff_operation WHERE store_uuid = ? AND action LIKE ? AND result LIKE ?',
            [$storeUuid, 'counter_order.replace.%', '%'.$orderUuid.'%'],
        );
        foreach ($results as $raw) {
            $result = is_array($raw) ? $raw : json_decode((string) $raw, true);
            if (!is_array($result) || ($result['orderUuid'] ?? null) !== $orderUuid) {
                continue;
            }
            $replacedOrderUuid = $result['replacedOrderUuid'] ?? null;
            if (is_string($replacedOrderUuid) && $replacedOrderUuid !== '') {
                return $replacedOrderUuid;
            }
        }
        return null;
    }

    private function bindingId(int $sessionId, string $storeUuid, string $orderUuid): ?int
    {
        $id = $this->em->getConnection()->fetchOne(
            'SELECT id FROM counter_order WHERE counter_session_id = ? AND store_uuid = ? AND trade_order_uuid = ? ORDER BY id ASC LIMIT 1',
            [$sessionId, $storeUuid, $orderUuid],
        );
        return $id === false || $id === null ? null : (int) $id;
    }
}
