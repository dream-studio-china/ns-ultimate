<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\Tests\Integration;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Store\Entity\Product;
use App\Store\Entity\Specification;
use App\Store\Entity\Store;
use App\Store\Entity\StoreOrder;
use App\Store\Service\StoreOrderServiceInterface;
use App\Trade\DTO\StoreContext;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderStoreLifecycle;
use App\Trade\Entity\TradeOutboxMessage;
use App\Trade\Message\StoreOrderAcceptedMessage;
use App\Trade\Message\TradeOrderCreatedMessage;
use App\Trade\Service\OrderServiceInterface;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Messenger\Stamp\ReceivedStamp;
use Symfony\Component\Workflow\Event\TransitionEvent;

final class AutoConfirmTradeOrderTest extends KernelTestCase
{
    private const POLICY_KEY = 'orderPolicy';
    private const OPTION = 'autoConfirmTradeOrder';

    private EntityManagerInterface $em;
    private Store $store;

    protected static function getKernelClass(): string { return Kernel::class; }

    protected function setUp(): void
    {
        self::bootKernel();
        $this->em = self::getContainer()->get(EntityManagerInterface::class);
        $tool = new SchemaTool($this->em);
        $metadata = $this->em->getMetadataFactory()->getAllMetadata();
        $tool->dropSchema($metadata);
        $tool->createSchema($metadata);

        $this->store = new Store('auto-confirm-store', 'Auto confirm store');
        $this->em->persist($this->store);
        $this->em->flush();
    }

    public function testAutoConfirmIsDisabledByDefault(): void
    {
        $order = $this->createOrder();
        $this->dispatch($this->createdMessage($order->getUuid()));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertSame(StoreOrder::STATUS_ACCEPTED, $this->storeOrder($order->getUuid())->getOperationalStatus());
    }

    public function testAutoConfirmSkipsCurrentStorePolicyUpdatedAfterInitialRead(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder();
        // Leave the managed Store stale while changing the persisted policy, as a
        // concurrent administrator update would before the worker obtains its lock.
        $this->em->getConnection()->executeStatement(
            'UPDATE store SET settings = ? WHERE uuid = ?',
            [
                json_encode([
                    'order' => ['requireAcceptance' => false],
                    self::POLICY_KEY => [self::OPTION => false],
                ], JSON_THROW_ON_ERROR),
                $this->store->getUuid(),
            ],
        );

        $this->dispatch($this->createdMessage($order->getUuid()));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertSame(StoreOrder::STATUS_ACCEPTED, $this->storeOrder($order->getUuid())->getOperationalStatus());
    }

    public function testAutoConfirmRequiresStrictBooleanTrue(): void
    {
        foreach ([false, 'true', 1, null, [], 'yes'] as $value) {
            $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => $value]]);
            $order = $this->createOrder();
            $this->dispatch($this->createdMessage($order->getUuid()));
            self::assertSame(
                Order::STATUS_PENDING,
                $this->orderStatus($order->getUuid()),
                'Order must stay pending for option value '.var_export($value, true),
            );
        }
        foreach (['enabled', 1, true] as $rawPolicy) {
            $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => $rawPolicy]);
            $order = $this->createOrder();
            $this->dispatch($this->createdMessage($order->getUuid()));
            self::assertSame(
                Order::STATUS_PENDING,
                $this->orderStatus($order->getUuid()),
                'Order must stay pending for policy value '.var_export($rawPolicy, true),
            );
        }
    }

    public function testAutoConfirmConfirmsPendingOrderWhenStoreDoesNotRequireAcceptance(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder();
        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));

        $confirmations = [];
        self::getContainer()->get('event_dispatcher')->addListener(
            'workflow.order.transition.confirm',
            static function (TransitionEvent $event) use (&$confirmations): void {
                $confirmations[] = $event->getSubject()->getUuid();
            },
        );

        $message = $this->createdMessage($order->getUuid());
        $this->dispatch($message);

        self::assertSame(Order::STATUS_CONFIRMED, $this->orderStatus($order->getUuid()));
        self::assertSame(StoreOrder::STATUS_ACCEPTED, $this->storeOrder($order->getUuid())->getOperationalStatus());
        self::assertSame([$order->getUuid()], $confirmations);

        // Re-delivering the same creation event must not confirm twice.
        $this->dispatch($message);
        self::assertSame(Order::STATUS_CONFIRMED, $this->orderStatus($order->getUuid()));
        self::assertSame([$order->getUuid()], $confirmations);
        self::assertSame(1, $this->em->getRepository(StoreOrder::class)->count(['tradeOrderUuid' => $order->getUuid()]));
    }

    public function testAutoConfirmSkipsWhenCurrentStoreRequiresAcceptance(): void
    {
        $order = $this->createOrder();
        $this->setSettings(['order' => ['requireAcceptance' => true], self::POLICY_KEY => [self::OPTION => true]]);

        $this->dispatch($this->createdMessage($order->getUuid()));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
    }

    public function testAutoConfirmSkipsWhenCreationSnapshotRequiredAcceptance(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder(true);

        $this->dispatch($this->createdMessage($order->getUuid()));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertSame(StoreOrder::STATUS_PENDING_VALIDATION, $this->storeOrder($order->getUuid())->getOperationalStatus());
    }

    public function testAutoConfirmSkipsReplayWithoutStoreOrderProjection(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder();
        $message = $this->createdMessage($order->getUuid());
        $this->storeRow()->suspend();
        $this->em->flush();

        // Unavailable stores record a rejection instead of a StoreOrder projection.
        $this->dispatch($message);
        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertNull($this->em->getRepository(StoreOrder::class)->findOneBy(['tradeOrderUuid' => $order->getUuid()]));

        // Replaying the consumed creation event after reactivation must not confirm
        // an order that never received a Store operational projection.
        $this->storeRow()->activate();
        $this->em->flush();
        $this->dispatch($message);

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertNull($this->em->getRepository(StoreOrder::class)->findOneBy(['tradeOrderUuid' => $order->getUuid()]));
    }

    public function testAutoConfirmSkipsRejectedStoreOrderProjection(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder();
        $storeOrder = $this->projectOrder($order->getUuid());
        self::getContainer()->get(StoreOrderServiceInterface::class)
            ->reject($storeOrder, 'store_unavailable', 'Projection rejected before confirmation.');

        $this->dispatch($this->createdMessage($order->getUuid()));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertSame(StoreOrder::STATUS_REJECTED, $this->storeOrder($order->getUuid())->getOperationalStatus());
    }

    public function testAutoConfirmSkipsWhenStoreIsSuspended(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder();
        $this->storeRow()->suspend();
        $this->em->flush();

        $this->dispatch($this->createdMessage($order->getUuid()));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertNull($this->em->getRepository(StoreOrder::class)->findOneBy(['tradeOrderUuid' => $order->getUuid()]));
    }

    public function testAutoConfirmLeavesConfirmedAndCancelledOrdersUnchanged(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);
        $confirmed = $this->createOrder();
        $cancelled = $this->createOrder();
        $workflow = self::getContainer()->get('state_machine.order');
        $this->em->wrapInTransaction(function () use ($workflow, $confirmed, $cancelled): void {
            $userConfirmed = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $confirmed->getUuid()]);
            $userCancelled = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $cancelled->getUuid()]);
            $workflow->apply($userConfirmed, 'confirm');
            $workflow->apply($userCancelled, 'cancel');
        });

        $confirmations = 0;
        self::getContainer()->get('event_dispatcher')->addListener(
            'workflow.order.transition.confirm',
            static function () use (&$confirmations): void { ++$confirmations; },
        );

        $this->dispatch($this->createdMessage($confirmed->getUuid()));
        $this->dispatch($this->createdMessage($cancelled->getUuid()));

        self::assertSame(Order::STATUS_CONFIRMED, $this->orderStatus($confirmed->getUuid()));
        self::assertSame(Order::STATUS_CANCELLED, $this->orderStatus($cancelled->getUuid()));
        self::assertSame(0, $confirmations);
    }

    public function testAcceptedEventConfirmsDeferredOrderWhenAutoConfirmIsEnabled(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder();
        $storeOrder = $this->projectAcceptedOrder($order->getUuid());
        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));

        $confirmations = 0;
        self::getContainer()->get('event_dispatcher')->addListener(
            'workflow.order.transition.confirm',
            static function () use (&$confirmations): void { ++$confirmations; },
        );
        $message = $this->acceptedMessage($order->getUuid(), $storeOrder->getUuid());
        $this->dispatch($message);

        self::assertSame(Order::STATUS_CONFIRMED, $this->orderStatus($order->getUuid()));
        self::assertSame(1, $confirmations);
        self::assertSame(
            OrderStoreLifecycle::ACCEPTANCE_ACCEPTED,
            $this->lifecycle($order->getUuid())->getAcceptanceStatus(),
        );

        $this->dispatch($message);
        self::assertSame(Order::STATUS_CONFIRMED, $this->orderStatus($order->getUuid()));
        self::assertSame(1, $confirmations);
    }

    public function testAcceptedEventDoesNotConfirmWhenAutoConfirmIsDisabled(): void
    {
        $order = $this->createOrder();
        $storeOrder = $this->projectAcceptedOrder($order->getUuid());
        $this->dispatch($this->acceptedMessage($order->getUuid(), $storeOrder->getUuid()));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertSame(
            OrderStoreLifecycle::ACCEPTANCE_ACCEPTED,
            $this->lifecycle($order->getUuid())->getAcceptanceStatus(),
        );
    }

    public function testAcceptedEventDoesNotConfirmWhenStoreRequiresAcceptance(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => true], self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder(true);
        $storeOrder = $this->projectAcceptedOrder($order->getUuid());
        $this->dispatch($this->acceptedMessage($order->getUuid(), $storeOrder->getUuid()));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertSame(
            OrderStoreLifecycle::ACCEPTANCE_ACCEPTED,
            $this->lifecycle($order->getUuid())->getAcceptanceStatus(),
        );
    }

    public function testAcceptedEventKeepsCreationSnapshotRequirementEvenAfterSettingChanges(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => true], self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder(true);
        $storeOrder = $this->projectAcceptedOrder($order->getUuid());
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);

        $this->dispatch($this->acceptedMessage($order->getUuid(), $storeOrder->getUuid()));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertSame(
            OrderStoreLifecycle::ACCEPTANCE_ACCEPTED,
            $this->lifecycle($order->getUuid())->getAcceptanceStatus(),
        );
    }

    public function testCreationEventWithoutAcceptanceSnapshotLeavesOrderPending(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder();
        $message = $this->createdMessage($order->getUuid());
        $envelope = $message->envelope;
        unset($envelope['payload']['store']['requireAcceptance']);

        $this->dispatch(new TradeOrderCreatedMessage($envelope));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
        self::assertSame(StoreOrder::STATUS_ACCEPTED, $this->storeOrder($order->getUuid())->getOperationalStatus());
    }

    public function testMalformedOrderSettingsFailClosed(): void
    {
        $this->setSettings(['order' => 'invalid', self::POLICY_KEY => [self::OPTION => true]]);
        $order = $this->createOrder();

        $this->dispatch($this->createdMessage($order->getUuid()));

        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($order->getUuid()));
    }

    public function testCustomerApiCreationStaysPendingThenAutoConfirmsFromCreationEvent(): void
    {
        $this->setSettings(['order' => ['requireAcceptance' => false], self::POLICY_KEY => [self::OPTION => true]]);
        $product = (new Product($this->storeRow()))->setName('Auto confirm tea');
        $specification = (new Specification())->setProduct($product)->setName('Large')->setPrice(1000);
        $customer = (new User())->setUsername('auto-confirm-customer')->setEmail('auto-confirm-customer@example.test');
        $this->em->persist($product);
        $this->em->persist($specification);
        $this->em->persist($customer);
        $this->em->flush();
        $token = self::getContainer()->get(TokenManager::class)->createAccessToken($customer);

        $response = self::$kernel->handle(Request::create('/api/v1/app/orders', 'POST', server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_AUTHORIZATION' => 'Bearer '.$token,
            'HTTP_X_STORE_CODE' => $this->storeRow()->getCode(),
        ], content: json_encode([
            'items' => [['specificationId' => $specification->getId(), 'quantity' => 2]],
        ], JSON_THROW_ON_ERROR)));

        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());
        $orderUuid = $this->data($response)['uuid'];
        self::assertIsString($orderUuid);
        self::assertSame(Order::STATUS_PENDING, $this->orderStatus($orderUuid));

        $this->dispatch($this->createdMessage($orderUuid));

        self::assertSame(Order::STATUS_CONFIRMED, $this->orderStatus($orderUuid));
    }

    public function testManageStoreUpdateAcceptsBusinessOrderPolicySetting(): void
    {
        $admin = (new User())->setUsername('auto-confirm-admin')->setEmail('auto-confirm-admin@example.test')->setRoles(['ROLE_ADMIN']);
        $this->em->persist($admin);
        $this->em->flush();
        $token = self::getContainer()->get(TokenManager::class)->createAccessToken($admin);

        $response = $this->manageRequest($this->store->getUuid(), $token, [
            'settings' => [
                'order' => ['requireAcceptance' => false],
                self::POLICY_KEY => [self::OPTION => true],
            ],
        ]);

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        $settings = $this->storeRow()->getSettings();
        self::assertIsArray($settings);
        self::assertSame(true, $settings[self::POLICY_KEY][self::OPTION] ?? null);
        self::assertSame(false, $settings['order']['requireAcceptance'] ?? null);
    }

    private function setSettings(array $settings): void
    {
        $store = $this->storeRow();
        $store->setSettings($settings);
        $this->em->flush();
    }

    private function storeRow(): Store
    {
        $store = $this->em->getRepository(Store::class)->findOneBy(['uuid' => $this->store->getUuid()]);
        self::assertInstanceOf(Store::class, $store);
        $this->store = $store;
        return $store;
    }

    private function createOrder(bool $requireAcceptanceSnapshot = false, bool $requireInventorySnapshot = false): Order
    {
        $order = self::getContainer()->get(OrderServiceInterface::class)->createOrder(
            [['quantity' => 1, 'unitPrice' => 1000, 'price' => 1000]],
            null,
            1000,
            'CNY',
            null,
            ['custom' => 'kept'],
            new StoreContext(
                $this->storeRow()->getUuid(),
                $this->storeRow()->getCode(),
                $this->storeRow()->getName(),
                'api',
                'CNY',
                $requireAcceptanceSnapshot,
                $requireInventorySnapshot,
            ),
        );
        self::assertSame(Order::STATUS_PENDING, $order->getStatus());
        return $order;
    }

    private function createdMessage(string $orderUuid): TradeOrderCreatedMessage
    {
        $event = $this->em->getRepository(TradeOutboxMessage::class)->findOneBy([
            'aggregateId' => $orderUuid,
            'topic' => 'trade.order.created.v1',
        ]);
        self::assertInstanceOf(TradeOutboxMessage::class, $event);
        return new TradeOrderCreatedMessage([
            'eventId' => $event->getEventId(),
            'type' => 'trade.order.created',
            'version' => 1,
            'occurredAt' => $event->getOccurredAt()->format(DATE_ATOM),
            'aggregateType' => 'trade_order',
            'aggregateId' => $orderUuid,
            'correlationId' => $orderUuid,
            'causationId' => null,
            'payload' => $event->getPayload(),
        ]);
    }

    private function acceptedMessage(string $orderUuid, string $storeOrderUuid): StoreOrderAcceptedMessage
    {
        return new StoreOrderAcceptedMessage([
            'eventId' => UUID::v4(),
            'type' => 'store.order.accepted',
            'version' => 1,
            'payload' => [
                'orderUuid' => $orderUuid,
                'storeUuid' => $this->storeRow()->getUuid(),
                'storeOrderUuid' => $storeOrderUuid,
            ],
        ]);
    }

    private function dispatch(object $message): void
    {
        self::getContainer()->get('messenger.default_bus')->dispatch($message, [new ReceivedStamp('async')]);
    }

    private function projectOrder(string $orderUuid): StoreOrder
    {
        $event = $this->em->getRepository(TradeOutboxMessage::class)->findOneBy([
            'aggregateId' => $orderUuid,
            'topic' => 'trade.order.created.v1',
        ]);
        self::assertInstanceOf(TradeOutboxMessage::class, $event);
        $storeOrder = self::getContainer()->get(StoreOrderServiceInterface::class)
            ->createFromTradeOrderSnapshot($this->storeRow(), $event->getPayload());
        $this->em->refresh($storeOrder);
        return $storeOrder;
    }

    private function projectAcceptedOrder(string $orderUuid): StoreOrder
    {
        $storeOrder = $this->projectOrder($orderUuid);
        $accepted = self::getContainer()->get(StoreOrderServiceInterface::class)->accept($storeOrder);
        $this->em->refresh($accepted);
        return $accepted;
    }

    private function orderStatus(string $orderUuid): string
    {
        $this->em->clear();
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $orderUuid]);
        self::assertInstanceOf(Order::class, $order);
        return $order->getStatus();
    }

    private function storeOrder(string $orderUuid): StoreOrder
    {
        $this->em->clear();
        $storeOrder = $this->em->getRepository(StoreOrder::class)->findOneBy(['tradeOrderUuid' => $orderUuid]);
        self::assertInstanceOf(StoreOrder::class, $storeOrder);
        return $storeOrder;
    }

    private function lifecycle(string $orderUuid): OrderStoreLifecycle
    {
        $this->em->clear();
        $lifecycle = $this->em->getRepository(OrderStoreLifecycle::class)->findOneBy(['tradeOrderUuid' => $orderUuid]);
        self::assertInstanceOf(OrderStoreLifecycle::class, $lifecycle);
        return $lifecycle;
    }

    private function manageRequest(string $storeUuid, string $token, array $body): Response
    {
        return self::$kernel->handle(Request::create('/api/v1/manage/stores/'.$storeUuid, 'PUT', server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_AUTHORIZATION' => 'Bearer '.$token,
        ], content: json_encode($body, JSON_THROW_ON_ERROR)));
    }

    /** @return array<string, mixed> */
    private function data(Response $response): array
    {
        $decoded = json_decode((string) $response->getContent(), true, 512, JSON_THROW_ON_ERROR);
        self::assertIsArray($decoded);
        $data = $decoded['data'] ?? null;
        self::assertIsArray($data);
        return $data;
    }
}
