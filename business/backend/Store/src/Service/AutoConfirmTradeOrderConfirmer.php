<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\Service;

use App\Store\Entity\Store;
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
        $store = $this->em->getRepository(Store::class)->findOneBy(['uuid' => $storeUuid]);
        if (!$store instanceof Store || !$this->policy->allowsOrder($store, $snapshotRequireAcceptance)) {
            return false;
        }

        return (bool) $this->em->wrapInTransaction(function () use ($orderUuid, $storeUuid): bool {
            $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $orderUuid]);
            if (!$order instanceof Order) {
                return false;
            }
            $lock = $this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform
                ? LockMode::NONE : LockMode::PESSIMISTIC_WRITE;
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
            // Existing workflow guards still decide whether the order may be confirmed.
            if (!$this->workflow->can($order, 'confirm')) {
                return false;
            }
            $this->workflow->apply($order, 'confirm');

            return true;
        });
    }
}
