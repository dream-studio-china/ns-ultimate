<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Tests\Integration;

use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Promotion\Entity\Promotion;
use App\Promotion\Service\PromotionTemplateServiceInterface;
use App\Store\Entity\Product;
use App\Store\Entity\ProductCategory;
use App\Store\Entity\Specification;
use App\Store\Entity\Store;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class CouponPricingTypesTest extends KernelTestCase
{
    private EntityManagerInterface $em;
    private User $admin;
    private User $customer;
    private string $adminToken;
    private string $customerToken;
    private Specification $coffee;
    private Specification $cake;
    private ProductCategory $drinks;
    private ProductCategory $coffeeCategory;
    private ProductCategory $bakery;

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
        $this->drinks = new ProductCategory('Drinks', 'drinks');
        $this->coffeeCategory = (new ProductCategory('Coffee', 'coffee'))->setParent($this->drinks);
        $this->bakery = new ProductCategory('Bakery', 'bakery');
        $coffeeProduct = (new Product())->setName('Coffee')->setCategory($this->coffeeCategory);
        $cakeProduct = (new Product())->setName('Cake')->setCategory($this->bakery);
        $this->coffee = (new Specification())->setProduct($coffeeProduct)->setName('Large')->setPrice(10000);
        $this->cake = (new Specification())->setProduct($cakeProduct)->setName('Slice')->setPrice(4000);
        foreach ([$this->admin, $this->customer, $this->drinks, $this->coffeeCategory, $this->bakery, $coffeeProduct, $cakeProduct, $this->coffee, $this->cake] as $entity) {
            $this->em->persist($entity);
        }
        $this->em->flush();
        $tokens = self::getContainer()->get(TokenManager::class);
        $this->adminToken = $tokens->createAccessToken($this->admin);
        $this->customerToken = $tokens->createAccessToken($this->customer);
    }

    public function testCouponsApplyAfterPromotionsAndFreeOrderCapsAtRemainingAmount(): void
    {
        $this->createPromotion();
        $fixed = $this->issue('fixed_reduction', ['amount' => 2000, 'min_spend' => 0]);
        $quoted = $this->quote([
            ['specificationId' => $this->coffee->getId(), 'quantity' => 2],
        ], $fixed);
        self::assertSame(200, $quoted->getStatusCode(), $quoted->getContent());
        $data = $this->data($quoted);
        self::assertSame(14000, $data['totalAmount']);
        self::assertSame(4000, $data['meta']['promotion']['discountAmount']);
        self::assertSame(2000, $data['meta']['coupon']['discountAmount']);

        $free = $this->issue('free_order', ['max_discount' => 5000, 'min_spend' => 0]);
        $capped = $this->data($this->quote([['specificationId' => $this->coffee->getId(), 'quantity' => 2]], $free));
        self::assertSame(11000, $capped['totalAmount']);
        self::assertSame(5000, $capped['meta']['coupon']['discountAmount']);

        $uncapped = $this->issue('free_order', []);
        $zero = $this->data($this->quote([['specificationId' => $this->coffee->getId(), 'quantity' => 2]], $uncapped));
        self::assertSame(0, $zero['totalAmount']);
        self::assertSame(16000, $zero['meta']['coupon']['discountAmount']);
    }

    public function testSecondHalfPriceUsesCategoryHierarchyAndPerSpecificationPairs(): void
    {
        $coupon = $this->issue('second_half_price', ['scope' => ['category_uuids' => [$this->drinks->getUuid()]]]);
        $response = $this->quote([
            ['specificationId' => $this->coffee->getId(), 'quantity' => 3],
            ['specificationId' => $this->cake->getId(), 'quantity' => 2],
        ], $coupon);
        self::assertSame(200, $response->getStatusCode(), $response->getContent());
        $data = $this->data($response);
        self::assertSame(33000, $data['totalAmount']);
        self::assertSame(5000, $data['meta']['coupon']['discountAmount']);
        self::assertSame(25000, $data['items'][0]['price']);
        self::assertSame(8000, $data['items'][1]['price']);

        $notMatched = $this->issue('second_half_price', ['scope' => ['specification_uuids' => [$this->cake->getUuid()]]]);
        $none = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->coffee->getId(), 'quantity' => 2]],
            'meta' => ['coupon' => ['userCouponUuid' => $notMatched]],
        ], $this->customerToken);
        self::assertSame(400, $none->getStatusCode());
        self::assertStringContainsString('coupon_scope_not_matched', $none->getContent());
    }

    public function testProductQuantityAndCategoryVoucherCapAndEligibility(): void
    {
        $productCoupon = $this->issue('product_quantity', [
            'scope' => ['specification_uuids' => [$this->coffee->getUuid()]],
            'quantity' => 2,
        ]);
        $data = $this->data($this->quote([
            ['specificationId' => $this->coffee->getId(), 'quantity' => 3],
            ['specificationId' => $this->cake->getId(), 'quantity' => 1],
        ], $productCoupon));
        self::assertSame(14000, $data['totalAmount']);
        self::assertSame(20000, $data['meta']['coupon']['discountAmount']);
        self::assertSame(10000, $data['items'][0]['price']);
        self::assertSame(4000, $data['items'][1]['price']);

        $voucher = $this->issue('category_voucher', [
            'scope' => ['category_uuids' => [$this->drinks->getUuid()]],
            'amount' => 50000,
            'min_spend' => 0,
        ]);
        $voucherData = $this->data($this->quote([
            ['specificationId' => $this->coffee->getId(), 'quantity' => 1],
            ['specificationId' => $this->cake->getId(), 'quantity' => 1],
        ], $voucher));
        self::assertSame(4000, $voucherData['totalAmount']);
        self::assertSame(10000, $voucherData['meta']['coupon']['discountAmount']);
        self::assertSame(10000, $voucherData['items'][0]['price']);

        $minSpend = $this->issue('category_voucher', [
            'scope' => ['category_uuids' => [$this->drinks->getUuid()]],
            'amount' => 1000,
            'min_spend' => 15000,
        ]);
        $failed = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->coffee->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $minSpend]],
        ], $this->customerToken);
        self::assertSame(400, $failed->getStatusCode());
        self::assertStringContainsString('coupon_min_spend_not_met', $failed->getContent());
    }

    public function testStoreScopeExpiryAndDerivedStatus(): void
    {
        $store = new Store('COUPON-STORE', 'Coupon store');
        $store->activate();
        $this->em->persist($store);
        $this->em->flush();
        $userCoupon = $this->issue('fixed_reduction', ['amount' => 1000, 'min_spend' => 0], 'COUPON-STORE');
        $body = [
            'items' => [['specificationId' => $this->coffee->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $userCoupon]],
        ];
        $mismatch = $this->request('POST', '/api/v1/app/orders/quote', $body, $this->customerToken);
        self::assertSame(400, $mismatch->getStatusCode(), $mismatch->getContent());
        self::assertStringContainsString('coupon_store_mismatch', $mismatch->getContent());
        $matched = $this->request('POST', '/api/v1/app/orders/quote', $body, $this->customerToken, ['HTTP_X_STORE_CODE' => 'COUPON-STORE']);
        self::assertSame(200, $matched->getStatusCode(), $matched->getContent());
        self::assertSame(9000, $this->data($matched)['totalAmount']);

        $this->em->getConnection()->executeStatement(
            'UPDATE coupon_user_coupon SET valid_until = :until WHERE uuid = :uuid',
            ['until' => '2020-01-01 00:00:00', 'uuid' => $userCoupon],
        );
        $this->em->clear();
        $expired = $this->request('POST', '/api/v1/app/orders/quote', $body, $this->customerToken, ['HTTP_X_STORE_CODE' => 'COUPON-STORE']);
        self::assertSame(400, $expired->getStatusCode(), $expired->getContent());
        self::assertStringContainsString('coupon_expired', $expired->getContent());
        $list = $this->data($this->request('GET', '/api/v1/app/coupons', null, $this->customerToken));
        $row = array_values(array_filter($list, static fn(array $item): bool => $item['uuid'] === $userCoupon))[0];
        self::assertSame('expired', $row['status']);
        self::assertSame(UserCoupon::STATUS_AVAILABLE, $row['storedStatus']);

        $pastDefinition = $this->request('POST', '/api/v1/manage/coupons', [
            'name' => 'Expired definition',
            'type' => 'fixed_reduction',
            'config' => ['amount' => 100],
            'enabled' => true,
            'validUntil' => '2020-01-01 00:00:00',
        ], $this->adminToken);
        self::assertSame(201, $pastDefinition->getStatusCode(), $pastDefinition->getContent());
        $definitionId = $this->data($pastDefinition)['id'];
        $activity = $this->createActivity($definitionId);
        $issueExpired = $this->request('POST', '/api/v1/manage/coupon-activities/'.$activity['id'].'/issue', ['userUuids' => [$this->customer->getUuid()]], $this->adminToken);
        self::assertSame(400, $issueExpired->getStatusCode(), $issueExpired->getContent());
        self::assertStringContainsString('coupon_definition_expired', $issueExpired->getContent());
    }

    public function testZeroDiscountSelectionIsRejectedWithoutConsumingCoupon(): void
    {
        $secondHalf = $this->issue('second_half_price', []);
        $single = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->coffee->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $secondHalf]],
        ], $this->customerToken);
        self::assertSame(400, $single->getStatusCode(), $single->getContent());
        self::assertStringContainsString('coupon_not_applicable', $single->getContent());
        $rows = $this->data($this->request('GET', '/api/v1/app/coupons', null, $this->customerToken));
        $row = array_values(array_filter($rows, static fn(array $item): bool => $item['uuid'] === $secondHalf))[0];
        self::assertSame('available', $row['status']);

        $coffee = $this->em->getRepository(Specification::class)->find($this->coffee->getId());
        self::assertInstanceOf(Specification::class, $coffee);
        $coffee->setPrice(0);
        $this->em->flush();
        $this->em->clear();
        $productQuantity = $this->issue('product_quantity', [
            'scope' => ['specification_uuids' => [$this->coffee->getUuid()]],
            'quantity' => 1,
        ]);
        $freeLine = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->coffee->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $productQuantity]],
        ], $this->customerToken);
        self::assertSame(400, $freeLine->getStatusCode(), $freeLine->getContent());
        self::assertStringContainsString('coupon_not_applicable', $freeLine->getContent());
    }

    public function testVoidAndRedeemedStatesAreNotQuotable(): void
    {
        $coupon = $this->issue('fixed_reduction', ['amount' => 1000, 'min_spend' => 0]);
        $rows = $this->data($this->request('GET', '/api/v1/app/coupons', null, $this->customerToken));
        $id = $rows[0]['id'];
        $this->request('POST', '/api/v1/manage/user-coupons/'.$id.'/void', ['reason' => 'test'], $this->adminToken);
        $quote = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->coffee->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $coupon]],
        ], $this->customerToken);
        self::assertSame(400, $quote->getStatusCode());
        self::assertStringContainsString('coupon_not_available', $quote->getContent());
    }

    private function createPromotion(): void
    {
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
    }

    /** @param array<string, mixed> $config */
    private function issue(string $type, array $config, string $storeCode = ''): string
    {
        $created = $this->request('POST', '/api/v1/manage/coupons', [
            'name' => 'Pricing '.$type,
            'type' => $type,
            'config' => $config,
            'storeCode' => $storeCode,
            'enabled' => true,
        ], $this->adminToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        $definition = $this->data($created);
        $activity = $this->createActivity($definition['id']);
        $issued = $this->request('POST', '/api/v1/manage/coupon-activities/'.$activity['id'].'/issue', [
            'userUuids' => [$this->customer->getUuid()],
        ], $this->adminToken);
        self::assertSame(201, $issued->getStatusCode(), $issued->getContent());
        return $this->data($issued)[0]['uuid'];
    }

    /** @return array<string, mixed> */
    private function createActivity(int $couponId): array
    {
        $response = $this->request('POST', '/api/v1/manage/coupon-activities', [
            'name' => 'Pricing activity',
            'couponId' => $couponId,
            'enabled' => true,
        ], $this->adminToken);
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    /**
     * @param list<array<string, mixed>> $items
     */
    private function quote(array $items, string $userCouponUuid): Response
    {
        return $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => $items,
            'meta' => ['coupon' => ['userCouponUuid' => $userCouponUuid]],
        ], $this->customerToken);
    }

    /**
     * @param array<mixed>|null $body
     * @param array<string, string> $headers
     */
    private function request(string $method, string $path, ?array $body, string $token, array $headers = []): Response
    {
        return self::$kernel->handle(Request::create($path, $method,
            server: ['HTTP_AUTHORIZATION' => 'Bearer '.$token, 'CONTENT_TYPE' => 'application/json'] + $headers,
            content: $body === null ? '' : json_encode($body, JSON_THROW_ON_ERROR)));
    }

    /** @return array<mixed> */
    private function data(Response $response): array
    {
        return json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR)['data'];
    }
}
