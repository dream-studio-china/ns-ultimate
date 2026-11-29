<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\Service;

use App\Payment\DTO\PaymentNotifyResult;
use App\Payment\Entity\Invoice;
use App\Store\Entity\Store;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderStoreLifecycle;
use Doctrine\DBAL\LockMode;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query;
use NsUltimate\Business\Payment\DTO\PaymentCloseBudget;
use NsUltimate\Business\Payment\Service\InvoicePaymentCloseService;
use NsUltimate\Business\Store\Entity\StaffOperation;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** Store-scoped payment closure; never cancels the Trade order itself. */
final class OrderPaymentCloseService
{
    private const MAX_LIVE_INVOICES = 10;

    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly InvoicePaymentCloseService $payments,
        private readonly StaffCommandService $commands,
    ) {}

    /** @param array{commandUuid: string, invoiceUuid: string, reason: string} $data
     * @return array<string, mixed> */
    public function close(Store $store, string $orderUuid, string $actorUuid, array $data): array
    {
        $this->assertIndependentTransaction();
        $action = 'order.payment_close.'.$orderUuid;
        return $this->commands->run($store, $actorUuid, $action, $data, function () use ($store, $orderUuid, $action, $data): array {
            $budget = new PaymentCloseBudget();
            $order = $this->lockOrder($store, $orderUuid);
            if ($order->getStatus() !== Order::STATUS_CONFIRMED) throw new HttpException(409, 'order_not_payable');
            if ($order->getInvoiceId() !== $data['invoiceUuid']) throw new HttpException(409, 'order_invoice_changed');
            if ($order->getPaidAt() !== null || $order->getRefundedAt() !== null) throw new HttpException(409, 'payment_already_settled');

            $rows = $this->lockInvoices($orderUuid);
            $current = $rows[$data['invoiceUuid']] ?? null;
            if (!$current instanceof Invoice || $current->getAmount() !== $order->getTotalAmount()
                || $current->getCurrency() !== $order->getCurrency()) throw new HttpException(409, 'order_invoice_mismatch');

            // A historical cancelled Invoice with an order-release receipt cannot be restarted.
            // A standalone Invoice receipt is audit only: payment might have been started again.
            $released = count($rows) > 1 ? $this->releasedInvoices($store, $action) : [];
            unset($rows[$current->getUuid()]);
            $rows[$current->getUuid()] = $current; // Close the current reference last.
            $live = [];
            foreach ($rows as $uuid => $invoice) {
                $this->payments->assertUnsettled($invoice);
                if ($invoice !== $current && $invoice->getStatus() === Invoice::STATUS_CANCELLED && isset($released[$uuid])) continue;
                // Historical invoices are not locally cancelled here. A pending
                // one would still be able to start a new payment after release.
                if ($invoice !== $current && $invoice->getStatus() === Invoice::STATUS_PENDING) throw new HttpException(409, 'historical_invoice_restartable');
                $this->payments->assertSupported($invoice);
                $live[] = $invoice;
            }
            if (count($live) > self::MAX_LIVE_INVOICES) throw new HttpException(409, 'payment_close_too_many_invoices');

            $before = $this->snapshot($current, $data['reason']);
            $before['relatedInvoiceUuids'] = array_keys($rows);
            $pending = [];
            foreach ($live as $invoice) {
                $result = $this->payments->inspect($invoice, $budget);
                if ($result->payment !== null) return $this->collection($before, $order, $invoice, $result->payment);
                if ($result->closed) continue;
                if (!$result->closeable) throw new HttpException(409, 'payment_close_unconfirmed');
                $pending[] = $invoice;
            }
            foreach ($pending as $invoice) {
                $result = $this->payments->close($invoice, $budget);
                if ($result->payment !== null) return $this->collection($before, $order, $invoice, $result->payment);
                if (!$result->closed) throw new HttpException(409, 'payment_close_unconfirmed');
            }

            $budget->remainingSeconds();
            foreach ($live as $invoice) {
                if ($invoice !== $current) $this->payments->releaseHistoricalAdjustments($invoice, $data['reason']);
            }
            $this->payments->cancelCurrent($current, $data['reason']);
            $order->setInvoiceId(null)->setInvoiceNo(null)->setPaymentStatus(null)->setPaymentMethod(null);
            return ['before' => $before, 'result' => $this->result($current, 'closed', true)];
        });
    }

    /** Independently close the original channel attempts of one Trade Order Invoice without releasing the order.
     *
     * @param array{commandUuid: string, invoiceUuid: string, reason: string} $data
     * @return array<string, mixed>
     */
    public function closeInvoice(Store $store, string $orderUuid, string $actorUuid, array $data): array
    {
        $this->assertIndependentTransaction();
        return $this->commands->run($store, $actorUuid, 'invoice.payment_close.'.$data['invoiceUuid'], $data, function () use ($store, $orderUuid, $data): array {
            $budget = new PaymentCloseBudget();
            $order = $this->lockOrder($store, $orderUuid);
            $invoice = $this->lockInvoices($orderUuid, $data['invoiceUuid'])[$data['invoiceUuid']] ?? null;
            if (!$invoice instanceof Invoice) throw new HttpException(404, 'invoice_not_found');

            $before = $this->snapshot($invoice, $data['reason']);
            $result = $this->payments->close($invoice, $budget);
            if ($result->payment !== null) return $this->collection($before, $order, $invoice, $result->payment);
            $budget->remainingSeconds();
            if (!$result->closed) throw new HttpException(409, 'payment_close_unconfirmed');

            return ['before' => $before, 'result' => $this->result($invoice, 'closed', false)];
        });
    }

    private function assertIndependentTransaction(): void
    {
        if ($this->em->getConnection()->isTransactionActive()) throw new \LogicException('Payment closure requires an independent transaction.');
    }

    private function lockOrder(Store $store, string $orderUuid): Order
    {
        $order = $this->em->getRepository(Order::class)->findByUuidForUpdate($orderUuid);
        $scope = $this->em->getRepository(OrderStoreLifecycle::class)->findOneBy(['tradeOrderUuid' => $orderUuid, 'storeUuid' => $store->getUuid()]);
        if (!$order instanceof Order || !$scope instanceof OrderStoreLifecycle) throw new HttpException(404, 'order_not_found');
        $this->em->refresh($order, LockMode::PESSIMISTIC_WRITE);
        return $order;
    }

    /** @return array<string, Invoice> */
    private function lockInvoices(string $orderUuid, ?string $invoiceUuid = null): array
    {
        $query = $this->em->createQueryBuilder()->select('i')->from(Invoice::class, 'i', 'i.uuid')
            ->where('i.sourceType = :type AND i.sourceId = :source')->setParameter('type', 'trade_order')->setParameter('source', $orderUuid)
            ->orderBy('i.id', 'ASC');
        if ($invoiceUuid !== null) $query->andWhere('i.uuid = :invoice')->setParameter('invoice', $invoiceUuid);
        return $query->getQuery()->setLockMode(LockMode::PESSIMISTIC_WRITE)->setHint(Query::HINT_REFRESH, true)->getResult();
    }

    /** @return array<string, true> */
    private function releasedInvoices(Store $store, string $action): array
    {
        $released = [];
        foreach ($this->em->getRepository(StaffOperation::class)->findBy(['storeUuid' => $store->getUuid(), 'action' => $action]) as $receipt) {
            $result = $receipt->getResult();
            if (($result['released'] ?? null) === true && ($result['status'] ?? null) === 'closed' && is_string($result['invoiceUuid'] ?? null)) {
                $released[$result['invoiceUuid']] = true;
            }
        }
        return $released;
    }

    /** @return array<string, mixed> */
    private function snapshot(Invoice $invoice, string $reason): array
    {
        return ['tradeOrderUuid' => $invoice->getSourceId(), 'invoiceUuid' => $invoice->getUuid(), 'invoiceStatus' => $invoice->getStatus(), 'reason' => $reason];
    }

    /** @return array<string, mixed> */
    private function result(Invoice $invoice, string $status, bool $released): array
    {
        return ['status' => $status, 'tradeOrderUuid' => $invoice->getSourceId(), 'invoiceUuid' => $invoice->getUuid(), 'invoiceStatus' => $invoice->getStatus(), 'released' => $released];
    }

    /** @param array<string, mixed> $before
     * @return array{before: array<string, mixed>, result: array<string, mixed>} */
    private function collection(array $before, Order $order, Invoice $invoice, PaymentNotifyResult $payment): array
    {
        $apply = $order->getInvoiceId() === $invoice->getUuid() && $order->getStatus() === Order::STATUS_CONFIRMED
            && $order->getPaidAt() === null && $order->getRefundedAt() === null
            && $order->getTotalAmount() === $invoice->getAmount() && $order->getCurrency() === $invoice->getCurrency();
        $requiresReview = $this->payments->recordCollection($invoice, $payment, $apply);
        return ['before' => $before, 'result' => $this->result($invoice, 'paid', false) + ['requiresReview' => $requiresReview]];
    }
}
