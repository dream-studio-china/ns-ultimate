<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Tests\Integration;

require_once __DIR__.'/LotteryTestSupport.php';

use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Coupon\Entity\CouponActivityClaim;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Lottery\Entity\LotteryAward;
use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrizeDailyStat;
use NsUltimate\Business\Lottery\Entity\LotteryDraw;
use NsUltimate\Business\Lottery\Entity\LotteryParticipant;
use NsUltimate\Business\Lottery\Entity\LotteryPrize;
use NsUltimate\Business\Lottery\Entity\LotteryPrizeItem;
use NsUltimate\Business\Lottery\Entity\LotteryRewardGrant;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Service\LotteryDrawService;
use NsUltimate\Business\Lottery\Service\LotteryFinder;
use NsUltimate\Business\Lottery\Service\LotteryPresenter;
use NsUltimate\Business\Lottery\Service\LotteryRandomizerInterface;
use NsUltimate\Business\Lottery\Type\LotteryRewardHandlerInterface;
use NsUltimate\Business\Lottery\Type\LotteryRewardRegistry;
use NsUltimate\Business\Lottery\Type\PhysicalRewardHandler;

final class LotteryDrawTest extends LotteryTestSupport
{
    public function testDrawIdempotencyLimitsAndStoreContext(): void
    {
        $campaign = $this->createCampaign([
            'storeUuid' => $this->storeA->getUuid(),
            'defaultRedemptionMode' => 'issuer_store',
        ]);
        $prize = $this->createPrize('Plush toy', [['type' => 'physical', 'config' => ['name' => 'Plush toy', 'quantity' => 1]]]);
        $this->createEntry($campaign['id'], $prize['id'], ['weight' => 1_000_000]);

        self::assertSame([], $this->data($this->request('GET', '/api/v1/app/lottery-campaigns', null, 'customer')));
        self::assertSame([], $this->data($this->request('GET', '/api/v1/app/lottery-campaigns?storeUuid='.$this->storeB->getUuid(), null, 'customer')));
        $closed = $this->request('GET', '/api/v1/app/lottery-campaigns?storeUuid='.$this->storeClosed->getUuid(), null, 'customer');
        $this->assertError($closed, 400, 'lottery_store_unavailable');

        $list = $this->request('GET', '/api/v1/app/lottery-campaigns?storeUuid='.$this->storeA->getUuid(), null, 'customer');
        self::assertSame(200, $list->getStatusCode(), $list->getContent());
        $rows = $this->data($list);
        self::assertCount(1, $rows);
        self::assertSame($campaign['uuid'], $rows[0]['uuid']);
        self::assertTrue($rows[0]['state']['canDraw']);
        self::assertArrayNotHasKey('probabilityMode', $rows[0]);
        self::assertArrayNotHasKey('weight', $rows[0]['prizes'][0]);
        self::assertStringNotContainsString('1000000', $list->getContent());

        $this->assertError($this->request('GET', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'], null, 'customer'), 400, 'lottery_store_required');
        $this->assertError($this->request('GET', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'?storeUuid='.$this->storeB->getUuid(), null, 'customer'), 400, 'lottery_store_mismatch');
        $detail = $this->request('GET', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'?storeUuid='.$this->storeA->getUuid(), null, 'customer');
        self::assertSame(200, $detail->getStatusCode(), $detail->getContent());
        self::assertStringNotContainsString('probabilityMode', $detail->getContent());
        self::assertStringNotContainsString('weight', $detail->getContent());
        self::assertSame('Plush toy × 1', $this->data($detail)['prizes'][0]['items'][0]['display']);

        $command = $this->commandUuid();
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $command], 'customer'), 400, 'lottery_store_required');
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $command, 'storeUuid' => $this->storeB->getUuid()], 'customer'), 400, 'lottery_store_mismatch');

        $draw = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', [
            'commandUuid' => $command,
            'storeUuid' => $this->storeA->getUuid(),
        ], 'customer');
        self::assertSame(200, $draw->getStatusCode(), $draw->getContent());
        $result = $this->data($draw);
        self::assertSame('prize', $result['result']);
        self::assertSame($this->storeA->getUuid(), $result['storeUuid']);
        $award = $result['award'];
        self::assertSame('pending_redemption', $award['status']);
        self::assertTrue($award['hasPhysical']);
        self::assertMatchesRegularExpression('/^[0-9A-F]{40}$/', $award['redemptionCode']);
        self::assertNotNull($award['expiresAt']);
        self::assertCount(1, $award['grants']);
        self::assertSame('pending', $award['grants'][0]['status']);
        self::assertArrayNotHasKey('config', $award['grants'][0]);
        self::assertSame([], $this->data($this->request('GET', '/api/v1/app/lottery-awards', null, 'other')));

        self::assertSame(1, $this->em->getRepository(LotteryDraw::class)->count([]));
        self::assertSame(1, $this->em->getRepository(LotteryAward::class)->count([]));
        self::assertSame(1, $this->em->getRepository(LotteryRewardGrant::class)->count([]));
        $entry = $this->em->getRepository(LotteryCampaignPrize::class)->findOneBy(['uuid' => $this->data($this->request('GET', '/api/v1/manage/lottery-campaign-prizes', null, 'admin'))[0]['uuid']]);
        self::assertSame(1, $entry->getAwardedCount());

        $replay = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', [
            'commandUuid' => $command,
            'storeUuid' => $this->storeA->getUuid(),
        ], 'customer');
        self::assertSame(200, $replay->getStatusCode(), $replay->getContent());
        self::assertSame($result['drawUuid'], $this->data($replay)['drawUuid']);
        self::assertSame($award['uuid'], $this->data($replay)['award']['uuid']);
        self::assertSame(1, $this->em->getRepository(LotteryDraw::class)->count([]));
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $command], 'customer'), 409, 'lottery_idempotency_conflict');
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', [
            'commandUuid' => $command,
            'storeUuid' => $this->storeB->getUuid(),
        ], 'customer'), 409, 'lottery_idempotency_conflict');
        $missingCommand = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['storeUuid' => $this->storeA->getUuid()], 'customer');
        $this->assertError($missingCommand, 400, 'invalid_fields');
        $unknown = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
            'storeUuid' => $this->storeA->getUuid(),
            'extra' => true,
        ], 'customer');
        $this->assertError($unknown, 400, 'invalid_fields');

        $limitedCampaign = $this->createCampaign([
            'name' => 'Limited campaign',
            'perUserTotalLimit' => 2,
            'perUserDailyLimit' => 1,
        ]);
        $limitedPrize = $this->createPrize('Limited prize', [['type' => 'physical', 'config' => ['name' => 'Cup', 'quantity' => 1]]]);
        $this->createEntry($limitedCampaign['id'], $limitedPrize['id'], ['weight' => 1_000_000]);
        $firstLimited = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$limitedCampaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer');
        self::assertSame(200, $firstLimited->getStatusCode(), $firstLimited->getContent());
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$limitedCampaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer'), 400, 'lottery_draw_daily_limit_reached');
        self::assertSame(1, $this->em->getRepository(LotteryDraw::class)->count(['campaign' => $this->em->getRepository(LotteryCampaign::class)->findOneBy(['uuid' => $limitedCampaign['uuid']])]));

        $this->em->getConnection()->executeStatement("UPDATE lottery_draw SET business_date = '2000-01-01' WHERE campaign_id = (SELECT id FROM lottery_campaign WHERE uuid = :uuid)", ['uuid' => $limitedCampaign['uuid']]);
        $this->em->clear();
        $secondLimited = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$limitedCampaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer');
        self::assertSame(200, $secondLimited->getStatusCode(), $secondLimited->getContent());
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$limitedCampaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer'), 400, 'lottery_draw_limit_reached');
        self::assertSame(2, $this->em->getRepository(LotteryDraw::class)->count(['campaign' => $this->em->getRepository(LotteryCampaign::class)->findOneBy(['uuid' => $limitedCampaign['uuid']])]));

        $state = $this->data($this->request('GET', '/api/v1/app/lottery-campaigns/'.$limitedCampaign['uuid'], null, 'customer'));
        self::assertFalse($state['state']['canDraw']);
        self::assertSame('lottery_draw_limit_reached', $state['state']['reason']);
        self::assertSame(2, $state['state']['drawCount']);
    }

    public function testCombinationCouponChannelsSharedLimitsAndEligibility(): void
    {
        $coupon = $this->createCouponDefinition();
        $activity = $this->createCouponActivity($coupon['id'], [
            'totalLimit' => 2,
            'perUserLimit' => 1,
            'issuanceChannels' => ['lottery'],
        ]);
        self::assertSame(['lottery'], $activity['issuanceChannels']);
        $prize = $this->createPrize('Plush and coupon', [
            ['type' => 'physical', 'config' => ['name' => 'Plush toy', 'quantity' => 1]],
            ['type' => 'coupon', 'config' => ['couponActivityUuid' => $activity['uuid'], 'quantity' => 1]],
        ]);
        $campaign = $this->createCampaign();
        $entry = $this->createEntry($campaign['id'], $prize['id'], ['weight' => 1_000_000]);

        $draw = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer');
        self::assertSame(200, $draw->getStatusCode(), $draw->getContent());
        $result = $this->data($draw);
        $award = $result['award'];
        self::assertTrue($award['hasPhysical']);
        self::assertSame('pending_redemption', $award['status']);
        self::assertCount(2, $award['grants']);
        self::assertSame('pending', $award['grants'][0]['status']);
        self::assertSame('granted', $award['grants'][1]['status']);
        self::assertCount(1, $award['grants'][1]['reference']['userCouponUuids']);
        $userCouponUuid = $award['grants'][1]['reference']['userCouponUuids'][0];
        $myCoupons = $this->data($this->request('GET', '/api/v1/app/coupons', null, 'customer'));
        self::assertSame([$userCouponUuid], array_column($myCoupons, 'uuid'));
        self::assertSame(1, $this->em->getRepository(UserCoupon::class)->count([]));
        $claim = $this->em->getRepository(CouponActivityClaim::class)->findOneBy(['userCouponUuid' => $userCouponUuid]);
        self::assertSame('lottery', $claim->getSource());
        self::assertSame($award['uuid'], $claim->getSourceReference());
        self::assertSame('', $claim->getIpAddress());
        $claimRow = $this->data($this->request('GET', '/api/v1/manage/coupon-activity-claims', null, 'admin'))[0];
        self::assertSame('lottery', $claimRow['source']);
        self::assertSame($award['uuid'], $claimRow['sourceReference']);
        $activityDetail = $this->data($this->request('GET', '/api/v1/manage/coupon-activities/'.$activity['id'], null, 'admin'));
        self::assertSame(1, $activityDetail['claimedCount']);
        self::assertSame(1, $activityDetail['remaining']);

        $this->assertError($this->request('POST', '/api/v1/app/coupon-activities/'.$activity['id'].'/claim', [], 'customer'), 400, 'coupon_activity_self_claim_disabled');
        $this->assertError($this->request('POST', '/api/v1/manage/coupon-activities/'.$activity['id'].'/issue', ['userUuids' => [$this->customer->getUuid()]], 'admin'), 400, 'coupon_activity_admin_issue_disabled');
        self::assertSame([], $this->data($this->request('GET', '/api/v1/app/coupon-activities', null, 'customer')));

        $second = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'other');
        self::assertSame(200, $second->getStatusCode(), $second->getContent());
        self::assertCount(2, $this->em->getRepository(CouponActivityClaim::class)->findAll());
        $drawsBefore = $this->em->getRepository(LotteryDraw::class)->count([]);
        $unavailable = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'staffA');
        $this->assertError($unavailable, 409, 'lottery_no_prizes_available');
        self::assertSame($drawsBefore, $this->em->getRepository(LotteryDraw::class)->count([]));
        $this->em->clear();
        $entryEntity = $this->em->getRepository(LotteryCampaignPrize::class)->findOneBy(['uuid' => $entry['uuid']]);
        self::assertSame(2, $entryEntity->getAwardedCount());

        // Shared limits with a mixed-channel activity and default activity presentation.
        $sharedCoupon = $this->createCouponDefinition(['name' => 'Shared coupon']);
        $sharedActivity = $this->createCouponActivity($sharedCoupon['id'], [
            'totalLimit' => 2,
            'perUserLimit' => 2,
            'issuanceChannels' => ['self_claim', 'admin', 'lottery'],
        ]);
        $sharedPrize = $this->createPrize('Shared coupon prize', [[
            'type' => 'coupon',
            'config' => ['couponActivityUuid' => $sharedActivity['uuid'], 'quantity' => 1],
        ]]);
        $sharedCampaign = $this->createCampaign(['name' => 'Shared campaign']);
        $this->createEntry($sharedCampaign['id'], $sharedPrize['id'], ['weight' => 1_000_000]);
        self::assertSame(200, $this->request('POST', '/api/v1/app/lottery-campaigns/'.$sharedCampaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer')->getStatusCode());
        self::assertSame(201, $this->request('POST', '/api/v1/app/coupon-activities/'.$sharedActivity['id'].'/claim', [], 'other')->getStatusCode());
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$sharedCampaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'staffA'), 409, 'lottery_no_prizes_available');
        self::assertSame(2, $this->em->getRepository(CouponActivityClaim::class)->count(['activity' => $this->em->getRepository(\NsUltimate\Business\Coupon\Entity\CouponActivity::class)->findOneBy(['uuid' => $sharedActivity['uuid']])]));

        $customerAwards = $this->data($this->request('GET', '/api/v1/app/lottery-awards', null, 'customer'));
        self::assertCount(2, $customerAwards);
        $sharedAward = array_values(array_filter($customerAwards, static fn(array $row): bool => $row['campaignUuid'] === $sharedCampaign['uuid']))[0];
        self::assertSame('completed', $sharedAward['status']);
        self::assertFalse($sharedAward['hasPhysical']);
        self::assertNull($sharedAward['redemptionCode']);
        self::assertSame('granted', $sharedAward['grants'][0]['status']);
    }

    public function testPrizeQuotasLimitReductionAndDeleteGuards(): void
    {
        $campaign = $this->createCampaign(['name' => 'Quota campaign']);
        $prize = $this->createPrize('Quota prize', [['type' => 'physical', 'config' => ['name' => 'Mug', 'quantity' => 1]]]);
        $entry = $this->createEntry($campaign['id'], $prize['id'], [
            'weight' => 1_000_000,
            'totalLimit' => 3,
            'dailyLimit' => 2,
            'perUserTotalLimit' => 2,
            'perUserDailyLimit' => 1,
        ]);

        $first = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer');
        self::assertSame(200, $first->getStatusCode(), $first->getContent());
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer'), 409, 'lottery_no_prizes_available');
        self::assertSame(1, $this->em->getRepository(LotteryDraw::class)->count([]));
        $this->assertSame(1, $this->em->getRepository(LotteryDraw::class)->count([]));

        $this->em->getConnection()->executeStatement("UPDATE lottery_draw SET business_date = '2000-01-01'");
        $this->em->getConnection()->executeStatement("UPDATE lottery_award SET business_date = '2000-01-01'");
        $this->em->getConnection()->executeStatement("UPDATE lottery_campaign_prize_daily_stat SET business_date = '2000-01-01'");
        $this->em->clear();
        $second = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer');
        self::assertSame(200, $second->getStatusCode(), $second->getContent());
        $otherWin = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'other');
        self::assertSame(200, $otherWin->getStatusCode(), $otherWin->getContent());
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'staffA'), 409, 'lottery_no_prizes_available');
        self::assertSame(3, $this->em->getRepository(LotteryAward::class)->count([]));
        self::assertSame(3, $this->em->getRepository(LotteryDraw::class)->count([]));

        $this->em->clear();
        $this->assertError($this->request('PUT', '/api/v1/manage/lottery-campaign-prizes/'.$entry['id'], ['totalLimit' => 2], 'admin'), 400, 'lottery_prize_limit_below_issued');
        $this->assertError($this->request('PUT', '/api/v1/manage/lottery-campaign-prizes/'.$entry['id'], ['perUserTotalLimit' => 1], 'admin'), 400, 'lottery_prize_limit_below_issued');
        $this->assertError($this->request('DELETE', '/api/v1/manage/lottery-campaign-prizes/'.$entry['id'], null, 'admin'), 409, 'lottery_campaign_prize_has_awards');
        $this->assertError($this->request('DELETE', '/api/v1/manage/lottery-campaigns/'.$campaign['id'], null, 'admin'), 409, 'lottery_campaign_has_history');
        $this->assertError($this->request('DELETE', '/api/v1/manage/lottery-prizes/'.$prize['id'], null, 'admin'), 409, 'lottery_prize_in_use');

        $summary = $this->data($this->request('GET', '/api/v1/manage/lottery-campaigns/'.$campaign['id'].'/summary', null, 'admin'));
        self::assertSame(3, $summary['draws']);
        self::assertSame(3, $summary['prizeDraws']);
        self::assertSame(0, $summary['noPrizeDraws']);
        self::assertSame(3, $summary['awards']);
        self::assertSame(3, $summary['perPrize'][0]['awardedCount']);
        self::assertSame(0, $summary['perPrize'][0]['remaining']);
    }

    public function testDeterministicNoPrizeTimezoneAndCouponGrantRollback(): void
    {
        $em = $this->em;
        $finder = new LotteryFinder($em);
        $physical = new PhysicalRewardHandler();
        $realRegistry = new LotteryRewardRegistry([$physical]);
        $realPresenter = new LotteryPresenter($em, $realRegistry);

        $campaign = $this->createCampaign(['name' => 'Fixed deterministic', 'startAt' => null, 'endAt' => null, 'timezone' => 'Pacific/Kiritimati']);
        $prize = $this->createPrize('Half prize', [['type' => 'physical', 'config' => ['name' => 'Item', 'quantity' => 1]]]);
        $entry = $this->createEntry($campaign['id'], $prize['id'], ['weight' => 500_000]);
        $campaignEntity = $em->getRepository(LotteryCampaign::class)->findOneBy(['uuid' => $campaign['uuid']]);
        $user = $em->getRepository(User::class)->find($this->customer->getId());
        $service = new LotteryDrawService($em, $finder, $realRegistry, $realPresenter, new class implements LotteryRandomizerInterface {
            public function between(int $min, int $max): int { return 700_000; }
        });
        $fixedNow = new \DateTimeImmutable('2026-12-19T23:30:00Z');
        $noPrize = $service->draw($user, $campaign['uuid'], ['commandUuid' => $this->commandUuid()], $fixedNow);
        self::assertSame('no_prize', $noPrize['result']);
        self::assertNull($noPrize['award']);
        self::assertSame(1, $em->getRepository(LotteryDraw::class)->count([]));
        self::assertSame(0, $em->getRepository(LotteryAward::class)->count([]));
        $drawEntity = $em->getRepository(LotteryDraw::class)->findOneBy(['uuid' => $noPrize['drawUuid']]);
        self::assertSame('2026-12-20', $drawEntity->getBusinessDate());
        self::assertSame(1_000_000, $drawEntity->getTotalWeight());
        self::assertSame(0, $drawEntity->getSelectedWeight());

        // Fixed-mode unavailable entry keeps its original range as no-prize.
        $campaign2 = $this->createCampaign(['name' => 'Gap deterministic']);
        $prize1 = $this->createPrize('Gap one', [['type' => 'physical', 'config' => ['name' => 'One', 'quantity' => 1]]]);
        $prize2 = $this->createPrize('Gap two', [['type' => 'physical', 'config' => ['name' => 'Two', 'quantity' => 1]]]);
        $entry1 = $this->createEntry($campaign2['id'], $prize1['id'], ['weight' => 100_000, 'displayName' => 'Unavailable']);
        $entry2 = $this->createEntry($campaign2['id'], $prize2['id'], ['weight' => 250_000, 'sortOrder' => 2, 'displayName' => 'Available']);
        self::assertSame(200, $this->request('PUT', '/api/v1/manage/lottery-campaign-prizes/'.$entry1['id'], ['enabled' => false], 'admin')->getStatusCode());
        $serviceGap = new LotteryDrawService($em, $finder, $realRegistry, $realPresenter, new class implements LotteryRandomizerInterface {
            public function between(int $min, int $max): int { return 100_000; }
        });
        $other = $em->getRepository(User::class)->find($this->other->getId());
        $gap = $serviceGap->draw($other, $campaign2['uuid'], ['commandUuid' => $this->commandUuid()]);
        self::assertSame('no_prize', $gap['result']);
        $serviceGapWin = new LotteryDrawService($em, $finder, $realRegistry, $realPresenter, new class implements LotteryRandomizerInterface {
            public function between(int $min, int $max): int { return 100_001; }
        });
        $win = $serviceGapWin->draw($other, $campaign2['uuid'], ['commandUuid' => $this->commandUuid()]);
        self::assertSame('prize', $win['result']);
        self::assertSame('Available', $win['award']['prizeName']);

        $weighted = $this->createCampaign(['name' => 'Weighted deterministic', 'probabilityMode' => 'weighted', 'noPrizeWeight' => 5]);
        $weightedPrize1 = $this->createPrize('Weighted one', [['type' => 'physical', 'config' => ['name' => 'W1', 'quantity' => 1]]]);
        $weightedPrize2 = $this->createPrize('Weighted two', [['type' => 'physical', 'config' => ['name' => 'W2', 'quantity' => 1]]]);
        $this->createEntry($weighted['id'], $weightedPrize1['id'], ['weight' => 2, 'displayName' => 'W1', 'sortOrder' => 1]);
        $this->createEntry($weighted['id'], $weightedPrize2['id'], ['weight' => 3, 'displayName' => 'W2', 'sortOrder' => 2]);
        $other = $em->getRepository(User::class)->find($this->other->getId());
        $weightedService = new LotteryDrawService($em, $finder, $realRegistry, $realPresenter, new class implements LotteryRandomizerInterface {
            public function between(int $min, int $max): int { return 6; }
        });
        $weightedLoss = $weightedService->draw($other, $weighted['uuid'], ['commandUuid' => $this->commandUuid()]);
        self::assertSame('no_prize', $weightedLoss['result']);
        $weightedWinService = new LotteryDrawService($em, $finder, $realRegistry, $realPresenter, new class implements LotteryRandomizerInterface {
            public function between(int $min, int $max): int { return 1; }
        });
        $weightedWin = $weightedWinService->draw($other, $weighted['uuid'], ['commandUuid' => $this->commandUuid()]);
        self::assertSame('prize', $weightedWin['result']);
        self::assertSame('W1', $weightedWin['award']['prizeName']);

        // A failing online grant rolls back all draw/quota/grant state, and the same command can run again.
        $failingPrize = new LotteryPrize();
        $failingPrize->setName('Failing online prize');
        $failingPrize->addItem(new LotteryPrizeItem('failing', [], 0));
        $em->persist($failingPrize);
        $em->flush();
        $rollbackCampaign = $this->createCampaign(['name' => 'Rollback campaign']);
        $rollbackEntry = $this->createEntry($rollbackCampaign['id'], $failingPrize->getId(), ['weight' => 1_000_000]);
        $failingHandler = new class implements LotteryRewardHandlerInterface {
            public bool $fail = true;
            public static function type(): string { return 'failing'; }
            public function isOnline(): bool { return true; }
            public function validateConfig(array $input): array { return []; }
            public function describe(array $config): array { return ['label' => 'Failing reward', 'quantity' => 1]; }
            public function availability(array $config, User $user, \DateTimeImmutable $now): ?string { return null; }
            public function grant(array $config, User $user, string $sourceReference, \DateTimeImmutable $now): array
            {
                if ($this->fail) {
                    throw new LotteryException('test_grant_failure', 500);
                }
                return ['reference' => ['granted' => true]];
            }
        };
        $failingRegistry = new LotteryRewardRegistry([$failingHandler]);
        $failingPresenter = new LotteryPresenter($em, $failingRegistry);
        $rollbackService = new LotteryDrawService($em, $finder, $failingRegistry, $failingPresenter, new class implements LotteryRandomizerInterface {
            public function between(int $min, int $max): int { return 1; }
        });
        $command = $this->commandUuid();
        $other = $em->getRepository(User::class)->find($this->other->getId());
        $drawsBefore = $em->getRepository(LotteryDraw::class)->count([]);
        $awardsBefore = $em->getRepository(LotteryAward::class)->count([]);
        try {
            $rollbackService->draw($other, $rollbackCampaign['uuid'], ['commandUuid' => $command]);
            self::fail('Expected failing grant to throw.');
        } catch (LotteryException $error) {
            self::assertSame('test_grant_failure', $error->reason);
        }
        self::assertSame($drawsBefore, $em->getRepository(LotteryDraw::class)->count([]));
        self::assertSame($awardsBefore, $em->getRepository(LotteryAward::class)->count([]));
        $entryAfter = $em->getRepository(LotteryCampaignPrize::class)->findOneBy(['uuid' => $rollbackEntry['uuid']]);
        self::assertSame(0, $entryAfter->getAwardedCount());
        self::assertSame(0, $em->getRepository(LotteryParticipant::class)->count(['campaign' => $entryAfter->getCampaign()]));
        $failingHandler->fail = false;
        $other = $em->getRepository(User::class)->find($this->other->getId());
        $retried = $rollbackService->draw($other, $rollbackCampaign['uuid'], ['commandUuid' => $command]);
        self::assertSame('prize', $retried['result']);
        self::assertSame('completed', $retried['award']['status']);
        self::assertCount(1, $em->getRepository(LotteryDraw::class)->findBy(['uuid' => $retried['drawUuid']]));
        self::assertNotNull($em->getRepository(LotteryRewardGrant::class)->findOneBy(['type' => 'failing']));
    }
    public function testCouponQuantityActivityChannelUpdateAndDailyPrizeLimit(): void
    {
        $coupon = $this->createCouponDefinition();
        $activity = $this->createCouponActivity($coupon['id'], [
            'totalLimit' => 3,
            'perUserLimit' => 3,
            'issuanceChannels' => ['lottery'],
        ]);
        $prize = $this->createPrize('Double coupon', [[
            'type' => 'coupon',
            'config' => ['couponActivityUuid' => $activity['uuid'], 'quantity' => 2],
        ]]);
        $campaign = $this->createCampaign(['name' => 'Double coupon campaign']);
        $this->createEntry($campaign['id'], $prize['id'], ['weight' => 1_000_000]);
        $draw = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer');
        self::assertSame(200, $draw->getStatusCode(), $draw->getContent());
        $award = $this->data($draw)['award'];
        self::assertSame('completed', $award['status']);
        self::assertSame(2, $award['grants'][0]['quantity']);
        self::assertCount(2, $award['grants'][0]['reference']['userCouponUuids']);
        self::assertSame(2, $this->em->getRepository(UserCoupon::class)->count([]));
        $activityEntity = $this->em->getRepository(\NsUltimate\Business\Coupon\Entity\CouponActivity::class)->findOneBy(['uuid' => $activity['uuid']]);
        self::assertSame(2, $this->em->getRepository(CouponActivityClaim::class)->count(['activity' => $activityEntity]));
        $detail = $this->data($this->request('GET', '/api/v1/manage/coupon-activities/'.$activity['id'], null, 'admin'));
        self::assertSame(2, $detail['claimedCount']);
        self::assertSame(1, $detail['remaining']);
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer'), 409, 'lottery_no_prizes_available');
        self::assertSame(1, $this->em->getRepository(LotteryDraw::class)->count([]));

        $now = new \DateTimeImmutable();
        $defaultCreate = $this->request('POST', '/api/v1/manage/coupon-activities', [
            'name' => 'Default channel activity',
            'couponId' => $coupon['id'],
            'enabled' => true,
            'startTime' => $now->modify('-1 hour')->format('Y-m-d H:i:s'),
            'endTime' => $now->modify('+1 day')->format('Y-m-d H:i:s'),
        ], 'admin');
        self::assertSame(201, $defaultCreate->getStatusCode(), $defaultCreate->getContent());
        $defaultActivity = $this->data($defaultCreate);
        self::assertSame(['self_claim', 'admin'], $defaultActivity['issuanceChannels']);
        $badChannels = $this->request('PUT', '/api/v1/manage/coupon-activities/'.$defaultActivity['id'], ['issuanceChannels' => ['bogus']], 'admin');
        self::assertSame(400, $badChannels->getStatusCode(), $badChannels->getContent());
        self::assertSame(400, $this->request('PUT', '/api/v1/manage/coupon-activities/'.$defaultActivity['id'], ['issuanceChannels' => []], 'admin')->getStatusCode());
        $updatedChannels = $this->request('PUT', '/api/v1/manage/coupon-activities/'.$defaultActivity['id'], ['issuanceChannels' => ['self_claim', 'lottery']], 'admin');
        self::assertSame(200, $updatedChannels->getStatusCode(), $updatedChannels->getContent());
        self::assertSame(['self_claim', 'lottery'], $this->data($updatedChannels)['issuanceChannels']);
        $this->assertError($this->request('POST', '/api/v1/manage/coupon-activities/'.$defaultActivity['id'].'/issue', ['userUuids' => [$this->customer->getUuid()]], 'admin'), 400, 'coupon_activity_admin_issue_disabled');
        $selfClaim = $this->request('POST', '/api/v1/app/coupon-activities/'.$defaultActivity['id'].'/claim', [], 'customer');
        self::assertSame(201, $selfClaim->getStatusCode(), $selfClaim->getContent());
        $claim = $this->em->getRepository(CouponActivityClaim::class)->findOneBy(['userCouponUuid' => $this->data($selfClaim)['uuid']]);
        self::assertSame('claim', $claim->getSource());
        self::assertNull($claim->getSourceReference());

        $dailyCampaign = $this->createCampaign(['name' => 'Daily prize limit campaign']);
        $dailyPrize = $this->createPrize('Daily prize', [['type' => 'physical', 'config' => ['name' => 'Daily item', 'quantity' => 1]]]);
        $dailyEntry = $this->createEntry($dailyCampaign['id'], $dailyPrize['id'], ['weight' => 1_000_000, 'dailyLimit' => 1]);
        self::assertSame(200, $this->request('POST', '/api/v1/app/lottery-campaigns/'.$dailyCampaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'customer')->getStatusCode());
        $this->assertError($this->request('POST', '/api/v1/app/lottery-campaigns/'.$dailyCampaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'other'), 409, 'lottery_no_prizes_available');
        self::assertSame(1, $this->em->getRepository(LotteryDraw::class)->count(['campaign' => $this->em->getRepository(LotteryCampaign::class)->findOneBy(['uuid' => $dailyCampaign['uuid']])]));
        $this->em->getConnection()->executeStatement("UPDATE lottery_campaign_prize_daily_stat SET business_date = '2000-01-01'");
        $this->em->clear();
        $nextDay = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$dailyCampaign['uuid'].'/draw', ['commandUuid' => $this->commandUuid()], 'other');
        self::assertSame(200, $nextDay->getStatusCode(), $nextDay->getContent());
        $dailySummary = $this->data($this->request('GET', '/api/v1/manage/lottery-campaigns/'.$dailyCampaign['id'].'/summary', null, 'admin'));
        self::assertSame(2, $dailySummary['awards']);
        self::assertSame(1, $dailySummary['perPrize'][0]['dailyAwardedCount']);
        self::assertSame(1, $dailySummary['perPrize'][0]['dailyLimit']);
        self::assertSame(1_000_000, $dailyEntry['weight']);
    }
}
