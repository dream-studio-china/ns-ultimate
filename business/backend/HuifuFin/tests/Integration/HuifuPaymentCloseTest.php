<?php

declare(strict_types=1);

namespace NsUltimate\Business\HuifuFin\Tests\Integration;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use App\Payment\Entity\Invoice;
use App\Store\Entity\Store;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderStoreLifecycle;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\HuifuFin\Client\HuifuClientInterface;
use NsUltimate\Business\HuifuFin\Client\HuifuEndpoints;
use NsUltimate\Business\HuifuFin\Entity\HuifuMerchant;
use NsUltimate\Business\HuifuFin\Entity\HuifuPaymentAttempt;
use NsUltimate\Business\HuifuFin\Entity\HuifuProviderProfile;
use NsUltimate\Business\HuifuFin\Service\Configuration\HuifuSecretCipher;
use NsUltimate\Business\HuifuFin\Service\Payment\HuifuNotificationService;
use NsUltimate\Business\HuifuFin\Service\Payment\HuifuPaymentCloseGateway;
use NsUltimate\Business\HuifuFin\Service\Payment\HuifuReconciliationService;
use NsUltimate\Business\HuifuFin\Tests\Support\FakeHuifuClient;
use NsUltimate\Business\Payment\DTO\PaymentCloseBudget;
use NsUltimate\Business\Store\Service\OrderPaymentCloseService;
use NsUltimate\Integration\Backend\Kernel;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\HttpException;

require_once __DIR__.'/../Support/FakeHuifuClient.php';

final class HuifuPaymentCloseTest extends KernelTestCase
{
    private EntityManagerInterface $em;
    private Store $store;
    private User $user;
    private Order $order;
    private Invoice $invoice;
    private HuifuPaymentAttempt $attempt;
    private FakeHuifuClient $client;
    private string $privateKey;

    protected static function getKernelClass(): string { return Kernel::class; }

    protected function setUp(): void
    {
        self::bootKernel();
        $this->em = self::getContainer()->get(EntityManagerInterface::class);
        $tool = new SchemaTool($this->em);
        $metadata = $this->em->getMetadataFactory()->getAllMetadata();
        $tool->dropSchema($metadata); $tool->createSchema($metadata);
        $key = openssl_pkey_new(['private_key_bits' => 2048]);
        self::assertNotFalse($key);
        openssl_pkey_export($key, $privateKey);
        $this->privateKey = $privateKey;
        $details = openssl_pkey_get_details($key);
        self::assertNotFalse($details);
        $provider = new HuifuProviderProfile('Close provider', 'production', 'test-system', 'test-product');
        $provider->setCredentials(['merchant_private_key' => $privateKey, 'huifu_public_key' => $details['key']], self::getContainer()->get(HuifuSecretCipher::class));
        $merchant = new HuifuMerchant('Close merchant', 'test-merchant', $provider, ['native']);
        $this->user = (new User())->setUsername('close-payer')->setEmail('close-payer@example.test');
        $this->store = new Store('huifu-close-store', 'Huifu close store');
        $this->order = (new Order())->setUser($this->user)->setStatus(Order::STATUS_CONFIRMED)->setTotalAmount(1000)->setCurrency('CNY');
        $this->invoice = (new Invoice())->setPayer($this->user)->setStatus(Invoice::STATUS_PAYING)->setAmount(1000)->setCurrency('CNY')
            ->setSourceType('trade_order')->setSourceId($this->order->getUuid())->setScene('order')->setPayment('huifu');
        $this->order->setInvoiceId($this->invoice->getUuid())->setPaymentStatus('pending');
        $this->attempt = new HuifuPaymentAttempt($this->invoice, $this->store->getUuid(), $provider->getUuid(), $merchant->getUuid(),
            $merchant->getHuifuId(), $provider->getCredentialVersion(), '20261104', 'ORIGINAL-PAYMENT', 'native', 'T_NATIVE', 1000);
        $this->attempt->markPending();
        foreach ([$this->user, $this->store, $provider, $merchant, $this->order, $this->invoice, $this->attempt,
            new OrderStoreLifecycle($this->order->getUuid(), $this->store->getUuid())] as $entity) $this->em->persist($entity);
        $this->em->flush();
        $this->client = new FakeHuifuClient($privateKey);
        self::getContainer()->set(HuifuClientInterface::class, $this->client);
    }

    #[DataProvider('scanpayChannels')]
    public function testPayingInvoiceClosesOnlyAfterVerifiedTerminalPaymentQuery(string $channel): void
    {
        if ($channel === 'alipay') $this->useAlipayAttempt();
        $this->client->responses = [$this->payment('P'), $this->payment('P'), ['data' => ['resp_code' => '00000100', 'trans_stat' => 'P']], $this->payment('F')];
        $result = $this->close();
        self::assertTrue($result['released']);
        self::assertSame(Invoice::STATUS_CANCELLED, $this->invoice->getStatus());
        self::assertNull($this->order->getInvoiceId());
        self::assertSame(Order::STATUS_CONFIRMED, $this->order->getStatus());
        self::assertSame(HuifuPaymentAttempt::STATUS_CLOSED, $this->attempt->getStatus());
        self::assertSame([HuifuEndpoints::SCANPAY_QUERY, HuifuEndpoints::SCANPAY_QUERY, HuifuEndpoints::SCANPAY_CLOSE, HuifuEndpoints::SCANPAY_QUERY], array_column($this->client->requests, 'path'));
        $request = $this->client->requests[2]['payload']['data'];
        self::assertSame('20261104', $request['org_req_date']);
        self::assertSame('ORIGINAL-PAYMENT', $request['org_req_seq_id']);
        self::assertNotSame($request['org_req_seq_id'], $request['req_seq_id']);
    }

    public function testPreviouslyFailedAttemptCanReleaseStuckPayingInvoiceAfterFreshConfirmation(): void
    {
        $this->attempt->markFailed(); $this->em->flush();
        $this->client->responses = [$this->payment('F')];
        self::assertTrue($this->close()['released']);
        self::assertCount(1, $this->client->requests);
        self::assertSame(HuifuEndpoints::SCANPAY_QUERY, $this->client->requests[0]['path']);
        self::assertSame(Invoice::STATUS_CANCELLED, $this->invoice->getStatus());
    }

    public function testConflictingFailureQueryCannotOverrideAConfirmedPaymentAttempt(): void
    {
        $this->attempt->markSucceeded('known-collection');
        $this->em->flush();
        $this->client->responses = [$this->payment('F')];
        try {
            $this->close();
            self::fail('A conflicting failure query must not release the order.');
        } catch (HttpException $error) {
            self::assertSame('payment_close_unconfirmed', $error->getMessage());
        }
        $attempt = $this->em->find(HuifuPaymentAttempt::class, $this->attempt->getId());
        self::assertSame(HuifuPaymentAttempt::STATUS_SUCCEEDED, $attempt->getStatus());
        self::assertSame('S', $attempt->getProviderTransStatus());
        self::assertSame($this->invoice->getUuid(), $this->em->getRepository(Order::class)->findOneBy(['uuid' => $this->order->getUuid()])->getInvoiceId());
    }

    #[DataProvider('scanpayChannels')]
    public function testPaymentSuccessDuringCloseIsAppliedRatherThanReleased(string $channel): void
    {
        if ($channel === 'alipay') $this->useAlipayAttempt();
        $this->client->responses = [$this->payment('P'), $this->payment('P'), ['data' => ['resp_code' => '00000000', 'trans_stat' => 'S']], $this->payment('S')];
        $result = $this->close();
        self::assertFalse($result['released']);
        self::assertSame('paid', $result['status']);
        self::assertSame(Order::STATUS_PAID, $this->order->getStatus());
        self::assertSame(Invoice::STATUS_PAID, $this->invoice->getStatus());
    }

    /** @return iterable<string, array{string}> */
    public static function unresolvedCases(): iterable
    {
        foreach (['close-rejected', 'still-processing', 'timeout', 'unsigned', 'amount-mismatch', 'alipay-amount-mismatch', 'identity-mismatch', 'missing-identity', 'query-rejected', 'missing-attempt', 'quickpay'] as $case) yield $case => [$case];
    }

    #[DataProvider('unresolvedCases')]
    public function testUnconfirmedOrUnsupportedOutcomeNeverReleases(string $case): void
    {
        $this->client->responses = [$this->payment('P'), $this->payment('P')];
        switch ($case) {
            case 'close-rejected': $this->client->responses[] = ['data' => ['resp_code' => 'ERROR']]; break;
            case 'still-processing':
                $this->client->responses[] = ['data' => ['resp_code' => '00000100', 'trans_stat' => 'S']];
                $this->client->responses[] = $this->payment('P'); break;
            case 'timeout': $this->client->responses[] = new \RuntimeException('Simulated close timeout'); break;
            case 'unsigned': $this->client->responses = [['resp_code' => '00000000']]; break;
            case 'amount-mismatch': $this->client->responses = [$this->payment('F', ['trans_amt' => '1.00'])]; break;
            case 'alipay-amount-mismatch':
                $this->useAlipayAttempt();
                $this->client->responses = [$this->payment('F', ['trans_amt' => '1.00'])]; break;
            case 'identity-mismatch': $this->client->responses = [$this->payment('F', ['req_seq_id' => 'OTHER-PAYMENT'])]; break;
            case 'missing-identity':
                $response = $this->payment('F');
                unset($response['data']['req_seq_id']);
                $this->client->responses = [$response]; break;
            case 'query-rejected': $this->client->responses = [$this->payment('F', ['resp_code' => 'ERROR'])]; break;
            case 'missing-attempt': $this->em->remove($this->attempt); $this->em->flush(); break;
            case 'quickpay':
                $this->em->remove($this->attempt); $this->em->flush();
                $attempt = new HuifuPaymentAttempt($this->invoice, $this->store->getUuid(), '', '', '', 1, '20261104', 'QUICKPAY', 'quickpay');
                $this->em->persist($attempt); $this->em->flush(); break;
        }
        try {
            $this->close(); self::fail('An unconfirmed payment must remain held.');
        } catch (HttpException|\RuntimeException) {
            $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $this->order->getUuid()]);
            $invoice = $this->em->getRepository(Invoice::class)->findOneBy(['uuid' => $this->invoice->getUuid()]);
            self::assertSame($invoice->getUuid(), $order->getInvoiceId());
            self::assertSame(Invoice::STATUS_PAYING, $invoice->getStatus());
            self::assertSame('pending', $order->getPaymentStatus());
        }
    }

    public function testEveryAttemptMustBeResolvedBeforeRelease(): void
    {
        $second = new HuifuPaymentAttempt($this->invoice, $this->store->getUuid(), $this->attempt->getProviderProfileUuid(), $this->attempt->getMerchantUuid(),
            'test-merchant', $this->attempt->getCredentialVersion(), '20261104', 'SECOND-PAYMENT', 'native', 'T_NATIVE', 1000);
        $second->markPending(); $this->em->persist($second); $this->em->flush();
        $first = $this->payment('F');
        $secondPending = $this->payment('P', ['req_seq_id' => 'SECOND-PAYMENT']);
        $this->client->responses = [$first, $secondPending, $first, $secondPending, ['data' => ['resp_code' => 'ERROR']]];
        try {
            $this->close(); self::fail('One failed attempt does not prove the entire Invoice closed.');
        } catch (HttpException) {
            self::assertSame($this->invoice->getUuid(), $this->em->getRepository(Order::class)->findOneBy(['uuid' => $this->order->getUuid()])->getInvoiceId());
        }
    }

    public function testPartialProviderClosureKeepsOrderHeldAndRetryQueriesOriginalAttempts(): void
    {
        $old = (new Invoice())->setPayer($this->user)->setStatus(Invoice::STATUS_FAILED)->setAmount(1000)->setCurrency('CNY')
            ->setSourceType('trade_order')->setSourceId($this->order->getUuid())->setScene('order')->setPayment('huifu');
        $oldAttempt = new HuifuPaymentAttempt($old, $this->store->getUuid(), $this->attempt->getProviderProfileUuid(), $this->attempt->getMerchantUuid(),
            $this->attempt->getHuifuId(), $this->attempt->getCredentialVersion(), '20261103', 'OLDER-PAYMENT', 'native', 'T_NATIVE', 1000);
        $oldAttempt->markFailed();
        // A stale F must not bypass the fresh inspection.
        $oldAttempt->setProviderTransStatus('F');
        $this->em->persist($old); $this->em->persist($oldAttempt); $this->em->flush();
        $identity = ['req_date' => '20261103', 'req_seq_id' => 'OLDER-PAYMENT'];
        $oldPending = $this->payment('P', $identity);
        $oldClosed = $this->payment('F', $identity);
        $currentPending = $this->payment('P');
        $this->client->responses = [
            $oldPending, $currentPending,
            $oldPending, ['data' => ['resp_code' => '00000000']], $oldClosed,
            $currentPending, new \RuntimeException('Current close timed out'),
        ];
        $commandUuid = UUID::v4();
        try {
            $this->close($commandUuid);
            self::fail('A partial close must not release the order.');
        } catch (\RuntimeException $error) {
            self::assertSame('Current close timed out', $error->getMessage());
        }
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $this->order->getUuid()]);
        self::assertSame($this->invoice->getUuid(), $order->getInvoiceId());
        self::assertSame('pending', $order->getPaymentStatus());
        self::assertSame(Invoice::STATUS_PAYING, $this->em->getRepository(Invoice::class)->findOneBy(['uuid' => $this->invoice->getUuid()])->getStatus());
        self::assertSame([], $this->client->responses);

        $this->client->requests = [];
        $this->client->responses = [$oldClosed, $this->payment('F')];
        self::assertTrue($this->close($commandUuid)['released']);
        self::assertSame([HuifuEndpoints::SCANPAY_QUERY, HuifuEndpoints::SCANPAY_QUERY], array_column($this->client->requests, 'path'));
        self::assertSame(['OLDER-PAYMENT', 'ORIGINAL-PAYMENT'], array_map(static fn (array $request) => $request['payload']['data']['org_req_seq_id'], $this->client->requests));
        self::assertSame(Invoice::STATUS_CANCELLED, $this->em->getRepository(Invoice::class)->findOneBy(['uuid' => $this->invoice->getUuid()])->getStatus());
        self::assertSame(Invoice::STATUS_FAILED, $this->em->getRepository(Invoice::class)->findOneBy(['uuid' => $old->getUuid()])->getStatus());
        self::assertNull($order->getInvoiceId());
    }

    public function testOlderInvoiceWithoutChannelVerdictStillBlocksClosure(): void
    {
        $old = (new Invoice())->setPayer($this->user)->setStatus(Invoice::STATUS_FAILED)->setAmount(1000)->setCurrency('CNY')
            ->setSourceType('trade_order')->setSourceId($this->order->getUuid())->setScene('order')->setPayment('huifu');
        $this->em->persist($old); $this->em->flush();

        try {
            $this->close();
            self::fail('A locally failed Invoice without channel evidence must not be treated as resolved.');
        } catch (HttpException $error) {
            self::assertSame(409, $error->getStatusCode());
            self::assertSame('payment_close_unconfirmed', $error->getMessage());
        }
        self::assertCount(0, $this->client->requests);
        self::assertSame(Invoice::STATUS_PAYING, $this->em->getRepository(Invoice::class)->findOneBy(['uuid' => $this->invoice->getUuid()])->getStatus());
    }

    public function testLateNotificationsForClosedHistoryCannotRewriteTheCurrentOrder(): void
    {
        $previous = $this->invoice;
        $current = (new Invoice())->setPayer($this->user)->setStatus(Invoice::STATUS_PAYING)->setAmount(1000)->setCurrency('CNY')
            ->setSourceType('trade_order')->setSourceId($this->order->getUuid())->setScene('order')->setPayment('huifu');
        $this->em->persist($current);
        $this->order->setInvoiceId($current->getUuid())->setPaymentStatus('paying');
        $this->em->flush();

        $this->client->responses = [$this->payment('F')];
        $result = self::getContainer()->get(OrderPaymentCloseService::class)->closeInvoice($this->store, $this->order->getUuid(), $this->user->getUuid(),
            ['commandUuid' => UUID::v4(), 'invoiceUuid' => $previous->getUuid(), 'reason' => 'Close historical invoice']);
        self::assertFalse($result['released']);
        self::assertSame(HuifuPaymentAttempt::STATUS_CLOSED, $this->attempt->getStatus());

        $this->notify('F');
        self::assertSame(Invoice::STATUS_PAYING, $previous->getStatus());
        self::assertSame(HuifuPaymentAttempt::STATUS_CLOSED, $this->attempt->getStatus());
        $this->notify('S');
        self::assertSame(HuifuPaymentAttempt::STATUS_SUCCEEDED, $this->attempt->getStatus());
        self::assertSame('collection-transaction', $previous->getExtraData()['payment_close_collection']['transactionId']);
        self::assertSame(Invoice::STATUS_PAYING, $previous->getStatus());
        self::assertSame($current->getUuid(), $this->order->getInvoiceId());
        self::assertSame('paying', $this->order->getPaymentStatus());
    }

    public function testReconciliationPreservesSuccessWhenClosureCommitsDuringQuery(): void
    {
        $this->client->responses = [$this->payment('S'), $this->payment('F')];
        $this->client->beforeResponse = function (): void {
            $this->client->beforeResponse = null;
            self::assertTrue($this->close()['released']);
        };

        $attempt = self::getContainer()->get(HuifuReconciliationService::class)->queryPayment($this->attempt);
        self::assertSame(HuifuPaymentAttempt::STATUS_SUCCEEDED, $attempt->getStatus());
        self::assertSame('collection-transaction', $this->invoice->getExtraData()['payment_close_collection']['transactionId']);
        self::assertSame(Invoice::STATUS_CANCELLED, $this->invoice->getStatus());
        self::assertSame(Order::STATUS_CONFIRMED, $this->order->getStatus());
        self::assertNull($this->order->getInvoiceId());
    }

    public function testReconciliationDoesNotRecordSuccessForADifferentOriginalAttempt(): void
    {
        $this->client->responses = [$this->payment('S', ['req_seq_id' => 'OTHER-PAYMENT']), $this->payment('F')];
        $this->client->beforeResponse = function (): void {
            $this->client->beforeResponse = null;
            self::assertTrue($this->close()['released']);
        };
        try {
            self::getContainer()->get(HuifuReconciliationService::class)->queryPayment($this->attempt);
            self::fail('A success for a different original attempt is not collection evidence.');
        } catch (\RuntimeException $error) {
            self::assertSame('Huifu reconciliation does not match the closed payment attempt.', $error->getMessage());
        }
        self::assertSame(HuifuPaymentAttempt::STATUS_CLOSED, $this->attempt->getStatus());
        self::assertArrayNotHasKey('payment_close_collection', $this->invoice->getExtraData() ?? []);
    }

    public function testClosureStopsProviderCallsWhenSharedBudgetExpires(): void
    {
        $now = 0.0;
        $remaining = [];
        $budget = new PaymentCloseBudget(5.0, static function () use (&$now): float { return $now; });
        $this->client->responses = [$this->payment('P'), $this->payment('P'), ['data' => ['resp_code' => '00000000']], $this->payment('F')];
        $this->client->beforeResponse = static function (?float $maxDuration) use (&$now, &$remaining): void {
            $remaining[] = $maxDuration;
            $now += 2.0;
        };
        $gateway = self::getContainer()->get(HuifuPaymentCloseGateway::class);
        $connection = $this->em->getConnection();
        $connection->beginTransaction();
        try {
            self::assertTrue($gateway->inspect($this->invoice, $budget)->closeable);
            $gateway->close($this->invoice, $budget);
            self::fail('The final query must not run after the deadline.');
        } catch (HttpException $error) {
            self::assertSame(502, $error->getStatusCode());
            self::assertSame('payment_close_timeout', $error->getMessage());
        } finally {
            $connection->rollBack();
        }
        self::assertSame([5.0, 3.0, 1.0], $remaining);
        self::assertSame([HuifuEndpoints::SCANPAY_QUERY, HuifuEndpoints::SCANPAY_QUERY, HuifuEndpoints::SCANPAY_CLOSE], array_column($this->client->requests, 'path'));
    }

    public static function scanpayChannels(): iterable
    {
        yield 'WeChat' => ['native'];
        yield 'Alipay' => ['alipay'];
    }

    private function useAlipayAttempt(): void
    {
        $old = $this->attempt;
        $this->em->remove($old);
        $this->em->flush();
        $this->attempt = new HuifuPaymentAttempt($this->invoice, $this->store->getUuid(), $old->getProviderProfileUuid(), $old->getMerchantUuid(),
            $old->getHuifuId(), $old->getCredentialVersion(), $old->getReqDate(), $old->getReqSeqId(), 'alipay', 'A_NATIVE', 1000);
        $this->attempt->markPending();
        $this->em->persist($this->attempt);
        $this->em->flush();
    }

    /** @param array<string, mixed> $overrides
     * @return array<string, mixed> */
    private function payment(string $status, array $overrides = []): array
    {
        return ['data' => array_replace(['resp_code' => '00000000', 'trans_stat' => $status, 'huifu_id' => 'test-merchant',
            'req_date' => '20261104', 'req_seq_id' => 'ORIGINAL-PAYMENT', 'trans_amt' => '10.00', 'out_trans_id' => 'collection-transaction'], $overrides)];
    }

    private function notify(string $status): void
    {
        $data = json_encode($this->payment($status)['data'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        self::assertTrue(openssl_sign($data, $signature, $this->privateKey, OPENSSL_ALGO_SHA256));
        $request = Request::create('/api/payment/notify/huifu/'.$this->attempt->getUuid(), 'POST',
            server: ['CONTENT_TYPE' => 'application/json'],
            content: json_encode(['resp_data' => $data, 'sign' => base64_encode($signature)], JSON_THROW_ON_ERROR));
        $notification = self::getContainer()->get(HuifuNotificationService::class);
        self::assertSame('RECV_ORD_ID_'.$this->attempt->getReqSeqId(), $notification->handle($request, $this->attempt->getUuid()));
    }

    /** @return array<string, mixed> */
    private function close(?string $commandUuid = null): array
    {
        $store = $this->em->getRepository(Store::class)->findOneBy(['uuid' => $this->store->getUuid()]);
        return self::getContainer()->get(OrderPaymentCloseService::class)->close($store, $this->order->getUuid(), $this->user->getUuid(),
            ['commandUuid' => $commandUuid ?? UUID::v4(), 'invoiceUuid' => $this->invoice->getUuid(), 'reason' => 'Close payment for merging']);
    }
}
