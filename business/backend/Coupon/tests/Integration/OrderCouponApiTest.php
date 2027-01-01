<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Tests\Integration;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Inventory\Entity\Reservation;
use App\Payment\Entity\Invoice;
use App\Payment\Service\InvoiceServiceInterface;
use App\Promotion\Entity\Promotion;
use App\Promotion\Service\PromotionTemplateServiceInterface;
use App\Store\Entity\Product;
use App\Store\Entity\Specification;
use App\Store\Entity\Store;
use App\Store\Entity\StoreOrder;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderItem;
use App\Trade\Service\OrderServiceInterface;
use Doctrine\DBAL\Exception\RetryableException;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Counter\Entity\OrderMerge;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Service\CouponIssuer;
use NsUltimate\Business\Coupon\Service\OrderCouponRepricingService;
use NsUltimate\Business\Coupon\Type\CategoryVoucherHandler;
use NsUltimate\Business\Coupon\Type\CouponTypeRegistry;
use NsUltimate\Business\Coupon\Type\FixedReductionHandler;
use NsUltimate\Business\Coupon\Type\FreeOrderHandler;
use NsUltimate\Business\Coupon\Type\ProductQuantityHandler;
use NsUltimate\Business\Coupon\Type\SecondHalfPriceHandler;
use NsUltimate\Business\HuifuFin\Entity\HuifuPaymentAttempt;
use NsUltimate\Business\Inventory\Service\OrderInventoryAvailability;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpException;

final class OrderCouponApiTest extends KernelTestCase
{
    private EntityManagerInterface $em;
    private Store $store;
    private User $admin;
    private User $customer;
    private User $other;
    private string $adminToken;
    private string $customerToken;
    private string $otherToken;
    private int $specificationId;
    private string $specificationUuid;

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

        $this->store = new Store('REPRICE-STORE', 'Reprice store');
        $this->store->activate();
        $this->store->setSettings(['order' => ['requireAcceptance' => false]]);
        $this->admin = (new User())->setUsername('reprice-admin')->setEmail('reprice-admin@example.test')->setRoles(['ROLE_ADMIN']);
        $this->customer = (new User())->setUsername('reprice-customer')->setEmail('reprice-customer@example.test');
        $this->other = (new User())->setUsername('reprice-other')->setEmail('reprice-other@example.test');
        $product = (new Product($this->store))->setName('Reprice tea');
        $specification = (new Specification())->setProduct($product)->setName('Large')->setPrice(10000);
        foreach ([$this->store, $this->admin, $this->customer, $this->other, $product, $specification] as $entity) {
            $this->em->persist($entity);
        }
        $this->em->flush();
        $this->specificationId = $specification->getId();
        $this->specificationUuid = $specification->getUuid();
        $tokens = self::getContainer()->get(TokenManager::class);
        $this->adminToken = $tokens->createAccessToken($this->admin);
        $this->customerToken = $tokens->createAccessToken($this->customer);
        $this->otherToken = $tokens->createAccessToken($this->other);
    }

    public function testOwnerApplySwitchReapplyClearAndPaidRedemption(): void
    {
        $order = $this->createConfirmedOrder();
        $orderUuid = $order['uuid'];
        $first = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1500, 'min_spend' => 0]);
        $second = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 2500, 'min_spend' => 0]);

        $applied = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $first]);
        self::assertSame(200, $applied->getStatusCode(), $applied->getContent());
        $projection = $this->data($applied);
        self::assertSame(18500, $projection['totalAmount']);
        self::assertSame(18500, $projection['amount']);
        self::assertSame(20000, $projection['originalAmount']);
        self::assertSame(1500, $projection['discountAmount']);
        self::assertSame([['name' => 'Test fixed_reduction', 'type' => 'coupon', 'amount' => 1500]], $projection['discounts']);
        self::assertSame('confirmed', $projection['status']);
        self::assertNull($projection['invoice']);

        $public = $this->request('GET', '/api/v1/public/orders/'.$orderUuid.'/payment', null, $this->customerToken);
        self::assertSame(200, $public->getStatusCode(), $public->getContent());
        self::assertSame($projection, $this->data($public));

        $this->em->clear();
        $orderEntity = $this->order($orderUuid);
        self::assertSame(18500, $orderEntity->getTotalAmount());
        self::assertSame('kept', $orderEntity->getMetadata()['custom'] ?? null);
        self::assertSame('keep', $orderEntity->getMetadata()['delivery']['note'] ?? null);
        self::assertSame($first, $orderEntity->getMetadata()['_coupon']['userCouponUuid'] ?? null);
        self::assertSame(1500, $orderEntity->getMetadata()['_coupon']['discountAmount'] ?? null);
        self::assertSame(1, $orderEntity->getItems()->count());
        $item = $orderEntity->getItems()->first();
        self::assertInstanceOf(OrderItem::class, $item);
        self::assertSame(10000, $item->getUnitPrice());
        self::assertSame(20000, $item->getPrice());
        self::assertSame(UserCoupon::STATUS_LOCKED, $this->userCoupon($first)->getStatus());
        self::assertSame($orderUuid, $this->userCoupon($first)->getLockedOrderUuid());
        self::assertCount(1, $this->redemptions($orderUuid));
        self::assertSame(CouponRedemption::STATUS_LOCKED, $this->redemptions($orderUuid)[0]->getStatus());

        $idempotent = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $first]);
        self::assertSame(200, $idempotent->getStatusCode(), $idempotent->getContent());
        self::assertSame(18500, $this->data($idempotent)['totalAmount']);
        $this->em->clear();
        self::assertCount(1, $this->redemptions($orderUuid));
        self::assertSame(UserCoupon::STATUS_LOCKED, $this->userCoupon($first)->getStatus());

        $switched = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $second]);
        self::assertSame(200, $switched->getStatusCode(), $switched->getContent());
        self::assertSame(17500, $this->data($switched)['totalAmount']);
        self::assertSame(2500, $this->data($switched)['discountAmount']);
        $this->em->clear();
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($first)->getStatus());
        self::assertNull($this->userCoupon($first)->getLockedOrderUuid());
        self::assertSame(UserCoupon::STATUS_LOCKED, $this->userCoupon($second)->getStatus());
        self::assertSame($orderUuid, $this->userCoupon($second)->getLockedOrderUuid());
        $redemptions = $this->redemptions($orderUuid);
        self::assertCount(2, $redemptions);
        self::assertSame(CouponRedemption::STATUS_RELEASED, $redemptions[0]->getStatus());
        self::assertSame(CouponRedemption::STATUS_LOCKED, $redemptions[1]->getStatus());

        $reapplied = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $first]);
        self::assertSame(200, $reapplied->getStatusCode(), $reapplied->getContent());
        self::assertSame(18500, $this->data($reapplied)['totalAmount']);
        $this->em->clear();
        self::assertCount(3, $this->redemptions($orderUuid));
        $firstRows = array_values(array_filter($this->redemptions($orderUuid), static fn(CouponRedemption $row): bool => $row->getUserCoupon()->getUuid() === $first));
        self::assertCount(2, $firstRows);
        self::assertSame(
            [CouponRedemption::STATUS_RELEASED, CouponRedemption::STATUS_LOCKED],
            array_map(static fn(CouponRedemption $row): string => $row->getStatus(), $firstRows),
        );
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($second)->getStatus());
        self::assertSame(UserCoupon::STATUS_LOCKED, $this->userCoupon($first)->getStatus());

        $cleared = $this->couponRequest('DELETE', $orderUuid, null);
        self::assertSame(200, $cleared->getStatusCode(), $cleared->getContent());
        $clearedData = $this->data($cleared);
        self::assertSame(20000, $clearedData['totalAmount']);
        self::assertSame(20000, $clearedData['originalAmount']);
        self::assertSame(0, $clearedData['discountAmount']);
        self::assertSame([], $clearedData['discounts']);
        $this->em->clear();
        $orderEntity = $this->order($orderUuid);
        self::assertSame(20000, $orderEntity->getTotalAmount());
        self::assertArrayNotHasKey('_coupon', $orderEntity->getMetadata() ?? []);
        self::assertSame('kept', $orderEntity->getMetadata()['custom'] ?? null);
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($first)->getStatus());
        self::assertCount(3, $this->redemptions($orderUuid));
        foreach ($this->redemptions($orderUuid) as $redemption) {
            self::assertSame(CouponRedemption::STATUS_RELEASED, $redemption->getStatus());
        }
        $clearedIdempotent = $this->couponRequest('DELETE', $orderUuid, null);
        self::assertSame(200, $clearedIdempotent->getStatusCode(), $clearedIdempotent->getContent());
        self::assertSame(20000, $this->data($clearedIdempotent)['totalAmount']);

        self::assertSame(200, $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $second])->getStatusCode());
        $payment = $this->request('POST', '/api/v1/app/orders/'.$orderUuid.'/payment', [
            'payment' => 'mock',
            'autoPaid' => true,
        ], $this->customerToken);
        self::assertSame(200, $payment->getStatusCode(), $payment->getContent());
        $this->em->clear();
        self::assertSame(Order::STATUS_PAID, $this->order($orderUuid)->getStatus());
        self::assertSame(UserCoupon::STATUS_REDEEMED, $this->userCoupon($second)->getStatus());
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($first)->getStatus());
        $secondRows = array_values(array_filter($this->redemptions($orderUuid), static fn(CouponRedemption $row): bool => $row->getUserCoupon()->getUuid() === $second));
        self::assertSame(UserCoupon::STATUS_REDEEMED, $secondRows[array_key_last($secondRows)]->getStatus());
        $invoices = $this->em->getRepository(Invoice::class)->findBy(['sourceType' => 'trade_order', 'sourceId' => $orderUuid], ['id' => 'ASC']);
        self::assertCount(1, $invoices);
        self::assertSame(17500, $invoices[0]->getAmount());
        self::assertSame(Invoice::STATUS_PAID, $invoices[0]->getStatus());
    }

    public function testOrderCancellationReleasesTheRepricedCoupon(): void
    {
        $order = $this->createConfirmedOrder();
        $orderUuid = $order['uuid'];
        $coupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000, 'min_spend' => 0]);
        self::assertSame(200, $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $coupon])->getStatusCode());
        $cancel = $this->request('POST', '/api/v1/manage/orders/'.$orderUuid.'/do/cancel', null, $this->adminToken);
        self::assertSame(200, $cancel->getStatusCode(), $cancel->getContent());
        $this->em->clear();
        self::assertSame(Order::STATUS_CANCELLED, $this->order($orderUuid)->getStatus());
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($coupon)->getStatus());
        self::assertNull($this->userCoupon($coupon)->getLockedOrderUuid());
        self::assertSame(CouponRedemption::STATUS_RELEASED, $this->redemptions($orderUuid)[0]->getStatus());

        $rejected = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $coupon]);
        self::assertSame(409, $rejected->getStatusCode(), $rejected->getContent());
        self::assertStringContainsString('order_not_repriceable', $rejected->getContent());
        $this->em->clear();
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($coupon)->getStatus());
    }

    public function testPendingAndFailedInvoicesAreCancelledUnlinkedAndRepaidAtNewAmount(): void
    {
        $order = $this->createConfirmedOrder();
        $orderUuid = $order['uuid'];
        $pending = $this->attachInvoice($orderUuid, Invoice::STATUS_PENDING);
        $coupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1500, 'min_spend' => 0]);

        $applied = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $coupon]);
        self::assertSame(200, $applied->getStatusCode(), $applied->getContent());
        self::assertSame(18500, $this->data($applied)['totalAmount']);
        self::assertNull($this->data($applied)['invoice']);
        $this->em->clear();
        self::assertSame(Invoice::STATUS_CANCELLED, $this->invoice($pending)->getStatus());
        self::assertNull($this->order($orderUuid)->getInvoiceId());
        self::assertNull($this->order($orderUuid)->getPaymentStatus());

        $public = $this->request('GET', '/api/v1/public/orders/'.$orderUuid.'/payment', null, $this->customerToken);
        self::assertSame(200, $public->getStatusCode(), $public->getContent());
        self::assertSame(18500, $this->data($public)['totalAmount']);
        self::assertNull($this->data($public)['invoice']);

        $payment = $this->request('POST', '/api/v1/app/orders/'.$orderUuid.'/payment', [
            'payment' => 'mock',
            'autoPaid' => true,
        ], $this->customerToken);
        self::assertSame(200, $payment->getStatusCode(), $payment->getContent());
        $this->em->clear();
        $invoices = $this->em->getRepository(Invoice::class)->findBy(['sourceType' => 'trade_order', 'sourceId' => $orderUuid], ['id' => 'ASC']);
        self::assertCount(2, $invoices);
        self::assertSame(Invoice::STATUS_CANCELLED, $invoices[0]->getStatus());
        self::assertSame(20000, $invoices[0]->getAmount());
        self::assertSame(Invoice::STATUS_PAID, $invoices[1]->getStatus());
        self::assertSame(18500, $invoices[1]->getAmount());
        self::assertSame(Order::STATUS_PAID, $this->order($orderUuid)->getStatus());
        self::assertSame(UserCoupon::STATUS_REDEEMED, $this->userCoupon($coupon)->getStatus());

        $failedOrder = $this->createConfirmedOrder();
        $failedUuid = $failedOrder['uuid'];
        $failedInvoice = $this->attachInvoice($failedUuid, Invoice::STATUS_FAILED);
        $failedCoupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000, 'min_spend' => 0]);
        $replaced = $this->couponRequest('POST', $failedUuid, ['userCouponUuid' => $failedCoupon]);
        self::assertSame(200, $replaced->getStatusCode(), $replaced->getContent());
        $this->em->clear();
        self::assertSame(Invoice::STATUS_CANCELLED, $this->invoice($failedInvoice)->getStatus());
        self::assertNull($this->order($failedUuid)->getInvoiceId());
        self::assertSame(UserCoupon::STATUS_LOCKED, $this->userCoupon($failedCoupon)->getStatus());

        $historicalOrder = $this->createConfirmedOrder();
        $historicalUuid = $historicalOrder['uuid'];
        $historicalInvoice = $this->attachInvoice($historicalUuid, Invoice::STATUS_PENDING, linkOrder: false);
        $historicalCoupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 500, 'min_spend' => 0]);
        $historical = $this->couponRequest('POST', $historicalUuid, ['userCouponUuid' => $historicalCoupon]);
        self::assertSame(200, $historical->getStatusCode(), $historical->getContent());
        $this->em->clear();
        self::assertSame(Invoice::STATUS_CANCELLED, $this->invoice($historicalInvoice)->getStatus());
        self::assertNull($this->order($historicalUuid)->getInvoiceId());
    }

    public function testActiveOrSettledInvoicesAndAttemptsBlockRepricingWithoutChanges(): void
    {
        foreach ([Invoice::STATUS_PAYING, Invoice::STATUS_PAID] as $status) {
            $order = $this->createConfirmedOrder();
            $orderUuid = $order['uuid'];
            $invoiceUuid = $this->attachInvoice($orderUuid, $status, payment: $status === Invoice::STATUS_PAYING ? 'huifu' : null);
            $coupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1500, 'min_spend' => 0]);
            $response = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $coupon]);
            self::assertSame(409, $response->getStatusCode(), $response->getContent());
            self::assertStringContainsString($status === Invoice::STATUS_PAYING ? 'order_payment_in_progress' : 'payment_already_settled', $response->getContent());
            $this->em->clear();
            self::assertSame(20000, $this->order($orderUuid)->getTotalAmount());
            self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($coupon)->getStatus());
            self::assertSame($status, $this->invoice($invoiceUuid)->getStatus());
            self::assertSame($invoiceUuid, $this->order($orderUuid)->getInvoiceId());
            self::assertCount(0, $this->redemptions($orderUuid));
        }

        $attemptOrder = $this->createConfirmedOrder();
        $attemptUuid = $attemptOrder['uuid'];
        $attemptInvoiceUuid = $this->attachInvoice($attemptUuid, Invoice::STATUS_PENDING);
        $this->em->clear();
        $attemptInvoice = $this->invoice($attemptInvoiceUuid);
        $attempt = new HuifuPaymentAttempt(
            invoice: $attemptInvoice,
            storeUuid: $this->store->getUuid(),
            reqDate: (new \DateTimeImmutable())->format('Ymd'),
            reqSeqId: 'REPRICE-'.strtoupper(bin2hex(random_bytes(6))),
            amount: 20000,
            currency: 'CNY',
        );
        $attempt->markPending();
        $this->em->persist($attempt);
        $this->em->flush();
        $attemptCoupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000, 'min_spend' => 0]);
        $blocked = $this->couponRequest('POST', $attemptUuid, ['userCouponUuid' => $attemptCoupon]);
        self::assertSame(409, $blocked->getStatusCode(), $blocked->getContent());
        self::assertStringContainsString('order_payment_in_progress', $blocked->getContent());
        $this->em->clear();
        self::assertSame(Order::STATUS_CONFIRMED, $this->order($attemptUuid)->getStatus());
        self::assertSame(20000, $this->order($attemptUuid)->getTotalAmount());
        self::assertSame(Invoice::STATUS_PENDING, $this->invoice($attemptInvoiceUuid)->getStatus());
        self::assertSame(Invoice::STATUS_PENDING, $this->em->getRepository(Invoice::class)->findOneBy(['uuid' => $attemptInvoiceUuid])?->getStatus());
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($attemptCoupon)->getStatus());
        self::assertCount(0, $this->redemptions($attemptUuid));
    }

    public function testValidationFailuresLeaveOrderCouponAndInvoiceUnchanged(): void
    {
        $order = $this->createConfirmedOrder();
        $orderUuid = $order['uuid'];
        $invoiceUuid = $this->attachInvoice($orderUuid, Invoice::STATUS_PENDING);

        $invalidFields = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => UUID::v4(), 'discountAmount' => 1]);
        self::assertSame(400, $invalidFields->getStatusCode(), $invalidFields->getContent());
        self::assertStringContainsString('invalid_fields', $invalidFields->getContent());
        $invalidSelection = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => 'bad']);
        self::assertSame(400, $invalidSelection->getStatusCode(), $invalidSelection->getContent());
        self::assertStringContainsString('coupon_invalid_selection', $invalidSelection->getContent());
        $rawInvalid = self::$kernel->handle(Request::create('/api/v1/app/orders/'.$orderUuid.'/coupon', 'POST', server: [
            'HTTP_AUTHORIZATION' => 'Bearer '.$this->customerToken, 'CONTENT_TYPE' => 'application/json',
        ], content: '{bad'));
        self::assertSame(400, $rawInvalid->getStatusCode());
        self::assertStringContainsString('invalid_json', $rawInvalid->getContent());
        $deleteFields = $this->couponRequest('DELETE', $orderUuid, ['userCouponUuid' => UUID::v4()]);
        self::assertSame(400, $deleteFields->getStatusCode(), $deleteFields->getContent());
        self::assertStringContainsString('invalid_fields', $deleteFields->getContent());

        $nonOwner = $this->request('POST', '/api/v1/app/orders/'.$orderUuid.'/coupon', ['userCouponUuid' => UUID::v4()], $this->otherToken);
        self::assertSame(403, $nonOwner->getStatusCode(), $nonOwner->getContent());
        self::assertStringContainsString('order_not_owned', $nonOwner->getContent());
        $unknown = $this->couponRequest('POST', UUID::v4(), ['userCouponUuid' => UUID::v4()]);
        self::assertSame(404, $unknown->getStatusCode(), $unknown->getContent());
        self::assertStringContainsString('order_not_found', $unknown->getContent());

        $otherCoupon = $this->issueCoupon($this->other, 'fixed_reduction', ['amount' => 1000]);
        $cases = [
            'coupon_not_found' => [UUID::v4(), 400],
            'coupon_not_owned' => [$otherCoupon, 400],
            'coupon_store_mismatch' => [$this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000], 'OTHER-STORE'), 400],
            'coupon_min_spend_not_met' => [$this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000, 'min_spend' => 50000]), 400],
            'coupon_scope_not_matched' => [$this->issueCoupon($this->customer, 'product_quantity', ['scope' => ['specification_uuids' => [UUID::v4()]], 'quantity' => 1]), 400],
        ];
        foreach ($cases as $expected => [$userCouponUuid, $status]) {
            $response = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $userCouponUuid]);
            self::assertSame($status, $response->getStatusCode(), $expected.': '.$response->getContent());
            self::assertStringContainsString($expected, $response->getContent());
        }

        $lockedOrder = $this->createConfirmedOrder();
        $lockedCoupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000]);
        self::assertSame(200, $this->couponRequest('POST', $lockedOrder['uuid'], ['userCouponUuid' => $lockedCoupon])->getStatusCode());
        $lockedResponse = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $lockedCoupon]);
        self::assertSame(409, $lockedResponse->getStatusCode(), $lockedResponse->getContent());
        self::assertStringContainsString('coupon_locked_by_order', $lockedResponse->getContent());

        $redeemedCoupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000]);
        $this->em->clear();
        $redeemed = $this->userCoupon($redeemedCoupon);
        $redeemed->lock(UUID::v4(), new \DateTimeImmutable());
        $redeemed->redeem(new \DateTimeImmutable());
        $this->em->flush();
        $redeemedResponse = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $redeemedCoupon]);
        self::assertSame(400, $redeemedResponse->getStatusCode(), $redeemedResponse->getContent());
        self::assertStringContainsString('coupon_already_redeemed', $redeemedResponse->getContent());

        $voidCoupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000]);
        $this->em->clear();
        $this->userCoupon($voidCoupon)->void(new \DateTimeImmutable());
        $this->em->flush();
        $voidResponse = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $voidCoupon]);
        self::assertSame(400, $voidResponse->getStatusCode(), $voidResponse->getContent());
        self::assertStringContainsString('coupon_not_available', $voidResponse->getContent());

        $expiredCoupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000]);
        $this->em->getConnection()->executeStatement('UPDATE coupon_user_coupon SET valid_until = ? WHERE uuid = ?', ['2020-01-01 00:00:00', $expiredCoupon]);
        $this->em->clear();
        $expiredResponse = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $expiredCoupon]);
        self::assertSame(400, $expiredResponse->getStatusCode(), $expiredResponse->getContent());
        self::assertStringContainsString('coupon_expired', $expiredResponse->getContent());

        $notYetValidCoupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000]);
        $this->em->getConnection()->executeStatement('UPDATE coupon_user_coupon SET valid_from = ? WHERE uuid = ?', ['2099-01-01 00:00:00', $notYetValidCoupon]);
        $this->em->clear();
        $notYetResponse = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $notYetValidCoupon]);
        self::assertSame(400, $notYetResponse->getStatusCode(), $notYetResponse->getContent());
        self::assertStringContainsString('coupon_not_yet_valid', $notYetResponse->getContent());

        $singleOrder = $this->createConfirmedOrder([['specificationId' => $this->specificationId, 'quantity' => 1]]);
        $zeroCoupon = $this->issueCoupon($this->customer, 'second_half_price', []);
        $zeroResponse = $this->couponRequest('POST', $singleOrder['uuid'], ['userCouponUuid' => $zeroCoupon]);
        self::assertSame(400, $zeroResponse->getStatusCode(), $zeroResponse->getContent());
        self::assertStringContainsString('coupon_not_applicable', $zeroResponse->getContent());

        $this->em->clear();
        self::assertSame(20000, $this->order($orderUuid)->getTotalAmount());
        self::assertArrayNotHasKey('_coupon', $this->order($orderUuid)->getMetadata() ?? []);
        self::assertSame(Invoice::STATUS_PENDING, $this->invoice($invoiceUuid)->getStatus());
        self::assertSame($invoiceUuid, $this->order($orderUuid)->getInvoiceId());
        self::assertCount(0, $this->redemptions($orderUuid));

        $storeCoupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000], 'REPRICE-STORE');
        $storeApplied = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $storeCoupon]);
        self::assertSame(200, $storeApplied->getStatusCode(), $storeApplied->getContent());
        self::assertSame(19000, $this->data($storeApplied)['totalAmount']);
    }

    public function testNonPayableStatesAreRejected(): void
    {
        $order = $this->createConfirmedOrder();
        $orderUuid = $order['uuid'];
        $coupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000]);
        foreach (['draft', 'pending', 'paid', 'cancelled', 'refunded', 'merged'] as $status) {
            $this->em->clear();
            $orderEntity = $this->order($orderUuid);
            $orderEntity->setStatus($status);
            $this->em->flush();
            $response = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $coupon]);
            self::assertSame(409, $response->getStatusCode(), $status.': '.$response->getContent());
            self::assertStringContainsString('order_not_repriceable', $response->getContent());
        }
        $this->em->clear();
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($coupon)->getStatus());
        self::assertCount(0, $this->redemptions($orderUuid));

        $paidTimestampOrder = $this->createConfirmedOrder();
        $this->em->clear();
        $paidTimestampEntity = $this->order($paidTimestampOrder['uuid']);
        $paidTimestampEntity->setPaidAt(new \DateTimeImmutable());
        $this->em->flush();
        $response = $this->couponRequest('POST', $paidTimestampOrder['uuid'], ['userCouponUuid' => $coupon]);
        self::assertSame(409, $response->getStatusCode(), $response->getContent());
        self::assertStringContainsString('order_not_repriceable', $response->getContent());
    }

    public function testConfirmedMergeSourceCannotLockCoupon(): void
    {
        $uuid = $this->createConfirmedOrder()['uuid'];
        $this->em->persist(new OrderMerge($uuid, UUID::v4()));
        $this->em->flush();
        $coupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1500, 'min_spend' => 0]);
        $response = $this->couponRequest('POST', $uuid, ['userCouponUuid' => $coupon]);
        self::assertSame(409, $response->getStatusCode(), $response->getContent());
        self::assertStringContainsString('order_not_repriceable', $response->getContent());
        $this->em->clear();
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($coupon)->getStatus());
    }

    public function testExpiredRequiredReservationBlocksRepricing(): void
    {
        $this->store->setSettings(['order' => ['requireAcceptance' => false, 'requireInventory' => true]]);
        $this->em->flush();
        $uuid = $this->createConfirmedOrder()['uuid'];
        $store = $this->em->find(Store::class, $this->store->getId());
        $storeOrder = new StoreOrder($store, $uuid, $store->getCode(), $store->getName(), null, 'CNY', 20000, []);
        $id = UUID::v4();
        $storeOrder->awaitInventory($id);
        $reservation = new Reservation($id, $store->getUuid(), $uuid, $storeOrder->getUuid(), str_repeat('a', 64), new \DateTimeImmutable('+30 minutes'));
        $reservation->confirm();
        $this->em->persist($storeOrder);
        $this->em->persist($reservation);
        $this->em->flush();
        $inventory = new OrderInventoryAvailability($this->em, true);
        self::assertTrue($inventory->hasValidInventory($this->order($uuid)));
        $this->em->getConnection()->executeStatement('UPDATE inventory_reservation SET expires_at = ? WHERE reservation_id = ?', ['2000-01-01 00:00:00', $id]);
        self::assertFalse($inventory->hasValidInventory($this->order($uuid)));
        $coupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1500, 'min_spend' => 0]);
        $service = new OrderCouponRepricingService($this->em, $this->createStub(OrderServiceInterface::class), $this->createStub(InvoiceServiceInterface::class), $inventory);
        try {
            $service->apply($uuid, $this->customer, $coupon);
            self::fail('Expired reservation allowed repricing.');
        } catch (HttpException $error) {
            self::assertSame(409, $error->getStatusCode());
            self::assertSame('order_not_repriceable', $error->getMessage());
        }
        $this->em->clear();
        self::assertSame(20000, $this->order($uuid)->getTotalAmount());
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($coupon)->getStatus());
    }

    public function testUnavailableSpecificationPreservesExistingCouponAndInvoice(): void
    {
        $uuid = $this->createConfirmedOrder()['uuid'];
        $coupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1500, 'min_spend' => 0]);
        self::assertSame(200, $this->couponRequest('POST', $uuid, ['userCouponUuid' => $coupon])->getStatusCode());
        $invoice = $this->attachInvoice($uuid, Invoice::STATUS_PENDING);
        $this->em->find(Specification::class, $this->specificationId)->setStatus(Specification::STATUS_INACTIVE);
        $this->em->flush();
        $response = $this->couponRequest('DELETE', $uuid, null);
        self::assertSame(409, $response->getStatusCode(), $response->getContent());
        self::assertStringContainsString('order_item_unavailable', $response->getContent());
        $this->em->clear();
        self::assertSame(18500, $this->order($uuid)->getTotalAmount());
        self::assertSame(UserCoupon::STATUS_LOCKED, $this->userCoupon($coupon)->getStatus());
        self::assertSame(Invoice::STATUS_PENDING, $this->invoice($invoice)->getStatus());
    }

    public function testRetryableDatabaseFailureRollsBackAndReturnsConflict(): void
    {
        $uuid = $this->createConfirmedOrder()['uuid'];
        $coupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1500, 'min_spend' => 0]);
        $orders = $this->createStub(OrderServiceInterface::class);
        $failure = new class extends \RuntimeException implements RetryableException {};
        $orders->method('calculatePrices')->willThrowException($failure);
        $service = new OrderCouponRepricingService($this->em, $orders, $this->createStub(InvoiceServiceInterface::class), new OrderInventoryAvailability($this->em, false));
        try {
            $service->apply($uuid, $this->customer, $coupon);
            self::fail('Expected a retryable conflict.');
        } catch (HttpException $error) {
            self::assertSame(409, $error->getStatusCode());
            self::assertSame('order_coupon_conflict', $error->getMessage());
            self::assertSame($failure, $error->getPrevious());
        }
        self::assertFalse($this->em->getConnection()->isTransactionActive());
        $this->em->clear();
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->userCoupon($coupon)->getStatus());
        self::assertCount(0, $this->redemptions($uuid));
    }

    public function testRepricingUsesCurrentServerPriceAndPromotionRules(): void
    {
        $order = $this->createConfirmedOrder();
        $orderUuid = $order['uuid'];
        $this->em->clear();
        $specification = $this->em->getRepository(Specification::class)->findOneBy(['uuid' => $this->specificationUuid]);
        self::assertInstanceOf(Specification::class, $specification);
        $specification->setPrice(12000);
        $templates = self::getContainer()->get(PromotionTemplateServiceInterface::class);
        $template = $templates->update($templates->new(), [
            'name' => '20 percent off',
            'type' => 'discount',
            'phase' => 1,
            'enabled' => true,
            'dsl' => "type: discount\nphase: outer\ndo:\n  discount order 80%\n",
        ]);
        $promotion = (new Promotion())->setName('Store campaign')->setTemplate($template)->setEnabled(true);
        $this->em->persist($promotion);
        $this->em->flush();
        $coupon = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1500, 'min_spend' => 0]);

        $response = $this->couponRequest('POST', $orderUuid, ['userCouponUuid' => $coupon]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent());
        $projection = $this->data($response);
        self::assertSame(17700, $projection['totalAmount']);
        self::assertSame(24000, $projection['originalAmount']);
        self::assertSame(6300, $projection['discountAmount']);
        self::assertSame([
            ['name' => 'Store campaign', 'type' => 'discount', 'amount' => 4800],
            ['name' => 'Test fixed_reduction', 'type' => 'coupon', 'amount' => 1500],
        ], $projection['discounts']);
        self::assertSame(24000, $projection['items'][0]['unitPrice'] * $projection['items'][0]['quantity']);
        self::assertSame(24000, $projection['items'][0]['amount']);
        $this->em->clear();
        $orderEntity = $this->order($orderUuid);
        self::assertSame(17700, $orderEntity->getTotalAmount());
        self::assertSame(4800, $orderEntity->getMetadata()['_promotion']['applied'][0]['amount'] ?? null);
        self::assertSame(1500, $orderEntity->getMetadata()['_coupon']['discountAmount'] ?? null);
        $item = $orderEntity->getItems()->first();
        self::assertInstanceOf(OrderItem::class, $item);
        self::assertSame(12000, $item->getUnitPrice());
        self::assertSame(24000, $item->getPrice());
    }

    private function createConfirmedOrder(?array $items = null): array
    {
        $response = $this->request('POST', '/api/v1/app/orders', [
            'items' => $items ?? [['specificationId' => $this->specificationId, 'quantity' => 2]],
            'metadata' => ['custom' => 'kept', 'delivery' => ['note' => 'keep']],
        ], $this->customerToken, ['HTTP_X_STORE_CODE' => $this->store->getCode()]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        $order = $this->data($response);
        $confirm = $this->request('POST', '/api/v1/app/orders/'.$order['uuid'].'/confirm', null, $this->customerToken);
        self::assertSame(200, $confirm->getStatusCode(), $confirm->getContent());
        $this->em->clear();

        return $order;
    }

    private function attachInvoice(string $orderUuid, string $status, ?string $payment = null, bool $linkOrder = true): string
    {
        $this->em->clear();
        $order = $this->order($orderUuid);
        $payer = $this->em->getRepository(User::class)->findOneBy(['uuid' => $this->customer->getUuid()]);
        self::assertInstanceOf(User::class, $payer);
        $invoice = (new Invoice())
            ->setSourceType('trade_order')
            ->setSourceId($orderUuid)
            ->setScene(Invoice::SCENE_ORDER)
            ->setAmount($order->getTotalAmount())
            ->setCurrency($order->getCurrency())
            ->setPayer($payer)
            ->setStatus($status);
        if ($payment !== null) {
            $invoice->setPayment($payment);
        }
        $this->em->persist($invoice);
        if ($linkOrder) {
            $order->setInvoiceId($invoice->getUuid())
                ->setInvoiceNo($invoice->getOutTradeNo())
                ->setPaymentStatus($status);
        }
        $this->em->flush();
        $uuid = $invoice->getUuid();
        $this->em->clear();

        return $uuid;
    }

    /** @param array<mixed>|null $body */
    private function couponRequest(string $method, string $orderUuid, ?array $body): Response
    {
        return $this->request($method, '/api/v1/app/orders/'.$orderUuid.'/coupon', $body, $this->customerToken);
    }

    private function issueCoupon(User $user, string $type, array $config, string $storeCode = ''): string
    {
        $registry = new CouponTypeRegistry([
            new FixedReductionHandler(),
            new FreeOrderHandler(),
            new SecondHalfPriceHandler(),
            new ProductQuantityHandler(),
            new CategoryVoucherHandler(),
        ]);
        $managedUser = $this->em->getRepository(User::class)->findOneBy(['uuid' => $user->getUuid()]);
        self::assertInstanceOf(User::class, $managedUser);
        $coupon = (new Coupon())
            ->setName('Test '.$type)
            ->setType($type)
            ->setConfig($registry->get($type)->validateConfig($config))
            ->setEnabled(true)
            ->setStoreCode($storeCode);
        $this->em->persist($coupon);
        $this->em->flush();

        return (new CouponIssuer($this->em, $registry))->issue($coupon, $managedUser)->getUuid();
    }

    private function order(string $uuid): Order
    {
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $uuid]);
        self::assertInstanceOf(Order::class, $order);

        return $order;
    }

    private function userCoupon(string $uuid): UserCoupon
    {
        $coupon = $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => $uuid]);
        self::assertInstanceOf(UserCoupon::class, $coupon);

        return $coupon;
    }

    private function invoice(string $uuid): Invoice
    {
        $invoice = $this->em->getRepository(Invoice::class)->findOneBy(['uuid' => $uuid]);
        self::assertInstanceOf(Invoice::class, $invoice);

        return $invoice;
    }

    /** @return list<CouponRedemption> */
    private function redemptions(string $orderUuid): array
    {
        return array_values($this->em->getRepository(CouponRedemption::class)->findBy(['orderUuid' => $orderUuid], ['id' => 'ASC']));
    }

    /**
     * @param array<mixed>|null $body
     * @param array<string, string> $headers
     */
    private function request(string $method, string $path, ?array $body, ?string $token = null, array $headers = []): Response
    {
        $server = ['CONTENT_TYPE' => 'application/json'] + $headers;
        if ($token !== null) {
            $server['HTTP_AUTHORIZATION'] = 'Bearer '.$token;
        }

        return self::$kernel->handle(Request::create($path, $method,
            server: $server,
            content: $body === null ? '' : json_encode($body, JSON_THROW_ON_ERROR)));
    }

    /** @return array<mixed> */
    private function data(Response $response): array
    {
        return json_decode((string) $response->getContent(), true, flags: JSON_THROW_ON_ERROR)['data'];
    }
}
