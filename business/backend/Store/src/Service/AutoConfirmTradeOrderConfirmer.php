<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\Service;

use App\Store\Entity\Store;
use App\Store\Entity\StoreOrder;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderStoreLifecycle;
use Doctrine\DBAL\LockMode;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Target;
use Symfony\Component\Workflow\WorkflowInterface;

/** Confirms a pending Trade order only when the Store auto-confirm policy allows it. */
final readonly class AutoConfirmTradeOrderConfirmer
{
    public function __construct(
        private EntityManagerInterface $em,
        private AutoConfirmTradeOrderPolicy $policy,
        #[Target('state_machine.order')]
        private WorkflowInterface $workflow,
    ) {
    }

    public function confirmIfEligible(string $orderUuid, string $storeUuid, bool $snapshotRequireAcceptance): bool
    {
        return (bool) $this->em->wrapInTransaction(function () use ($orderUuid, $storeUuid, $snapshotRequireAcceptance): bool {
            $lock = $this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform
                ? LockMode::NONE : LockMode::PESSIMISTIC_WRITE;
            $store = $this->em->getRepository(Store::class)->findOneBy(['uuid' => $storeUuid]);
            if (!$store instanceof Store) {
                return false;
            }
            // Re-read the current status and policy under the transaction lock so a
            // concurrent store update cannot be overridden by a stale decision.
            $this->em->refresh($store, $lock);
            if (!$this->policy->allowsOrder($store, $snapshotRequireAcceptance)) {
                return false;
            }
            $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $orderUuid]);
            if (!$order instanceof Order) {
                return false;
            }
            $this->em->refresh($order, $lock);
            if ($order->getStatus() !== Order::STATUS_PENDING
                || $order->getInvoiceId() !== null
                || $order->getPaymentStatus() !== null) {
                return false;
            }
            $lifecycle = $this->em->getRepository(OrderStoreLifecycle::class)
                ->findOneBy(['tradeOrderUuid' => $orderUuid, 'storeUuid' => $storeUuid]);
            if (!$lifecycle instanceof OrderStoreLifecycle) {
                return false;
            }
            $storeOrder = $this->em->getRepository(StoreOrder::class)
                ->findOneBy(['tradeOrderUuid' => $orderUuid, 'store' => $store]);
            if (!$storeOrder instanceof StoreOrder) {
                return false;
            }
            $this->em->refresh($storeOrder, $lock);
            if ($storeOrder->getOperationalStatus() !== StoreOrder::STATUS_ACCEPTED) {
                return false;
            }
            // Existing workflow guards still decide whether the order may be confirmed.
            if (!$this->workflow->can($order, 'confirm')) {
                return false;
            }
            $this->workflow->apply($order, 'confirm');

            return true;
        });
    }
}
