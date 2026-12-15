<?php

declare(strict_types=1);

namespace NsUltimate\Business\Printer\Tests;

use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Store\Entity\Store;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Printer\Entity\PrinterAccount;
use NsUltimate\Business\Printer\Entity\PrinterDevice;
use NsUltimate\Business\Printer\Entity\PrinterJob;
use NsUltimate\Business\Printer\Service\PrinterProviderException;
use NsUltimate\Business\Printer\Service\PrinterProviderInterface;
use NsUltimate\Business\Printer\Service\PrinterProviderRegistry;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class PrinterJobAdminStatusApiTest extends KernelTestCase
{
    protected static function getKernelClass(): string { return Kernel::class; }

    public function testStatusQueryKeepsProviderCodeAndRejectsDisabledAccounts(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $schema = new SchemaTool($em);
        $metadata = $em->getMetadataFactory()->getAllMetadata();
        $schema->dropSchema($metadata);
        $schema->createSchema($metadata);
        $admin = (new User())->setEmail('printer-status-api@example.test')->setUsername('printer-status-api')->setRoles(['ROLE_ADMIN']);
        $account = new PrinterAccount('Account', 'developer-id', '');
        $store = new Store('printer-status-api', 'Printer status API');
        $device = new PrinterDevice($account, 'Receipt', 'STATUS-API', 'receipt', $store->getUuid());
        $job = new PrinterJob($device, 1, ['kind' => 'receipt', 'nodes' => []], [], 'receipt', 'status-api-job');
        $job->submitted('provider-order');
        foreach ([$admin, $account, $store, $device, $job] as $entity) {
            $em->persist($entity);
        }
        $em->flush();
        self::getContainer()->set(PrinterProviderRegistry::class, new PrinterProviderRegistry([new FailingAdminStatusProvider()]));
        $token = self::getContainer()->get(TokenManager::class)->createAccessToken($admin);

        $response = $this->request($job, $token);
        self::assertSame(502, $response->getStatusCode(), $response->getContent());
        $payload = json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR);
        self::assertSame('1002', $payload['providerCode']);
        self::assertStringNotContainsString('developer-id', $response->getContent());

        $account->setEnabled(false);
        $em->flush();
        $response = $this->request($job, $token);
        self::assertSame(409, $response->getStatusCode(), $response->getContent());
        self::assertStringContainsString('disabled', json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR)['error']);
    }

    private function request(PrinterJob $job, string $token): Response
    {
        return self::$kernel->handle(Request::create('/api/v1/manage/printer/jobs/'.$job->getUuid().'/status', 'POST', [], [], [], [
            'HTTP_AUTHORIZATION' => 'Bearer '.$token,
        ]));
    }
}

final class FailingAdminStatusProvider implements PrinterProviderInterface
{
    public function code(): string { return PrinterAccount::PROVIDER_XPYUN; }
    public function registerDevice(PrinterAccount $account, PrinterDevice $device): array { return ['registeredSerialNumbers' => []]; }
    public function queryDeviceStatus(PrinterDevice $device): array { return ['status' => 0]; }
    public function submitJob(PrinterJob $job): array { return ['providerOrderId' => null]; }
    public function queryJobStatus(PrinterJob $job): array { throw new PrinterProviderException('1002'); }
}
