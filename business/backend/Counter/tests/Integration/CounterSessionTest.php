<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Tests\Integration;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Store\Entity\Store;
use App\Store\Entity\Membership;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderStoreLifecycle;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use Doctrine\DBAL\Schema\Schema;
use NsUltimate\Business\Counter\Command\CloseCounterSessionsCommand;
use NsUltimate\Business\Counter\Entity\Counter;
use NsUltimate\Business\Counter\Entity\CounterSession;
use NsUltimate\Business\Counter\Entity\OrderCounter;
use NsUltimate\Business\Counter\Entity\OrderMerge;
use NsUltimate\Business\Counter\Migrations\Version20261024010000;
use NsUltimate\Business\Counter\Service\CounterOrderAddOnResolver;
use NsUltimate\Business\Counter\Service\CounterSessionService;
use NsUltimate\Business\Counter\Service\OrderCounterService;
use NsUltimate\Business\Store\Entity\StaffOperation;
use NsUltimate\Integration\Backend\Kernel;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpFoundation\Request;

final class CounterSessionTest extends KernelTestCase
{
    private EntityManagerInterface $em;

    protected static function getKernelClass(): string { return Kernel::class; }

    protected function setUp(): void
    {
        self::bootKernel();
        $this->em = self::getContainer()->get(EntityManagerInterface::class);
        $tool = new SchemaTool($this->em);
        $metadata = $this->em->getMetadataFactory()->getAllMetadata();
        $tool->dropSchema($metadata);
        $tool->createSchema($metadata);
    }

    public function testManualBindingsShareAnActiveSessionAndReopenAfterEnd(): void
    {
        $counter = $this->counter();
        $first = $this->bind($counter, Order::STATUS_CONFIRMED);
        $second = $this->bind($counter, 'merged');
        self::assertSame($first->getCounterSession(), $second->getCounterSession());

        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $first->getTradeOrderUuid()]);
        self::assertInstanceOf(Order::class, $order);
        $order->setStatus(Order::STATUS_COMPLETED);
        $this->em->flush();
        $sessions = new CounterSessionService($this->em);
        $this->em->wrapInTransaction(fn () => $sessions->end($counter));
        self::assertNotNull($first->getCounterSession()?->getEndedAt());
        $third = $this->bind($counter, Order::STATUS_CONFIRMED);
        self::assertNotSame($first->getCounterSession(), $third->getCounterSession());
        self::assertSame(2, $this->em->getRepository(CounterSession::class)->count([]));
    }

    public function testMultipleBindingsInOneFlushShareAnUnflushedSession(): void
    {
        $counter = $this->counter();
        $this->em->wrapInTransaction(function () use ($counter): void {
            foreach ([UUID::v4(), UUID::v4()] as $uuid) {
                $this->em->persist((new OrderCounter())->setCounter($counter)->setStoreUuid($counter->getStoreUuid())->setTradeOrderUuid($uuid));
            }
        });
        self::assertSame(1, $this->em->getRepository(CounterSession::class)->count([]));
        self::assertSame(2, $this->em->getRepository(OrderCounter::class)->count([]));
    }

    public function testAdminAndStorePartialCreatesAndAutomaticBindingUseTheSameSession(): void
    {
        $admin = (new User())->setEmail('session-admin@example.test')->setUsername('session-admin')->setRoles(['ROLE_ADMIN']);
        $store = new Store('session-api', 'Session API');
        $counter = (new Counter())->setStoreUuid($store->getUuid())->setCode('A01')->setName('Session API');
        $orders = [new Order(), new Order()];
        foreach ([$admin, $store, $counter, ...$orders] as $entity) {
            $this->em->persist($entity);
        }
        $this->em->persist(new Membership($store, $admin->getUuid(), Membership::ROLE_OWNER));
        foreach ($orders as $order) {
            $this->em->persist(new OrderStoreLifecycle($order->getUuid(), $store->getUuid()));
        }
        $this->em->flush();
        $token = self::getContainer()->get(TokenManager::class)->createAccessToken($admin);
        foreach (['/api/v1/manage/order-counters', '/api/v1/store/'.$store->getUuid().'/order-counters'] as $index => $path) {
            $response = self::$kernel->handle(Request::create($path.'?@partial=1', 'POST', [], [], [], [
                'HTTP_AUTHORIZATION' => 'Bearer '.$token, 'CONTENT_TYPE' => 'application/json',
            ], json_encode(['counterUuid' => $counter->getUuid(), 'tradeOrderUuid' => $orders[$index]->getUuid()], JSON_THROW_ON_ERROR)));
            self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());
        }
        $automatic = (new Order())->setMetadata(['counterUuid' => $counter->getUuid()]);
        $this->em->wrapInTransaction(function () use ($automatic, $store): void {
            $this->em->persist($automatic);
            $this->em->persist(new OrderStoreLifecycle($automatic->getUuid(), $store->getUuid()));
        });
        self::assertSame(3, $this->em->getConnection()->fetchOne('SELECT COUNT(*) FROM counter_order'));
        self::assertSame(1, $this->em->getConnection()->fetchOne('SELECT COUNT(DISTINCT counter_session_id) FROM counter_order'));
        self::assertSame(0, $this->em->getConnection()->fetchOne('SELECT COUNT(*) FROM counter_order WHERE counter_session_id IS NULL'));
    }

    public function testAssignmentRejectsAnImplicitTransactionBeforeQueryingSessions(): void
    {
        $counter = $this->counter();
        $this->em->persist((new OrderCounter())->setCounter($counter)->setTradeOrderUuid(UUID::v4()));
        try {
            $this->em->flush();
            self::fail('An implicit transaction must not permit session assignment.');
        } catch (\LogicException $error) {
            self::assertStringContainsString('explicit transaction', $error->getMessage());
        }
        self::assertSame(0, $this->em->getConnection()->fetchOne('SELECT COUNT(*) FROM counter_session'));
    }

    public function testEndRejectsDraftUnknownAndMissingOrders(): void
    {
        foreach ([Order::STATUS_DRAFT, Order::STATUS_PENDING, Order::STATUS_CONFIRMED, Order::STATUS_PAID, Order::STATUS_FULFILLED, 'future-status', null] as $status) {
            $counter = $this->counter();
            $binding = $this->bind($counter, $status);
            $this->em->getConnection()->beginTransaction();
            try {
                (new CounterSessionService($this->em))->end($counter);
                self::fail('Nonterminal or missing orders must prevent session end.');
            } catch (\DomainException) {
                self::assertNull($binding->getCounterSession()?->getEndedAt());
            } finally {
                $this->em->getConnection()->rollBack();
            }
        }
    }

    public function testEveryTerminalStatusAllowsSessionEnd(): void
    {
        foreach ([Order::STATUS_COMPLETED, Order::STATUS_CANCELLED, Order::STATUS_REFUNDED, 'merged'] as $status) {
            $counter = $this->counter();
            $binding = $this->bind($counter, $status);
            $this->em->wrapInTransaction(fn () => (new CounterSessionService($this->em))->end($counter));
            self::assertNotNull($binding->getCounterSession()?->getEndedAt());
        }
    }

    public function testCompletedOrdersAutomaticallyEndTheSession(): void
    {
        $counter = $this->counter();
        $first = $this->bind($counter, Order::STATUS_CONFIRMED);
        $second = $this->bind($counter, Order::STATUS_CONFIRMED);
        $session = $first->getCounterSession();
        self::assertSame($session, $second->getCounterSession());
        $workflow = self::getContainer()->get('state_machine.order');
        foreach ([$first, $second] as $index => $binding) {
            $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $binding->getTradeOrderUuid()]);
            self::assertInstanceOf(Order::class, $order);
            $order->setStatus(Order::STATUS_FULFILLED);
            $this->em->flush();
            $this->em->wrapInTransaction(fn () => $workflow->apply($order, 'complete'));
            if ($index === 0) {
                self::assertNull($session?->getEndedAt());
            }
        }
        self::assertNotNull($session?->getEndedAt());

        $third = $this->bind($counter, Order::STATUS_CONFIRMED);
        self::assertNotSame($session, $third->getCounterSession());
    }

    public function testRefundWorkflowTransitionAutomaticallyEndsTheSession(): void
    {
        $counter = $this->counter();
        $binding = $this->bind($counter, Order::STATUS_PAID);
        $session = $binding->getCounterSession();
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $binding->getTradeOrderUuid()]);
        self::assertInstanceOf(Order::class, $order);
        $this->em->wrapInTransaction(fn () => self::getContainer()->get('state_machine.order')->apply($order, 'refund'));
        self::assertNotNull($session?->getEndedAt());
    }

    public function testCutoffCommandClosesSessionsByStoreTimezoneAndSetting(): void
    {
        $store = new Store('cutoff-store', 'Cutoff store');
        $store->setTimezone('Asia/Shanghai');
        $store->setSettings(['counter' => ['sessionCutoffTime' => '02:00', 'closeOnPayment' => false]]);
        $previous = (new Counter())->setStoreUuid($store->getUuid())->setCode('C01')->setName('Previous');
        $current = (new Counter())->setStoreUuid($store->getUuid())->setCode('C02')->setName('Current');
        foreach ([$store, $previous, $current] as $entity) {
            $this->em->persist($entity);
        }
        $this->em->flush();

        $previousBinding = $this->bindExisting($previous, $this->order(Order::STATUS_PAID)->setPaidAt(new \DateTimeImmutable())->setPaymentStatus('paid'));
        $currentBinding = $this->bindExisting($current, $this->order(Order::STATUS_FULFILLED)->setPaidAt(new \DateTimeImmutable())->setPaymentStatus('paid'));
        $previousSession = $previousBinding->getCounterSession();
        $currentSession = $currentBinding->getCounterSession();
        self::assertInstanceOf(CounterSession::class, $previousSession);
        self::assertInstanceOf(CounterSession::class, $currentSession);
        // Asia/Shanghai 01:30 and 02:05 on 2026-12-15, stored as UTC.
        $this->em->getConnection()->executeStatement('UPDATE counter_session SET started_at = ? WHERE id = ?', ['2026-12-14 17:30:00', $previousSession->getId()]);
        $this->em->getConnection()->executeStatement('UPDATE counter_session SET started_at = ? WHERE id = ?', ['2026-12-14 18:05:00', $currentSession->getId()]);
        $this->em->clear();

        $tester = new CommandTester(self::getContainer()->get(CloseCounterSessionsCommand::class));
        $tester->execute(['--at' => '2026-12-15T03:00:00+08:00']);
        self::assertSame(0, $tester->getStatusCode());
        self::assertStringContainsString('cutoff_time=1', $tester->getDisplay());
        $this->em->clear();
        $closed = $this->em->getRepository(CounterSession::class)->findOneBy(['uuid' => $previousSession->getUuid()]);
        $open = $this->em->getRepository(CounterSession::class)->findOneBy(['uuid' => $currentSession->getUuid()]);
        self::assertNotNull($closed?->getEndedAt());
        self::assertNull($open?->getEndedAt());
        self::assertSame(Order::STATUS_PAID, $this->em->getRepository(Order::class)->findOneBy(['uuid' => $previousBinding->getTradeOrderUuid()])?->getStatus());

        $currentSessionUuid = $currentSession->getUuid();
        $this->em->getConnection()->executeStatement('UPDATE counter_session SET started_at = ? WHERE id = ?', ['2000-01-01 00:00:00', $currentSession->getId()]);
        $this->em->clear();
        $current = $this->em->getRepository(Counter::class)->findOneBy(['uuid' => $current->getUuid()]);
        self::assertInstanceOf(Counter::class, $current);
        $next = $this->bind($current, Order::STATUS_CONFIRMED);
        self::assertNotSame($currentSessionUuid, $next->getCounterSession()?->getUuid());
        $rotated = $this->em->getRepository(CounterSession::class)->findOneBy(['uuid' => $currentSessionUuid]);
        self::assertNotNull($rotated?->getEndedAt());
    }

    public function testCutoffCannotSplitAnUnsettledSession(): void
    {
        $store = new Store('overnight', 'Overnight');
        $counter = (new Counter())->setStoreUuid($store->getUuid())->setCode('C01')->setName('Overnight');
        $this->em->persist($store);
        $this->em->persist($counter);
        $this->em->flush();
        $first = $this->bind($counter, Order::STATUS_CONFIRMED);
        $session = $first->getCounterSession();
        $this->em->getConnection()->executeStatement("UPDATE counter_session SET started_at = '2000-01-01 00:00:00'");
        $tester = new CommandTester(self::getContainer()->get(CloseCounterSessionsCommand::class));
        self::assertSame(0, $tester->execute([]));
        self::assertStringContainsString('Closed 0', $tester->getDisplay());
        $next = $this->bind($counter, Order::STATUS_CONFIRMED);
        self::assertSame($session, $next->getCounterSession());
        self::assertNull($session->getEndedAt());
    }

    public function testAddOnResolverDerivesStableFlagsFromSessionBindings(): void
    {
        $counter = $this->counter();
        $resolver = new CounterOrderAddOnResolver($this->em);
        $firstOrder = $this->order(Order::STATUS_CONFIRMED);
        $secondOrder = $this->order(Order::STATUS_CONFIRMED);
        $thirdOrder = $this->order(Order::STATUS_CONFIRMED);
        $fourthOrder = $this->order(Order::STATUS_CONFIRMED);
        $first = $this->bindExisting($counter, $firstOrder);
        $second = $this->bindExisting($counter, $secondOrder);
        $third = $this->bindExisting($counter, $thirdOrder);
        $fourth = $this->bindExisting($counter, $fourthOrder);
        self::assertFalse($resolver->isAdd($first, $firstOrder));
        self::assertTrue($resolver->isAdd($second, $secondOrder));
        self::assertTrue($resolver->isAdd($third, $thirdOrder));
        self::assertTrue($resolver->isAdd($fourth, $fourthOrder));

        $replacement = $this->order(Order::STATUS_CONFIRMED)->setMetadata(['replacedOrderUuid' => $first->getTradeOrderUuid()]);
        $this->receipt($counter, $replacement, $first);
        $replacementBinding = $this->bindExisting($counter, $replacement);
        self::assertFalse($resolver->isAdd($replacementBinding, $replacement));

        $addOnReplacement = $this->order(Order::STATUS_CONFIRMED)->setMetadata(['replacedOrderUuid' => $second->getTradeOrderUuid()]);
        $this->receipt($counter, $addOnReplacement, $second);
        $addOnReplacementBinding = $this->bindExisting($counter, $addOnReplacement);
        self::assertTrue($resolver->isAdd($addOnReplacementBinding, $addOnReplacement));

        $mergedAddOns = $this->order(Order::STATUS_CONFIRMED);
        $this->em->persist(new OrderMerge($second->getTradeOrderUuid(), $mergedAddOns->getUuid()));
        $this->em->persist(new OrderMerge($third->getTradeOrderUuid(), $mergedAddOns->getUuid()));
        $this->em->flush();
        self::assertTrue($resolver->isAdd($this->bindExisting($counter, $mergedAddOns), $mergedAddOns));

        $mergedWithFirst = $this->order(Order::STATUS_CONFIRMED);
        $this->em->persist(new OrderMerge($first->getTradeOrderUuid(), $mergedWithFirst->getUuid()));
        $this->em->persist(new OrderMerge($fourth->getTradeOrderUuid(), $mergedWithFirst->getUuid()));
        $this->em->flush();
        self::assertFalse($resolver->isAdd($this->bindExisting($counter, $mergedWithFirst), $mergedWithFirst));

        $unbound = (new OrderCounter())->setCounter($counter)->setStoreUuid($counter->getStoreUuid())->setTradeOrderUuid(UUID::v4());
        self::assertFalse($resolver->isAdd($unbound));
    }

    public function testDatabaseRejectsTwoActiveSessionsEvenWithoutServiceLocks(): void
    {
        $counter = $this->counter();
        $connection = $this->em->getConnection();
        $values = ['uuid' => UUID::v4(), 'counter_id' => $counter->getId(), 'active_counter_uuid' => $counter->getUuid(), 'started_at' => '2026-10-24 01:00:00'];
        $connection->insert('counter_session', $values);
        $values['uuid'] = UUID::v4();
        $this->expectException(UniqueConstraintViolationException::class);
        $connection->insert('counter_session', $values);
    }

    public function testMigrationQueuesBackfillWithoutDryRunWritesAndPreservesEveryBinding(): void
    {
        require_once dirname(__DIR__, 2).'/migrations/Version20261024010000.php';
        $connection = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $connection->executeStatement('PRAGMA foreign_keys = ON');
        $connection->executeStatement('CREATE TABLE counter (id INTEGER PRIMARY KEY, uuid VARCHAR(36) NOT NULL)');
        $connection->executeStatement('CREATE TABLE counter_order (id INTEGER PRIMARY KEY, counter_id INTEGER NOT NULL)');
        foreach ([1, 2, 3] as $id) {
            $connection->insert('counter', ['id' => $id, 'uuid' => UUID::v4()]);
        }
        foreach ([1 => 1, 2 => 1, 3 => 2] as $id => $counterId) {
            $connection->insert('counter_order', ['id' => $id, 'counter_id' => $counterId]);
        }
        $schema = $connection->createSchemaManager()->introspectSchema();
        $migration = new Version20261024010000($connection, new NullLogger());
        $migration->up($schema);
        $migration->postUp($schema);
        self::assertFalse($connection->createSchemaManager()->tablesExist(['counter_session']));
        self::assertSame(3, $connection->fetchOne('SELECT COUNT(*) FROM counter_order'));
        foreach ($migration->getSql() as $query) {
            $connection->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }
        self::assertSame(2, $connection->fetchOne('SELECT COUNT(*) FROM counter_session'));
        self::assertSame(0, $connection->fetchOne('SELECT COUNT(*) FROM counter_order WHERE counter_session_id IS NULL'));
        self::assertSame(1, $connection->fetchOne('SELECT COUNT(DISTINCT counter_session_id) FROM counter_order WHERE counter_id = 1'));
        self::assertSame(0, $connection->fetchOne('SELECT COUNT(*) FROM counter_order b JOIN counter_session s ON s.id = b.counter_session_id WHERE b.counter_id <> s.counter_id'));
        $down = new Version20261024010000($connection, new NullLogger());
        $down->down($connection->createSchemaManager()->introspectSchema());
        foreach ($down->getSql() as $query) {
            $connection->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }
        self::assertSame(3, $connection->fetchOne('SELECT COUNT(*) FROM counter_order'));
        self::assertFalse($connection->createSchemaManager()->tablesExist(['counter_session']));
        $connection->close();
    }

    public function testMigrationCompilesMysqlDdlWithoutConnectingOrRunningBackfill(): void
    {
        require_once dirname(__DIR__, 2).'/migrations/Version20261024010000.php';
        $connection = DriverManager::getConnection(['driver' => 'pdo_mysql', 'serverVersion' => '8.0.32']);
        $migration = new Version20261024010000($connection, new NullLogger());
        $migration->up(new Schema());
        $migration->postUp(new Schema());
        $sql = implode("\n", array_map(static fn ($query): string => $query->getStatement(), $migration->getSql()));
        self::assertStringContainsString('AUTO_INCREMENT', $sql);
        self::assertStringContainsString('UNIQUE INDEX uniq_counter_session_active (active_counter_uuid)', $sql);
        self::assertStringContainsString('INSERT INTO counter_session', $sql);
        self::assertStringContainsString('UPDATE counter_order SET counter_session_id', $sql);
        self::assertFalse($migration->isTransactional());
        self::assertFalse($connection->isConnected());
    }

    private function counter(): Counter
    {
        $counter = (new Counter())->setStoreUuid(UUID::v4())->setCode(UUID::v4())->setName('Session test');
        $this->em->persist($counter);
        $this->em->flush();
        return $counter;
    }

    private function bind(Counter $counter, ?string $status): OrderCounter
    {
        if ($status === null) {
            $binding = (new OrderCounter())->setCounter($counter)->setStoreUuid($counter->getStoreUuid())->setTradeOrderUuid(UUID::v4());
            self::getContainer()->get(OrderCounterService::class)->update($binding);
            return $binding;
        }
        return $this->bindExisting($counter, $this->order($status));
    }

    private function order(string $status): Order
    {
        $order = (new Order())->setStatus($status);
        $this->em->persist($order);
        $this->em->flush();
        return $order;
    }

    private function bindExisting(Counter $counter, Order $order): OrderCounter
    {
        $binding = (new OrderCounter())->setCounter($counter)->setStoreUuid($counter->getStoreUuid())->setTradeOrderUuid($order->getUuid());
        self::getContainer()->get(OrderCounterService::class)->update($binding);
        return $binding;
    }

    private function receipt(Counter $counter, Order $replacement, OrderCounter $original): void
    {
        $operation = new StaffOperation(
            $counter->getStoreUuid(),
            UUID::v4(),
            UUID::v4(),
            'counter_order.replace.'.$counter->getUuid(),
            'test-fingerprint',
            [],
            [
                'counterUuid' => $counter->getUuid(),
                'sessionUuid' => $original->getCounterSession()?->getUuid(),
                'orderUuid' => $replacement->getUuid(),
                'replacedOrderUuid' => $original->getTradeOrderUuid(),
            ],
        );
        $this->em->persist($operation);
        $this->em->flush();
    }
}
