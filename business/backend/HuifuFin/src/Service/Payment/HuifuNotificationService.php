<?php

declare(strict_types=1);

namespace NsUltimate\Business\HuifuFin\Service\Payment;

use App\Payment\DTO\PaymentNotifyResult;
use App\Payment\Entity\Invoice;
use App\Payment\Exception\PaymentVerificationException;
use App\Payment\Service\InvoiceServiceInterface;
use App\Trade\Entity\Order;
use Doctrine\DBAL\LockMode;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\HuifuFin\Client\HuifuResponseParser;
use NsUltimate\Business\HuifuFin\Client\HuifuSigner;
use NsUltimate\Business\HuifuFin\Entity\HuifuPaymentAttempt;
use NsUltimate\Business\HuifuFin\Entity\HuifuWebhookEvent;
use NsUltimate\Business\HuifuFin\Service\Configuration\HuifuProfileResolver;
use NsUltimate\Business\Payment\Service\InvoicePaymentCloseService;
use Symfony\Component\HttpFoundation\Request;

final class HuifuNotificationService
{
    public function __construct(
        private readonly EntityManagerInterface $entityManager,
        private readonly HuifuProfileResolver $profiles,
        private readonly HuifuSigner $signer,
        private readonly HuifuResponseParser $responses,
        private readonly InvoiceServiceInterface $invoices,
        private readonly InvoicePaymentCloseService $closures,
    ) {
    }

    public function handle(Request $request, string $attemptUuid): string
    {
        $attempt = $this->entityManager->getRepository(HuifuPaymentAttempt::class)->findOneBy(['uuid' => $attemptUuid]);
        if (!$attempt instanceof HuifuPaymentAttempt) {
            throw new PaymentVerificationException('The Huifu payment attempt was not found.');
        }
        $content = $this->content($request);
        $outerCode = $content['resp_code'] ?? null;
        if (is_scalar($outerCode) && (string) $outerCode !== '00000000') {
            throw new PaymentVerificationException('Huifu notification response code is not successful.');
        }
        $respData = $content['resp_data'] ?? null;
        if (is_array($respData)) {
            $data = $respData;
            $signedData = json_encode($respData, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        } elseif (is_string($respData)) {
            $decoded = json_decode($respData, true);
            $data = is_array($decoded) ? $decoded : [];
            $signedData = $respData;
        } else {
            throw new PaymentVerificationException('Huifu notification is missing resp_data.');
        }
        $signature = $content['sign'] ?? null;
        if (!is_string($signature) || $signature === '') {
            throw new PaymentVerificationException('Huifu notification is not signed.');
        }
        $credentials = $this->profiles->resolveForAttempt($attempt)['credentials'];
        if (!$this->verifySignature($signedData, $signature, $credentials)) {
            throw new PaymentVerificationException('Huifu notification signature verification failed.');
        }
        if (($data['req_seq_id'] ?? null) !== $attempt->getReqSeqId()) {
            throw new PaymentVerificationException('Huifu notification request sequence does not match the payment attempt.');
        }
        if (isset($data['resp_code']) && !in_array((string) $data['resp_code'], ['00000000', '00000100'], true)) {
            throw new PaymentVerificationException('Huifu notification transaction response code is not successful.');
        }
        if (isset($data['huifu_id']) && (string) $data['huifu_id'] !== $attempt->getHuifuId()) {
            throw new PaymentVerificationException('Huifu notification merchant does not match the payment attempt.');
        }
        $amount = $this->amountToCents((string) ($data['trans_amt'] ?? ''));
        $currency = strtoupper((string) ($data['currency'] ?? $attempt->getCurrency()));
        if ($amount <= 0) {
            throw new PaymentVerificationException('Huifu notification has an invalid amount.');
        }
        if ($amount > ($attempt->getInvoice()?->getAmount() ?? 0)) {
            throw new PaymentVerificationException('Huifu notification amount exceeds the invoice amount.');
        }
        $eventKey = sprintf(
            'payment:%s:%s:%s:%s',
            $attempt->getUuid(),
            (string) ($data['req_seq_id'] ?? ''),
            (string) ($data['trans_stat'] ?? ''),
            (string) ($data['out_trans_id'] ?? ''),
        );
        $event = $this->entityManager->getRepository(HuifuWebhookEvent::class)->findOneBy(['eventKey' => $eventKey]);
        if ($event instanceof HuifuWebhookEvent && $event->isProcessed()) {
            return 'RECV_ORD_ID_'.(string) ($data['req_seq_id'] ?? '');
        }
        if (!$event instanceof HuifuWebhookEvent) {
            $event = new HuifuWebhookEvent(
                eventKey: $eventKey,
                type: 'payment',
                attempt: $attempt,
                bodyHash: hash('sha256', $request->getContent()),
                payload: $this->snapshot($data),
            );
            $this->entityManager->persist($event);
            try {
                $this->entityManager->flush();
            } catch (\Doctrine\DBAL\Exception\UniqueConstraintViolationException) {
                // Another delivery inserted the same event first. Never
                // acknowledge an event that may still be unprocessed; the
                // provider retry will re-check its terminal state.
                throw new \RuntimeException('A concurrent Huifu notification is still being processed.');
            }
        }

        $transStatus = $this->responses->transStatus($data);
        $connection = $this->entityManager->getConnection();
        $connection->beginTransaction();
        try {
            // Match Trade closure's order → Invoice → attempt lock ordering.
            $invoice = $attempt->getInvoice();
            if ($invoice instanceof Invoice && $invoice->getSourceType() === 'trade_order') {
                $this->entityManager->getRepository(Order::class)->findByUuidForUpdate($invoice->getSourceId());
                $this->entityManager->refresh($invoice, LockMode::PESSIMISTIC_WRITE);
            }
            /** @var HuifuPaymentAttempt|null $attempt */
            $attempt = $this->entityManager->find(
                HuifuPaymentAttempt::class,
                $attempt->getId(),
                LockMode::PESSIMISTIC_WRITE,
            );
            if (!$attempt instanceof HuifuPaymentAttempt) {
                throw new PaymentVerificationException('The Huifu payment attempt was not found.');
            }
            if ($attempt->getStatus() === HuifuPaymentAttempt::STATUS_CLOSED && $attempt->getProviderTransStatus() === 'F') {
                if ($transStatus === 'S') {
                    $invoice = $attempt->getInvoice();
                    if (!$invoice instanceof Invoice || $amount !== $attempt->getAmount() || $currency !== $attempt->getCurrency()) {
                        throw new PaymentVerificationException('Huifu notification does not match the closed payment attempt.');
                    }
                    $payment = new PaymentNotifyResult(
                        payment: HuifuPaymentGateway::PAYMENT,
                        outTradeNo: $invoice->getOutTradeNo(),
                        status: Invoice::STATUS_PAID,
                        amount: $amount,
                        currency: $currency,
                        transactionId: isset($data['out_trans_id']) ? (string) ($data['out_trans_id']) : null,
                    );
                    $this->closures->recordCollection($invoice, $payment, false);
                    $attempt->markSucceeded($payment->transactionId);
                    $event->markProcessed();
                } else {
                    $event->markIgnored('Notification ignored for a channel-confirmed closed payment.');
                }
                $this->entityManager->flush();
                $connection->commit();

                return 'RECV_ORD_ID_'.(string) ($data['req_seq_id'] ?? '');
            }
            if ($attempt->getStatus() === HuifuPaymentAttempt::STATUS_SUCCEEDED) {
                if ($transStatus === 'S') {
                    $event->markProcessed();
                } else {
                    $event->markIgnored('A later Huifu notification conflicts with the confirmed payment and was ignored.');
                }
                $this->entityManager->flush();
                $connection->commit();

                return 'RECV_ORD_ID_'.(string) ($data['req_seq_id'] ?? '');
            }
            $attempt->setProviderResponse((string) ($data['resp_code'] ?? ''), (string) ($data['resp_desc'] ?? ''));
            $attempt->setProviderTransStatus($transStatus);
            if (isset($data['hf_seq_id']) && is_scalar($data['hf_seq_id'])) {
                $attempt->setHfSeqId((string) $data['hf_seq_id']);
            }
            if ($transStatus === 'S') {
                $result = new PaymentNotifyResult(
                    payment: HuifuPaymentGateway::PAYMENT,
                    outTradeNo: $attempt->getInvoice()?->getOutTradeNo() ?? '',
                    status: Invoice::STATUS_PAID,
                    amount: $amount,
                    currency: $currency,
                    transactionId: isset($data['out_trans_id']) ? (string) $data['out_trans_id'] : null,
                    paidAt: $this->date($data['end_time'] ?? null),
                    rawData: $this->snapshot($data),
                    responseBody: 'RECV_ORD_ID_'.(string) ($data['req_seq_id'] ?? ''),
                );
                $this->invoices->handleNotifyResult($result);
                $attempt->markSucceeded($result->transactionId, $result->paidAt);
            } elseif ($transStatus === 'F') {
                $result = new PaymentNotifyResult(
                    payment: HuifuPaymentGateway::PAYMENT,
                    outTradeNo: $attempt->getInvoice()?->getOutTradeNo() ?? '',
                    status: Invoice::STATUS_FAILED,
                    amount: $amount,
                    currency: $currency,
                    rawData: $this->snapshot($data),
                    responseBody: 'RECV_ORD_ID_'.(string) ($data['req_seq_id'] ?? ''),
                );
                $this->invoices->handleNotifyResult($result);
                $attempt->markFailed((string) ($data['resp_desc'] ?? 'Huifu payment failed.'));
            } else {
                $attempt->markPending();
            }
            $event->markProcessed();
            $this->entityManager->flush();
            $connection->commit();
        } catch (\Throwable $exception) {
            if ($connection->isTransactionActive()) {
                $connection->rollBack();
            }
            $attemptId = $attempt instanceof HuifuPaymentAttempt ? $attempt->getId() : null;
            if ($this->entityManager->isOpen()) {
                $this->entityManager->clear();
            }
            $this->recordEventError($eventKey, $attemptId, $request->getContent(), $this->snapshot($data), $exception->getMessage());
            throw $exception;
        }

        return 'RECV_ORD_ID_'.(string) ($data['req_seq_id'] ?? '');
    }

    /**
     * Online payment notifications are signed by the Huifu platform key. The
     * separate async key belongs to POS notifications, so it is only a fallback
     * for deployments that previously stored it for both kinds of callback.
     *
     * @param array<string, string> $credentials
     */
    private function verifySignature(string $data, string $signature, array $credentials): bool
    {
        foreach (['huifu_public_key', 'async_public_key'] as $name) {
            $publicKey = $credentials[$name] ?? '';
            if ($publicKey !== '' && $this->signer->verify($data, $signature, $publicKey)) {
                return true;
            }
        }

        return false;
    }

    /** @param array<string, mixed> $payload */
    private function recordEventError(
        string $eventKey,
        ?int $attemptId,
        string $body,
        array $payload,
        string $error,
    ): void {
        $connection = $this->entityManager->getConnection();
        try {
            $connection->beginTransaction();
            $event = $this->entityManager->getRepository(HuifuWebhookEvent::class)->findOneBy(['eventKey' => $eventKey]);
            if (!$event instanceof HuifuWebhookEvent) {
                $attempt = $attemptId !== null
                    ? $this->entityManager->find(HuifuPaymentAttempt::class, $attemptId)
                    : null;
                $event = new HuifuWebhookEvent(
                    eventKey: $eventKey,
                    type: 'payment',
                    attempt: $attempt instanceof HuifuPaymentAttempt ? $attempt : null,
                    bodyHash: hash('sha256', $body),
                    payload: $payload,
                );
                $this->entityManager->persist($event);
            }
            $event->markError($error);
            $this->entityManager->flush();
            $connection->commit();
        } catch (\Throwable) {
            if ($connection->isTransactionActive()) {
                $connection->rollBack();
            }
        }
    }

    /** @return array<string, mixed> */
    private function content(Request $request): array
    {
        $content = $request->request->all();
        if ($content !== []) {
            return $content;
        }

        $raw = $request->getContent();
        if ($request->getContentTypeFormat() === 'json') {
            $decoded = json_decode($raw, true);

            return is_array($decoded) ? $decoded : [];
        }

        parse_str($raw, $parsed);
        $content = [];
        foreach ($parsed as $key => $value) {
            $content[(string) $key] = $value;
        }

        return $content;
    }

    private function amountToCents(string $amount): int
    {
        if (!preg_match('/^(\d+)(?:\.(\d{1,2}))?$/', trim($amount), $matches)) {
            return 0;
        }
        $fraction = str_pad($matches[2] ?? '0', 2, '0');

        return ((int) $matches[1]) * 100 + (int) $fraction;
    }

    private function date(mixed $value): \DateTimeImmutable
    {
        if (is_string($value) && preg_match('/^\d{14}$/', $value)) {
            $date = \DateTimeImmutable::createFromFormat('YmdHis', $value);
            if ($date instanceof \DateTimeImmutable) {
                return $date;
            }
        }
        if (is_string($value) && $value !== '') {
            try {
                return new \DateTimeImmutable($value);
            } catch (\Throwable) {
            }
        }

        return new \DateTimeImmutable();
    }

    /** @param array<string, mixed> $data
     *  @return array<string, mixed> */
    private function snapshot(array $data): array
    {
        $keys = ['resp_code', 'resp_desc', 'req_seq_id', 'req_date', 'huifu_id', 'trans_amt', 'trans_stat', 'out_trans_id', 'hf_seq_id', 'end_time'];
        $snapshot = [];
        foreach ($keys as $key) {
            if (array_key_exists($key, $data)) {
                $snapshot[$key] = $data[$key];
            }
        }

        return $snapshot;
    }
}
