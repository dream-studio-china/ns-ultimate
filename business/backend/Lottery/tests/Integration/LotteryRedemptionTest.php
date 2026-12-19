<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Tests\Integration;

require_once __DIR__.'/LotteryTestSupport.php';

use App\Authorization\Entity\Assignment;
use App\Authorization\Entity\Permission;
use App\Authorization\Entity\Role;
use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Store\Entity\Membership;
use App\Store\Entity\Store;
use NsUltimate\Business\Coupon\Entity\CouponActivityClaim;
use NsUltimate\Business\Lottery\Command\SeedLotteryAuthorizationCommand;
use NsUltimate\Business\Lottery\Entity\LotteryAward;
use NsUltimate\Business\Lottery\Entity\LotteryDraw;
use NsUltimate\Business\Lottery\Entity\LotteryRedemption;
use NsUltimate\Business\Lottery\Entity\LotteryRewardGrant;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

final class LotteryRedemptionTest extends LotteryTestSupport
{
    public function testStoreScopesPermissionsIdempotencyExpiryAndPureOnline(): void
    {
        // Seed is repeatable and never creates memberships or assignments.
        $permissionCount = $this->em->getRepository(Permission::class)->count([]);
        $assignmentCount = $this->em->getRepository(Assignment::class)->count([]);
        $membershipCount = $this->em->getRepository(Membership::class)->count([]);
        $userCount = $this->em->getRepository(User::class)->count([]);
        $tester = new CommandTester(self::getContainer()->get(SeedLotteryAuthorizationCommand::class));
        self::assertSame(0, $tester->execute([]));
        self::assertSame($permissionCount, $this->em->getRepository(Permission::class)->count([]));
        self::assertSame($assignmentCount, $this->em->getRepository(Assignment::class)->count([]));
        self::assertSame($membershipCount, $this->em->getRepository(Membership::class)->count([]));
        self::assertSame($userCount, $this->em->getRepository(User::class)->count([]));
        $role = $this->em->getRepository(Role::class)->findOneBy(['code' => 'store_lottery_operator']);
        self::assertTrue($role->hasPermission('store:lottery:read'));
        self::assertTrue($role->hasPermission('store:lottery:redeem'));
        self::assertSame(Role::SCOPE_STORE, $role->getScopeType());

        $campaign = $this->createCampaign([
            'storeUuid' => $this->storeA->getUuid(),
            'defaultRedemptionMode' => 'issuer_store',
        ]);
        $prize = $this->createPrize('Pickup gift', [['type' => 'physical', 'config' => ['name' => 'Pickup gift', 'quantity' => 1]]]);
        $this->createEntry($campaign['id'], $prize['id'], ['weight' => 1_000_000, 'redemptionScope' => 'issuer_store']);
        $draw = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
            'storeUuid' => $this->storeA->getUuid(),
        ], 'customer'));
        $code = $draw['award']['redemptionCode'];
        self::assertNotNull($code);
        self::assertGreaterThan((new \DateTimeImmutable('now'))->getTimestamp(), strtotime($draw['award']['expiresAt']));

        $lookupPath = '/api/v1/store/'.$this->storeA->getUuid().'/lottery/redemptions/lookup';
        $confirmPath = '/api/v1/store/'.$this->storeA->getUuid().'/lottery/redemptions/confirm';
        self::assertSame(403, $this->request('POST', $lookupPath, ['code' => $code], 'staffNoPerm')->getStatusCode());
        self::assertSame(403, $this->request('POST', $lookupPath, ['code' => $code], 'admin')->getStatusCode());
        self::assertSame(403, $this->request('POST', '/api/v1/store/'.$this->storeB->getUuid().'/lottery/redemptions/lookup', ['code' => $code], 'staffA')->getStatusCode());
        self::assertSame(403, $this->request('POST', $lookupPath, ['code' => $code], 'customer')->getStatusCode());
        $missingCode = $this->request('POST', $lookupPath, [], 'staffA');
        $this->assertError($missingCode, 400, 'invalid_fields');
        $extraLookup = $this->request('POST', $lookupPath, ['code' => $code, 'extra' => 1], 'staffA');
        $this->assertError($extraLookup, 400, 'invalid_fields');

        $lookup = $this->request('POST', $lookupPath, ['code' => $code], 'staffA');
        self::assertSame(200, $lookup->getStatusCode(), $lookup->getContent());
        $lookupData = $this->data($lookup);
        self::assertTrue($lookupData['canRedeem']);
        self::assertNull($lookupData['reason']);
        self::assertSame('pending_redemption', $lookupData['status']);
        self::assertSame('Pickup gift × 1', $lookupData['items'][0]['description']);
        self::assertSame('pending', $lookupData['items'][0]['status']);
        self::assertSame(0, $this->em->getRepository(LotteryRedemption::class)->count([]));
        self::assertNull($this->em->getRepository(LotteryAward::class)->findOneBy(['uuid' => $draw['award']['uuid']])->getRedeemedAt());

        $notAllowedLookup = $this->request('POST', '/api/v1/store/'.$this->storeB->getUuid().'/lottery/redemptions/lookup', ['code' => $code], 'staffB');
        self::assertSame(200, $notAllowedLookup->getStatusCode(), $notAllowedLookup->getContent());
        self::assertFalse($this->data($notAllowedLookup)['canRedeem']);
        self::assertSame('lottery_redemption_store_not_allowed', $this->data($notAllowedLookup)['reason']);
        $notAllowedConfirm = $this->request('POST', '/api/v1/store/'.$this->storeB->getUuid().'/lottery/redemptions/confirm', [
            'code' => $code,
            'commandUuid' => $this->commandUuid(),
        ], 'staffB');
        $this->assertError($notAllowedConfirm, 409, 'lottery_redemption_store_not_allowed');
        $this->assertError($this->request('POST', $confirmPath, ['code' => $code], 'staffA'), 400, 'invalid_fields');
        $this->assertError($this->request('POST', $confirmPath, [
            'code' => $code,
            'commandUuid' => $this->commandUuid(),
            'extra' => 1,
        ], 'staffA'), 400, 'invalid_fields');
        $this->assertError($this->request('POST', $confirmPath, [
            'code' => 'UNKNOWNCODE',
            'commandUuid' => $this->commandUuid(),
        ], 'staffA'), 404, 'lottery_award_not_found');

        $confirmCommand = $this->commandUuid();
        $confirm = $this->request('POST', $confirmPath, [
            'code' => $code,
            'commandUuid' => $confirmCommand,
            'note' => 'Handed to customer',
        ], 'staffA');
        self::assertSame(200, $confirm->getStatusCode(), $confirm->getContent());
        $receipt = $this->data($confirm);
        self::assertSame('redeemed', $receipt['status']);
        self::assertSame($this->storeA->getUuid(), $receipt['storeUuid']);
        self::assertSame($this->staffA->getUuid(), $receipt['operatorUuid']);
        self::assertSame('lottery-staff-a', $receipt['operatorUsername']);
        self::assertSame('Handed to customer', $receipt['note']);
        self::assertCount(1, $receipt['items']);
        self::assertSame(1, $this->em->getRepository(LotteryRedemption::class)->count([]));
        $award = $this->em->getRepository(LotteryAward::class)->findOneBy(['uuid' => $draw['award']['uuid']]);
        self::assertNotNull($award->getRedeemedAt());
        self::assertSame(LotteryRewardGrant::STATUS_REDEEMED, $this->em->getRepository(LotteryRewardGrant::class)->findOneBy(['award' => $award])->getStatus());
        $customerAward = $this->data($this->request('GET', '/api/v1/app/lottery-awards/'.$award->getUuid(), null, 'customer'));
        self::assertSame('redeemed', $customerAward['status']);
        self::assertSame('redeemed', $customerAward['grants'][0]['status']);
        $adminRedemptionResponse = $this->request('GET', '/api/v1/manage/lottery-redemptions', null, 'admin');
        $adminRedemption = $this->data($adminRedemptionResponse);
        self::assertSame(1, $this->responseData($adminRedemptionResponse)['paginator']['total']);
        self::assertSame($this->staffA->getUuid(), $adminRedemption[0]['actorUuid']);
        $adminAward = $this->data($this->request('GET', '/api/v1/manage/lottery-awards/'.$award->getId(), null, 'admin'));
        self::assertSame($receipt['redemptionUuid'], $adminAward['redemption']['uuid']);
        self::assertSame('redeemed', $adminAward['status']);
        $drawDetail = $this->data($this->request('GET', '/api/v1/manage/lottery-draws/'.$draw['drawUuid'], null, 'admin'));
        self::assertNotNull($drawDetail['award']['redemption']);
        self::assertContains($this->request('POST', '/api/v1/manage/lottery-redemptions/'.$receipt['redemptionUuid'].'/confirm', [], 'admin')->getStatusCode(), [404, 405]);

        $replay = $this->request('POST', $confirmPath, [
            'code' => $code,
            'commandUuid' => $confirmCommand,
            'note' => 'Different note ignored',
        ], 'staffA');
        self::assertSame(200, $replay->getStatusCode(), $replay->getContent());
        self::assertSame($receipt['redemptionUuid'], $this->data($replay)['redemptionUuid']);
        self::assertSame(1, $this->em->getRepository(LotteryRedemption::class)->count([]));
        $this->assertError($this->request('POST', $confirmPath, [
            'code' => $code,
            'commandUuid' => $this->commandUuid(),
        ], 'staffA'), 409, 'lottery_award_already_redeemed');

        // Reusing a redemption command for another award conflicts without mutating the second award.
        $secondDraw = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
            'storeUuid' => $this->storeA->getUuid(),
        ], 'other'));
        $this->assertError($this->request('POST', $confirmPath, [
            'code' => $secondDraw['award']['redemptionCode'],
            'commandUuid' => $confirmCommand,
        ], 'staffA'), 409, 'lottery_redemption_command_conflict');
        $secondConfirm = $this->request('POST', $confirmPath, [
            'code' => $secondDraw['award']['redemptionCode'],
            'commandUuid' => $this->commandUuid(),
        ], 'staffA');
        self::assertSame(200, $secondConfirm->getStatusCode(), $secondConfirm->getContent());
        self::assertSame(2, $this->em->getRepository(LotteryRedemption::class)->count([]));

        // Global selected-stores scope and any-store scope.
        $globalSelected = $this->createCampaign(['name' => 'Selected stores campaign']);
        $globalPrize = $this->createPrize('Global selected prize', [['type' => 'physical', 'config' => ['name' => 'Global item', 'quantity' => 1]]]);
        $this->createEntry($globalSelected['id'], $globalPrize['id'], [
            'weight' => 1_000_000,
            'redemptionScope' => 'selected_stores',
            'selectedStoreUuids' => [$this->storeA->getUuid(), $this->storeB->getUuid()],
        ]);
        $globalDraw = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$globalSelected['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
            'storeUuid' => $this->storeA->getUuid(),
        ], 'customer'));
        self::assertSame($this->storeA->getUuid(), $globalDraw['storeUuid']);
        $lookupB = $this->data($this->request('POST', '/api/v1/store/'.$this->storeB->getUuid().'/lottery/redemptions/lookup', [
            'code' => $globalDraw['award']['redemptionCode'],
        ], 'staffB'));
        self::assertTrue($lookupB['canRedeem']);
        self::assertSame(200, $this->request('POST', '/api/v1/store/'.$this->storeB->getUuid().'/lottery/redemptions/confirm', [
            'code' => $globalDraw['award']['redemptionCode'],
            'commandUuid' => $this->commandUuid(),
        ], 'staffB')->getStatusCode());

        $globalAny = $this->createCampaign(['name' => 'Any store campaign']);
        $anyPrize = $this->createPrize('Global any prize', [['type' => 'physical', 'config' => ['name' => 'Any item', 'quantity' => 1]]]);
        $this->createEntry($globalAny['id'], $anyPrize['id'], ['weight' => 1_000_000, 'redemptionScope' => 'any_store']);
        $anyDraw = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$globalAny['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer'));
        self::assertNull($anyDraw['storeUuid']);
        self::assertSame(200, $this->request('POST', '/api/v1/store/'.$this->storeA->getUuid().'/lottery/redemptions/lookup', [
            'code' => $anyDraw['award']['redemptionCode'],
        ], 'staffA')->getStatusCode());

        // Expired award: lookup reports reason and confirm rejects without creating history.
        $this->em->getConnection()->executeStatement("UPDATE lottery_award SET expires_at = '2000-01-01 00:00:00' WHERE uuid = :uuid", ['uuid' => $anyDraw['award']['uuid']]);
        $this->em->clear();
        $expiredLookup = $this->data($this->request('POST', '/api/v1/store/'.$this->storeA->getUuid().'/lottery/redemptions/lookup', [
            'code' => $anyDraw['award']['redemptionCode'],
        ], 'staffA'));
        self::assertFalse($expiredLookup['canRedeem']);
        self::assertSame('lottery_award_expired', $expiredLookup['reason']);
        self::assertSame('expired', $expiredLookup['status']);
        $redemptionsBefore = $this->em->getRepository(LotteryRedemption::class)->count([]);
        $this->assertError($this->request('POST', '/api/v1/store/'.$this->storeA->getUuid().'/lottery/redemptions/confirm', [
            'code' => $anyDraw['award']['redemptionCode'],
            'commandUuid' => $this->commandUuid(),
        ], 'staffA'), 409, 'lottery_award_expired');
        self::assertSame($redemptionsBefore, $this->em->getRepository(LotteryRedemption::class)->count([]));
        $expiredCustomer = $this->data($this->request('GET', '/api/v1/app/lottery-awards/'.$anyDraw['award']['uuid'], null, 'customer'));
        self::assertSame('expired', $expiredCustomer['status']);

        // Inactive store is rejected even when the prize allows any store.
        $closedStore = $this->em->getRepository(Store::class)->find($this->storeClosed->getId());
        $closedUser = (new User())->setUsername('lottery-closed-staff')->setEmail('lottery-closed-staff@example.test');
        $this->em->persist($closedUser);
        $this->em->flush();
        $role = $this->em->getRepository(Role::class)->findOneBy(['code' => 'store_lottery_operator']);
        $this->em->persist(new Membership($closedStore, $closedUser->getUuid(), Membership::ROLE_MANAGER));
        $this->em->persist(new Assignment($role, $closedUser->getUuid(), Assignment::SCOPE_STORE, $closedStore->getUuid()));
        $this->em->flush();
        $closedToken = self::getContainer()->get(TokenManager::class)->createAccessToken($closedUser);
        $newAny = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$globalAny['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'other'));
        $closedLookup = $this->request('POST', '/api/v1/store/'.$this->storeClosed->getUuid().'/lottery/redemptions/lookup', ['code' => $newAny['award']['redemptionCode']], $closedToken);
        if ($closedLookup->getStatusCode() === 200) {
            self::assertFalse($this->data($closedLookup)['canRedeem']);
            self::assertSame('lottery_store_unavailable', $this->data($closedLookup)['reason']);
            $this->assertError($this->request('POST', '/api/v1/store/'.$this->storeClosed->getUuid().'/lottery/redemptions/confirm', [
                'code' => $newAny['award']['redemptionCode'],
                'commandUuid' => $this->commandUuid(),
            ], $closedToken), 409, 'lottery_store_unavailable');
        } else {
            self::assertSame(403, $closedLookup->getStatusCode());
        }

        // Pure online coupon prize completes immediately with no redemption code.
        $coupon = $this->createCouponDefinition();
        $activity = $this->createCouponActivity($coupon['id'], ['totalLimit' => 5, 'perUserLimit' => 5]);
        $onlinePrize = $this->createPrize('Coupon only', [[
            'type' => 'coupon',
            'config' => ['couponActivityUuid' => $activity['uuid'], 'quantity' => 1],
        ]]);
        $onlineCampaign = $this->createCampaign(['name' => 'Online campaign']);
        $this->createEntry($onlineCampaign['id'], $onlinePrize['id'], ['weight' => 1_000_000]);
        $onlineDraw = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$onlineCampaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer'));
        self::assertFalse($onlineDraw['award']['hasPhysical']);
        self::assertSame('completed', $onlineDraw['award']['status']);
        self::assertNull($onlineDraw['award']['redemptionCode']);
        self::assertNull($onlineDraw['award']['expiresAt']);
        self::assertSame(0, $this->em->getRepository(LotteryRedemption::class)->count(['award' => $this->em->getRepository(LotteryAward::class)->findOneBy(['uuid' => $onlineDraw['award']['uuid']])]));

        // Disabling campaign/prize after winning keeps issued award redeemable and occurs after edit snapshot checks.
        $disabledCampaign = $this->createCampaign([
            'storeUuid' => $this->storeA->getUuid(),
            'defaultRedemptionMode' => 'issuer_store',
        ]);
        $disabledPrize = $this->createPrize('Disabled later prize', [['type' => 'physical', 'config' => ['name' => 'Later item', 'quantity' => 1]]]);
        $this->createEntry($disabledCampaign['id'], $disabledPrize['id'], ['weight' => 1_000_000, 'redemptionScope' => 'issuer_store']);
        $disabledDraw = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$disabledCampaign['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
            'storeUuid' => $this->storeA->getUuid(),
        ], 'customer'));
        self::assertSame(200, $this->request('PUT', '/api/v1/manage/lottery-campaigns/'.$disabledCampaign['id'], ['enabled' => false], 'admin')->getStatusCode());
        self::assertSame(200, $this->request('PUT', '/api/v1/manage/lottery-prizes/'.$disabledPrize['id'], ['enabled' => false], 'admin')->getStatusCode());
        self::assertSame(404, $this->request('GET', '/api/v1/app/lottery-campaigns/'.$disabledCampaign['uuid'].'?storeUuid='.$this->storeA->getUuid(), null, 'customer')->getStatusCode());
        $disabledLookup = $this->request('POST', $lookupPath, ['code' => $disabledDraw['award']['redemptionCode']], 'staffA');
        self::assertSame(200, $disabledLookup->getStatusCode(), $disabledLookup->getContent());
        self::assertTrue($this->data($disabledLookup)['canRedeem']);
        self::assertSame(200, $this->request('POST', $confirmPath, [
            'code' => $disabledDraw['award']['redemptionCode'],
            'commandUuid' => $this->commandUuid(),
        ], 'staffA')->getStatusCode());
    }

    public function testSnapshotsCustomerProjectionsAdminHistoryAndStoreScopedListing(): void
    {
        $coupon = $this->createCouponDefinition();
        $activity = $this->createCouponActivity($coupon['id'], ['totalLimit' => 5, 'perUserLimit' => 5]);
        $prize = $this->createPrize('Original prize', [
            ['type' => 'physical', 'config' => ['name' => 'Original item', 'quantity' => 1]],
            ['type' => 'coupon', 'config' => ['couponActivityUuid' => $activity['uuid'], 'quantity' => 1]],
        ]);
        $campaign = $this->createCampaign(['name' => 'Original campaign']);
        $entry = $this->createEntry($campaign['id'], $prize['id'], [
            'weight' => 1_000_000,
            'displayName' => 'Original prize',
            'redemptionScope' => 'any_store',
            'redeemValidDays' => 7,
        ]);
        $draw = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
            'storeUuid' => $this->storeA->getUuid(),
        ], 'customer'));
        $awardUuid = $draw['award']['uuid'];
        $code = $draw['award']['redemptionCode'];
        $expiresAt = $draw['award']['expiresAt'];
        self::assertSame('Original prize', $draw['award']['prizeName']);
        self::assertSame('Original item × 1', $draw['award']['grants'][0]['description']);
        self::assertSame('Lottery coupon × 1', $draw['award']['grants'][1]['description']);
        self::assertSame($this->storeA->getUuid(), $draw['storeUuid']);

        // Edit definitions and campaign/entry configuration after winning.
        self::assertSame(200, $this->request('PUT', '/api/v1/manage/lottery-prizes/'.$prize['id'], [
            'name' => 'Updated prize',
            'description' => 'Updated description',
            'items' => [['type' => 'physical', 'config' => ['name' => 'Changed item', 'quantity' => 5]]],
        ], 'admin')->getStatusCode());
        self::assertSame(200, $this->request('PUT', '/api/v1/manage/lottery-campaigns/'.$campaign['id'], [
            'name' => 'Updated campaign',
            'description' => 'Updated campaign description',
        ], 'admin')->getStatusCode());
        self::assertSame(200, $this->request('PUT', '/api/v1/manage/lottery-campaign-prizes/'.$entry['id'], [
            'displayName' => 'Updated entry prize',
            'redemptionScope' => 'selected_stores',
            'selectedStoreUuids' => [$this->storeB->getUuid()],
            'redeemValidDays' => 30,
        ], 'admin')->getStatusCode());

        $customerAward = $this->data($this->request('GET', '/api/v1/app/lottery-awards/'.$awardUuid, null, 'customer'));
        self::assertSame('Original prize', $customerAward['prizeName']);
        self::assertSame($code, $customerAward['redemptionCode']);
        self::assertSame($expiresAt, $customerAward['expiresAt']);
        self::assertSame('Original item × 1', $customerAward['grants'][0]['description']);
        self::assertSame('Lottery coupon × 1', $customerAward['grants'][1]['description']);
        self::assertSame('pending_redemption', $customerAward['status']);
        self::assertArrayNotHasKey('snapshot', $customerAward);
        self::assertArrayNotHasKey('config', $customerAward['grants'][0]);
        self::assertArrayNotHasKey('commandUuid', $customerAward);
        self::assertSame(404, $this->request('GET', '/api/v1/app/lottery-awards/'.$awardUuid, null, 'other')->getStatusCode());

        // Old award still allows redemption at the original any-store scope in storeA.
        self::assertTrue($this->data($this->request('POST', '/api/v1/store/'.$this->storeA->getUuid().'/lottery/redemptions/lookup', [
            'code' => $code,
        ], 'staffA'))['canRedeem']);
        $adminAward = $this->data($this->request('GET', '/api/v1/manage/lottery-awards/'.$awardUuid, null, 'admin'));
        self::assertSame('Original prize', $adminAward['prizeName']);
        self::assertSame('any_store', $adminAward['redemptionScope']);
        self::assertCount(2, $adminAward['snapshot']['items']);
        self::assertSame('Original item', $adminAward['snapshot']['items'][0]['config']['name']);
        self::assertNotNull($adminAward['grants'][1]['reference']);

        // New draws use the updated entry snapshot and scope.
        $newDraw = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'other'));
        self::assertSame('Updated entry prize', $newDraw['award']['prizeName']);
        self::assertSame('Changed item × 5', $newDraw['award']['grants'][0]['description']);
        $newAdmin = $this->data($this->request('GET', '/api/v1/manage/lottery-awards/'.$newDraw['award']['uuid'], null, 'admin'));
        self::assertSame('selected_stores', $newAdmin['redemptionScope']);
        self::assertSame([$this->storeB->getUuid()], $newAdmin['selectedStoreUuids']);

        // Admin read-only history, filters and pagination; no mutation routes exist.
        $drawsResponse = $this->request('GET', '/api/v1/manage/lottery-draws?campaign='.$campaign['uuid'].'&result=prize&limit=1', null, 'admin');
        $draws = $this->data($drawsResponse);
        $drawsPaginator = $this->responseData($drawsResponse)['paginator'];
        self::assertSame(2, $drawsPaginator['total']);
        self::assertTrue($drawsPaginator['has_next']);
        self::assertCount(1, $draws);
        self::assertSame('fixed', $draws[0]['probabilityMode']);
        self::assertSame(1_000_000, $draws[0]['totalWeight']);
        self::assertArrayHasKey('roll', $draws[0]);
        $drawsPage2Response = $this->request('GET', '/api/v1/manage/lottery-draws?campaign='.$campaign['uuid'].'&page=2&limit=1', null, 'admin');
        $drawsPage2 = $this->data($drawsPage2Response);
        self::assertCount(1, $drawsPage2);
        self::assertFalse($this->responseData($drawsPage2Response)['paginator']['has_next']);
        $byUserResponse = $this->request('GET', '/api/v1/manage/lottery-draws?campaign='.$campaign['uuid'].'&user='.$this->customer->getUuid(), null, 'admin');
        $byUser = $this->data($byUserResponse);
        self::assertSame(1, $this->responseData($byUserResponse)['paginator']['total']);
        self::assertSame($draw['drawUuid'], $byUser[0]['uuid']);
        $awardsResponse = $this->request('GET', '/api/v1/manage/lottery-awards?status=pending_redemption', null, 'admin');
        self::assertSame(2, $this->responseData($awardsResponse)['paginator']['total']);
        self::assertCount(2, $this->data($awardsResponse));
        self::assertSame([], $this->data($this->request('GET', '/api/v1/manage/lottery-awards?status=redeemed', null, 'admin')));
        self::assertSame([], $this->data($this->request('GET', '/api/v1/manage/lottery-redemptions', null, 'admin')));
        self::assertContains($this->request('DELETE', '/api/v1/manage/lottery-awards/'.$awardUuid, null, 'admin')->getStatusCode(), [404, 405]);
        self::assertContains($this->request('PUT', '/api/v1/manage/lottery-redemptions/1', [], 'admin')->getStatusCode(), [404, 405]);
        $summary = $this->data($this->request('GET', '/api/v1/manage/lottery-campaigns/'.$campaign['id'].'/summary', null, 'admin'));
        self::assertSame(2, $summary['draws']);
        self::assertSame(2, $summary['awards']);
        self::assertSame(2, $summary['pendingRedemption']);
        self::assertSame(0, $summary['redeemed']);

        // Store-scoped campaign visibility and disabled campaign hiding.
        $storeCampaign = $this->createCampaign([
            'name' => 'Store B campaign',
            'storeUuid' => $this->storeB->getUuid(),
            'defaultRedemptionMode' => 'issuer_store',
        ]);
        $storePrize = $this->createPrize('Store B prize', [['type' => 'physical', 'config' => ['name' => 'B item', 'quantity' => 1]]]);
        $this->createEntry($storeCampaign['id'], $storePrize['id'], ['weight' => 1_000_000, 'redemptionScope' => 'issuer_store']);
        $noContext = array_column($this->data($this->request('GET', '/api/v1/app/lottery-campaigns', null, 'customer')), 'uuid');
        self::assertContains($campaign['uuid'], $noContext);
        self::assertNotContains($storeCampaign['uuid'], $noContext);
        $contextA = array_column($this->data($this->request('GET', '/api/v1/app/lottery-campaigns?storeUuid='.$this->storeA->getUuid(), null, 'customer')), 'uuid');
        self::assertContains($campaign['uuid'], $contextA);
        self::assertNotContains($storeCampaign['uuid'], $contextA);
        $contextB = array_column($this->data($this->request('GET', '/api/v1/app/lottery-campaigns?storeUuid='.$this->storeB->getUuid(), null, 'customer')), 'uuid');
        self::assertContains($campaign['uuid'], $contextB);
        self::assertContains($storeCampaign['uuid'], $contextB);
        $detailB = $this->request('GET', '/api/v1/app/lottery-campaigns/'.$storeCampaign['uuid'].'?storeUuid='.$this->storeB->getUuid(), null, 'customer');
        self::assertSame(200, $detailB->getStatusCode(), $detailB->getContent());
        self::assertStringNotContainsString('probabilityMode', $detailB->getContent());
        self::assertStringNotContainsString('weight', $detailB->getContent());
        self::assertStringNotContainsString('totalWeight', $detailB->getContent());
        $storeDetailEvent = $this->data($this->request('GET', '/api/v1/app/lottery-campaigns/'.$storeCampaign['uuid'].'?storeUuid='.$this->storeB->getUuid(), null, 'customer'));
        self::assertArrayNotHasKey('probabilityMode', $storeDetailEvent);
        self::assertArrayNotHasKey('weight', $storeDetailEvent['prizes'][0]);
        self::assertSame(400, $this->request('GET', '/api/v1/app/lottery-campaigns/'.$storeCampaign['uuid'], null, 'customer')->getStatusCode());

        self::assertSame(200, $this->request('PUT', '/api/v1/manage/lottery-campaigns/'.$storeCampaign['id'], ['enabled' => false], 'admin')->getStatusCode());
        self::assertSame(404, $this->request('GET', '/api/v1/app/lottery-campaigns/'.$storeCampaign['uuid'].'?storeUuid='.$this->storeB->getUuid(), null, 'customer')->getStatusCode());
        self::assertNotContains($storeCampaign['uuid'], array_column($this->data($this->request('GET', '/api/v1/app/lottery-campaigns?storeUuid='.$this->storeB->getUuid(), null, 'customer')), 'uuid'));
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$storeCampaign['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
            'storeUuid' => $this->storeB->getUuid(),
        ], 'customer'), 400, 'lottery_campaign_disabled');
    }

    public function testAdminManagementRedemptionLookupConfirmScopeAndIdempotency(): void
    {
        $campaign = $this->createCampaign([
            'name' => 'Admin redemption campaign',
            'storeUuid' => $this->storeA->getUuid(),
            'defaultRedemptionMode' => 'issuer_store',
        ]);
        $prize = $this->createPrize('Admin redemption prize', [[
            'type' => 'physical',
            'config' => ['name' => 'Admin item', 'quantity' => 1],
        ]]);
        $this->createEntry($campaign['id'], $prize['id'], [
            'weight' => 1_000_000,
            'redemptionScope' => 'issuer_store',
            'redeemValidDays' => 7,
        ]);
        $draw = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
            'storeUuid' => $this->storeA->getUuid(),
        ], 'customer'));
        $code = $draw['award']['redemptionCode'];
        self::assertIsString($code);

        $lookupPath = '/api/v1/manage/lottery-redemptions/lookup';
        $confirmPath = '/api/v1/manage/lottery-redemptions/confirm';

        // Management redemption endpoints are administrator-only.
        self::assertSame(403, $this->request('POST', $lookupPath, ['storeUuid' => $this->storeA->getUuid(), 'code' => $code], 'customer')->getStatusCode());
        self::assertSame(403, $this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => $code,
            'commandUuid' => $this->commandUuid(),
        ], 'staffA')->getStatusCode());

        // Request validation and unknown/inactive store handling.
        $this->assertError($this->request('POST', $lookupPath, ['code' => $code], 'admin'), 400, 'invalid_fields');
        $this->assertError($this->request('POST', $lookupPath, ['storeUuid' => $this->storeA->getUuid()], 'admin'), 400, 'invalid_fields');
        $this->assertError($this->request('POST', $lookupPath, ['storeUuid' => 'not-a-uuid', 'code' => $code], 'admin'), 400, 'invalid_fields');
        $this->assertError($this->request('POST', $lookupPath, [
            'storeUuid' => '99999999-9999-4999-8999-999999999999',
            'code' => $code,
        ], 'admin'), 400, 'lottery_store_unavailable');
        $this->assertError($this->request('POST', $confirmPath, [], 'admin'), 400, 'invalid_fields');
        $this->assertError($this->request('POST', $confirmPath, ['storeUuid' => $this->storeA->getUuid()], 'admin'), 400, 'invalid_fields');

        $wrongStoreLookup = $this->request('POST', $lookupPath, [
            'storeUuid' => $this->storeB->getUuid(),
            'code' => $code,
        ], 'admin');
        self::assertSame(200, $wrongStoreLookup->getStatusCode(), $wrongStoreLookup->getContent());
        $wrongStoreData = $this->data($wrongStoreLookup);
        self::assertFalse($wrongStoreData['canRedeem']);
        self::assertSame('lottery_redemption_store_not_allowed', $wrongStoreData['reason']);
        self::assertSame($this->storeB->getUuid(), $wrongStoreData['storeUuid']);
        self::assertSame('Store B', $wrongStoreData['storeName']);
        $this->assertError($this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeB->getUuid(),
            'code' => $code,
            'commandUuid' => $this->commandUuid(),
        ], 'admin'), 409, 'lottery_redemption_store_not_allowed');

        $inactiveLookup = $this->request('POST', $lookupPath, [
            'storeUuid' => $this->storeClosed->getUuid(),
            'code' => $code,
        ], 'admin');
        self::assertSame(200, $inactiveLookup->getStatusCode(), $inactiveLookup->getContent());
        self::assertFalse($this->data($inactiveLookup)['canRedeem']);
        self::assertSame('lottery_store_unavailable', $this->data($inactiveLookup)['reason']);
        $this->assertError($this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeClosed->getUuid(),
            'code' => $code,
            'commandUuid' => $this->commandUuid(),
        ], 'admin'), 409, 'lottery_store_unavailable');
        self::assertSame(0, $this->em->getRepository(LotteryRedemption::class)->count([]));

        $lookup = $this->request('POST', $lookupPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => strtolower($code),
        ], 'admin');
        self::assertSame(200, $lookup->getStatusCode(), $lookup->getContent());
        $lookupData = $this->data($lookup);
        self::assertTrue($lookupData['canRedeem']);
        self::assertNull($lookupData['reason']);
        self::assertSame('pending_redemption', $lookupData['status']);
        self::assertSame($this->storeA->getUuid(), $lookupData['storeUuid']);
        self::assertSame('Store A', $lookupData['storeName']);
        self::assertSame($draw['award']['uuid'], $lookupData['awardUuid']);
        self::assertSame('Admin item × 1', $lookupData['items'][0]['description']);
        self::assertSame('pending', $lookupData['items'][0]['status']);
        self::assertNull($lookupData['redemption']);
        self::assertSame(0, $this->em->getRepository(LotteryRedemption::class)->count([]));

        $this->assertError($this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => $code,
        ], 'admin'), 400, 'invalid_fields');
        $this->assertError($this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => $code,
            'commandUuid' => $this->commandUuid(),
            'extra' => true,
        ], 'admin'), 400, 'invalid_fields');
        $this->assertError($this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => 'UNKNOWNCODE',
            'commandUuid' => $this->commandUuid(),
        ], 'admin'), 404, 'lottery_award_not_found');

        $command = $this->commandUuid();
        $confirm = $this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => $code,
            'commandUuid' => $command,
            'note' => 'Admin handed over',
        ], 'admin');
        self::assertSame(200, $confirm->getStatusCode(), $confirm->getContent());
        $receipt = $this->data($confirm);
        self::assertSame('redeemed', $receipt['status']);
        self::assertSame($this->storeA->getUuid(), $receipt['storeUuid']);
        self::assertSame($this->admin->getUuid(), $receipt['operatorUuid']);
        self::assertSame('lottery-admin', $receipt['operatorUsername']);
        self::assertSame('Admin handed over', $receipt['note']);
        self::assertCount(1, $receipt['items']);
        self::assertSame(1, $this->em->getRepository(LotteryRedemption::class)->count([]));
        $award = $this->em->getRepository(LotteryAward::class)->findOneBy(['uuid' => $draw['award']['uuid']]);
        self::assertNotNull($award->getRedeemedAt());
        self::assertSame(LotteryRewardGrant::STATUS_REDEEMED, $this->em->getRepository(LotteryRewardGrant::class)->findOneBy(['award' => $award])->getStatus());
        $adminRedemption = $this->data($this->request('GET', '/api/v1/manage/lottery-redemptions', null, 'admin'));
        self::assertSame($this->admin->getUuid(), $adminRedemption[0]['actorUuid']);
        self::assertSame('lottery-admin', $adminRedemption[0]['actorUsername']);
        self::assertSame('redeemed', $this->data($this->request('GET', '/api/v1/manage/lottery-awards/'.$award->getId(), null, 'admin'))['status']);
        $redeemedLookup = $this->request('POST', $lookupPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => $code,
        ], 'admin');
        self::assertSame(200, $redeemedLookup->getStatusCode(), $redeemedLookup->getContent());
        $redeemedLookupData = $this->data($redeemedLookup);
        self::assertFalse($redeemedLookupData['canRedeem']);
        self::assertSame('lottery_award_already_redeemed', $redeemedLookupData['reason']);
        self::assertSame($receipt['redemptionUuid'], $redeemedLookupData['redemption']['uuid']);

        $replay = $this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => $code,
            'commandUuid' => $command,
        ], 'admin');
        self::assertSame(200, $replay->getStatusCode(), $replay->getContent());
        self::assertSame($receipt['redemptionUuid'], $this->data($replay)['redemptionUuid']);
        self::assertSame(1, $this->em->getRepository(LotteryRedemption::class)->count([]));
        $this->assertError($this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => $code,
            'commandUuid' => $this->commandUuid(),
        ], 'admin'), 409, 'lottery_award_already_redeemed');

        $secondDraw = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
            'storeUuid' => $this->storeA->getUuid(),
        ], 'other'));
        $this->assertError($this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => $secondDraw['award']['redemptionCode'],
            'commandUuid' => $command,
        ], 'admin'), 409, 'lottery_redemption_command_conflict');
        $secondConfirm = $this->request('POST', $confirmPath, [
            'storeUuid' => $this->storeA->getUuid(),
            'code' => $secondDraw['award']['redemptionCode'],
            'commandUuid' => $this->commandUuid(),
        ], 'admin');
        self::assertSame(200, $secondConfirm->getStatusCode(), $secondConfirm->getContent());
        self::assertSame(2, $this->em->getRepository(LotteryRedemption::class)->count([]));
    }
}
