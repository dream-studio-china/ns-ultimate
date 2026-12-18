<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Adapter;

use App\Payment\DTO\PaymentRefundResult;
use App\Payment\DTO\PaymentResult;
use App\Trade\DTO\StoreContext;
use App\Trade\Entity\Order;
use App\Trade\Service\OrderService;
use App\Trade\Service\OrderServiceInterface;
use App\Trade\Service\Pricing\PriceCalculationResult;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Service\CouponLifecycleService;
use NsUltimate\Business\Coupon\Service\CouponOrderSnapshot;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

#[AsDecorator(decorates: OrderService::class, priority: 10)]
final class CouponOrderService implements OrderServiceInterface
{
    public function __construct(
        #[AutowireDecorated] private readonly OrderServiceInterface $inner,
        private readonly EntityManagerInterface $em,
        private readonly CouponLifecycleService $lifecycle,
    ) {}

    public function calculatePrices(array $items, string $currency = 'CNY', ?string $storeCode = null, array $meta = []): PriceCalculationResult
    {
        return $this->inner->calculatePrices($items, $currency, $storeCode, $meta);
    }

    public function createOrder(array $calculatedItems, mixed $user, int $totalAmount, string $currency = 'CNY', ?string $notes = null, ?array $metadata = null, ?StoreContext $storeContext = null): Order
    {
        $snapshot = CouponOrderSnapshot::fromStored($metadata);
        if ($snapshot === null) {
            return $this->inner->createOrder($calculatedItems, $user, $totalAmount, $currency, $notes, $metadata, $storeContext);
        }
        $connection = $this->em->getConnection();
        $ownsTransaction = !$connection->isTransactionActive();
        if ($ownsTransaction) {
            $connection->beginTransaction();
        }
        try {
            $order = $this->inner->createOrder($calculatedItems, $user, $totalAmount, $currency, $notes, $metadata, $storeContext);
            try {
                $this->lifecycle->lockForOrder($order, $snapshot);
            } catch (\LogicException $error) {
                throw new CouponException($error->getMessage());
            }
            $this->em->flush();
            if ($ownsTransaction) {
                $connection->commit();
            }
            return $order;
        } catch (\Throwable $error) {
            if ($ownsTransaction && $connection->isTransactionActive()) {
                $connection->rollBack();
            }
            throw $error;
        }
    }

    public function refund(Order $order, int $systemWalletId, string $reason, ?string $referenceId = null): void { $this->inner->refund($order, $systemWalletId, $reason, $referenceId); }
    public function fulfill(Order $order, array $data): void { $this->inner->fulfill($order, $data); }
    public function createPayment(Order $order, string $payment = 'mock', array $options = []): PaymentResult { return $this->inner->createPayment($order, $payment, $options); }
    public function refundPayment(Order $order, string $reason, array $options = []): PaymentRefundResult { return $this->inner->refundPayment($order, $reason, $options); }
    public function cancel(Order $order): void { $this->inner->cancel($order); }
    public function wrapInTransaction(callable $fn): mixed { return $this->inner->wrapInTransaction($fn); }
    public function get($object, bool $directly = false) { return $this->inner->get($object, $directly); }
    public function list($object = null, $order = null, bool $disableRequest = true) { return $this->inner->list($object, $order, $disableRequest); }
    public function new() { return $this->inner->new(); }
    public function update($object, ?array $data = null, bool $noFlush = false) { return $this->inner->update($object, $data, $noFlush); }
    public function remove($object): bool { return $this->inner->remove($object); }
}
