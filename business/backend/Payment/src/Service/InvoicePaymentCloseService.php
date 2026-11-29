<?php

declare(strict_types=1);

namespace NsUltimate\Business\Payment\Service;

use App\Payment\DTO\PaymentNotifyResult;
use App\Payment\Entity\Invoice;
use App\Payment\Service\Adjustment\PaymentAdjustmentRegistry;
use App\Payment\Service\InvoiceServiceInterface;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Payment\DTO\PaymentCloseBudget;
use NsUltimate\Business\Payment\DTO\PaymentCloseResult;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** Invoice-level closure. The caller owns scope, source locks, transaction and audit. */
final class InvoicePaymentCloseService
{
    private const COLLECTION = 'payment_close_collection';

    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly InvoiceServiceInterface $invoices,
        private readonly PaymentAdjustmentRegistry $adjustments,
        private readonly PaymentCloseGatewayRegistry $gateways,
        private readonly LoggerInterface $logger,
    ) {}

    public function assertUnsettled(Invoice $invoice): void
    {
        if (!in_array($invoice->getStatus(), [Invoice::STATUS_PENDING, Invoice::STATUS_PAYING, Invoice::STATUS_FAILED, Invoice::STATUS_CANCELLED], true)
            || $invoice->getPaidAt() !== null || $invoice->getRefundedAt() !== null || $invoice->getRefundedAmount() !== 0 || $invoice->getTransactionId() !== null
            || isset($invoice->getExtraData()[self::COLLECTION]) || isset($invoice->getExtraData()[Invoice::EXTRA_PAID_FOLLOWUP])) {
            throw new HttpException(409, 'payment_already_settled');
        }
    }

    public function assertSupported(Invoice $invoice): void
    {
        $this->gateways->get($invoice->getPayment() ?? '');
    }

    public function inspect(Invoice $invoice, PaymentCloseBudget $budget): PaymentCloseResult
    {
        $this->assertLockedTransaction();
        $this->assertUnsettled($invoice);
        $budget->remainingSeconds();
        $result = $this->gateways->get($invoice->getPayment() ?? '')->inspect($invoice, $budget);
        if ($result->payment === null) $budget->remainingSeconds();
        return $result;
    }

    public function close(Invoice $invoice, PaymentCloseBudget $budget): PaymentCloseResult
    {
        $this->assertLockedTransaction();
        $this->assertUnsettled($invoice);
        $budget->remainingSeconds();
        $result = $this->gateways->get($invoice->getPayment() ?? '')->close($invoice, $budget);
        if ($result->payment === null) $budget->remainingSeconds();
        return $result;
    }

    /** Returns whether a confirmed collection needs manual review rather than automatic posting. */
    public function recordCollection(Invoice $invoice, PaymentNotifyResult $payment, bool $applyToSource): bool
    {
        $this->assertLockedTransaction();
        if ($payment->status !== Invoice::STATUS_PAID || $payment->payment !== $invoice->getPayment()
            || $payment->outTradeNo !== $invoice->getOutTradeNo() || $payment->amount <= 0 || $payment->amount > $invoice->getAmount()
            || $payment->currency !== $invoice->getCurrency()) {
            throw new HttpException(409, 'payment_confirmation_mismatch');
        }
        if ($applyToSource && in_array($invoice->getStatus(), [Invoice::STATUS_PENDING, Invoice::STATUS_PAYING], true)
            && $payment->amount === $invoice->getAmount() - $this->adjustments->sumAppliedAmount($invoice)) {
            $this->invoices->handleNotifyResult($payment);
            return false;
        }
        $invoice->appendExtraData(self::COLLECTION, ['transactionId' => $payment->transactionId, 'amount' => $payment->amount, 'currency' => $payment->currency]);
        $this->logger->critical('Invoice closure found a collection requiring review.', ['sourceId' => $invoice->getSourceId(), 'invoiceUuid' => $invoice->getUuid()]);
        return true;
    }

    /** Only an orchestrator that has locked and verified the current source reference should call this. */
    public function cancelCurrent(Invoice $invoice, string $reason): void
    {
        $this->assertLockedTransaction();
        if ($invoice->getStatus() !== Invoice::STATUS_CANCELLED) $this->invoices->cancel($invoice, $reason);
    }

    /** Release local reservations after verified closure without emitting a historical cancellation event. */
    public function releaseHistoricalAdjustments(Invoice $invoice, string $reason): void
    {
        $this->assertLockedTransaction();
        $this->adjustments->releaseApplied($invoice, $reason);
    }

    private function assertLockedTransaction(): void
    {
        if (!$this->em->getConnection()->isTransactionActive()) {
            throw new \LogicException('Invoice payment closure requires the caller transaction.');
        }
    }
}
