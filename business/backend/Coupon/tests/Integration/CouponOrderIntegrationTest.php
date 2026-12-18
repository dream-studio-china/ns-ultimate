<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Tests\Integration;

use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Store\Entity\Product;
use App\Store\Entity\Specification;
use App\Store\Entity\Store;
use App\Trade\Entity\Order;
use App\Trade\Service\OrderServiceInterface;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Service\CouponIssuer;
use NsUltimate\Business\Coupon\Type\CategoryVoucherHandler;
use NsUltimate\Business\Coupon\Type\CouponTypeRegistry;
use NsUltimate\Business\Coupon\Type\FixedReductionHandler;
use NsUltimate\Business\Coupon\Type\FreeOrderHandler;
use NsUltimate\Business\Coupon\Type\ProductQuantityHandler;
use NsUltimate\Business\Coupon\Type\SecondHalfPriceHandler;
use NsUltimate\Business\Counter\Entity\OrderMerge;
use NsUltimate\Business\Store\Service\StaffOrderPricing;
use NsUltimate\Business\Store\Service\StaffOrderService;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Workflow\WorkflowInterface;

final class CouponOrderIntegrationTest extends KernelTestCase
{
    private EntityManagerInterface $em;
    private User $admin;
    private User $customer;
    private string $adminToken;
    private string $customerToken;
    private Store $store;
    private Specification $spec;
    private Specification $globalSpec;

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
        $this->store = new Store('COUPON-STAFF', 'Coupon staff store');
        $this->store->activate();
        $this->admin = (new User())->setUsername('coupon-admin')->setEmail('coupon-admin@example.test')->setRoles(['ROLE_ADMIN']);
        $this->customer = (new User())->setUsername('coupon-customer')->setEmail('coupon-customer@example.test');
        $product = (new Product($this->store))->setName('Store coffee');
        $this->spec = (new Specification())->setProduct($product)->setName('Large')->setPrice(10000);
        $globalProduct = (new Product())->setName('Global tea');
        $this->globalSpec = (new Specification())->setProduct($globalProduct)->setName('Cup')->setPrice(10000);
        foreach ([$this->store, $this->admin, $this->customer, $product, $this->spec, $globalProduct, $this->globalSpec] as $entity) {
            $this->em->persist($entity);
        }
        $this->em->flush();
        $tokens = self::getContainer()->get(TokenManager::class);
        $this->adminToken = $tokens->createAccessToken($this->admin);
        $this->customerToken = $tokens->createAccessToken($this->customer);
    }

    public function testAdministratorOrderCreationAndMetadataProtection(): void
    {
        $userCoupon = $this->issueCoupon($this->admin, 'fixed_reduction', ['amount' => 1000, 'min_spend' => 0], '');
        $created = $this->request('POST', '/api/v1/manage/orders', [
            'user' => $this->admin->getId(),
            'items' => [['specificationId' => $this->globalSpec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $userCoupon->getUuid()]],
            'metadata' => ['custom' => 'kept', '_coupon' => ['userCouponUuid' => 'forged', 'discountAmount' => 99999, 'currency' => 'CNY']],
        ], $this->adminToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        $order = $this->data($created);
        self::assertSame(9000, $order['totalAmount']);
        self::assertSame($userCoupon->getUuid(), $order['metadata']['_coupon']['userCouponUuid']);
        self::assertSame(1000, $order['metadata']['_coupon']['discountAmount']);
        self::assertSame('kept', $order['metadata']['custom']);

        foreach ([
            ['metadata' => ['custom' => 'updated', '_coupon' => ['userCouponUuid' => 'forged', 'discountAmount' => 1, 'currency' => 'CNY']]],
            ['metadata' => ['custom' => 'updated']],
            ['metadata' => null],
        ] as $update) {
            $response = $this->request('PUT', '/api/v1/manage/orders/'.$order['uuid'], $update, $this->adminToken);
            self::assertSame(200, $response->getStatusCode(), $response->getContent());
            self::assertSame($order['metadata']['_coupon'], $this->data($response)['metadata']['_coupon']);
        }
        $legacy = new Order();
        $this->em->persist($legacy);
        $this->em->flush();
        $legacyUpdate = $this->request('PUT', '/api/v1/manage/orders/'.$legacy->getUuid(), [
            'metadata' => ['_coupon' => ['userCouponUuid' => 'forged'], 'custom' => 'only'],
        ], $this->adminToken);
        self::assertSame(200, $legacyUpdate->getStatusCode(), $legacyUpdate->getContent());
        self::assertSame(['custom' => 'only'], $this->data($legacyUpdate)['metadata']);
    }

    public function testStaffPricingCreationAndReplacementUseSharedCouponSnapshotAndLocking(): void
    {
        $pricing = self::getContainer()->get(StaffOrderPricing::class);
        $orders = self::getContainer()->get(StaffOrderService::class);
        $first = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1500, 'min_spend' => 0], 'COUPON-STAFF');
        $result = $this->em->wrapInTransaction(fn() => $pricing->calculate($this->store, [
            ['specificationUuid' => $this->spec->getUuid(), 'quantity' => 1],
        ], $this->customer, ['coupon' => ['userCouponUuid' => $first->getUuid()]]));
        self::assertSame(8500, $result->totalAmount);
        self::assertSame(1500, $result->meta['coupon']['discountAmount']);
        self::assertArrayNotHasKey('__couponUser', $result->meta);

        $order = $this->em->wrapInTransaction(fn() => $orders->create($this->store, $result, $this->customer, 'first', [
            'custom' => 'kept',
            '_coupon' => ['userCouponUuid' => 'forged', 'discountAmount' => 1, 'currency' => 'CNY'],
        ]));
        $metadata = $order->getMetadata();
        self::assertSame($first->getUuid(), $metadata['_coupon']['userCouponUuid']);
        self::assertSame(1500, $metadata['_coupon']['discountAmount']);
        self::assertSame('kept', $metadata['custom']);
        $this->em->clear();
        self::assertSame(UserCoupon::STATUS_LOCKED, $this->reloadCoupon($first->getUuid())->getStatus());

        // Replacement without another coupon must not copy the source order's locked coupon.
        $replacementResult = $this->em->wrapInTransaction(fn() => $pricing->calculate($this->store, [
            ['specificationUuid' => $this->spec->getUuid(), 'quantity' => 2],
        ], $this->customer));
        $original = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $order->getUuid()]);
        $replacement = $this->em->wrapInTransaction(fn() => $orders->create($this->store, $replacementResult, $original->getUser(), 'replacement', [
            ...($original->getMetadata() ?? []),
            'replacedOrderUuid' => $original->getUuid(),
        ]));
        self::assertArrayNotHasKey('_coupon', $replacement->getMetadata() ?? []);
        self::assertSame(20000, $replacement->getTotalAmount());

        // Cancelling the original order releases its locked coupon through the core workflow event.
        $workflow = self::getContainer()->get('state_machine.order');
        self::assertInstanceOf(WorkflowInterface::class, $workflow);
        self::getContainer()->get(OrderServiceInterface::class)->wrapInTransaction(function () use ($workflow, $original): void {
            $workflow->apply($original, 'cancel');
        });
        $this->em->clear();
        $released = $this->reloadCoupon($first->getUuid());
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $released->getStatus());
        self::assertNull($released->getLockedOrderUuid());
    }

    public function testCounterMergeCompletedEventReleasesSourceCouponLock(): void
    {
        $couponUuid = $this->issueCoupon($this->customer, 'fixed_reduction', ['amount' => 1000, 'min_spend' => 0], '');
        $created = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->globalSpec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $couponUuid->getUuid()]],
        ], $this->customerToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        $orderUuid = $this->data($created)['uuid'];
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $orderUuid]);
        $this->em->persist(new OrderMerge($orderUuid, '99999999-9999-4999-8999-999999999999'));
        $this->em->flush();
        $workflow = self::getContainer()->get('state_machine.order');
        self::getContainer()->get(OrderServiceInterface::class)->wrapInTransaction(function () use ($workflow, $order): void {
            $workflow->apply($order, 'submit');
            $workflow->apply($order, 'confirm');
            self::assertSame(Order::STATUS_CONFIRMED, $order->getStatus());
            $workflow->apply($order, 'merge');
        });
        $this->em->clear();
        $released = $this->reloadCoupon($couponUuid->getUuid());
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $released->getStatus());
        $redemption = $this->em->getRepository(CouponRedemption::class)->findOneBy(['orderUuid' => $orderUuid]);
        self::assertSame(CouponRedemption::STATUS_RELEASED, $redemption->getStatus());
    }

    private function issueCoupon(User $user, string $type, array $config, string $storeCode): UserCoupon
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
            ->setStoreCode($storeCode);
        $this->em->persist($coupon);
        $this->em->flush();
        return (new CouponIssuer($this->em, $registry))->issue($coupon, $user);
    }

    private function reloadCoupon(string $uuid): UserCoupon
    {
        $coupon = $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => $uuid]);
        self::assertInstanceOf(UserCoupon::class, $coupon);
        return $coupon;
    }

    /** @param array<mixed> $body */
    private function request(string $method, string $path, array $body, string $token, array $headers = []): Response
    {
        return self::$kernel->handle(Request::create($path, $method,
            server: ['HTTP_AUTHORIZATION' => 'Bearer '.$token, 'CONTENT_TYPE' => 'application/json'] + $headers,
            content: json_encode($body, JSON_THROW_ON_ERROR)));
    }

    /** @return array<mixed> */
    private function data(Response $response): array
    {
        return json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR)['data'];
    }
}
