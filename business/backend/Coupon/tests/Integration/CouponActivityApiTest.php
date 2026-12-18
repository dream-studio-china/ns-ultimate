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
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use NsUltimate\Business\Coupon\Entity\CouponActivityClaim;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class CouponActivityApiTest extends KernelTestCase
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
        $this->admin = (new User())->setUsername('activity-admin')->setEmail('activity-admin@example.test')->setRoles(['ROLE_ADMIN']);
        $this->customer = (new User())->setUsername('activity-customer')->setEmail('activity-customer@example.test');
        $product = (new Product())->setName('Activity tea');
        $this->spec = (new Specification())->setProduct($product)->setName('Cup')->setPrice(10000);
        foreach ([$this->admin, $this->customer, $product, $this->spec] as $entity) {
            $this->em->persist($entity);
        }
        $this->em->flush();
        $tokens = self::getContainer()->get(TokenManager::class);
        $this->adminToken = $tokens->createAccessToken($this->admin);
        $this->customerToken = $tokens->createAccessToken($this->customer);
    }

    public function testAdminActivityCrudValidationAndUserEligibilityPresentation(): void
    {
        $coupon = $this->createDefinition();
        $now = new \DateTimeImmutable();
        $start = $now->modify('-1 hour')->format('Y-m-d H:i:s');
        $end = $now->modify('+1 day')->format('Y-m-d H:i:s');

        foreach ([
            ['name' => 'Missing coupon', 'enabled' => true],
            ['couponId' => $coupon['id']],
            ['name' => 'Bad coupon', 'couponId' => 999999],
            ['name' => 'Bad limit', 'couponId' => $coupon['id'], 'totalLimit' => 0],
            ['name' => 'Bad limits', 'couponId' => $coupon['id'], 'totalLimit' => 2, 'perUserLimit' => 3],
            ['name' => 'Bad dates', 'couponId' => $coupon['id'], 'startTime' => $end, 'endTime' => $start],
            ['name' => 'Bad date format', 'couponId' => $coupon['id'], 'startTime' => 'tomorrow'],
        ] as $invalid) {
            $response = $this->request('POST', '/api/v1/manage/coupon-activities', $invalid, $this->adminToken);
            self::assertContains($response->getStatusCode(), [400, 404], $response->getContent());
        }
        self::assertSame(0, $this->em->getRepository(CouponActivity::class)->count([]));

        $created = $this->request('POST', '/api/v1/manage/coupon-activities', [
            'name' => 'Claim activity',
            'description' => 'Self claim',
            'couponId' => $coupon['id'],
            'enabled' => true,
            'startTime' => $start,
            'endTime' => $end,
            'totalLimit' => 5,
            'perUserLimit' => 2,
            'perIpLimit' => 3,
        ], $this->adminToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        $activity = $this->data($created);
        self::assertSame('Claim activity', $activity['name']);
        self::assertSame($coupon['id'], $activity['couponId']);
        self::assertSame('Activity fixed reduction', $activity['couponName']);
        self::assertSame(0, $activity['claimedCount']);
        self::assertSame(5, $activity['remaining']);

        $list = $this->request('GET', '/api/v1/manage/coupon-activities', null, $this->adminToken);
        self::assertSame(200, $list->getStatusCode(), $list->getContent());
        self::assertCount(1, $this->data($list));
        $detail = $this->request('GET', '/api/v1/manage/coupon-activities/'.$activity['id'], null, $this->adminToken);
        self::assertSame(200, $detail->getStatusCode());
        self::assertSame($activity['uuid'], $this->data($detail)['uuid']);

        $updated = $this->request('PUT', '/api/v1/manage/coupon-activities/'.$activity['id'], [
            'name' => 'Claim activity updated',
            'couponId' => $coupon['uuid'],
            'perUserLimit' => 1,
        ], $this->adminToken);
        self::assertSame(200, $updated->getStatusCode(), $updated->getContent());
        self::assertSame('Claim activity updated', $this->data($updated)['name']);
        self::assertSame(1, $this->data($updated)['perUserLimit']);
        $badUpdate = $this->request('PUT', '/api/v1/manage/coupon-activities/'.$activity['id'], ['totalLimit' => 1, 'perUserLimit' => 2], $this->adminToken);
        self::assertSame(400, $badUpdate->getStatusCode(), $badUpdate->getContent());
        self::assertSame(1, $this->data($this->request('GET', '/api/v1/manage/coupon-activities/'.$activity['id'], null, $this->adminToken))['perUserLimit']);

        $appList = $this->request('GET', '/api/v1/app/coupon-activities', null, $this->customerToken);
        self::assertSame(200, $appList->getStatusCode(), $appList->getContent());
        $rows = $this->data($appList);
        self::assertCount(1, $rows);
        self::assertTrue($rows[0]['canClaim']);
        self::assertNull($rows[0]['reason']);
        self::assertSame(0, $rows[0]['userClaimedCount']);
        self::assertSame(5, $rows[0]['remaining']);

        $this->request('PUT', '/api/v1/manage/coupon-activities/'.$activity['id'], ['enabled' => false], $this->adminToken);
        self::assertSame([], $this->data($this->request('GET', '/api/v1/app/coupon-activities', null, $this->customerToken)));
        $disabledClaim = $this->request('POST', '/api/v1/app/coupon-activities/'.$activity['id'].'/claim', [], $this->customerToken);
        self::assertSame(400, $disabledClaim->getStatusCode());
        self::assertStringContainsString('coupon_activity_disabled', $disabledClaim->getContent());

        $delete = $this->request('DELETE', '/api/v1/manage/coupon-activities/'.$activity['id'], null, $this->adminToken);
        self::assertSame(204, $delete->getStatusCode(), $delete->getContent());
        self::assertSame(0, $this->em->getRepository(CouponActivity::class)->count([]));
    }

    public function testClaimEnforcesPerUserPerIpAndTotalLimitsAndRecordsClaims(): void
    {
        $coupon = $this->createDefinition();
        $activity = $this->createActivity($coupon['id'], [
            'totalLimit' => 3,
            'perUserLimit' => 1,
            'perIpLimit' => 2,
        ]);
        $second = $this->createUser('activity-second');
        $third = $this->createUser('activity-third');
        $fourth = $this->createUser('activity-fourth');
        $secondToken = self::getContainer()->get(TokenManager::class)->createAccessToken($second);
        $thirdToken = self::getContainer()->get(TokenManager::class)->createAccessToken($third);
        $fourthToken = self::getContainer()->get(TokenManager::class)->createAccessToken($fourth);

        $firstClaim = $this->request('POST', '/api/v1/app/coupon-activities/'.$activity['id'].'/claim', [], $this->customerToken, '10.0.0.1');
        self::assertSame(201, $firstClaim->getStatusCode(), $firstClaim->getContent());
        $issued = $this->data($firstClaim);
        self::assertSame($this->customer->getUuid(), $issued['userUuid']);
        self::assertSame('available', $issued['status']);
        self::assertArrayNotHasKey('metadata', $issued);
        $userCoupon = $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => $issued['uuid']]);
        self::assertSame('coupon_activity', $userCoupon->getMetadata()['source']);
        self::assertSame($activity['uuid'], $userCoupon->getMetadata()['couponActivityUuid']);

        $appList = $this->data($this->request('GET', '/api/v1/app/coupon-activities', null, $this->customerToken, '10.0.0.1'));
        $row = array_values(array_filter($appList, static fn(array $item): bool => $item['uuid'] === $activity['uuid']))[0];
        self::assertFalse($row['canClaim']);
        self::assertSame('coupon_activity_user_limit_reached', $row['reason']);
        self::assertSame(1, $row['userClaimedCount']);
        self::assertSame(1, $row['ipClaimedCount']);
        self::assertSame(2, $row['remaining']);

        $sameUser = $this->request('POST', '/api/v1/app/coupon-activities/'.$activity['uuid'].'/claim', [], $this->customerToken, '10.0.0.2');
        self::assertSame(400, $sameUser->getStatusCode());
        self::assertStringContainsString('coupon_activity_user_limit_reached', $sameUser->getContent());

        self::assertSame(201, $this->request('POST', '/api/v1/app/coupon-activities/'.$activity['id'].'/claim', [], $secondToken, '10.0.0.1')->getStatusCode());
        $ipLimited = $this->request('POST', '/api/v1/app/coupon-activities/'.$activity['id'].'/claim', [], $thirdToken, '10.0.0.1');
        self::assertSame(400, $ipLimited->getStatusCode(), $ipLimited->getContent());
        self::assertStringContainsString('coupon_activity_ip_limit_reached', $ipLimited->getContent());

        self::assertSame(201, $this->request('POST', '/api/v1/app/coupon-activities/'.$activity['id'].'/claim', [], $thirdToken, '10.0.0.2')->getStatusCode());
        $totalLimited = $this->request('POST', '/api/v1/app/coupon-activities/'.$activity['id'].'/claim', [], $fourthToken, '10.0.0.3');
        self::assertSame(400, $totalLimited->getStatusCode(), $totalLimited->getContent());
        self::assertStringContainsString('coupon_activity_total_limit_reached', $totalLimited->getContent());
        $adminDetail = $this->data($this->request('GET', '/api/v1/manage/coupon-activities/'.$activity['id'], null, $this->adminToken));
        self::assertSame(3, $adminDetail['claimedCount']);
        self::assertSame(0, $adminDetail['remaining']);

        $claims = $this->request('GET', '/api/v1/manage/coupon-activity-claims', null, $this->adminToken);
        self::assertSame(200, $claims->getStatusCode(), $claims->getContent());
        $claimRows = $this->data($claims);
        self::assertCount(3, $claimRows);
        self::assertSame('Claim activity', $claimRows[0]['activityName']);
        self::assertContains($claimRows[0]['ipAddress'], ['10.0.0.1', '10.0.0.2']);
        self::assertNotSame('', $claimRows[0]['userCouponUuid']);
        $claimDetail = $this->request('GET', '/api/v1/manage/coupon-activity-claims/'.$claimRows[0]['id'], null, $this->adminToken);
        self::assertSame(200, $claimDetail->getStatusCode());
        self::assertSame($claimRows[0]['uuid'], $this->data($claimDetail)['uuid']);

        self::assertSame(1, (int) $this->em->getRepository(CouponActivityClaim::class)->count(['user' => $this->customer]));
        $unknown = $this->request('POST', '/api/v1/app/coupon-activities/999999/claim', [], $this->customerToken, '10.0.0.4');
        self::assertSame(404, $unknown->getStatusCode());

        $deleteActivity = $this->request('DELETE', '/api/v1/manage/coupon-activities/'.$activity['id'], null, $this->adminToken);
        self::assertSame(409, $deleteActivity->getStatusCode(), $deleteActivity->getContent());
        self::assertStringContainsString('coupon_activity_has_claims', $deleteActivity->getContent());
    }

    public function testActivityListsAggregateCountsAcrossMultipleActivities(): void
    {
        $coupon = $this->createDefinition();
        $first = $this->createActivity($coupon['id'], ['totalLimit' => 5, 'perUserLimit' => null, 'perIpLimit' => 5]);
        $second = $this->createActivity($coupon['id'], ['totalLimit' => 5, 'perUserLimit' => null, 'perIpLimit' => 5]);
        $other = $this->createUser('batch-count-user');
        $otherToken = self::getContainer()->get(TokenManager::class)->createAccessToken($other);
        self::assertSame(201, $this->request('POST', '/api/v1/app/coupon-activities/'.$first['id'].'/claim', [], $this->customerToken, '10.5.0.1')->getStatusCode());
        self::assertSame(201, $this->request('POST', '/api/v1/app/coupon-activities/'.$second['id'].'/claim', [], $otherToken, '10.5.0.2')->getStatusCode());

        $appRows = $this->data($this->request('GET', '/api/v1/app/coupon-activities', null, $this->customerToken, '10.5.0.1'));
        $byUuid = array_column($appRows, null, 'uuid');
        self::assertSame(1, $byUuid[$first['uuid']]['claimedCount']);
        self::assertSame(1, $byUuid[$first['uuid']]['userClaimedCount']);
        self::assertSame(1, $byUuid[$first['uuid']]['ipClaimedCount']);
        self::assertSame(1, $byUuid[$second['uuid']]['claimedCount']);
        self::assertSame(0, $byUuid[$second['uuid']]['userClaimedCount']);
        self::assertSame(0, $byUuid[$second['uuid']]['ipClaimedCount']);

        $adminRows = array_column($this->data($this->request('GET', '/api/v1/manage/coupon-activities', null, $this->adminToken)), null, 'uuid');
        self::assertSame(1, $adminRows[$first['uuid']]['claimedCount']);
        self::assertSame(1, $adminRows[$second['uuid']]['claimedCount']);
    }

    public function testActivityTimeWindowDefinitionStateAndCouponDeleteGuard(): void
    {
        $coupon = $this->createDefinition();
        $now = new \DateTimeImmutable();
        $future = $this->createActivity($coupon['id'], ['startTime' => $now->modify('+1 hour')->format('Y-m-d H:i:s')]);
        $notStarted = $this->request('POST', '/api/v1/app/coupon-activities/'.$future['id'].'/claim', [], $this->customerToken, '10.1.0.1');
        self::assertSame(400, $notStarted->getStatusCode());
        self::assertStringContainsString('coupon_activity_not_started', $notStarted->getContent());
        $upcoming = $this->data($this->request('GET', '/api/v1/app/coupon-activities', null, $this->customerToken, '10.1.0.1'));
        $row = array_values(array_filter($upcoming, static fn(array $item): bool => $item['uuid'] === $future['uuid']))[0];
        self::assertSame('coupon_activity_not_started', $row['reason']);
        self::assertFalse($row['canClaim']);

        $ended = $this->createActivity($coupon['id'], [
            'startTime' => $now->modify('-2 hours')->format('Y-m-d H:i:s'),
            'endTime' => $now->modify('-1 hour')->format('Y-m-d H:i:s'),
        ]);
        self::assertSame(400, $this->request('POST', '/api/v1/app/coupon-activities/'.$ended['id'].'/claim', [], $this->customerToken, '10.1.0.2')->getStatusCode());
        self::assertStringContainsString('coupon_activity_ended', $this->request('POST', '/api/v1/app/coupon-activities/'.$ended['id'].'/claim', [], $this->customerToken, '10.1.0.2')->getContent());
        $visible = $this->data($this->request('GET', '/api/v1/app/coupon-activities', null, $this->customerToken, '10.1.0.2'));
        self::assertNotContains($ended['uuid'], array_column($visible, 'uuid'));

        $deleteCoupon = $this->request('DELETE', '/api/v1/manage/coupons/'.$coupon['id'], null, $this->adminToken);
        self::assertSame(409, $deleteCoupon->getStatusCode(), $deleteCoupon->getContent());
        self::assertStringContainsString('coupon_has_activities', $deleteCoupon->getContent());

        $this->request('PUT', '/api/v1/manage/coupons/'.$coupon['id'], ['enabled' => false], $this->adminToken);
        $active = $this->createActivity($coupon['id']);
        $disabledDefinition = $this->request('POST', '/api/v1/app/coupon-activities/'.$active['id'].'/claim', [], $this->customerToken, '10.1.0.3');
        self::assertSame(400, $disabledDefinition->getStatusCode());
        self::assertStringContainsString('coupon_definition_disabled', $disabledDefinition->getContent());

        $expiredDefinition = $this->createDefinition(['validUntil' => '2020-01-01 00:00:00']);
        $expiredActivity = $this->createActivity($expiredDefinition['id']);
        $appRows = $this->data($this->request('GET', '/api/v1/app/coupon-activities', null, $this->customerToken, '10.1.0.4'));
        $expiredRow = array_values(array_filter($appRows, static fn(array $item): bool => $item['uuid'] === $expiredActivity['uuid']))[0];
        self::assertFalse($expiredRow['canClaim']);
        self::assertSame('coupon_definition_expired', $expiredRow['reason']);
        $expiredClaim = $this->request('POST', '/api/v1/app/coupon-activities/'.$expiredActivity['id'].'/claim', [], $this->customerToken, '10.1.0.4');
        self::assertSame(400, $expiredClaim->getStatusCode(), $expiredClaim->getContent());
        self::assertStringContainsString('coupon_definition_expired', $expiredClaim->getContent());
        $expiredIssue = $this->request('POST', '/api/v1/manage/coupon-activities/'.$expiredActivity['id'].'/issue', [
            'userUuids' => [$this->customer->getUuid()],
        ], $this->adminToken);
        self::assertSame(400, $expiredIssue->getStatusCode(), $expiredIssue->getContent());
        self::assertStringContainsString('coupon_definition_expired', $expiredIssue->getContent());
    }

    public function testAdminCanDeleteUnusedAndTransferCoupons(): void
    {
        $other = $this->createUser('transfer-target');
        $otherToken = self::getContainer()->get(TokenManager::class)->createAccessToken($other);
        $coupon = $this->createDefinition();
        $unused = $this->issueTo($coupon['id'], $this->customer->getUuid());
        $unusedDetail = $this->data($this->request('GET', '/api/v1/manage/user-coupons/'.$unused['id'], null, $this->adminToken));
        self::assertTrue($unusedDetail['canDelete']);

        $deleted = $this->request('DELETE', '/api/v1/manage/user-coupons/'.$unused['id'], null, $this->adminToken);
        self::assertSame(204, $deleted->getStatusCode(), $deleted->getContent());
        self::assertSame([], $this->data($this->request('GET', '/api/v1/app/coupons', null, $this->customerToken)));

        $transferredCoupon = $this->issueTo($coupon['id'], $this->customer->getUuid());
        $transfer = $this->request('POST', '/api/v1/manage/user-coupons/'.$transferredCoupon['id'].'/transfer', [
            'userUuid' => $other->getUuid(),
            'reason' => 'Gift',
        ], $this->adminToken);
        self::assertSame(200, $transfer->getStatusCode(), $transfer->getContent());
        $moved = $this->data($transfer);
        self::assertSame($other->getUuid(), $moved['userUuid']);
        self::assertSame('Gift', $moved['metadata']['transfers'][0]['reason']);
        self::assertSame($this->customer->getUuid(), $moved['metadata']['transfers'][0]['fromUserUuid']);
        self::assertSame($other->getUuid(), $moved['metadata']['transfers'][0]['toUserUuid']);
        self::assertSame([], $this->data($this->request('GET', '/api/v1/app/coupons', null, $this->customerToken)));
        $otherApp = $this->request('GET', '/api/v1/app/coupons', null, $otherToken);
        $otherRows = $this->data($otherApp);
        self::assertCount(1, $otherRows);
        self::assertArrayNotHasKey('metadata', $otherRows[0]);
        self::assertStringNotContainsString('Gift', $otherApp->getContent());
        self::assertStringNotContainsString($this->admin->getUuid(), $otherApp->getContent());
        $adminDetail = $this->data($this->request('GET', '/api/v1/manage/user-coupons/'.$transferredCoupon['id'], null, $this->adminToken));
        self::assertSame('Gift', $adminDetail['metadata']['transfers'][0]['reason']);
        self::assertSame($this->admin->getUuid(), $adminDetail['metadata']['issuedByUuid']);

        $same = $this->request('POST', '/api/v1/manage/user-coupons/'.$transferredCoupon['id'].'/transfer', ['userUuid' => $other->getUuid()], $this->adminToken);
        self::assertSame(400, $same->getStatusCode());
        self::assertStringContainsString('coupon_transfer_same_user', $same->getContent());
        $missingUser = $this->request('POST', '/api/v1/manage/user-coupons/'.$transferredCoupon['id'].'/transfer', ['userUuid' => '99999999-9999-4999-8999-999999999999'], $this->adminToken);
        self::assertSame(404, $missingUser->getStatusCode());
        $badTransfer = $this->request('POST', '/api/v1/manage/user-coupons/'.$transferredCoupon['id'].'/transfer', ['userUuid' => 'bad'], $this->adminToken);
        self::assertSame(400, $badTransfer->getStatusCode());

        // Locked coupon cannot be deleted or transferred; cancellation creates history that still blocks deletion.
        $locked = $this->issueTo($coupon['id'], $this->customer->getUuid());
        $created = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $locked['uuid']]],
        ], $this->customerToken);
        self::assertSame(201, $created->getStatusCode(), $created->getContent());
        self::assertSame(409, $this->request('DELETE', '/api/v1/manage/user-coupons/'.$locked['id'], null, $this->adminToken)->getStatusCode());
        $lockedTransfer = $this->request('POST', '/api/v1/manage/user-coupons/'.$locked['id'].'/transfer', ['userUuid' => $other->getUuid()], $this->adminToken);
        self::assertSame(400, $lockedTransfer->getStatusCode());
        self::assertStringContainsString('coupon_transfer_unavailable', $lockedTransfer->getContent());

        $orderUuid = $this->data($created)['uuid'];
        $lockedVoid = $this->request('POST', '/api/v1/manage/user-coupons/'.$locked['id'].'/void', ['reason' => 'Too early'], $this->adminToken);
        self::assertSame(400, $lockedVoid->getStatusCode(), $lockedVoid->getContent());
        self::assertStringContainsString('coupon_locked_by_order', $lockedVoid->getContent());
        $this->em->clear();
        self::assertSame(UserCoupon::STATUS_LOCKED, $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => $locked['uuid']])->getStatus());
        self::assertSame(CouponRedemption::STATUS_LOCKED, $this->em->getRepository(CouponRedemption::class)->findOneBy(['orderUuid' => $orderUuid])->getStatus());
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $orderUuid]);
        $workflow = self::getContainer()->get('state_machine.order');
        self::getContainer()->get(OrderServiceInterface::class)->wrapInTransaction(function () use ($workflow, $order): void {
            $workflow->apply($order, 'cancel');
        });
        $this->em->clear();
        self::assertSame(1, $this->em->getRepository(CouponRedemption::class)->count(['orderUuid' => $orderUuid]));
        $afterCancel = $this->request('DELETE', '/api/v1/manage/user-coupons/'.$locked['id'], null, $this->adminToken);
        self::assertSame(409, $afterCancel->getStatusCode(), $afterCancel->getContent());
        self::assertStringContainsString('user_coupon_not_deletable', $afterCancel->getContent());
        $movedAfterCancel = $this->request('POST', '/api/v1/manage/user-coupons/'.$locked['id'].'/transfer', ['userUuid' => $other->getUuid()], $this->adminToken);
        self::assertSame(200, $movedAfterCancel->getStatusCode(), $movedAfterCancel->getContent());

        // Redeemed coupons are immutable and cannot be deleted or transferred.
        $redeemed = $this->issueTo($coupon['id'], $this->customer->getUuid());
        $paidOrder = $this->request('POST', '/api/v1/app/orders', [
            'items' => [['specificationId' => $this->spec->getId(), 'quantity' => 1]],
            'meta' => ['coupon' => ['userCouponUuid' => $redeemed['uuid']]],
        ], $this->customerToken);
        self::assertSame(201, $paidOrder->getStatusCode(), $paidOrder->getContent());
        $order = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $this->data($paidOrder)['uuid']]);
        self::getContainer()->get(OrderServiceInterface::class)->wrapInTransaction(function () use ($workflow, $order): void {
            $workflow->apply($order, 'submit');
            $workflow->apply($order, 'confirm');
            $workflow->apply($order, 'pay');
        });
        $this->em->clear();
        self::assertSame(409, $this->request('DELETE', '/api/v1/manage/user-coupons/'.$redeemed['id'], null, $this->adminToken)->getStatusCode());
        $redeemedTransfer = $this->request('POST', '/api/v1/manage/user-coupons/'.$redeemed['id'].'/transfer', ['userUuid' => $other->getUuid()], $this->adminToken);
        self::assertSame(400, $redeemedTransfer->getStatusCode());
        self::assertStringContainsString('coupon_transfer_unavailable', $redeemedTransfer->getContent());

        // An expired available coupon cannot be transferred.
        $expired = $this->issueTo($coupon['id'], $this->customer->getUuid());
        $this->em->getConnection()->executeStatement(
            'UPDATE coupon_user_coupon SET valid_until = :until WHERE uuid = :uuid',
            ['until' => '2020-01-01 00:00:00', 'uuid' => $expired['uuid']],
        );
        $expiredTransfer = $this->request('POST', '/api/v1/manage/user-coupons/'.$expired['id'].'/transfer', ['userUuid' => $other->getUuid()], $this->adminToken);
        self::assertSame(400, $expiredTransfer->getStatusCode());
        self::assertStringContainsString('coupon_expired', $expiredTransfer->getContent());
    }

    public function testAdminActivityIssueEnforcesStrictTotalAndPerUserLimitsAndSource(): void
    {
        $coupon = $this->createDefinition();
        $other = $this->createUser('admin-issue-other');
        $ipUser = $this->createUser('admin-issue-ip-user');
        $ipOther = $this->createUser('admin-issue-ip-other');
        $ipToken = self::getContainer()->get(TokenManager::class)->createAccessToken($ipUser);
        $ipOtherToken = self::getContainer()->get(TokenManager::class)->createAccessToken($ipOther);

        // Total and per-user limits apply to administrator issuance as strictly as self-claim.
        $userActivity = $this->createActivity($coupon['id'], ['totalLimit' => 5, 'perUserLimit' => 1, 'perIpLimit' => 1]);
        $first = $this->request('POST', '/api/v1/manage/coupon-activities/'.$userActivity['id'].'/issue', ['userUuids' => [$this->customer->getUuid()]], $this->adminToken);
        self::assertSame(201, $first->getStatusCode(), $first->getContent());
        self::assertSame($this->customer->getUuid(), $this->data($first)[0]['userUuid']);
        $second = $this->request('POST', '/api/v1/manage/coupon-activities/'.$userActivity['id'].'/issue', ['userUuids' => [$this->customer->getUuid()]], $this->adminToken);
        self::assertSame(400, $second->getStatusCode(), $second->getContent());
        self::assertStringContainsString('coupon_activity_user_limit_reached', $second->getContent());
        $selfAfterAdmin = $this->request('POST', '/api/v1/app/coupon-activities/'.$userActivity['id'].'/claim', [], $this->customerToken, '10.2.0.1');
        self::assertSame(400, $selfAfterAdmin->getStatusCode(), $selfAfterAdmin->getContent());
        self::assertStringContainsString('coupon_activity_user_limit_reached', $selfAfterAdmin->getContent());

        // Administrator issuance does not consume a customer IP quota.
        $selfIp = $this->request('POST', '/api/v1/app/coupon-activities/'.$userActivity['id'].'/claim', [], $ipToken, '10.2.0.2');
        self::assertSame(201, $selfIp->getStatusCode(), $selfIp->getContent());
        $selfSameIp = $this->request('POST', '/api/v1/app/coupon-activities/'.$userActivity['id'].'/claim', [], $ipOtherToken, '10.2.0.2');
        self::assertSame(400, $selfSameIp->getStatusCode(), $selfSameIp->getContent());
        self::assertStringContainsString('coupon_activity_ip_limit_reached', $selfSameIp->getContent());

        $claimsRes = $this->request('GET', '/api/v1/manage/coupon-activity-claims?limit=2000&@order='.rawurlencode('entity.id|DESC'), null, $this->adminToken);
        self::assertSame(200, $claimsRes->getStatusCode(), $claimsRes->getContent());
        $claims = array_values(array_filter($this->data($claimsRes), static fn(array $row): bool => $row['activityUuid'] === $userActivity['uuid']));
        self::assertCount(2, $claims);
        $customerUuid = $this->customer->getUuid();
        $adminClaim = array_values(array_filter($claims, static fn(array $row): bool => $row['userUuid'] === $customerUuid))[0];
        self::assertSame('admin', $adminClaim['source']);
        self::assertSame('', $adminClaim['ipAddress']);
        $selfClaim = array_values(array_filter($claims, static fn(array $row): bool => $row['userUuid'] === $ipUser->getUuid()))[0];
        self::assertSame('claim', $selfClaim['source']);
        self::assertSame('10.2.0.2', $selfClaim['ipAddress']);

        // A batch that would exceed a limit is rejected atomically; no partial coupons are issued.
        $batchActivity = $this->createActivity($coupon['id'], ['totalLimit' => 2, 'perUserLimit' => 1, 'perIpLimit' => null]);
        $batch = $this->request('POST', '/api/v1/manage/coupon-activities/'.$batchActivity['id'].'/issue', [
            'userUuids' => [$this->customer->getUuid(), $other->getUuid()],
        ], $this->adminToken);
        self::assertSame(201, $batch->getStatusCode(), $batch->getContent());
        self::assertCount(2, $this->data($batch));
        $over = $this->request('POST', '/api/v1/manage/coupon-activities/'.$batchActivity['id'].'/issue', [
            'userUuids' => [$this->createUser('admin-issue-over')->getUuid()],
        ], $this->adminToken);
        self::assertSame(400, $over->getStatusCode(), $over->getContent());
        self::assertStringContainsString('coupon_activity_total_limit_reached', $over->getContent());
        $detail = $this->data($this->request('GET', '/api/v1/manage/coupon-activities/'.$batchActivity['id'], null, $this->adminToken));
        self::assertSame(2, $detail['claimedCount']);
        self::assertSame(0, $detail['remaining']);

        $partialActivity = $this->createActivity($coupon['id'], ['totalLimit' => 5, 'perUserLimit' => 1, 'perIpLimit' => null]);
        self::assertSame(201, $this->request('POST', '/api/v1/manage/coupon-activities/'.$partialActivity['id'].'/issue', ['userUuids' => [$this->customer->getUuid()]], $this->adminToken)->getStatusCode());
        $partialNew = $this->createUser('admin-issue-partial-new');
        $partialNewToken = self::getContainer()->get(TokenManager::class)->createAccessToken($partialNew);
        $before = $this->em->getRepository(UserCoupon::class)->count([]);
        $partial = $this->request('POST', '/api/v1/manage/coupon-activities/'.$partialActivity['id'].'/issue', [
            'userUuids' => [$partialNew->getUuid(), $this->customer->getUuid()],
        ], $this->adminToken);
        self::assertSame(400, $partial->getStatusCode(), $partial->getContent());
        self::assertStringContainsString('coupon_activity_user_limit_reached', $partial->getContent());
        self::assertSame($before, $this->em->getRepository(UserCoupon::class)->count([]));
        self::assertSame([], $this->data($this->request('GET', '/api/v1/app/coupons', null, $partialNewToken)));

        // Disabled, out-of-window and disabled-coupon activities reject administrator issuance.
        foreach ([
            ['Smoke disabled admin issue', ['enabled' => false], 'coupon_activity_disabled'],
            ['Smoke future admin issue', ['startTime' => (new \DateTimeImmutable('+1 hour'))->format('Y-m-d H:i:s')], 'coupon_activity_not_started'],
        ] as [$name, $extra, $code]) {
            $activity = $this->createActivity($coupon['id'], $extra);
            $response = $this->request('POST', '/api/v1/manage/coupon-activities/'.$activity['id'].'/issue', ['userUuids' => [$other->getUuid()]], $this->adminToken);
            self::assertSame(400, $response->getStatusCode(), $response->getContent());
            self::assertStringContainsString($code, $response->getContent());
        }
        $this->request('PUT', '/api/v1/manage/coupons/'.$coupon['id'], ['enabled' => false], $this->adminToken);
        $disabledCouponActivity = $this->createActivity($coupon['id']);
        $disabledCoupon = $this->request('POST', '/api/v1/manage/coupon-activities/'.$disabledCouponActivity['id'].'/issue', ['userUuids' => [$other->getUuid()]], $this->adminToken);
        self::assertSame(400, $disabledCoupon->getStatusCode(), $disabledCoupon->getContent());
        self::assertStringContainsString('coupon_definition_disabled', $disabledCoupon->getContent());
    }

    /** @param array<string, mixed> $extra
     * @return array<string, mixed> */
    private function createDefinition(array $extra = []): array
    {
        $response = $this->request('POST', '/api/v1/manage/coupons', [
            'name' => 'Activity fixed reduction',
            'type' => 'fixed_reduction',
            'config' => ['amount' => 1000],
            'enabled' => true,
            ...$extra,
        ], $this->adminToken);
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    /** @param array<string, mixed> $extra
     * @return array<string, mixed> */
    private function createActivity(int $couponId, array $extra = []): array
    {
        $now = new \DateTimeImmutable();
        $response = $this->request('POST', '/api/v1/manage/coupon-activities', [
            'name' => 'Claim activity',
            'couponId' => $couponId,
            'enabled' => true,
            'startTime' => $now->modify('-1 hour')->format('Y-m-d H:i:s'),
            'endTime' => $now->modify('+1 day')->format('Y-m-d H:i:s'),
            ...$extra,
        ], $this->adminToken);
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response);
    }

    /** @return array<string, mixed> */
    private function issueTo(int $couponId, string $userUuid): array
    {
        $activity = $this->createActivity($couponId, ['totalLimit' => null, 'perUserLimit' => null, 'perIpLimit' => null]);
        $response = $this->request('POST', '/api/v1/manage/coupon-activities/'.$activity['id'].'/issue', ['userUuids' => [$userUuid]], $this->adminToken);
        self::assertSame(201, $response->getStatusCode(), $response->getContent());
        return $this->data($response)[0];
    }

    private function createUser(string $username): User
    {
        $user = (new User())->setUsername($username)->setEmail($username.'@example.test');
        $this->em->persist($user);
        $this->em->flush();
        return $user;
    }

    /**
     * @param array<mixed>|null $body
     * @param array<string, string> $headers
     */
    private function request(string $method, string $path, ?array $body, string $token, string $ip = '', array $headers = []): Response
    {
        $server = ['HTTP_AUTHORIZATION' => 'Bearer '.$token, 'CONTENT_TYPE' => 'application/json'] + $headers;
        if ($ip !== '') {
            $server['REMOTE_ADDR'] = $ip;
        }
        return self::$kernel->handle(Request::create($path, $method,
            server: $server,
            content: $body === null ? '' : json_encode($body, JSON_THROW_ON_ERROR)));
    }

    /** @return array<mixed> */
    private function data(Response $response): array
    {
        return json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR)['data'];
    }
}
