<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Tests\Integration;

use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Payment\Entity\Invoice;
use App\Store\Entity\Product;
use App\Store\Entity\ProductCategory;
use App\Store\Entity\Specification;
use App\Trade\Entity\Order;
use App\Trade\Service\OrderServiceInterface;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Service\CouponIssuer;
use NsUltimate\Business\Coupon\Service\CouponLifecycleService;
use NsUltimate\Business\Coupon\Service\CouponOrderSnapshot;
use NsUltimate\Business\Coupon\Type\CategoryVoucherHandler;
use NsUltimate\Business\Coupon\Type\CouponTypeRegistry;
use NsUltimate\Business\Coupon\Type\FixedReductionHandler;
use NsUltimate\Business\Coupon\Type\FreeOrderHandler;
use NsUltimate\Business\Coupon\Type\ProductQuantityHandler;
use NsUltimate\Business\Coupon\Type\SecondHalfPriceHandler;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Workflow\WorkflowInterface;

final class CouponOrderLifecycleTest extends KernelTestCase
{
    private EntityManagerInterface $em;
    private User $admin;
    private User $customer;
    private string $adminToken;
    private string $customerToken;
    private Specification $spec;
    private ProductCategory $category;
    private string $categoryUuid;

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

        $this->admin = (new User())->setUsername('coupon-admin')->setEmail('coupon-admin@example.test')->setRoles(['ROLE_ADMIN']);
        $this->customer = (new User())->setUsername('coupon-customer')->setEmail('coupon-customer@example.test');
        $this->category = (new ProductCategory('Drinks', 'drinks'));
        $product = (new Product())->setName('Coffee')->setCategory($this->category);
        $this->spec = (new Specification())->setProduct($product)->setName('Large')->setPrice(10000);
        foreach ([$this->admin, $this->customer, $this->category, $product, $this->spec] as $entity) {
            $this->em->persist($entity);
        }
        $this->em->flush();
        $this->categoryUuid = $this->category->getUuid();
        $tokens = self::getContainer()->get(TokenManager::class);
        $this->adminToken = $tokens->createAccessToken($this->admin);
        $this->customerToken = $tokens->createAccessToken($this->customer);
    }

    public function testQuoteDoesNotConsumeAndOrderCreationLocksWithSnapshotAndProtectsMetadata(): void
    {
        $userCoupon = $this->issueCoupon('fixed_reduction', ['amount' => 2500, 'min_spend' => 0]);
        $quote = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 2]],
            'meta' => ['coupon' => ['userCouponUuid' => $userCoupon->getUuid()]],
        ], $this->customerToken);
        self::assertSame(200, $quote->getStatusCode(), $quote->getContent());
        $quoted = $this->data($quote);
        self::assertSame(17500, $quoted['totalAmount']);
        self::assertSame(2500, $quoted['meta']['coupon']['discountAmount']);
        self::assertSame('fixed_reduction', $quoted['meta']['coupon']['type']);
        $this->em->clear();
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $this->reloadCoupon($userCoupon->getUuid())->getStatus());

        $created = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 2]],
            'meta' => ['coupon' => ['userCouponUuid' => $userCoupon->getUuid()]],
            'metadata' => ['custom' => 'kept', '_coupon' => ['userCouponUuid' => 'forged', 'discountAmount' => 999999, 'currency' => 'CNY']],
        ], $this->customerToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        $order = $this->data($created);
        self::assertSame(17500, $order['totalAmount']);
        self::assertSame($userCoupon->getUuid(), $order['metadata']['_coupon']['userCouponUuid']);
        self::assertSame(2500, $order['metadata']['_coupon']['discountAmount']);
        self::assertSame('kept', $order['metadata']['custom']);

        $this->em->clear();
        $locked = $this->reloadCoupon($userCoupon->getUuid());
        self::assertSame(UserCoupon::STATUS_LOCKED, $locked->getStatus());
        self::assertSame($order['uuid'], $locked->getLockedOrderUuid());
        $redemption = $this->em->getRepository(CouponRedemption::class)->findOneBy(['orderUuid' => $order['uuid']]);
        self::assertInstanceOf(CouponRedemption::class, $redemption);
        self::assertSame(CouponRedemption::STATUS_LOCKED, $redemption->getStatus());
        self::assertSame(2500, $redemption->getDiscountAmount());

        // A second order cannot reuse the locked coupon.
        $second = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $userCoupon->getUuid()]],
        ], $this->customerToken);
        self::assertSame(400, $second->getStatusCode(), $second->getContent());
        self::assertStringContainsString('coupon_not_available', $second->getContent());
        self::assertSame(1, $this->em->getRepository(Order::class)->count([]));
    }

    public function testCancellationReleasesCouponAndPaymentRedeemsWithoutRestoringOnRefund(): void
    {
        $userCoupon = $this->issueCoupon('fixed_reduction', ['amount' => 1000, 'min_spend' => 0]);
        $created = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $userCoupon->getUuid()]],
        ], $this->customerToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        $orderUuid = $this->data($created)['uuid'];
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $orderUuid]);
        self::assertInstanceOf(Order::class, $order);
        $workflow = self::getContainer()->get('state_machine.order');
        self::assertInstanceOf(WorkflowInterface::class, $workflow);

        self::getContainer()->get(OrderServiceInterface::class)->wrapInTransaction(function () use ($workflow, $order): void {
            $workflow->apply($order, 'cancel');
        });
        $this->em->clear();
        $released = $this->reloadCoupon($userCoupon->getUuid());
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $released->getStatus());
        self::assertNull($released->getLockedOrderUuid());
        $releasedRedemption = $this->em->getRepository(CouponRedemption::class)->findOneBy(['orderUuid' => $orderUuid]);
        self::assertSame(CouponRedemption::STATUS_RELEASED, $releasedRedemption->getStatus());

        $second = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $userCoupon->getUuid()]],
        ], $this->customerToken);
        self::assertSame(201, $second->getStatusCode(), $second->getContent());
        $secondUuid = $this->data($second)['uuid'];
        $secondOrder = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $secondUuid]);
        self::assertInstanceOf(Order::class, $secondOrder);
        self::getContainer()->get(OrderServiceInterface::class)->wrapInTransaction(function () use ($workflow, $secondOrder): void {
            $workflow->apply($secondOrder, 'submit');
            $workflow->apply($secondOrder, 'confirm');
            $workflow->apply($secondOrder, 'pay');
        });
        $this->em->clear();
        $redeemed = $this->reloadCoupon($userCoupon->getUuid());
        self::assertSame(UserCoupon::STATUS_REDEEMED, $redeemed->getStatus());
        $redeemedRow = $this->em->getRepository(CouponRedemption::class)->findOneBy(['orderUuid' => $secondUuid]);
        self::assertSame(CouponRedemption::STATUS_REDEEMED, $redeemedRow->getStatus());

        // Duplicate lifecycle processing is idempotent.
        $lifecycle = self::getContainer()->get(CouponLifecycleService::class);
        $secondOrder = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $secondUuid]);
        $lifecycle->redeemForOrder($secondOrder, true);
        self::assertSame(2, $this->em->getRepository(CouponRedemption::class)->count([]));
        self::assertSame(UserCoupon::STATUS_REDEEMED, $this->reloadCoupon($userCoupon->getUuid())->getStatus());

        self::getContainer()->get(OrderServiceInterface::class)->wrapInTransaction(function () use ($workflow, $secondOrder): void {
            $workflow->apply($secondOrder, 'refund');
        });
        $this->em->clear();
        self::assertSame(UserCoupon::STATUS_REDEEMED, $this->reloadCoupon($userCoupon->getUuid())->getStatus());
        $refundedRow = $this->em->getRepository(CouponRedemption::class)->findOneBy(['orderUuid' => $secondUuid]);
        self::assertSame(CouponRedemption::STATUS_REFUNDED, $refundedRow->getStatus());
    }

    public function testExpiredLockedCouponIsVoidedOnCancellationAndRepeatedReleaseIsIdempotent(): void
    {
        $userCoupon = $this->issueCoupon('fixed_reduction', ['amount' => 1000, 'min_spend' => 0]);
        $created = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $userCoupon->getUuid()]],
        ], $this->customerToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        $orderUuid = $this->data($created)['uuid'];
        $this->em->getConnection()->executeStatement(
            'UPDATE coupon_user_coupon SET valid_until = :until WHERE uuid = :uuid',
            ['until' => '2020-01-01 00:00:00', 'uuid' => $userCoupon->getUuid()],
        );
        $this->em->clear();
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $orderUuid]);
        $workflow = self::getContainer()->get('state_machine.order');
        self::getContainer()->get(OrderServiceInterface::class)->wrapInTransaction(function () use ($workflow, $order): void {
            $workflow->apply($order, 'cancel');
        });
        $this->em->clear();
        $voided = $this->reloadCoupon($userCoupon->getUuid());
        self::assertSame(UserCoupon::STATUS_VOID, $voided->getStatus());
        self::assertNotNull($voided->getVoidedAt());
        self::assertNull($voided->getLockedOrderUuid());
        $redemption = $this->em->getRepository(CouponRedemption::class)->findOneBy(['orderUuid' => $orderUuid]);
        self::assertSame(CouponRedemption::STATUS_RELEASED, $redemption->getStatus());
        $releasedAt = $redemption->getReleasedAt();

        $lifecycle = self::getContainer()->get(CouponLifecycleService::class);
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $orderUuid]);
        $lifecycle->releaseForOrder($order, true);
        $lifecycle->releaseForOrder($order, true);
        $this->em->clear();
        self::assertSame(1, $this->em->getRepository(CouponRedemption::class)->count([]));
        $again = $this->em->getRepository(CouponRedemption::class)->findOneBy(['orderUuid' => $orderUuid]);
        self::assertSame($releasedAt->format(\DATE_ATOM), $again->getReleasedAt()?->format(\DATE_ATOM));
        self::assertSame(UserCoupon::STATUS_VOID, $this->reloadCoupon($userCoupon->getUuid())->getStatus());
    }

    public function testLockFailureRollsBackOrderWhenTwoQuotesRace(): void
    {
        $userCoupon = $this->issueCoupon('free_order', []);
        $this->customerToken = self::getContainer()->get(TokenManager::class)->createAccessToken($this->customer);
        $meta = ['coupon' => ['userCouponUuid' => $userCoupon->getUuid()]];
        $quoteResponse = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => $meta,
        ], $this->customerToken);
        self::assertSame(200, $quoteResponse->getStatusCode(), $quoteResponse->getContent());
        $quote = $this->data($quoteResponse);
        $snapshot = CouponOrderSnapshot::fromPricingMeta($quote['meta']);
        self::assertNotNull($snapshot);
        $metadata = CouponOrderSnapshot::attach([], $snapshot);

        $orders = self::getContainer()->get(OrderServiceInterface::class);
        $customerId = $this->customer->getId();
        $first = $orders->createOrder($quote['items'], ['id' => $customerId], $quote['totalAmount'], 'CNY', null, $metadata);
        self::assertSame(UserCoupon::STATUS_LOCKED, $this->reloadCoupon($userCoupon->getUuid())->getStatus());
        try {
            $orders->createOrder($quote['items'], ['id' => $customerId], $quote['totalAmount'], 'CNY', null, $metadata);
            self::fail('The locked coupon must not be usable by a second order.');
        } catch (CouponException $error) {
            self::assertSame('coupon_not_available', $error->reason);
        }
        $this->em->clear();
        self::assertSame(1, $this->em->getRepository(Order::class)->count([]));
        self::assertSame($first->getUuid(), $this->em->getRepository(Order::class)->findOneBy([], ['id' => 'ASC'])->getUuid());
    }

    public function testZeroPayableOrderSettlesAndRedeemsCouponThroughHuifuPaymentRoute(): void
    {
        $userCoupon = $this->issueCoupon('free_order', []);
        $created = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $userCoupon->getUuid()]],
        ], $this->customerToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        $orderUuid = $this->data($created)['uuid'];
        self::assertSame(0, $this->data($created)['totalAmount']);
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $orderUuid]);
        $workflow = self::getContainer()->get('state_machine.order');
        self::getContainer()->get(OrderServiceInterface::class)->wrapInTransaction(function () use ($workflow, $order): void {
            $workflow->apply($order, 'submit');
            $workflow->apply($order, 'confirm');
        });
        $this->em->clear();

        $payment = $this->request('POST', '/api/v1/app/orders/'.$orderUuid.'/payment', [
            'payment' => 'huifu',
        ], $this->customerToken);
        self::assertSame(200, $payment->getStatusCode(), $payment->getContent());
        $this->em->clear();
        $paid = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $orderUuid]);
        self::assertInstanceOf(Order::class, $paid);
        self::assertSame(Order::STATUS_PAID, $paid->getStatus());
        self::assertSame('wallet', $paid->getPaymentMethod());
        self::assertNotNull($paid->getPaidAt());
        $invoice = $this->em->getRepository(Invoice::class)->findOneBy(['uuid' => $paid->getInvoiceId()]);
        self::assertInstanceOf(Invoice::class, $invoice);
        self::assertSame(Invoice::STATUS_PAID, $invoice->getStatus());
        self::assertSame(0, $invoice->getAmount());
        self::assertSame(UserCoupon::STATUS_REDEEMED, $this->reloadCoupon($userCoupon->getUuid())->getStatus());
        $redemption = $this->em->getRepository(CouponRedemption::class)->findOneBy(['orderUuid' => $orderUuid]);
        self::assertInstanceOf(CouponRedemption::class, $redemption);
        self::assertSame(CouponRedemption::STATUS_REDEEMED, $redemption->getStatus());
    }

    public function testCustomerListingAndOwnershipErrors(): void
    {
        $other = (new User())->setUsername('other')->setEmail('other@example.test');
        $this->em->persist($other);
        $this->em->flush();
        $othersCoupon = $this->issueCouponFor($other, 'fixed_reduction', ['amount' => 100, 'min_spend' => 0]);
        $mine = $this->issueCoupon('fixed_reduction', ['amount' => 100, 'min_spend' => 0]);
        $response = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $othersCoupon->getUuid()]],
        ], $this->customerToken);
        self::assertSame(400, $response->getStatusCode(), $response->getContent());
        self::assertStringContainsString('coupon_not_owned', $response->getContent());
        // Forged amount fields in selection are rejected instead of trusted.
        $forged = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $mine->getUuid(), 'discountAmount' => 9999]],
        ], $this->customerToken);
        self::assertSame(400, $forged->getStatusCode(), $forged->getContent());
        self::assertStringContainsString('coupon_invalid_selection', $forged->getContent());
    }

    private function issueCoupon(string $type, array $config): UserCoupon
    {
        return $this->issueCouponFor($this->customer, $type, $config);
    }

    private function issueCouponFor(User $user, string $type, array $config): UserCoupon
    {
        $registry = new CouponTypeRegistry([
            new FixedReductionHandler(),
            new FreeOrderHandler(),
            new SecondHalfPriceHandler(),
            new ProductQuantityHandler(),
            new CategoryVoucherHandler(),
        ]);
        $coupon = (new Coupon())
            ->setName('Test '.$type)
            ->setType($type)
            ->setConfig($registry->get($type)->validateConfig($config))
            ->setEnabled(true)
            ->setStoreCode('');
        $this->em->persist($coupon);
        $this->em->flush();
        return (new CouponIssuer($this->em, $registry))->issue($coupon, $user, ['source' => 'test']);
    }

    private function reloadCoupon(string $uuid): UserCoupon
    {
        $coupon = $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => $uuid]);
        self::assertInstanceOf(UserCoupon::class, $coupon);
        return $coupon;
    }

    /** @param array<mixed> $body */
    private function request(string $method, string $path, array $body, string $token): Response
    {
        return self::$kernel->handle(Request::create($path, $method,
            server: ['HTTP_AUTHORIZATION' => 'Bearer '.$token, 'CONTENT_TYPE' => 'application/json'],
            content: json_encode($body, JSON_THROW_ON_ERROR)));
    }

    /** @return array<mixed> */
    private function data(Response $response): array
    {
        return json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR)['data'];
    }
}
