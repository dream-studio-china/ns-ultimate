<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Tests\Integration;

use App\Authorization\Entity\Assignment;
use App\Authorization\Entity\Permission;
use App\Authorization\Entity\Role;
use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Payment\Entity\Invoice;
use App\Store\Entity\Membership;
use App\Store\Entity\Store;
use App\Store\Entity\StoreOrder;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderItem;
use App\Trade\Entity\OrderStoreLifecycle;
use App\Trade\Entity\TradeOutboxMessage;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Counter\Entity\Counter;
use NsUltimate\Business\Counter\Entity\CounterSession;
use NsUltimate\Business\Counter\Entity\OrderCounter;
use NsUltimate\Business\Counter\Entity\OrderMerge;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class StoreTradeOrdersApiTest extends KernelTestCase
{
    private EntityManagerInterface $em;
    private Store $store;
    private Store $otherStore;
    private User $user;
    private string $token;

    protected static function getKernelClass(): string { return Kernel::class; }

    protected function setUp(): void
    {
        self::bootKernel();
        $this->em = self::getContainer()->get(EntityManagerInterface::class);
        $tool = new SchemaTool($this->em);
        $metadata = $this->em->getMetadataFactory()->getAllMetadata();
        $tool->dropSchema($metadata);
        $tool->createSchema($metadata);
        $this->store = new Store('trade-history', 'Trade history store', 'Asia/Shanghai');
        $this->otherStore = new Store('trade-history-other', 'Other trade history store');
        $this->user = (new User())->setUsername('trade-order-reader')->setEmail('trade-order-reader@example.test');
        $role = new Role('trade-history-reader', 'Trade history reader', Role::SCOPE_STORE);
        $permission = new Permission('store:counter_order:read', 'store', 'counter_order', 'read', 'Read trade orders');
        $role->addPermission($permission);
        foreach ([$this->store, $this->otherStore, $this->user, $role, $permission,
            new Membership($this->store, $this->user->getUuid(), Membership::ROLE_MANAGER),
            new Assignment($role, $this->user->getUuid(), Assignment::SCOPE_STORE, $this->store->getUuid()),
        ] as $entity) $this->em->persist($entity);
        $this->em->flush();
        $this->token = self::getContainer()->get(TokenManager::class)->createAccessToken($this->user);
    }

    public function testHistoryIncludesEndedSessionsUnboundOrdersAndStableBatches(): void
    {
        $counterA = (new Counter())->setStoreUuid($this->store->getUuid())->setCode('A01')->setName('Window');
        $counterB = (new Counter())->setStoreUuid($this->store->getUuid())->setCode('B02')->setName('Patio');
        $this->em->persist($counterA);
        $this->em->persist($counterB);
        $this->em->flush();

        $first = $this->newOrder($this->store, 'completed', ['_store' => ['uuid' => $this->store->getUuid()]]);
        $second = $this->newOrder($this->store, 'paid', ['_store' => ['uuid' => $this->store->getUuid()]]);
        $third = $this->newOrder($this->store, 'confirmed', ['_store' => ['uuid' => $this->store->getUuid()]]);
        $fourth = $this->newOrder($this->store, 'cancelled', []);
        $unbound = $this->newOrder($this->store, 'completed', []);
        $firstStoreOrder = $this->newStoreOrder($this->store, $first, StoreOrder::STATUS_FULFILLED);
        $this->em->persist($firstStoreOrder);

        $firstBinding = (new OrderCounter())->setCounter($counterA)->setStoreUuid($counterA->getStoreUuid())->setTradeOrderUuid($first->getUuid());
        $secondBinding = (new OrderCounter())->setCounter($counterA)->setStoreUuid($counterA->getStoreUuid())->setTradeOrderUuid($second->getUuid());
        $this->em->persist($firstBinding);
        $this->em->persist($secondBinding);
        $this->em->wrapInTransaction(static function (): void {});
        $endedSession = $firstBinding->getCounterSession();
        self::assertInstanceOf(CounterSession::class, $endedSession);
        self::assertSame($endedSession->getId(), $secondBinding->getCounterSession()?->getId());
        $endedSession->end();
        $this->em->flush();
        $this->bind($third, $counterA);
        $this->bind($fourth, $counterB);
        $this->em->clear();

        $response = $this->request('GET', '/trade-orders?limit=100');
        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
        self::assertSame('Authorization', $response->headers->get('Vary'));
        $data = $this->data($response);
        self::assertSame(5, $data['total']);
        self::assertFalse($data['hasNext']);
        $rows = array_column($data['items'], null, 'tradeOrderUuid');
        self::assertSame('01', $rows[$first->getUuid()]['batchNumber']);
        self::assertSame('02', $rows[$second->getUuid()]['batchNumber']);
        self::assertSame('01', $rows[$third->getUuid()]['batchNumber']);
        self::assertSame('01', $rows[$fourth->getUuid()]['batchNumber']);
        self::assertSame($endedSession->getUuid(), $rows[$first->getUuid()]['counterSessionUuid']);
        self::assertSame(['uuid' => $counterA->getUuid(), 'code' => 'A01', 'name' => 'Window'], $rows[$first->getUuid()]['counter']);
        self::assertNull($rows[$unbound->getUuid()]['counter']);
        self::assertNull($rows[$unbound->getUuid()]['counterSessionUuid']);
        self::assertNull($rows[$unbound->getUuid()]['batchNumber']);
        self::assertSame($firstStoreOrder->getUuid(), $rows[$first->getUuid()]['storeOrderUuid']);
        self::assertSame(StoreOrder::STATUS_FULFILLED, $rows[$first->getUuid()]['operationalStatus']);
        self::assertNull($rows[$unbound->getUuid()]['storeOrderUuid']);

        $byCounter = $this->data($this->request('GET', '/trade-orders?counterUuid='.$counterA->getUuid()));
        self::assertSame(3, $byCounter['total']);
        self::assertEqualsCanonicalizing(
            [$first->getUuid(), $second->getUuid(), $third->getUuid()],
            array_column($byCounter['items'], 'tradeOrderUuid'),
        );
        $byCode = $this->data($this->request('GET', '/trade-orders?counterCode=B02'));
        self::assertSame([$fourth->getUuid()], array_column($byCode['items'], 'tradeOrderUuid'));
        $byStatus = $this->data($this->request('GET', '/trade-orders?status=paid,completed'));
        self::assertSame(3, $byStatus['total']);
        self::assertNotContains($fourth->getUuid(), array_column($byStatus['items'], 'tradeOrderUuid'));
        $byStatusOrder = $this->data($this->request('GET', '/trade-orders?status=completed&q='.strtoupper($first->getUuid())));
        self::assertSame([$first->getUuid()], array_column($byStatusOrder['items'], 'tradeOrderUuid'));
        $byStoreOrder = $this->data($this->request('GET', '/trade-orders?q='.$firstStoreOrder->getUuid()));
        self::assertSame([$first->getUuid()], array_column($byStoreOrder['items'], 'tradeOrderUuid'));
    }

    public function testDetailAndFiltersCoverDiscountsRefundsMergesAndStoreCalendarDays(): void
    {
        $metadata = [
            'diningModeUuid' => 'mode-dine-in',
            'diningModeName' => 'Dine in',
            '_store' => ['uuid' => $this->store->getUuid()],
            'customerNote' => 'private-customer-data',
            'storeRefundRequests' => ['secret' => true],
            '_promotion' => [
                'originalAmount' => 1200,
                'discountAmount' => 200,
                'applied' => [['id' => 1, 'name' => 'Member discount', 'type' => 'member_discount', 'phase' => 'inner', 'amount' => 200]],
            ],
        ];
        $order = $this->newOrder($this->store, 'refunded', $metadata, 1000, 'CNY', 'Less salt');
        $item = (new OrderItem())->setSpecificationUuid(UUID::v4())->setSpecificationTitle('Regular')->setQuantity(2)
            ->setUnitPrice(600)->setPrice(1200)->setProductSnapshot(['name' => 'Lunch']);
        $order->addItem($item);
        $invoice = (new Invoice())->setSourceType('trade_order')->setSourceId($order->getUuid())->setScene('order')
            ->setStatus(Invoice::STATUS_REFUNDED)->setAmount(1000)->setCurrency('CNY')->setRefundedAmount(1000)
            ->setPayment('mock')->setPaidAt(new \DateTimeImmutable('2026-03-08 10:00:00'))
            ->setRefundedAt(new \DateTimeImmutable('2026-03-08 12:00:00'));
        $order->setInvoiceId($invoice->getUuid())->setPaymentStatus(Invoice::STATUS_REFUNDED)->setPaymentMethod('mock')
            ->setPaidAt(new \DateTimeImmutable('2026-03-08 10:00:00'))->setRefundedAt(new \DateTimeImmutable('2026-03-08 12:00:00'));
        $this->em->persist($order);
        $this->em->persist($invoice);

        $source = $this->newOrder($this->store, 'merged', ['mergedIntoOrderUuid' => UUID::v4()]);
        $target = $this->newOrder($this->store, 'confirmed', []);
        $this->em->persist(new OrderMerge($source->getUuid(), $target->getUuid()));
        $cancelled = $this->newOrder($this->store, 'cancelled', []);
        $this->em->flush();

        $detail = $this->data($this->request('GET', '/trade-orders/'.$order->getUuid()));
        self::assertSame('refunded', $detail['status']);
        self::assertSame('refunded', $detail['paymentStatus']);
        self::assertSame('mock', $detail['paymentMethod']);
        self::assertSame(1000, $detail['totalAmount']);
        self::assertSame(1200, $detail['originalAmount']);
        self::assertSame(200, $detail['discountAmount']);
        self::assertSame([['name' => 'Member discount', 'type' => 'member_discount', 'amount' => 200]], $detail['discounts']);
        self::assertSame(1000, $detail['refundedAmount']);
        self::assertTrue($detail['hasInvoice']);
        self::assertSame($invoice->getUuid(), $detail['invoiceUuid']);
        self::assertSame('refunded', $detail['invoiceStatus']);
        self::assertSame('2026-03-08T12:00:00+00:00', $detail['refundedAt']);
        self::assertSame('Less salt', $detail['notes']);
        self::assertCount(1, $detail['items']);
        self::assertSame($item->getSpecificationUuid(), $detail['items'][0]['specificationUuid']);
        self::assertSame('Lunch', $detail['items'][0]['productName']);
        self::assertSame('Regular', $detail['items'][0]['specificationName']);
        self::assertSame(2, $detail['items'][0]['quantity']);
        self::assertSame(600, $detail['items'][0]['unitPrice']);
        self::assertSame(1200, $detail['items'][0]['amount']);
        self::assertSame('mode-dine-in', $detail['diningModeUuid']);
        self::assertSame('Dine in', $detail['diningModeName']);
        self::assertSame(['diningModeUuid' => 'mode-dine-in', 'diningModeName' => 'Dine in'], $detail['metadata']);
        self::assertArrayNotHasKey('private-customer-data', $detail['metadata']);
        self::assertSame(1000, $detail['invoice']['refundedAmount']);
        self::assertSame('2026-03-08T10:00:00+00:00', $detail['invoice']['paidAt']);

        $plainRows = array_column($this->data($this->request('GET', '/trade-orders?limit=100'))['items'], null, 'tradeOrderUuid');
        self::assertArrayNotHasKey('items', $plainRows[$order->getUuid()]);
        $withItems = $this->data($this->request('GET', '/trade-orders?limit=100&includeItems=1'));
        $itemRows = array_column($withItems['items'], null, 'tradeOrderUuid');
        self::assertCount(1, $itemRows[$order->getUuid()]['items']);
        self::assertSame('Lunch', $itemRows[$order->getUuid()]['items'][0]['productName']);
        self::assertArrayNotHasKey('notes', $itemRows[$order->getUuid()]);
        self::assertArrayNotHasKey('invoice', $itemRows[$order->getUuid()]);
        self::assertSame(422, $this->request('GET', '/trade-orders?includeItems=maybe')->getStatusCode());

        $sourceDetail = $this->data($this->request('GET', '/trade-orders/'.$source->getUuid()));
        self::assertSame($target->getUuid(), $sourceDetail['mergedIntoOrderUuid']);
        $targetDetail = $this->data($this->request('GET', '/trade-orders/'.$target->getUuid()));
        self::assertSame([$source->getUuid()], $targetDetail['mergedSourceOrderUuids']);
        self::assertSame('cancelled', $this->data($this->request('GET', '/trade-orders/'.$cancelled->getUuid()))['status']);

        self::assertSame([$order->getUuid()], array_column($this->data($this->request('GET', '/trade-orders?paymentStatus=refunded'))['items'], 'tradeOrderUuid'));
        self::assertSame(0, $this->data($this->request('GET', '/trade-orders?status=paid'))['total']);

        // 2026-03-08 23:30 Asia/Shanghai is before local midnight, although its UTC date is 03-08.
        // 2026-03-09 00:00 Asia/Shanghai is 2026-03-08 16:00 UTC and must fall on the next local day.
        $this->setCreatedAt($order, '2026-03-08 23:30:00', 'Asia/Shanghai');
        $this->setCreatedAt($source, '2026-03-09 00:00:00', 'Asia/Shanghai');
        $this->em->clear();
        $singleDay = $this->data($this->request('GET', '/trade-orders?startDate=2026-03-08&endDate=2026-03-08'));
        $singleIds = array_column($singleDay['items'], 'tradeOrderUuid');
        self::assertContains($order->getUuid(), $singleIds);
        self::assertNotContains($source->getUuid(), $singleIds);
        $crossDay = $this->data($this->request('GET', '/trade-orders?startDate=2026-03-08&endDate=2026-03-09'));
        $crossIds = array_column($crossDay['items'], 'tradeOrderUuid');
        self::assertContains($order->getUuid(), $crossIds);
        self::assertContains($source->getUuid(), $crossIds);

        foreach ([
            '/trade-orders?limit=101', '/trade-orders?page=0', '/trade-orders?status=unknown',
            '/trade-orders?paymentStatus=unknown', '/trade-orders?startDate=2026-02-30',
            '/trade-orders?startDate=2026-03-10&endDate=2026-03-09', '/trade-orders?q=not-a-uuid',
            '/trade-orders?counterUuid=not-a-uuid', '/trade-orders?status[]=paid',
        ] as $query) {
            self::assertSame(422, $this->request('GET', $query)->getStatusCode(), $query);
        }
    }

    public function testPagingIsStableAndAccessIsStoreScoped(): void
    {
        $orders = [];
        $createdAt = new \DateTimeImmutable('2026-03-08 08:00:00');
        foreach (['paid', 'cancelled', 'merged', 'completed', 'refunded'] as $status) {
            $order = $this->newOrder($this->store, $status, [], 1000, 'CNY', null, $createdAt);
            $orders[] = $order;
        }
        $otherOrder = $this->newOrder($this->otherStore, 'paid', []);
        $this->em->flush();
        $this->em->clear();

        $page1 = $this->data($this->request('GET', '/trade-orders?page=1&limit=2'));
        $page2 = $this->data($this->request('GET', '/trade-orders?page=2&limit=2'));
        $page3 = $this->data($this->request('GET', '/trade-orders?page=3&limit=2'));
        self::assertSame(5, $page1['total']);
        self::assertSame(2, $page1['limit']);
        self::assertTrue($page1['hasNext']);
        self::assertTrue($page2['hasNext']);
        self::assertFalse($page3['hasNext']);
        $ids = array_merge(
            array_column($page1['items'], 'tradeOrderUuid'),
            array_column($page2['items'], 'tradeOrderUuid'),
            array_column($page3['items'], 'tradeOrderUuid'),
        );
        self::assertCount(5, array_unique($ids));
        self::assertEqualsCanonicalizing(array_map(static fn(Order $order): string => $order->getUuid(), $orders), $ids);
        self::assertSame(array_slice($ids, 0, 2), array_column($page1['items'], 'tradeOrderUuid'));
        self::assertNotContains($otherOrder->getUuid(), $ids);

        self::assertSame(401, $this->request('GET', '/trade-orders', null, '')->getStatusCode());
        self::assertSame(403, $this->request('GET', '/trade-orders', $this->otherStore->getUuid())->getStatusCode());
        // A caller-supplied store selector cannot widen the authorized route scope.
        $ownWithForeignParameter = $this->data($this->request('GET', '/trade-orders?storeUuid='.$this->otherStore->getUuid()));
        self::assertSame(5, $ownWithForeignParameter['total']);
        self::assertNotContains($otherOrder->getUuid(), array_column($ownWithForeignParameter['items'], 'tradeOrderUuid'));
        self::assertSame(404, $this->request('GET', '/trade-orders/'.$otherOrder->getUuid())->getStatusCode());
        self::assertSame(404, $this->request('GET', '/trade-orders/'.UUID::v4())->getStatusCode());

        $store = $this->em->getRepository(Store::class)->findOneBy(['uuid' => $this->store->getUuid()]);
        self::assertInstanceOf(Store::class, $store);
        $role = $this->em->getRepository(Role::class)->findOneBy(['code' => 'trade-history-reader']);
        self::assertInstanceOf(Role::class, $role);
        $memberWithoutGrant = (new User())->setUsername('no-trade-read')->setEmail('no-trade-read@example.test');
        $this->em->persist($memberWithoutGrant);
        $this->em->persist(new Membership($store, $memberWithoutGrant->getUuid(), Membership::ROLE_CLERK));

        $revokedMember = (new User())->setUsername('revoked-trade-reader')->setEmail('revoked-trade-reader@example.test');
        $revokedMembership = (new Membership($store, $revokedMember->getUuid(), Membership::ROLE_MANAGER))->revoke();
        $this->em->persist($revokedMember);
        $this->em->persist($revokedMembership);
        $this->em->persist(new Assignment($role, $revokedMember->getUuid(), Assignment::SCOPE_STORE, $store->getUuid()));

        $assigneeWithoutMembership = (new User())->setUsername('nonmember-trade-reader')->setEmail('nonmember-trade-reader@example.test');
        $this->em->persist($assigneeWithoutMembership);
        $this->em->persist(new Assignment($role, $assigneeWithoutMembership->getUuid(), Assignment::SCOPE_STORE, $store->getUuid()));
        $this->em->flush();

        $token = self::getContainer()->get(TokenManager::class)->createAccessToken($memberWithoutGrant);
        self::assertSame(403, $this->request('GET', '/trade-orders', null, $token)->getStatusCode());
        $revokedToken = self::getContainer()->get(TokenManager::class)->createAccessToken($revokedMember);
        self::assertSame(403, $this->request('GET', '/trade-orders', null, $revokedToken)->getStatusCode());
        self::assertSame(403, $this->request('GET', '/trade-orders/'.$orders[0]->getUuid(), null, $revokedToken)->getStatusCode());
        $nonmemberToken = self::getContainer()->get(TokenManager::class)->createAccessToken($assigneeWithoutMembership);
        self::assertSame(403, $this->request('GET', '/trade-orders', null, $nonmemberToken)->getStatusCode());
    }

    public function testMultipleCounterBindingsAreDeduplicatedAndUseEarliestStoreBinding(): void
    {
        $counterA = (new Counter())->setStoreUuid($this->store->getUuid())->setCode('M01')->setName('First counter');
        $counterB = (new Counter())->setStoreUuid($this->store->getUuid())->setCode('M02')->setName('Second counter');
        $this->em->persist($counterA);
        $this->em->persist($counterB);
        $this->em->flush();

        $order = $this->newOrder($this->store, 'confirmed', ['_store' => ['uuid' => $this->store->getUuid()]]);
        $this->em->persist($this->newStoreOrder($this->store, $order));
        $this->em->persist(new TradeOutboxMessage('trade.order.created.v1', 'trade_order', $order->getUuid(), [
            'store' => ['uuid' => $this->store->getUuid(), 'requireInventory' => false],
        ]));
        $firstBinding = $this->bind($order, $counterA);
        $secondBinding = $this->bind($order, $counterB);
        $firstSessionUuid = $firstBinding->getCounterSession()?->getUuid();
        $secondSessionUuid = $secondBinding->getCounterSession()?->getUuid();
        self::assertNotNull($firstSessionUuid);
        self::assertNotNull($secondSessionUuid);
        self::assertNotSame($firstSessionUuid, $secondSessionUuid);
        $this->em->clear();

        $list = $this->data($this->request('GET', '/trade-orders?limit=10'));
        self::assertSame(1, $list['total']);
        self::assertCount(1, $list['items']);
        self::assertSame($counterA->getUuid(), $list['items'][0]['counter']['uuid']);
        self::assertSame($firstSessionUuid, $list['items'][0]['counterSessionUuid']);
        self::assertSame('01', $list['items'][0]['batchNumber']);
        self::assertFalse($list['items'][0]['canCancel']);
        self::assertSame('order_ineligible', $list['items'][0]['cancelBlockedReason']);

        $bySecondCounter = $this->data($this->request('GET', '/trade-orders?counterUuid='.$counterB->getUuid()));
        self::assertSame(1, $bySecondCounter['total']);
        self::assertSame([$order->getUuid()], array_column($bySecondCounter['items'], 'tradeOrderUuid'));
        self::assertSame($counterA->getUuid(), $bySecondCounter['items'][0]['counter']['uuid']);
        self::assertSame($firstSessionUuid, $bySecondCounter['items'][0]['counterSessionUuid']);
    }

    public function testMismatchedInvoiceIsHiddenAndCrossStoreMergeLinksAreFiltered(): void
    {
        $order = $this->newOrder($this->store, 'paid', [], 1000);
        $wrongInvoice = (new Invoice())->setSourceType('trade_order')->setSourceId(UUID::v4())->setScene('order')
            ->setStatus(Invoice::STATUS_REFUNDED)->setAmount(1000)->setCurrency('CNY')->setRefundedAmount(1000)
            ->setPayment('mock');
        $order->setInvoiceId($wrongInvoice->getUuid())->setPaymentStatus(Invoice::STATUS_REFUNDED);
        $this->em->persist($wrongInvoice);

        $foreignSource = $this->newOrder($this->otherStore, 'merged', []);
        $this->em->persist(new OrderMerge($foreignSource->getUuid(), $order->getUuid()));
        $ownSource = $this->newOrder($this->store, 'merged', []);
        $foreignTarget = $this->newOrder($this->otherStore, 'confirmed', []);
        $this->em->persist(new OrderMerge($ownSource->getUuid(), $foreignTarget->getUuid()));
        $this->em->flush();
        $this->em->clear();

        $detail = $this->data($this->request('GET', '/trade-orders/'.$order->getUuid()));
        self::assertFalse($detail['hasInvoice']);
        self::assertNull($detail['invoiceUuid']);
        self::assertNull($detail['invoiceStatus']);
        self::assertSame(0, $detail['refundedAmount']);
        self::assertNull($detail['invoice']);
        self::assertSame([], $detail['mergedSourceOrderUuids']);

        $ownSourceDetail = $this->data($this->request('GET', '/trade-orders/'.$ownSource->getUuid()));
        self::assertNull($ownSourceDetail['mergedIntoOrderUuid']);

        $list = $this->data($this->request('GET', '/trade-orders?q='.$order->getUuid()));
        self::assertCount(1, $list['items']);
        self::assertFalse($list['items'][0]['hasInvoice']);
        self::assertNull($list['items'][0]['invoiceUuid']);
        self::assertSame(0, $list['items'][0]['refundedAmount']);
    }

    public function testStoreCalendarDaysUseNextLocalMidnightAcrossDstTransitions(): void
    {
        $this->store->setTimezone('America/Sao_Paulo');
        $this->em->flush();
        $beforeMidnight = $this->newOrder($this->store, 'paid', []);
        $afterMidnight = $this->newOrder($this->store, 'paid', []);
        $this->em->flush();

        // Sao Paulo starts DST at local midnight on 2018-11-04: 00:00 jumps to 01:00 (-02:00).
        // 2018-11-04 23:30 local is 2018-11-05 01:30 UTC; 2018-11-05 00:30 local is 02:30 UTC.
        $this->setCreatedAt($beforeMidnight, '2018-11-04 23:30:00', 'America/Sao_Paulo');
        $this->setCreatedAt($afterMidnight, '2018-11-05 00:30:00', 'America/Sao_Paulo');
        $this->em->clear();

        $day = $this->data($this->request('GET', '/trade-orders?startDate=2018-11-04&endDate=2018-11-04'));
        $dayIds = array_column($day['items'], 'tradeOrderUuid');
        self::assertContains($beforeMidnight->getUuid(), $dayIds);
        self::assertNotContains($afterMidnight->getUuid(), $dayIds);
        $nextDay = $this->data($this->request('GET', '/trade-orders?startDate=2018-11-05&endDate=2018-11-05'));
        self::assertSame([$afterMidnight->getUuid()], array_column($nextDay['items'], 'tradeOrderUuid'));
    }

    public function testCancelCapabilityMatchesSessionRulesAndHistoricalOrdersAreNotCancellable(): void
    {
        $counter = (new Counter())->setStoreUuid($this->store->getUuid())->setCode('C01')->setName('Counter');
        $historicalCounter = (new Counter())->setStoreUuid($this->store->getUuid())->setCode('D01')->setName('Historical counter');
        $this->em->persist($counter);
        $this->em->persist($historicalCounter);
        $this->em->flush();

        $eligible = $this->eligibleOrder($this->store, $counter, false, 'eligible');
        $withInvoice = $this->eligibleOrder($this->store, $counter, false, 'invoiced');
        $invoice = (new Invoice())->setSourceType('trade_order')->setSourceId($withInvoice->getUuid())->setScene('order')
            ->setStatus(Invoice::STATUS_PENDING)->setAmount(1000)->setCurrency('CNY');
        $withInvoice->setInvoiceId($invoice->getUuid())->setPaymentStatus(Invoice::STATUS_PENDING);
        $this->em->persist($invoice);

        $historical = $this->eligibleOrder($this->store, $historicalCounter, true, 'historical');
        $unbound = $this->eligibleOrder($this->store, null, false, 'unbound');
        $this->em->flush();
        $this->em->clear();

        $eligibleRow = $this->data($this->request('GET', '/trade-orders/'.$eligible->getUuid()));
        self::assertTrue($eligibleRow['canCancel']);
        self::assertNull($eligibleRow['cancelBlockedReason']);
        $invoiceRow = $this->data($this->request('GET', '/trade-orders/'.$withInvoice->getUuid()));
        self::assertFalse($invoiceRow['canCancel']);
        self::assertSame('payment_started', $invoiceRow['cancelBlockedReason']);
        $historicalRow = $this->data($this->request('GET', '/trade-orders/'.$historical->getUuid()));
        self::assertFalse($historicalRow['canCancel']);
        self::assertSame('order_ineligible', $historicalRow['cancelBlockedReason']);
        self::assertNotNull($historicalRow['counter']);
        self::assertNotNull($historicalRow['counterSessionUuid']);
        $unboundRow = $this->data($this->request('GET', '/trade-orders/'.$unbound->getUuid()));
        self::assertFalse($unboundRow['canCancel']);
        self::assertSame('order_ineligible', $unboundRow['cancelBlockedReason']);
    }

    private function eligibleOrder(Store $store, ?Counter $counter, bool $endSession, string $name): Order
    {
        $order = $this->newOrder($store, 'confirmed', [
            '_store' => ['uuid' => $store->getUuid()],
            'orderLabel' => $name,
        ]);
        $storeOrder = $this->newStoreOrder($store, $order);
        $this->em->persist($storeOrder);
        $this->em->persist(new TradeOutboxMessage('trade.order.created.v1', 'trade_order', $order->getUuid(), [
            'store' => ['uuid' => $store->getUuid(), 'requireInventory' => false],
        ]));
        if ($counter instanceof Counter) {
            $binding = $this->bind($order, $counter);
            if ($endSession) {
                $session = $binding->getCounterSession();
                self::assertInstanceOf(CounterSession::class, $session);
                $session->end();
                $this->em->flush();
            }
        } else {
            $this->em->flush();
        }
        return $order;
    }

    private function newOrder(Store $store, string $status, array $metadata = [], int $totalAmount = 1000, string $currency = 'CNY', ?string $notes = null, ?\DateTimeImmutable $createdAt = null): Order
    {
        $order = (new Order())->setStatus($status)->setTotalAmount($totalAmount)->setCurrency($currency)
            ->setMetadata($metadata === [] ? null : $metadata)->setNotes($notes);
        $this->em->persist($order);
        if ($createdAt instanceof \DateTimeImmutable) {
            $this->em->flush();
            $this->em->getConnection()->executeStatement(
                'UPDATE trade_order SET created_at = ? WHERE uuid = ?',
                [$createdAt->format('Y-m-d H:i:s'), $order->getUuid()],
            );
        }
        $this->em->persist(new OrderStoreLifecycle($order->getUuid(), $store->getUuid()));
        return $order;
    }

    private function newStoreOrder(Store $store, Order $order, string $status = StoreOrder::STATUS_PENDING_VALIDATION): StoreOrder
    {
        $storeOrder = new StoreOrder($store, $order->getUuid(), $store->getCode(), $store->getName(), null, $store->getCurrency(), $order->getTotalAmount(), ['items' => []]);
        if ($status !== StoreOrder::STATUS_PENDING_VALIDATION) $storeOrder->setOperationalStatus($status);
        return $storeOrder;
    }

    private function bind(Order $order, Counter $counter): OrderCounter
    {
        $binding = (new OrderCounter())->setCounter($counter)->setStoreUuid($counter->getStoreUuid())->setTradeOrderUuid($order->getUuid());
        $this->em->persist($binding);
        $this->em->wrapInTransaction(static function (): void {});
        return $binding;
    }

    private function setCreatedAt(Order $order, string $localTime, string $timezone): void
    {
        $utc = (new \DateTimeImmutable($localTime, new \DateTimeZone($timezone)))->setTimezone(new \DateTimeZone('UTC'));
        $this->em->getConnection()->executeStatement(
            'UPDATE trade_order SET created_at = ? WHERE uuid = ?',
            [$utc->format('Y-m-d H:i:s'), $order->getUuid()],
        );
    }

    private function request(string $method, string $path, ?string $storeUuid = null, ?string $token = null): Response
    {
        $headers = ['CONTENT_TYPE' => 'application/json'];
        $actualToken = $token === null ? $this->token : $token;
        if ($actualToken !== '') $headers['HTTP_AUTHORIZATION'] = 'Bearer '.$actualToken;
        $prefix = '/api/v1/store/'.($storeUuid ?? $this->store->getUuid());
        return self::$kernel->handle(Request::create($prefix.$path, $method, [], [], [], $headers));
    }

    /** @return array<string, mixed> */
    private function data(Response $response): array
    {
        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        return json_decode((string) $response->getContent(), true, 512, JSON_THROW_ON_ERROR)['data'];
    }
}
