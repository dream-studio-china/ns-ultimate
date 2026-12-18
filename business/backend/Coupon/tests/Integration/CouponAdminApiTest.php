<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Tests\Integration;

use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Store\Entity\Product;
use App\Store\Entity\Specification;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class CouponAdminApiTest extends KernelTestCase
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
        $this->admin = (new User())->setUsername('coupon-admin')->setEmail('coupon-admin@example.test')->setRoles(['ROLE_ADMIN']);
        $this->customer = (new User())->setUsername('coupon-customer')->setEmail('coupon-customer@example.test');
        $product = (new Product())->setName('Tea');
        $this->spec = (new Specification())->setProduct($product)->setName('Cup')->setPrice(12000);
        foreach ([$this->admin, $this->customer, $product, $this->spec] as $entity) {
            $this->em->persist($entity);
        }
        $this->em->flush();
        $tokens = self::getContainer()->get(TokenManager::class);
        $this->adminToken = $tokens->createAccessToken($this->admin);
        $this->customerToken = $tokens->createAccessToken($this->customer);
    }

    public function testDefinitionCrudTypesAndValidation(): void
    {
        $types = $this->request('GET', '/api/v1/manage/coupons/types', null, $this->adminToken);
        self::assertSame(200, $types->getStatusCode(), $types->getContent());
        self::assertSame(
            ['category_voucher', 'fixed_reduction', 'free_order', 'product_quantity', 'second_half_price'],
            array_column($this->data($types), 'type'),
        );

        $created = $this->request('POST', '/api/v1/manage/coupons', [
            'name' => 'Five off',
            'description' => 'Fixed discount',
            'type' => 'fixed_reduction',
            'config' => ['amount' => 500],
            'storeCode' => '',
            'enabled' => true,
        ], $this->adminToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        $coupon = $this->data($created);
        self::assertSame(['amount' => 500, 'min_spend' => 0], $coupon['config']);
        self::assertSame('Fixed reduction', $coupon['typeDescription']['name']);
        self::assertSame('Five off', $coupon['name']);
        self::assertNotNull($coupon['id']);

        $list = $this->request('GET', '/api/v1/manage/coupons', null, $this->adminToken);
        self::assertSame(200, $list->getStatusCode());
        self::assertCount(1, $this->data($list));
        $detail = $this->request('GET', '/api/v1/manage/coupons/'.$coupon['id'], null, $this->adminToken);
        self::assertSame(200, $detail->getStatusCode());
        self::assertSame($coupon['uuid'], $this->data($detail)['uuid']);

        $updated = $this->request('PUT', '/api/v1/manage/coupons/'.$coupon['id'], [
            'name' => 'Eight off',
            'config' => ['amount' => 800, 'min_spend' => 2000],
            'validDays' => 7,
            'validUntil' => '2027-01-01 23:59:59',
        ], $this->adminToken);
        self::assertSame(200, $updated->getStatusCode(), $updated->getContent());
        $updatedData = $this->data($updated);
        self::assertSame('Eight off', $updatedData['name']);
        self::assertSame(800, $updatedData['config']['amount']);
        self::assertSame(7, $updatedData['validDays']);
        self::assertStringStartsWith('2027-01-01', $updatedData['validUntil']);

        foreach ([
            ['name' => 'Bad', 'type' => 'fixed_reduction', 'config' => ['amount' => '500']],
            ['name' => 'Bad', 'type' => 'fixed_reduction', 'config' => ['amount' => 500, 'oops' => 1]],
            ['name' => 'Bad', 'type' => 'unknown', 'config' => []],
            ['name' => 'Bad', 'type' => 'fixed_reduction', 'config' => ['amount' => 100], 'validUntil' => 'not-a-date'],
            ['name' => '', 'type' => 'fixed_reduction', 'config' => ['amount' => 100]],
        ] as $invalid) {
            $response = $this->request('POST', '/api/v1/manage/coupons', $invalid, $this->adminToken);
            self::assertSame(400, $response->getStatusCode(), $response->getContent());
        }
        self::assertSame(1, $this->em->getRepository(Coupon::class)->count([]));
        $badUpdate = $this->request('PUT', '/api/v1/manage/coupons/'.$coupon['id'], ['type' => 'category_voucher', 'config' => []], $this->adminToken);
        self::assertSame(400, $badUpdate->getStatusCode(), $badUpdate->getContent());
        $this->em->clear();
        self::assertSame('fixed_reduction', $this->em->getRepository(Coupon::class)->find($coupon['id'])->getType());

        // Customer cannot use administrator management routes.
        self::assertSame(403, $this->request('GET', '/api/v1/manage/coupons', null, $this->customerToken)->getStatusCode());
    }

    public function testIssueVoidDeleteGuardAndIssuedSnapshot(): void
    {
        $coupon = $this->createDefinition('fixed_reduction', ['amount' => 500]);
        $issued = $this->issueViaActivity($coupon['id'], [$this->customer->getUuid()]);
        self::assertSame(201, $issued->getStatusCode(), $issued->getContent());
        $rows = $this->data($issued);
        self::assertCount(1, $rows);
        self::assertSame($this->customer->getUuid(), $rows[0]['userUuid']);
        self::assertSame('available', $rows[0]['status']);
        self::assertSame(['amount' => 500, 'min_spend' => 0], $rows[0]['config']);
        $userCouponUuid = $rows[0]['uuid'];

        $changed = $this->request('PUT', '/api/v1/manage/coupons/'.$coupon['id'], ['config' => ['amount' => 1500]], $this->adminToken);
        self::assertSame(200, $changed->getStatusCode(), $changed->getContent());

        $mine = $this->request('GET', '/api/v1/app/coupons', null, $this->customerToken);
        self::assertSame(200, $mine->getStatusCode(), $mine->getContent());
        $myRows = $this->data($mine);
        self::assertCount(1, $myRows);
        self::assertSame($userCouponUuid, $myRows[0]['uuid']);
        self::assertSame(500, $myRows[0]['config']['amount']);
        self::assertSame('available', $myRows[0]['status']);

        $adminList = $this->request('GET', '/api/v1/manage/user-coupons', null, $this->adminToken);
        self::assertSame(200, $adminList->getStatusCode(), $adminList->getContent());
        self::assertCount(1, $this->data($adminList));
        $adminDetail = $this->request('GET', '/api/v1/manage/user-coupons/'.$rows[0]['id'], null, $this->adminToken);
        self::assertSame(200, $adminDetail->getStatusCode());
        self::assertSame($userCouponUuid, $this->data($adminDetail)['uuid']);

        // Another customer sees no coupons.
        $other = (new User())->setUsername('other-customer')->setEmail('other-customer@example.test');
        $this->em->persist($other);
        $this->em->flush();
        $otherToken = self::getContainer()->get(TokenManager::class)->createAccessToken($other);
        $otherList = $this->request('GET', '/api/v1/app/coupons', null, $otherToken);
        self::assertSame(200, $otherList->getStatusCode());
        self::assertSame([], $this->data($otherList));

        $guard = $this->request('DELETE', '/api/v1/manage/coupons/'.$coupon['id'], null, $this->adminToken);
        self::assertSame(409, $guard->getStatusCode(), $guard->getContent());
        self::assertStringContainsString('coupon_has_issued_instances', $guard->getContent());

        $voided = $this->request('POST', '/api/v1/manage/user-coupons/'.$rows[0]['id'].'/void', ['reason' => 'Mistaken issue'], $this->adminToken);
        self::assertSame(200, $voided->getStatusCode(), $voided->getContent());
        self::assertSame('void', $this->data($voided)['status']);
        self::assertSame('Mistaken issue', $this->data($voided)['metadata']['void_reason']);
        $voidAgain = $this->request('POST', '/api/v1/manage/user-coupons/'.$rows[0]['id'].'/void', ['reason' => 'Again'], $this->adminToken);
        self::assertSame(200, $voidAgain->getStatusCode(), $voidAgain->getContent());

        // Direct definition issuance is retired; issuance must go through an activity.
        $legacy = $this->request('POST', '/api/v1/manage/coupons/'.$coupon['id'].'/issue', ['userUuids' => [$this->customer->getUuid()]], $this->adminToken);
        self::assertSame(404, $legacy->getStatusCode(), $legacy->getContent());

        // Issuing validation and disabled definition behavior through the activity endpoint.
        $activity = $this->createActivity($coupon['id']);
        $badBody = $this->request('POST', '/api/v1/manage/coupon-activities/'.$activity['id'].'/issue', ['userUuids' => ['not-a-uuid']], $this->adminToken);
        self::assertSame(400, $badBody->getStatusCode());
        $missing = $this->request('POST', '/api/v1/manage/coupon-activities/'.$activity['id'].'/issue', ['userUuids' => ['99999999-9999-4999-8999-999999999999']], $this->adminToken);
        self::assertSame(404, $missing->getStatusCode());
        $this->request('PUT', '/api/v1/manage/coupons/'.$coupon['id'], ['enabled' => false], $this->adminToken);
        $disabled = $this->request('POST', '/api/v1/manage/coupon-activities/'.$activity['id'].'/issue', ['userUuids' => [$this->customer->getUuid()]], $this->adminToken);
        self::assertSame(400, $disabled->getStatusCode(), $disabled->getContent());
        self::assertStringContainsString('coupon_definition_disabled', $disabled->getContent());
    }

    public function testRedemptionHistoryIsReadableAndVoidRejectsRedeemedCoupon(): void
    {
        $coupon = $this->createDefinition('fixed_reduction', ['amount' => 2000]);
        $issued = $this->data($this->issueViaActivity($coupon['id'], [$this->customer->getUuid()]))[0];
        $order = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $issued['uuid']]],
        ], $this->customerToken);
        self::assertSame(201, $order->getStatusCode(), $order->getContent());
        $orderUuid = $this->data($order)['uuid'];
        $orderEntity = $this->em->getRepository(\App\Trade\Entity\Order::class)->findOneBy(['uuid' => $orderUuid]);
        $workflow = self::getContainer()->get('state_machine.order');
        $service = self::getContainer()->get(\App\Trade\Service\OrderServiceInterface::class);
        $service->wrapInTransaction(function () use ($workflow, $orderEntity): void {
            $workflow->apply($orderEntity, 'submit');
            $workflow->apply($orderEntity, 'confirm');
            $workflow->apply($orderEntity, 'pay');
        });
        $this->em->clear();
        $redemptions = $this->request('GET', '/api/v1/manage/coupon-redemptions', null, $this->adminToken);
        self::assertSame(200, $redemptions->getStatusCode(), $redemptions->getContent());
        $rows = $this->data($redemptions);
        self::assertCount(1, $rows);
        self::assertSame($orderUuid, $rows[0]['orderUuid']);
        self::assertSame($issued['uuid'], $rows[0]['userCouponUuid']);
        self::assertSame('redeemed', $rows[0]['status']);
        self::assertSame(2000, $rows[0]['discountAmount']);
        $detail = $this->request('GET', '/api/v1/manage/coupon-redemptions/'.$rows[0]['id'], null, $this->adminToken);
        self::assertSame(200, $detail->getStatusCode());
        self::assertSame($orderUuid, $this->data($detail)['orderUuid']);

        $void = $this->request('POST', '/api/v1/manage/user-coupons/'.$issued['id'].'/void', ['reason' => 'Too late'], $this->adminToken);
        self::assertSame(400, $void->getStatusCode(), $void->getContent());
        self::assertStringContainsString('coupon_already_redeemed', $void->getContent());
        self::assertSame(1, $this->em->getRepository(CouponRedemption::class)->count([]));
        self::assertSame(UserCoupon::STATUS_REDEEMED, $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => $issued['uuid']])->getStatus());
    }

    public function testAdminListFiltersMatchStoredAndDerivedValues(): void
    {
        $alpha = $this->createDefinition('fixed_reduction', ['amount' => 500]);
        $updated = $this->request('PUT', '/api/v1/manage/coupons/'.$alpha['id'], [
            'name' => 'Alpha coupon',
        ], $this->adminToken);
        self::assertSame(200, $updated->getStatusCode(), $updated->getContent());
        $betaResponse = $this->request('POST', '/api/v1/manage/coupons', [
            'name' => 'Beta coupon',
            'type' => 'free_order',
            'config' => [],
            'storeCode' => 'S2',
            'enabled' => false,
        ], $this->adminToken);
        self::assertSame(201, $betaResponse->getStatusCode(), $betaResponse->getContent());
        $beta = $this->data($betaResponse);

        self::assertSame(['Alpha coupon'], array_column(
            $this->filteredRows('/api/v1/manage/coupons', "entity.getName() matches 'Alpha'"),
            'name',
        ));
        self::assertSame(['Beta coupon'], array_column(
            $this->filteredRows('/api/v1/manage/coupons', "entity.getStoreCode() == 'S2'"),
            'name',
        ));
        self::assertSame(['Beta coupon'], array_column(
            $this->filteredRows('/api/v1/manage/coupons', "entity.getType() == 'free_order'"),
            'name',
        ));
        self::assertSame(['Beta coupon'], array_column(
            $this->filteredRows('/api/v1/manage/coupons', 'entity.getEnabled() == false'),
            'name',
        ));

        $springResponse = $this->request('POST', '/api/v1/manage/coupon-activities', [
            'name' => 'Spring activity',
            'couponId' => $alpha['id'],
            'enabled' => true,
        ], $this->adminToken);
        self::assertSame(201, $springResponse->getStatusCode(), $springResponse->getContent());
        $spring = $this->data($springResponse);
        $winterResponse = $this->request('POST', '/api/v1/manage/coupon-activities', [
            'name' => 'Winter activity',
            'couponId' => $beta['id'],
            'enabled' => false,
        ], $this->adminToken);
        self::assertSame(201, $winterResponse->getStatusCode(), $winterResponse->getContent());

        self::assertSame(['Spring activity'], array_column(
            $this->filteredRows('/api/v1/manage/coupon-activities', "entity.getName() matches 'Spring'"),
            'name',
        ));
        self::assertSame(['Winter activity'], array_column(
            $this->filteredRows('/api/v1/manage/coupon-activities', 'entity.getEnabled() == false'),
            'name',
        ));
        self::assertSame(['Spring activity'], array_column(
            $this->filteredRows('/api/v1/manage/coupon-activities', "entity.getCoupon().getName() matches 'Alpha'"),
            'name',
        ));

        $adminOne = $this->data($this->request(
            'POST',
            '/api/v1/manage/coupon-activities/'.$spring['id'].'/issue',
            ['userUuids' => [$this->customer->getUuid()]],
            $this->adminToken,
        ))[0];
        $adminTwo = $this->data($this->request(
            'POST',
            '/api/v1/manage/coupon-activities/'.$spring['id'].'/issue',
            ['userUuids' => [$this->customer->getUuid()]],
            $this->adminToken,
        ))[0];
        $adminThree = $this->data($this->request(
            'POST',
            '/api/v1/manage/coupon-activities/'.$spring['id'].'/issue',
            ['userUuids' => [$this->customer->getUuid()]],
            $this->adminToken,
        ))[0];
        $selfClaimResponse = $this->request(
            'POST',
            '/api/v1/app/coupon-activities/'.$spring['id'].'/claim',
            [],
            $this->customerToken,
        );
        self::assertSame(201, $selfClaimResponse->getStatusCode(), $selfClaimResponse->getContent());
        $selfClaimed = $this->data($selfClaimResponse);

        self::assertCount(4, $this->filteredRows('/api/v1/manage/coupon-activity-claims', "entity.getActivity().getName() matches 'Spring'"));
        self::assertCount(4, $this->filteredRows('/api/v1/manage/coupon-activity-claims', "entity.getUser().getUsername() matches 'coupon-customer'"));
        self::assertCount(3, $this->filteredRows('/api/v1/manage/coupon-activity-claims', "entity.getSource() == 'admin'"));
        self::assertCount(1, $this->filteredRows('/api/v1/manage/coupon-activity-claims', "entity.getSource() == 'claim'"));
        self::assertCount(1, $this->filteredRows('/api/v1/manage/coupon-activity-claims', "entity.getIpAddress() matches '127.0.0.1'"));
        self::assertCount(1, $this->filteredRows('/api/v1/manage/coupon-activity-claims', "entity.getUserCouponUuid() matches '".$adminOne['uuid']."'"));

        $orderResponse = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $adminOne['uuid']]],
        ], $this->customerToken);
        self::assertSame(201, $orderResponse->getStatusCode(), $orderResponse->getContent());
        $orderUuid = $this->data($orderResponse)['uuid'];
        $orderEntity = $this->em->getRepository(\App\Trade\Entity\Order::class)->findOneBy(['uuid' => $orderUuid]);
        $workflow = self::getContainer()->get('state_machine.order');
        self::getContainer()->get(\App\Trade\Service\OrderServiceInterface::class)->wrapInTransaction(
            function () use ($workflow, $orderEntity): void {
                $workflow->apply($orderEntity, 'submit');
                $workflow->apply($orderEntity, 'confirm');
                $workflow->apply($orderEntity, 'pay');
            },
        );
        $this->em->getConnection()->executeStatement(
            'UPDATE coupon_user_coupon SET valid_until = :until WHERE uuid = :uuid',
            ['until' => '2020-01-01 00:00:00', 'uuid' => $adminTwo['uuid']],
        );
        $this->em->getConnection()->executeStatement(
            'UPDATE coupon_user_coupon SET store_code = :storeCode WHERE uuid = :uuid',
            ['storeCode' => 'S1', 'uuid' => $selfClaimed['uuid']],
        );
        $voided = $this->request('POST', '/api/v1/manage/user-coupons/'.$adminThree['id'].'/void', [], $this->adminToken);
        self::assertSame(200, $voided->getStatusCode(), $voided->getContent());
        $this->em->clear();

        $statusExpression = implode(' || ', [
            "(entity.getStatus() == ':value' && ':value' != 'available' && ':value' != 'expired')",
            "(':value' == 'available' && entity.getStatus() == 'available' && entity.getValidFrom() <= datetime.get(\"now\") && (!entity.getValidUntil() || entity.getValidUntil() >= datetime.get(\"now\")))",
            "(':value' == 'expired' && entity.getStatus() == 'available' && (entity.getValidFrom() > datetime.get(\"now\") || (entity.getValidUntil() && entity.getValidUntil() < datetime.get(\"now\"))))",
        ]);
        $statusFilter = static fn(string $value): string => str_replace(':value', $value, $statusExpression);

        self::assertCount(4, $this->filteredRows('/api/v1/manage/user-coupons', "entity.getCoupon().getName() matches 'Alpha'"));
        self::assertCount(4, $this->filteredRows('/api/v1/manage/user-coupons', "entity.getUser().getUsername() matches 'coupon-customer'"));
        self::assertCount(4, $this->filteredRows('/api/v1/manage/user-coupons', "entity.getType() == 'fixed_reduction'"));
        self::assertSame([$selfClaimed['uuid']], array_column(
            $this->filteredRows('/api/v1/manage/user-coupons', "entity.getStoreCode() matches 'S1'"),
            'uuid',
        ));
        self::assertCount(1, $this->filteredRows('/api/v1/manage/user-coupons', "entity.getUuid() matches '".$selfClaimed['uuid']."'"));
        self::assertSame([$selfClaimed['uuid']], array_column(
            $this->filteredRows('/api/v1/manage/user-coupons', $statusFilter('available')),
            'uuid',
        ));
        self::assertSame([$adminTwo['uuid']], array_column(
            $this->filteredRows('/api/v1/manage/user-coupons', $statusFilter('expired')),
            'uuid',
        ));
        self::assertSame([$adminOne['uuid']], array_column(
            $this->filteredRows('/api/v1/manage/user-coupons', $statusFilter('redeemed')),
            'uuid',
        ));
        self::assertSame([$adminThree['uuid']], array_column(
            $this->filteredRows('/api/v1/manage/user-coupons', $statusFilter('void')),
            'uuid',
        ));
        self::assertSame([], $this->filteredRows('/api/v1/manage/user-coupons', $statusFilter('locked')));

        self::assertCount(1, $this->filteredRows('/api/v1/manage/coupon-redemptions', "entity.getCouponName() matches 'Alpha'"));
        self::assertCount(1, $this->filteredRows('/api/v1/manage/coupon-redemptions', "entity.getType() == 'fixed_reduction'"));
        self::assertCount(1, $this->filteredRows('/api/v1/manage/coupon-redemptions', "entity.getOrderUuid() matches '".$orderUuid."'"));
        self::assertCount(1, $this->filteredRows('/api/v1/manage/coupon-redemptions', "entity.getUserCoupon().getUuid() matches '".$adminOne['uuid']."'"));
        self::assertCount(1, $this->filteredRows('/api/v1/manage/coupon-redemptions', "entity.getStatus() == 'redeemed'"));
        self::assertCount(0, $this->filteredRows('/api/v1/manage/coupon-redemptions', "entity.getStatus() == 'locked'"));
    }

    /** @return list<array<string, mixed>> */
    private function filteredRows(string $path, string $filter): array
    {
        $response = $this->request('GET', $path.'?'.http_build_query(['@filter' => $filter]), null, $this->adminToken);
        self::assertSame(200, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    /** @return array<string, mixed> */
    private function createDefinition(string $type, array $config): array
    {
        $response = $this->request('POST', '/api/v1/manage/coupons', [
            'name' => 'API '.$type,
            'type' => $type,
            'config' => $config,
            'enabled' => true,
        ], $this->adminToken);
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    /** @param array<string, mixed> $extra
     * @return array<string, mixed> */
    private function createActivity(int $couponId, array $extra = []): array
    {
        $response = $this->request('POST', '/api/v1/manage/coupon-activities', [
            'name' => 'API activity',
            'couponId' => $couponId,
            'enabled' => true,
            ...$extra,
        ], $this->adminToken);
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    /** @param list<string> $userUuids */
    private function issueViaActivity(int $couponId, array $userUuids): Response
    {
        $activity = $this->createActivity($couponId);
        return $this->request('POST', '/api/v1/manage/coupon-activities/'.$activity['id'].'/issue', ['userUuids' => $userUuids], $this->adminToken);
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
