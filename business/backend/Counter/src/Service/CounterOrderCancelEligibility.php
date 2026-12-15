<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Service;

use App\Inventory\Entity\Reservation;
use App\Store\Entity\StoreOrder;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderStoreLifecycle;
use App\Trade\Entity\TradeOutboxMessage;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Counter\Entity\CounterSession;
use NsUltimate\Business\Counter\Entity\OrderCounter;
use NsUltimate\Business\Counter\Entity\OrderMerge;
use Symfony\Component\DependencyInjection\Attribute\Target;
use Symfony\Component\Workflow\WorkflowInterface;

/**
 * Shared read-side cancellation eligibility. Writes still re-check all conditions
 * inside their transaction; facts may be preloaded in batches for list reads.
 *
 * @phpstan-type CancelEligibilityFacts array{
 *     reservationCount: int,
 *     bindingCount: int,
 *     mergeSourceCount: int,
 *     createdStoreSnapshot: array<string, mixed>|null
 * }
 */
final class CounterOrderCancelEligibility
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        #[Target('state_machine.order')] private readonly WorkflowInterface $orderWorkflow,
        #[Target('state_machine.store_order')] private readonly WorkflowInterface $storeOrderWorkflow,
    ) {}

    /** @param CancelEligibilityFacts|null $facts */
    public function commonBlockedReason(Order $order, OrderStoreLifecycle $lifecycle, ?StoreOrder $storeOrder, ?array $facts = null): ?string
    {
        if ($order->getInvoiceId() !== null || $order->getPaymentStatus() !== null) return 'payment_started';
        if ($storeOrder === null) return 'projection_pending';
        if ($storeOrder->getReservationId() !== null) return 'inventory_reserved';

        if ($facts !== null) {
            if ($facts['reservationCount'] !== 0) return 'inventory_reserved';
            if (!$this->orderWorkflow->can($order, 'cancel')
                || $facts['bindingCount'] !== 1
                || $facts['mergeSourceCount'] !== 0) return 'order_ineligible';
            $snapshot = $facts['createdStoreSnapshot'];
        } else {
            if ($this->em->getRepository(Reservation::class)->count(['tradeOrderUuid' => $order->getUuid()]) !== 0) {
                return 'inventory_reserved';
            }
            // Eligibility is based on trusted ownership and processing state, not who placed the order.
            // A consolidation target remains the active order for the counter and may be
            // replaced or cancelled again; only merge sources are terminal. Their links
            // stay attached to the historical target for audit/session projection.
            if (!$this->orderWorkflow->can($order, 'cancel')
                || $this->em->getRepository(OrderCounter::class)->count(['tradeOrderUuid' => $order->getUuid()]) !== 1
                || $this->em->getRepository(OrderMerge::class)->count(['sourceOrderUuid' => $order->getUuid()]) !== 0) {
                return 'order_ineligible';
            }
            $event = $this->em->getRepository(TradeOutboxMessage::class)->findOneBy([
                'aggregateId' => $order->getUuid(),
                'topic' => 'trade.order.created.v1',
            ]);
            $snapshot = $event?->getPayload()['store'] ?? null;
            if (!is_array($snapshot)) $snapshot = null;
        }

        $valid = is_array($snapshot)
            && ($snapshot['uuid'] ?? null) === $lifecycle->getStoreUuid()
            && ($order->getMetadata()['_store']['uuid'] ?? null) === $lifecycle->getStoreUuid()
            && ($snapshot['requireInventory'] ?? null) === false;
        return $valid ? null : 'order_ineligible';
    }

    /**
     * @param CancelEligibilityFacts|null $facts
     * @param CounterSession|null $session Active-session requirement uses the order's binding session.
     */
    public function cancelBlockedReason(
        Order $order,
        OrderStoreLifecycle $lifecycle,
        ?StoreOrder $storeOrder,
        ?array $facts = null,
        bool $requireActiveSession = false,
        ?CounterSession $session = null,
    ): ?string {
        $common = $this->commonBlockedReason($order, $lifecycle, $storeOrder, $facts);
        if ($common !== null) return $common;
        if ($requireActiveSession && (!$session instanceof CounterSession || $session->getEndedAt() !== null)) return 'order_ineligible';
        if (!$storeOrder instanceof StoreOrder) return 'projection_pending';
        if (!$this->storeOrderWorkflow->can($storeOrder, 'cancel')) return 'order_processed';
        if (!in_array($lifecycle->getAcceptanceStatus(), [OrderStoreLifecycle::ACCEPTANCE_PENDING, OrderStoreLifecycle::ACCEPTANCE_ACCEPTED], true)
            || $lifecycle->getFulfillmentStatus() !== OrderStoreLifecycle::FULFILLMENT_PENDING
            || $lifecycle->getVerificationStatus() === OrderStoreLifecycle::VERIFICATION_VERIFIED) return 'order_processed';
        return null;
    }
}
