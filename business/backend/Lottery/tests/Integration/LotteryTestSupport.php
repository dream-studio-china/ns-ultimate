<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Tests\Integration;

use App\Authorization\Entity\Assignment;
use App\Authorization\Entity\Role;
use App\Identity\Entity\User;
use App\Core\Utils\UUID;
use App\Identity\Security\TokenManager;
use App\Store\Entity\Membership;
use App\Store\Entity\Store;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Lottery\Command\SeedLotteryAuthorizationCommand;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

abstract class LotteryTestSupport extends KernelTestCase
{
    protected EntityManagerInterface $em;
    protected User $admin;
    protected User $customer;
    protected User $other;
    protected User $staffA;
    protected User $staffB;
    protected User $staffNoPerm;
    protected Store $storeA;
    protected Store $storeB;
    protected Store $storeClosed;
    /** @var array<string, string> */
    protected array $tokens = [];

    protected static function getKernelClass(): string
    {
        return Kernel::class;
    }

    protected function setUp(): void
    {
        self::bootKernel();
        $this->em = self::getContainer()->get(EntityManagerInterface::class);
        $tool = new SchemaTool($this->em);
        $metadata = $this->em->getMetadataFactory()->getAllMetadata();
        $tool->dropSchema($metadata);
        $tool->createSchema($metadata);

        $this->admin = (new User())->setUsername('lottery-admin')->setEmail('lottery-admin@example.test')->setRoles(['ROLE_ADMIN']);
        $this->customer = (new User())->setUsername('lottery-customer')->setEmail('lottery-customer@example.test');
        $this->other = (new User())->setUsername('lottery-other')->setEmail('lottery-other@example.test');
        $this->staffA = (new User())->setUsername('lottery-staff-a')->setEmail('lottery-staff-a@example.test');
        $this->staffB = (new User())->setUsername('lottery-staff-b')->setEmail('lottery-staff-b@example.test');
        $this->staffNoPerm = (new User())->setUsername('lottery-staff-none')->setEmail('lottery-staff-none@example.test');
        $this->storeA = new Store('STORE_A', 'Store A', 'Asia/Shanghai');
        $this->storeB = new Store('STORE_B', 'Store B', 'Asia/Shanghai');
        $this->storeClosed = (new Store('STORE_CLOSED', 'Closed Store', 'Asia/Shanghai'))->suspend();
        foreach ([
            $this->admin, $this->customer, $this->other, $this->staffA, $this->staffB, $this->staffNoPerm,
            $this->storeA, $this->storeB, $this->storeClosed,
            new Membership($this->storeA, $this->staffA->getUuid(), Membership::ROLE_MANAGER),
            new Membership($this->storeB, $this->staffB->getUuid(), Membership::ROLE_MANAGER),
            new Membership($this->storeA, $this->staffNoPerm->getUuid(), Membership::ROLE_MANAGER),
        ] as $entity) {
            $this->em->persist($entity);
        }
        $this->em->flush();

        $application = new Application(self::$kernel);
        $tester = new CommandTester(self::getContainer()->get(SeedLotteryAuthorizationCommand::class));
        self::assertSame(0, $tester->execute([]));
        $role = $this->em->getRepository(Role::class)->findOneBy(['code' => 'store_lottery_operator']);
        self::assertInstanceOf(Role::class, $role);
        foreach ([
            new Assignment($role, $this->staffA->getUuid(), Assignment::SCOPE_STORE, $this->storeA->getUuid()),
            new Assignment($role, $this->staffB->getUuid(), Assignment::SCOPE_STORE, $this->storeB->getUuid()),
        ] as $assignment) {
            $this->em->persist($assignment);
        }
        $this->em->flush();
        $tokens = self::getContainer()->get(TokenManager::class);
        foreach ([
            'admin' => $this->admin, 'customer' => $this->customer, 'other' => $this->other,
            'staffA' => $this->staffA, 'staffB' => $this->staffB, 'staffNoPerm' => $this->staffNoPerm,
        ] as $key => $user) {
            $this->tokens[$key] = $tokens->createAccessToken($user);
        }
    }

    /** @param array<string, mixed>|null $body */
    protected function request(string $method, string $path, ?array $body = null, string $actor = 'customer'): Response
    {
        return self::$kernel->handle(Request::create(
            $path,
            $method,
            server: [
                'HTTP_AUTHORIZATION' => 'Bearer '.($this->tokens[$actor] ?? $actor),
                'CONTENT_TYPE' => 'application/json',
                'HTTP_ACCEPT' => 'application/json',
            ],
            content: $body === null ? '' : json_encode($body, JSON_THROW_ON_ERROR),
        ));
    }

    /** @return array<mixed> */
    protected function data(Response $response): array
    {
        return json_decode($response->getContent(), true, 512, JSON_THROW_ON_ERROR)['data'];
    }

    protected function assertError(Response $response, int $status, string $code): void
    {
        self::assertSame($status, $response->getStatusCode(), $response->getContent());
        self::assertStringContainsString($code, $response->getContent());
    }

    /** @param array<string, mixed> $extra
     * @return array<string, mixed> */
    protected function createCouponDefinition(array $extra = []): array
    {
        $response = $this->request('POST', '/api/v1/manage/coupons', [
            'name' => 'Lottery coupon',
            'type' => 'fixed_reduction',
            'config' => ['amount' => 500],
            'enabled' => true,
            'validDays' => 7,
            ...$extra,
        ], 'admin');
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    /** @param array<string, mixed> $extra
     * @return array<string, mixed> */
    protected function createCouponActivity(int $couponId, array $extra = []): array
    {
        $now = new \DateTimeImmutable();
        $response = $this->request('POST', '/api/v1/manage/coupon-activities', [
            'name' => 'Lottery coupon activity',
            'couponId' => $couponId,
            'enabled' => true,
            'startTime' => $now->modify('-1 hour')->format('Y-m-d H:i:s'),
            'endTime' => $now->modify('+1 day')->format('Y-m-d H:i:s'),
            'totalLimit' => 10,
            'perUserLimit' => 5,
            'issuanceChannels' => ['lottery'],
            ...$extra,
        ], 'admin');
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    /** @param array<string, mixed> $extra
     * @return array<string, mixed> */
    protected function createCampaign(array $extra = []): array
    {
        $now = new \DateTimeImmutable();
        $response = $this->request('POST', '/api/v1/manage/lottery-campaigns', [
            'name' => 'Test campaign',
            'description' => 'Campaign description',
            'storeUuid' => null,
            'timezone' => 'Asia/Shanghai',
            'startAt' => $now->modify('-1 hour')->format('Y-m-d H:i:s'),
            'endAt' => $now->modify('+1 day')->format('Y-m-d H:i:s'),
            'enabled' => true,
            'probabilityMode' => 'fixed',
            'noPrizeWeight' => 0,
            'defaultRedemptionMode' => 'any_store',
            ...$extra,
        ], 'admin');
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    /** @param list<array<string, mixed>> $items
     * @param array<string, mixed> $extra
     * @return array<string, mixed> */
    protected function createPrize(string $name, array $items, array $extra = []): array
    {
        $response = $this->request('POST', '/api/v1/manage/lottery-prizes', [
            'name' => $name,
            'description' => $name.' description',
            'enabled' => true,
            'items' => $items,
            ...$extra,
        ], 'admin');
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    /** @param array<string, mixed> $extra
     * @return array<string, mixed> */
    protected function createEntry(int $campaignId, int $prizeId, array $extra = []): array
    {
        $response = $this->request('POST', '/api/v1/manage/lottery-campaign-prizes', [
            'campaignId' => $campaignId,
            'prizeId' => $prizeId,
            'weight' => 1_000_000,
            'enabled' => true,
            'redeemValidDays' => 7,
            ...$extra,
        ], 'admin');
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    protected function commandUuid(): string
    {
        return UUID::v4();
    }

    protected function responseData(Response $response): array
    {
        $decoded = json_decode($response->getContent(), true, 512, JSON_THROW_ON_ERROR);
        return is_array($decoded) ? $decoded : [];
    }
}
