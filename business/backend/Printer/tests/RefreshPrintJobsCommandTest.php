<?php

declare(strict_types=1);

namespace NsUltimate\Business\Printer\Tests;

use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\ORMSetup;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Printer\Command\RefreshPrintJobsCommand;
use NsUltimate\Business\Printer\Entity\PrinterAccount;
use NsUltimate\Business\Printer\Entity\PrinterDevice;
use NsUltimate\Business\Printer\Entity\PrinterJob;
use NsUltimate\Business\Printer\Service\PrintDocumentRenderer;
use NsUltimate\Business\Printer\Service\PrinterJobService;
use NsUltimate\Business\Printer\Service\PrinterProviderException;
use NsUltimate\Business\Printer\Service\PrinterProviderInterface;
use NsUltimate\Business\Printer\Service\PrinterProviderRegistry;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;

final class RefreshPrintJobsCommandTest extends TestCase
{
    public function testChecksSubmittedJobsOnlyAndContinuesAfterProviderFailure(): void
    {
        if (!extension_loaded('pdo_sqlite')) {
            self::markTestSkipped('The in-memory persistence test requires pdo_sqlite.');
        }
        $configuration = ORMSetup::createAttributeMetadataConfiguration([dirname(__DIR__).'/src/Entity'], true);
        $configuration->enableNativeLazyObjects(true);
        $entityManager = new EntityManager(DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]), $configuration);
        (new SchemaTool($entityManager))->createSchema($entityManager->getMetadataFactory()->getAllMetadata());

        $account = new PrinterAccount('Account', 'developer-id', '');
        $device = new PrinterDevice($account, 'Printer', 'serial-1', 'receipt');
        $disabledAccount = (new PrinterAccount('Disabled account', 'developer-id', ''))->setEnabled(false);
        $disabledDevice = new PrinterDevice($disabledAccount, 'Disabled', 'serial-2', 'receipt');
        $disabledDeviceOwner = (new PrinterDevice($account, 'Disabled device', 'serial-3', 'receipt'))->setEnabled(false);

        $pending = $this->job($device, 'pending');
        $pending->submitted('provider-pending');
        $printed = $this->job($device, 'printed');
        $printed->submitted('provider-printed');
        $failing = $this->job($device, 'failing');
        $failing->submitted('provider-error');
        $failed = $this->job($device, 'failed');
        $failed->submitted('provider-failed');
        $failed->failed('provider_error');
        $unknown = $this->job($device, 'unknown');
        $unknown->submitted('provider-unknown');
        $unknown->unknown();
        $disabledAccountJob = $this->job($disabledDevice, 'disabled-account');
        $disabledAccountJob->submitted('provider-disabled-account');
        $disabledDeviceJob = $this->job($disabledDeviceOwner, 'disabled-device');
        $disabledDeviceJob->submitted('provider-disabled-device');
        $expired = $this->job($device, 'expired');
        $expired->submitted('provider-expired');
        (new \ReflectionProperty(PrinterJob::class, 'createdAt'))->setValue($expired, new \DateTimeImmutable('-8 days'));
        foreach ([$account, $disabledAccount, $device, $disabledDevice, $disabledDeviceOwner, $pending, $printed, $failing, $failed, $unknown, $disabledAccountJob, $disabledDeviceJob, $expired] as $entity) {
            $entityManager->persist($entity);
        }
        $entityManager->flush();

        $provider = new RecordingRefreshProvider();
        $time = 1000.0;
        $service = new PrinterJobService(
            $entityManager,
            new PrintDocumentRenderer(),
            new PrinterProviderRegistry([$provider]),
            function () use (&$time): float { return $time; },
        );
        $command = new CommandTester(new RefreshPrintJobsCommand($entityManager, $service));

        self::assertSame(Command::INVALID, $command->execute(['--limit' => '0']));
        self::assertSame([], $provider->queried);

        self::assertSame(Command::SUCCESS, $command->execute(['--limit' => '2']));
        self::assertSame(['provider-error', 'provider-printed'], $provider->queried);
        self::assertStringContainsString('Marked 1 expired print job(s) failed with status_query_timeout.', $command->getDisplay());
        self::assertStringContainsString('Checked 2 print job(s): 1 printed, 1 failed.', $command->getDisplay());
        self::assertSame(PrinterJob::STATUS_SUBMITTED, $pending->getStatus());
        self::assertSame(PrinterJob::STATUS_PRINTED, $printed->getStatus());
        self::assertSame(PrinterJob::STATUS_SUBMITTED, $failing->getStatus());
        self::assertSame(PrinterJob::STATUS_FAILED, $failed->getStatus());
        self::assertSame(PrinterJob::STATUS_UNKNOWN, $unknown->getStatus());
        self::assertSame(PrinterJob::STATUS_SUBMITTED, $disabledAccountJob->getStatus());
        self::assertSame(PrinterJob::STATUS_SUBMITTED, $disabledDeviceJob->getStatus());
        $entityManager->refresh($expired);
        self::assertSame(PrinterJob::STATUS_FAILED, $expired->getStatus());
        self::assertSame('status_query_timeout', $expired->getErrorCode());
        self::assertNotContains('provider-expired', $provider->queried);

        $time += 3.0;
        self::assertSame(Command::SUCCESS, $command->execute(['--limit' => '50']));
        self::assertSame(['provider-error', 'provider-printed', 'provider-error', 'provider-pending'], $provider->queried);
        self::assertStringContainsString('Checked 2 print job(s): 0 printed, 1 failed.', $command->getDisplay());
        self::assertSame(PrinterJob::STATUS_SUBMITTED, $pending->getStatus());
        self::assertNotContains('provider-expired', $provider->queried);

        $entityManager->getConnection()->close();
    }

    private function job(PrinterDevice $device, string $key): PrinterJob
    {
        return new PrinterJob($device, 1, ['kind' => 'receipt', 'nodes' => []], [], 'receipt', $key);
    }
}

final class RecordingRefreshProvider implements PrinterProviderInterface
{
    /** @var list<string> */
    public array $queried = [];

    public function code(): string { return PrinterAccount::PROVIDER_XPYUN; }

    public function registerDevice(PrinterAccount $account, PrinterDevice $device): array { return ['registeredSerialNumbers' => []]; }

    public function queryDeviceStatus(PrinterDevice $device): array { return ['status' => 0]; }

    public function submitJob(PrinterJob $job): array { return ['providerOrderId' => null]; }

    public function queryJobStatus(PrinterJob $job): array
    {
        $orderId = (string) $job->getProviderOrderId();
        $this->queried[] = $orderId;
        if ($orderId === 'provider-error') {
            throw new PrinterProviderException('1002');
        }
        return ['printed' => $orderId === 'provider-printed'];
    }
}
