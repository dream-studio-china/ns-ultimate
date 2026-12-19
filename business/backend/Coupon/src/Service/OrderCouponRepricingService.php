<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use App\Payment\Entity\Invoice;
use App\Payment\Service\InvoiceServiceInterface;
use App\Store\Entity\Store;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderItem;
use App\Trade\Entity\OrderStoreLifecycle;
use App\Trade\Exception\SpecificationNotFoundException;
use App\Trade\Service\OrderServiceInterface;
use Doctrine\DBAL\Exception\RetryableException;
use Doctrine\DBAL\LockMode;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query;
use NsUltimate\Business\Counter\Entity\OrderMerge;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Inventory\Service\OrderInventoryAvailability;
use NsUltimate\Business\Payment\Contract\InvoiceRepricingGuardInterface;
use NsUltimate\Business\Promotion\Service\OrderPromotionSnapshot;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * Applies, replaces or removes a coupon on an already-created confirmed unpaid order.
 *
 * Existing order creation, payment initiation, cancellation, refund, merge and
 * workflow flows are reused unchanged; this service only updates persisted
 * pricing and coupon evidence inside one locked transaction.
 */
final class OrderCouponRepricingService
{
    /** @param iterable<InvoiceRepricingGuardInterface> $repricingGuards */
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly OrderServiceInterface $orders,
        private readonly InvoiceServiceInterface $invoices,
        private readonly OrderInventoryAvailability $inventory,
        #[AutowireIterator('ns.payment.repricing_guard')]
        private readonly iterable $repricingGuards = [],
    ) {}

    public function apply(string $orderUuid, User $user, string $userCouponUuid): Order
    {
        return $this->change($orderUuid, $user, strtolower($userCouponUuid));
    }

    public function clear(string $orderUuid, User $user): Order
    {
        return $this->change($orderUuid, $user, null);
    }

    private function change(string $orderUuid, User $user, ?string $selectedUserCouponUuid): Order
    {
        $connection = $this->em->getConnection();
        if ($connection->isTransactionActive()) {
            throw new \LogicException('Order coupon repricing requires an independent transaction.');
        }
        $connection->beginTransaction();
        try {
            $order = $this->lockAndValidateOrder($orderUuid, $user);
            $items = $this->persistedItems($order);
            $currentRedemptions = $this->lockedRedemptions($order);

            if ($selectedUserCouponUuid !== null) {
                foreach ($currentRedemptions as $redemption) {
                    if (strtolower($redemption->getUserCoupon()->getUuid()) === $selectedUserCouponUuid) {
                        $connection->commit();
                        return $order;
                    }
                }
            } elseif ($currentRedemptions === []) {
                $connection->commit();
                return $order;
            }

            $invoices = $this->lockedInvoices($order);
            $this->assertInvoicesSafe($order, $invoices);

            $targetCoupon = $selectedUserCouponUuid === null
                ? null
                : $this->lockTargetCoupon($selectedUserCouponUuid, $user);
            $storeCode = $this->activeStoreCode($order);

            $meta = [];
            if ($targetCoupon instanceof UserCoupon) {
                $meta = [
                    'coupon' => ['userCouponUuid' => $targetCoupon->getUuid()],
                    '__couponUser' => $order->getUser(),
                ];
            }
            try {
                $result = $this->orders->calculatePrices($this->pricingInput($items), $order->getCurrency(), $storeCode, $meta);
            } catch (SpecificationNotFoundException|\InvalidArgumentException $error) {
                // OrderPricingErrorAdapter wraps unavailable specifications, but coupon errors must pass through.
                if (!$error instanceof SpecificationNotFoundException && !$error->getPrevious() instanceof SpecificationNotFoundException) {
                    throw $error;
                }
                throw new HttpException(409, 'order_item_unavailable', $error);
            }
            if ($result->currency !== $order->getCurrency() || $result->totalAmount < 0) {
                throw new HttpException(409, 'order_item_unavailable');
            }
            $this->assertPricedItemsMatch($items, $result->items);

            $snapshot = $targetCoupon instanceof UserCoupon
                ? CouponOrderSnapshot::fromPricingMeta($result->meta)
                : null;
            if ($targetCoupon instanceof UserCoupon && $snapshot === null) {
                throw new CouponException('coupon_invalid_snapshot');
            }

            $this->cancelAndUnlinkInvoices($order, $invoices);

            $now = new \DateTimeImmutable();
            foreach ($currentRedemptions as $redemption) {
                $oldCoupon = $this->refreshUserCoupon($redemption->getUserCoupon()->getUuid());
                if ($oldCoupon instanceof UserCoupon && $oldCoupon->getStatus() === UserCoupon::STATUS_LOCKED
                    && $oldCoupon->getLockedOrderUuid() === $order->getUuid()) {
                    $oldCoupon->release($now);
                }
                $redemption->release($now);
            }

            if ($targetCoupon instanceof UserCoupon && $snapshot !== null) {
                try {
                    $targetCoupon->lock($order->getUuid(), $now);
                } catch (\LogicException $error) {
                    if ($error->getMessage() === 'coupon_expired') {
                        throw new CouponException('coupon_expired');
                    }
                    throw new HttpException(409, 'coupon_not_available');
                }
                $this->em->persist(new CouponRedemption(
                    $targetCoupon,
                    $order->getUuid(),
                    $snapshot['discountAmount'],
                    $snapshot['currency'],
                    $targetCoupon->getType(),
                    $targetCoupon->getConfig(),
                    $targetCoupon->getCoupon()->getName(),
                    $now,
                ));
            }

            $this->applyPricingResult($order, $items, $result->totalAmount, $result->items, $result->meta, $snapshot);
            $this->em->flush();
            $connection->commit();

            return $order;
        } catch (\Throwable $error) {
            if ($connection->isTransactionActive()) {
                $connection->rollBack();
            }
            if ($error instanceof RetryableException) {
                throw new HttpException(409, 'order_coupon_conflict', $error);
            }
            throw $error;
        }
    }

    private function lockAndValidateOrder(string $orderUuid, User $user): Order
    {
        $order = $this->em->getRepository(Order::class)->findByUuidForUpdate(strtolower($orderUuid));
        if (!$order instanceof Order) {
            throw new HttpException(404, 'order_not_found');
        }
        if ($order->getUser()?->getId() === null || $order->getUser()->getId() !== $user->getId()) {
            throw new HttpException(403, 'order_not_owned');
        }
        if ($order->getStatus() !== Order::STATUS_CONFIRMED
            || $order->getPaidAt() !== null || $order->getRefundedAt() !== null || $order->getCancelledAt() !== null
            || $this->em->getRepository(OrderMerge::class)->findOneBy(['sourceOrderUuid' => $order->getUuid()]) !== null
            || !$this->inventory->hasValidInventory($order)) {
            throw new HttpException(409, 'order_not_repriceable');
        }

        return $order;
    }

    /**
     * @return list<OrderItem>
     */
    private function persistedItems(Order $order): array
    {
        $items = $order->getItems()->toArray();
        usort($items, static fn(mixed $left, mixed $right): int => ($left instanceof OrderItem ? ($left->getId() ?? 0) : 0) <=> ($right instanceof OrderItem ? ($right->getId() ?? 0) : 0));
        if ($items === []) {
            throw new HttpException(409, 'order_item_not_repriceable');
        }
        foreach ($items as $item) {
            if (!$item instanceof OrderItem || !is_string($item->getSpecificationUuid())
                || !UUID::is_valid(strtolower($item->getSpecificationUuid()))) {
                throw new HttpException(409, 'order_item_not_repriceable');
            }
        }

        return $items;
    }

    /** @param list<OrderItem> $items
     * @return list<array{specificationId: string, quantity: int}>
     */
    private function pricingInput(array $items): array
    {
        return array_map(static fn(OrderItem $item): array => [
            'specificationId' => strtolower((string) $item->getSpecificationUuid()),
            'quantity' => $item->getQuantity(),
        ], $items);
    }

    /** @return list<CouponRedemption> */
    private function lockedRedemptions(Order $order): array
    {
        $query = $this->em->createQueryBuilder()
            ->select('redemption')
            ->from(CouponRedemption::class, 'redemption')
            ->where('redemption.orderUuid = :order')
            ->andWhere('redemption.status = :status')
            ->setParameter('order', $order->getUuid())
            ->setParameter('status', CouponRedemption::STATUS_LOCKED)
            ->orderBy('redemption.id', 'ASC')
            ->getQuery()
            ->setHint(Query::HINT_REFRESH, true);

        return array_values($query->getResult());
    }

    private function lockTargetCoupon(string $uuid, User $user): UserCoupon
    {
        $userCoupon = $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => strtolower($uuid)]);
        if (!$userCoupon instanceof UserCoupon) {
            throw new CouponException('coupon_not_found');
        }
        $userCoupon = $this->refreshUserCoupon($userCoupon->getUuid());
        if (!$userCoupon instanceof UserCoupon) {
            throw new CouponException('coupon_not_found');
        }
        if ($userCoupon->getUser()->getId() !== $user->getId()) {
            throw new CouponException('coupon_not_owned');
        }
        if ($userCoupon->getStatus() === UserCoupon::STATUS_LOCKED) {
            throw new HttpException(409, 'coupon_locked_by_order');
        }
        if ($userCoupon->getStatus() === UserCoupon::STATUS_REDEEMED) {
            throw new CouponException('coupon_already_redeemed');
        }
        if ($userCoupon->getStatus() !== UserCoupon::STATUS_AVAILABLE) {
            throw new CouponException('coupon_not_available');
        }

        return $userCoupon;
    }

    private function refreshUserCoupon(string $uuid): ?UserCoupon
    {
        $userCoupon = $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => strtolower($uuid)]);
        if (!$userCoupon instanceof UserCoupon) {
            return null;
        }
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform
            && $this->em->getConnection()->isTransactionActive()) {
            $this->em->refresh($userCoupon, LockMode::PESSIMISTIC_WRITE);
        }

        return $userCoupon;
    }

    /** @return list<Invoice> */
    private function lockedInvoices(Order $order): array
    {
        $query = $this->em->createQueryBuilder()
            ->select('invoice')
            ->from(Invoice::class, 'invoice')
            ->where('invoice.sourceType = :type')
            ->andWhere('invoice.sourceId = :source')
            ->setParameter('type', 'trade_order')
            ->setParameter('source', $order->getUuid())
            ->orderBy('invoice.id', 'ASC')
            ->getQuery()
            ->setHint(Query::HINT_REFRESH, true);
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform) {
            $query->setLockMode(LockMode::PESSIMISTIC_WRITE);
        }

        return array_values($query->getResult());
    }

    /** @param list<Invoice> $invoices */
    private function assertInvoicesSafe(Order $order, array $invoices): void
    {
        $linkedUuid = $order->getInvoiceId();
        $linkedFound = $linkedUuid === null;
        foreach ($invoices as $invoice) {
            if ($invoice->getUuid() === $linkedUuid) {
                $linkedFound = true;
            }
            $status = $invoice->getStatus();
            if ($status === Invoice::STATUS_PAYING) {
                throw new HttpException(409, 'order_payment_in_progress');
            }
            if (in_array($status, [Invoice::STATUS_PAID, Invoice::STATUS_PARTIAL_REFUNDED, Invoice::STATUS_REFUNDED], true)) {
                throw new HttpException(409, 'payment_already_settled');
            }
            if (!in_array($status, [Invoice::STATUS_PENDING, Invoice::STATUS_FAILED, Invoice::STATUS_CANCELLED], true)) {
                throw new HttpException(409, 'order_payment_in_progress');
            }
            $extraData = $invoice->getExtraData() ?? [];
            if ($invoice->getPaidAt() !== null || $invoice->getRefundedAt() !== null
                || $invoice->getRefundedAmount() !== 0 || $invoice->getTransactionId() !== null
                || isset($extraData['payment_close_collection'])
                || array_key_exists(Invoice::EXTRA_PAID_FOLLOWUP, $extraData)) {
                throw new HttpException(409, 'payment_already_settled');
            }
            if ($status === Invoice::STATUS_PENDING && is_string($invoice->getPayment()) && $invoice->getPayment() !== '') {
                throw new HttpException(409, 'order_payment_in_progress');
            }
            foreach ($this->repricingGuards as $guard) {
                if ($guard instanceof InvoiceRepricingGuardInterface && $guard->blocksRepricing($invoice)) {
                    throw new HttpException(409, 'order_payment_in_progress');
                }
            }
        }
        if (!$linkedFound) {
            throw new HttpException(409, 'order_payment_conflict');
        }
    }

    private function activeStoreCode(Order $order): string
    {
        $lifecycle = $this->em->getRepository(OrderStoreLifecycle::class)->findOneBy(['tradeOrderUuid' => $order->getUuid()]);
        $store = $lifecycle instanceof OrderStoreLifecycle
            ? $this->em->getRepository(Store::class)->findOneBy(['uuid' => $lifecycle->getStoreUuid()])
            : null;
        if (!$store instanceof Store || !$store->isActive()) {
            throw new HttpException(404, 'order_not_found');
        }

        return $store->getCode();
    }

    /** @param list<OrderItem> $items
     * @param list<array<string, mixed>> $pricedItems
     */
    private function assertPricedItemsMatch(array $items, array $pricedItems): void
    {
        if (count($items) !== count($pricedItems)) {
            throw new HttpException(409, 'order_item_unavailable');
        }
        foreach ($items as $index => $item) {
            $priced = $pricedItems[$index] ?? null;
            if (!is_array($priced)
                || !is_int($priced['unitPrice'] ?? null) || $priced['unitPrice'] < 0
                || !is_int($priced['price'] ?? null) || $priced['price'] < 0
                || strtolower((string) ($priced['specificationUuid'] ?? '')) !== strtolower((string) $item->getSpecificationUuid())) {
                throw new HttpException(409, 'order_item_unavailable');
            }
        }
    }

    /** @param list<Invoice> $invoices */
    private function cancelAndUnlinkInvoices(Order $order, array $invoices): void
    {
        foreach ($invoices as $invoice) {
            if (in_array($invoice->getStatus(), [Invoice::STATUS_PENDING, Invoice::STATUS_FAILED], true)) {
                $this->invoices->cancel($invoice, 'Order coupon repricing.');
            }
        }
        $order->setInvoiceId(null)
            ->setInvoiceNo(null)
            ->setPaymentStatus(null)
            ->setPaymentMethod(null);
    }

    /**
     * @param list<OrderItem> $items
     * @param list<array<string, mixed>> $pricedItems
     * @param array<string, mixed> $pricingMeta
     * @param array<string, mixed>|null $couponSnapshot
     */
    private function applyPricingResult(Order $order, array $items, int $totalAmount, array $pricedItems, array $pricingMeta, ?array $couponSnapshot): void
    {
        foreach ($items as $index => $item) {
            $priced = $pricedItems[$index];
            $item->setUnitPrice((int) $priced['unitPrice']);
            $item->setPrice((int) $priced['price']);
        }
        $metadata = $order->getMetadata() ?? [];
        $metadata = OrderPromotionSnapshot::replace($metadata, OrderPromotionSnapshot::fromPricingMeta($pricingMeta));
        $metadata = CouponOrderSnapshot::replace($metadata, $couponSnapshot);
        $order->setTotalAmount($totalAmount);
        $order->setMetadata($metadata);
    }
}
