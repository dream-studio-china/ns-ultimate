<?php

declare(strict_types=1);

namespace NsUltimate\Business\Printer\Tests;

use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Printer\Entity\PrinterAccount;
use NsUltimate\Business\Printer\Entity\PrinterDevice;
use NsUltimate\Business\Printer\Entity\PrinterJob;
use NsUltimate\Business\Printer\Service\PrintDocumentRenderer;
use NsUltimate\Business\Printer\Service\PrinterCredentialCipher;
use NsUltimate\Business\Printer\Service\PrinterJobService;
use NsUltimate\Business\Printer\Service\PrinterProviderException;
use NsUltimate\Business\Printer\Service\PrinterProviderRegistry;
use NsUltimate\Business\Printer\Service\XpyunClient;
use NsUltimate\Business\Printer\Service\XpyunPrinterProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Cache\Adapter\ArrayAdapter;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;

final class PrinterJobServiceRefreshTest extends TestCase
{
    public function testRefreshPreservesPendingStateAndThrottlesRepeatedQueries(): void
    {
        $cipher = new PrinterCredentialCipher('test-only-printer-key');
        $account = new PrinterAccount('Account', 'developer-id', $cipher->encrypt('private-key'));
        $device = new PrinterDevice($account, 'Printer', 'serial', 'receipt');
        $source = new PrinterJob($device, 1, ['kind' => 'receipt', 'nodes' => []], [], 'receipt', 'refresh-key');
        $source->submitted('provider-order');
        $http = new MockHttpClient([
            new MockResponse('{"code":0,"data":false}'),
            new MockResponse('{"code":0,"data":true}'),
        ]);
        $time = 100.0;
        self::assertSame(PrinterJob::STATUS_SUBMITTED, $source->getStatus());
        $em = $this->createMock(EntityManagerInterface::class);
        $em->expects(self::exactly(2))->method('flush');
        $service = new PrinterJobService($em, new PrintDocumentRenderer(),
            new PrinterProviderRegistry([new XpyunPrinterProvider($cipher, new XpyunClient($http))]), function () use (&$time): float { return $time; });

        $service->refresh($source);
        self::assertSame(PrinterJob::STATUS_SUBMITTED, $source->getStatus(), 'Not printed yet is not a failed job.');
        try {
            $service->refresh($source);
            self::fail('Repeated query must be throttled.');
        } catch (\DomainException $exception) {
            self::assertStringContainsString('Please wait', $exception->getMessage());
        }
        self::assertSame(1, $http->getRequestsCount());

        $time += 3.0;
        $service->refresh($source);
        self::assertSame(PrinterJob::STATUS_PRINTED, $source->getStatus());
        self::assertSame(2, $http->getRequestsCount());
        $service->refresh($source);
        self::assertSame(2, $http->getRequestsCount(), 'Terminal jobs are not queried again.');
    }

    public function testMissingProviderJobBecomesTerminalAndIsNotQueriedAgain(): void
    {
        $cipher = new PrinterCredentialCipher('test-only-printer-key');
        $account = new PrinterAccount('Account', 'developer-id', $cipher->encrypt('private-key'));
        $device = new PrinterDevice($account, 'Printer', 'serial', 'receipt');
        $job = new PrinterJob($device, 1, ['kind' => 'receipt', 'nodes' => []], [], 'receipt', 'missing-job');
        $job->submitted('provider-order');
        $http = new MockHttpClient([new MockResponse('{"code":1005,"msg":"ORDER_NOT_FOUND"}')]);
        $em = $this->createMock(EntityManagerInterface::class);
        $em->expects(self::once())->method('flush');
        $service = new PrinterJobService($em, new PrintDocumentRenderer(),
            new PrinterProviderRegistry([new XpyunPrinterProvider($cipher, new XpyunClient($http))]));

        $result = $service->refresh($job);
        self::assertSame($job, $result);
        self::assertSame(PrinterJob::STATUS_UNKNOWN, $job->getStatus());
        self::assertSame('order_not_found', $job->getErrorCode());
        $service->refresh($job);
        self::assertSame(1, $http->getRequestsCount());
    }

    public function testCacheThrottleSurvivesServiceInstances(): void
    {
        $cipher = new PrinterCredentialCipher('test-only-printer-key');
        $account = new PrinterAccount('Account', 'developer-id', $cipher->encrypt('private-key'));
        $device = new PrinterDevice($account, 'Printer', 'serial', 'receipt');
        $job = new PrinterJob($device, 1, ['kind' => 'receipt', 'nodes' => []], [], 'receipt', 'cached-refresh');
        $job->submitted('provider-order');
        $http = new MockHttpClient([new MockResponse('{"code":0,"data":false}')]);
        $em = $this->createStub(EntityManagerInterface::class);
        $cache = new ArrayAdapter();
        $provider = new PrinterProviderRegistry([new XpyunPrinterProvider($cipher, new XpyunClient($http))]);
        (new PrinterJobService($em, new PrintDocumentRenderer(), $provider, fn (): float => 100.0, $cache))->refresh($job);
        try {
            (new PrinterJobService($em, new PrintDocumentRenderer(), $provider, fn (): float => 100.5, $cache))->refresh($job);
            self::fail('A second request must honor the shared query cooldown.');
        } catch (\DomainException $exception) {
            self::assertStringContainsString('Please wait', $exception->getMessage());
        }
        self::assertSame(1, $http->getRequestsCount());
    }

    public function testDisabledAccountAndMissingProviderOrderIdNeverCallTheProvider(): void
    {
        $account = (new PrinterAccount('Account', 'developer-id', ''))->setEnabled(false);
        $device = new PrinterDevice($account, 'Printer', 'serial', 'receipt');
        $job = new PrinterJob($device, 1, ['kind' => 'receipt', 'nodes' => []], [], 'receipt', 'disabled-refresh');
        $job->submitted('provider-order');
        $http = new MockHttpClient(static function (): never { self::fail('Disabled jobs must not be queried.'); });
        $em = $this->createMock(EntityManagerInterface::class);
        $em->expects(self::never())->method('flush');
        $service = new PrinterJobService($em, new PrintDocumentRenderer(), new PrinterProviderRegistry([]));

        $this->expectException(\DomainException::class);
        $this->expectExceptionMessage('disabled');
        $service->refresh($job);
    }

    public function testProviderRejectionAndTransportFailureHaveDistinctStableCodes(): void
    {
        $cipher = new PrinterCredentialCipher('test-only-printer-key');
        $account = new PrinterAccount('Account', 'developer-id', $cipher->encrypt('private-key'));
        $device = new PrinterDevice($account, 'Printer', 'serial', 'receipt');
        $http = new MockHttpClient([
            new MockResponse('{"code":1002,"msg":"Authentication failed"}'),
            new MockResponse('{"code":1005,"msg":"ORDER_NOT_FOUND"}'),
            new MockResponse('', ['error' => 'simulated transport error']),
        ]);
        $provider = new XpyunPrinterProvider($cipher, new XpyunClient($http));
        foreach (['1002', 'order_not_found', 'provider_transport_error'] as $expected) {
            $job = new PrinterJob($device, 1, ['kind' => 'receipt', 'nodes' => []], [], 'receipt', 'refresh-'.$expected);
            $job->submitted('provider-order');
            try {
                $provider->queryJobStatus($job);
                self::fail('Expected a provider query failure.');
            } catch (PrinterProviderException $exception) {
                self::assertSame($expected, $exception->providerCode);
                self::assertStringNotContainsString('private-key', $exception->getMessage());
            }
        }
    }
}
