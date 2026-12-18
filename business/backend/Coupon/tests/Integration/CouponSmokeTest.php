<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Tests\Integration;

use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Store\Entity\Product;
use App\Store\Entity\Specification;
use App\Trade\Entity\Order;
use App\Trade\Service\OrderServiceInterface;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * One composed happy-path smoke journey through the real routes, pricing pipeline,
 * order transaction, core workflow events and redemption ledger.
 */
final class CouponSmokeTest extends KernelTestCase
{
    private EntityManagerInterface $em;
    private User $admin;
    private User $customer;
    private string $adminToken;
    private string $customerToken;
    private Specification $spec;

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
        $this->admin = (new User())->setUsername('coupon-smoke-admin')->setEmail('coupon-smoke-admin@example.test')->setRoles(['ROLE_ADMIN']);
        $this->customer = (new User())->setUsername('coupon-smoke-customer')->setEmail('coupon-smoke-customer@example.test');
        $product = (new Product())->setName('Smoke tea');
        $this->spec = (new Specification())->setProduct($product)->setName('Cup')->setPrice(10000);
        foreach ([$this->admin, $this->customer, $product, $this->spec] as $entity) {
            $this->em->persist($entity);
        }
        $this->em->flush();
        $tokens = self::getContainer()->get(TokenManager::class);
        $this->adminToken = $tokens->createAccessToken($this->admin);
        $this->customerToken = $tokens->createAccessToken($this->customer);
    }

    public function testAdminIssueQuoteOrderPayRedeemAndAuditJourney(): void
    {
        $definition = $this->request('POST', '/api/v1/manage/coupons', [
            'name' => 'Smoke fixed reduction',
            'type' => 'fixed_reduction',
            'config' => ['amount' => 1000],
            'enabled' => true,
            'validDays' => 7,
        ], $this->adminToken);
        self::assertSame(201, $definition->getStatusCode(), $definition->getContent());
        $coupon = $this->data($definition);
        self::assertSame(['amount' => 1000, 'min_spend' => 0], $coupon['config']);

        $otherCustomer = (new User())->setUsername('coupon-smoke-other')->setEmail('coupon-smoke-other@example.test');
        $this->em->persist($otherCustomer);
        $this->em->flush();
        $activity = $this->request('POST', '/api/v1/manage/coupon-activities', [
            'name' => 'Smoke issue activity',
            'couponId' => $coupon['id'],
            'enabled' => true,
            'totalLimit' => 2,
            'perUserLimit' => 1,
        ], $this->adminToken);
        self::assertSame(201, $activity->getStatusCode(), $activity->getContent());
        $activityId = $this->data($activity)['id'];
        $legacyIssue = $this->request('POST', '/api/v1/manage/coupons/'.$coupon['id'].'/issue', [
            'userUuids' => [$this->customer->getUuid()],
        ], $this->adminToken);
        self::assertSame(404, $legacyIssue->getStatusCode(), $legacyIssue->getContent());
        $issue = $this->request('POST', '/api/v1/manage/coupon-activities/'.$activityId.'/issue', [
            'userUuids' => [$this->customer->getUuid(), $otherCustomer->getUuid()],
        ], $this->adminToken);
        self::assertSame(201, $issue->getStatusCode(), $issue->getContent());
        $issued = $this->data($issue);
        self::assertCount(2, $issued);
        $overLimit = $this->request('POST', '/api/v1/manage/coupon-activities/'.$activityId.'/issue', [
            'userUuids' => [$otherCustomer->getUuid()],
        ], $this->adminToken);
        self::assertSame(400, $overLimit->getStatusCode(), $overLimit->getContent());
        self::assertStringContainsString('coupon_activity_total_limit_reached', $overLimit->getContent());
        $customerUuid = $this->customer->getUuid();
        $mine = array_values(array_filter($issued, static fn(array $row): bool => $row['userUuid'] === $customerUuid))[0];
        self::assertSame('available', $mine['status']);
        self::assertNotFalse(strtotime((string) $mine['validFrom']));
        self::assertNotFalse(strtotime((string) $mine['validUntil']));
        self::assertGreaterThan(strtotime((string) $mine['validFrom']), strtotime((string) $mine['validUntil']));

        $list = $this->request('GET', '/api/v1/app/coupons', null, $this->customerToken);
        self::assertSame(200, $list->getStatusCode(), $list->getContent());
        self::assertCount(1, $this->data($list));
        self::assertSame($mine['uuid'], $this->data($list)[0]['uuid']);

        $selection = ['coupon' => ['userCouponUuid' => $mine['uuid']]];
        $quote = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 2]],
            'meta' => $selection,
        ], $this->customerToken);
        self::assertSame(200, $quote->getStatusCode(), $quote->getContent());
        self::assertSame(19000, $this->data($quote)['totalAmount']);
        self::assertSame(1000, $this->data($quote)['meta']['coupon']['discountAmount']);

        $created = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 2]],
            'meta' => $selection,
            'metadata' => ['custom' => 'kept', '_coupon' => ['userCouponUuid' => 'forged', 'discountAmount' => 1, 'currency' => 'CNY']],
        ], $this->customerToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        $order = $this->data($created);
        self::assertSame(19000, $order['totalAmount']);
        self::assertSame($mine['uuid'], $order['metadata']['_coupon']['userCouponUuid']);
        self::assertSame(1000, $order['metadata']['_coupon']['discountAmount']);
        self::assertSame('kept', $order['metadata']['custom']);

        $reuse = $this->request('POST', '/api/v1/app/orders/quote', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => $selection,
        ], $this->customerToken);
        self::assertSame(400, $reuse->getStatusCode());
        self::assertStringContainsString('coupon_not_available', $reuse->getContent());

        $orderEntity = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $order['uuid']]);
        self::assertInstanceOf(Order::class, $orderEntity);
        $workflow = self::getContainer()->get('state_machine.order');
        self::getContainer()->get(OrderServiceInterface::class)->wrapInTransaction(function () use ($workflow, $orderEntity): void {
            $workflow->apply($orderEntity, 'submit');
            $workflow->apply($orderEntity, 'confirm');
            $workflow->apply($orderEntity, 'pay');
        });
        $this->em->clear();

        $userCoupon = $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => $mine['uuid']]);
        self::assertSame(UserCoupon::STATUS_REDEEMED, $userCoupon->getStatus());
        $redemption = $this->em->getRepository(CouponRedemption::class)->findOneBy(['orderUuid' => $order['uuid']]);
        self::assertSame(CouponRedemption::STATUS_REDEEMED, $redemption->getStatus());
        self::assertSame(1000, $redemption->getDiscountAmount());

        $redeemedList = $this->data($this->request('GET', '/api/v1/app/coupons', null, $this->customerToken));
        $redeemedRow = array_values(array_filter($redeemedList, static fn(array $row): bool => $row['uuid'] === $mine['uuid']))[0];
        self::assertSame('redeemed', $redeemedRow['status']);
        $history = $this->data($this->request('GET', '/api/v1/manage/coupon-redemptions', null, $this->adminToken));
        self::assertCount(1, $history);
        self::assertSame($order['uuid'], $history[0]['orderUuid']);
        self::assertSame('redeemed', $history[0]['status']);

        $void = $this->request('POST', '/api/v1/manage/user-coupons/'.$mine['id'].'/void', ['reason' => 'Too late'], $this->adminToken);
        self::assertSame(400, $void->getStatusCode(), $void->getContent());
        self::assertStringContainsString('coupon_already_redeemed', $void->getContent());
    }

    /** @param array<mixed>|null $body */
    private function request(string $method, string $path, ?array $body, string $token): Response
    {
        return self::$kernel->handle(Request::create($path, $method,
            server: ['HTTP_AUTHORIZATION' => 'Bearer '.$token, 'CONTENT_TYPE' => 'application/json'],
            content: $body === null ? '' : json_encode($body, JSON_THROW_ON_ERROR)));
    }

    /** @return array<mixed> */
    private function data(Response $response): array
    {
        return json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR)['data'];
    }
}
