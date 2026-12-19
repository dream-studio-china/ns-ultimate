<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Tests\Integration;

require_once __DIR__.'/LotteryTestSupport.php';

final class LotteryManagementTest extends LotteryTestSupport
{
    public function testManageCrudValidationRewardTypesAndDeleteGuards(): void
    {
        $types = $this->request('GET', '/api/v1/manage/lottery-reward-types', null, 'admin');
        self::assertSame(200, $types->getStatusCode(), $types->getContent());
        self::assertSame(['coupon', 'physical'], array_column($this->data($types), 'type'));
        self::assertSame(403, $this->request('GET', '/api/v1/manage/lottery-campaigns', null, 'customer')->getStatusCode());

        $now = new \DateTimeImmutable();
        $longAgo = $now->modify('-2 hours')->format('Y-m-d H:i:s');
        $future = $now->modify('+2 days')->format('Y-m-d H:i:s');
        foreach ([
            ['name' => 'Missing timezone'],
            ['name' => 'Bad timezone', 'timezone' => 'Mars/Base'],
            ['name' => 'Fixed weight', 'timezone' => 'UTC', 'probabilityMode' => 'fixed', 'noPrizeWeight' => 5],
            ['name' => 'Bad store', 'timezone' => 'UTC', 'storeUuid' => 'not-a-uuid'],
            ['name' => 'Bad window', 'timezone' => 'UTC', 'startAt' => $future, 'endAt' => $longAgo],
            ['name' => 'Issuer scope global', 'timezone' => 'UTC', 'defaultRedemptionMode' => 'issuer_store'],
            ['name' => 'Selected scope empty', 'timezone' => 'UTC', 'defaultRedemptionMode' => 'selected_stores', 'defaultRedemptionStoreUuids' => []],
            ['name' => 'Unknown field', 'timezone' => 'UTC', 'oops' => true],
        ] as $invalid) {
            $response = $this->request('POST', '/api/v1/manage/lottery-campaigns', $invalid, 'admin');
            self::assertSame(400, $response->getStatusCode(), $response->getContent());
        }
        self::assertSame(0, $this->em->getRepository(\NsUltimate\Business\Lottery\Entity\LotteryCampaign::class)->count([]));

        $campaign = $this->createCampaign([
            'defaultRedemptionMode' => 'selected_stores',
            'defaultRedemptionStoreUuids' => [$this->storeA->getUuid(), $this->storeB->getUuid()],
        ]);
        self::assertSame('Test campaign', $campaign['name']);
        self::assertNull($campaign['storeUuid']);
        self::assertSame([$this->storeA->getUuid(), $this->storeB->getUuid()], $campaign['defaultRedemptionStoreUuids']);
        $list = $this->request('GET', '/api/v1/manage/lottery-campaigns', null, 'admin');
        self::assertSame(200, $list->getStatusCode(), $list->getContent());
        self::assertCount(1, $this->data($list));
        $updated = $this->request('PUT', '/api/v1/manage/lottery-campaigns/'.$campaign['id'], [
            'name' => 'Updated campaign',
            'perUserTotalLimit' => 5,
            'perUserDailyLimit' => 3,
        ], 'admin');
        self::assertSame(200, $updated->getStatusCode(), $updated->getContent());
        self::assertSame('Updated campaign', $this->data($updated)['name']);
        self::assertSame(5, $this->data($updated)['perUserTotalLimit']);
        $badUpdate = $this->request('PUT', '/api/v1/manage/lottery-campaigns/'.$campaign['id'], [
            'perUserTotalLimit' => 2,
            'perUserDailyLimit' => 3,
        ], 'admin');
        self::assertSame(400, $badUpdate->getStatusCode(), $badUpdate->getContent());
        self::assertSame(400, $this->request('PUT', '/api/v1/manage/lottery-campaigns/'.$campaign['id'], ['timezone' => 'bad'], 'admin')->getStatusCode());
        self::assertSame(404, $this->request('GET', '/api/v1/manage/lottery-campaigns/99999999-9999-4999-8999-999999999999', null, 'admin')->getStatusCode());

        foreach ([
            ['name' => 'Missing items'],
            ['name' => 'Empty items', 'items' => []],
            ['name' => 'Bad item', 'items' => [['type' => 'physical', 'config' => ['name' => 'Plush', 'quantity' => 0]]]],
            ['name' => 'Unknown item field', 'items' => [['type' => 'physical', 'config' => ['name' => 'Plush', 'oops' => 1]]]],
            ['name' => 'Unknown type', 'items' => [['type' => 'mystery', 'config' => []]]],
        ] as $invalid) {
            self::assertSame(400, $this->request('POST', '/api/v1/manage/lottery-prizes', $invalid, 'admin')->getStatusCode());
        }
        $points = $this->request('POST', '/api/v1/manage/lottery-prizes', [
            'name' => 'Points prize',
            'items' => [['type' => 'points', 'config' => ['amount' => 100]]],
        ], 'admin');
        $this->assertError($points, 400, 'lottery_reward_type_unavailable');

        $coupon = $this->createCouponDefinition();
        $defaultActivity = $this->createCouponActivity($coupon['id'], ['issuanceChannels' => ['self_claim', 'admin']]);
        self::assertSame(['self_claim', 'admin'], $defaultActivity['issuanceChannels']);
        $missingChannel = $this->request('POST', '/api/v1/manage/lottery-prizes', [
            'name' => 'Restricted coupon prize',
            'items' => [['type' => 'coupon', 'config' => ['couponActivityUuid' => $defaultActivity['uuid'], 'quantity' => 1]]],
        ], 'admin');
        $this->assertError($missingChannel, 400, 'lottery_reward_unavailable');
        $lotteryActivity = $this->createCouponActivity($coupon['id']);
        $couponPrize = $this->createPrize('Coupon prize', [[
            'type' => 'coupon',
            'config' => ['couponActivityUuid' => $lotteryActivity['uuid'], 'quantity' => 1],
        ]]);
        self::assertCount(1, $couponPrize['items']);
        self::assertSame($couponPrize['items'], $couponPrize['rewardItems']);
        self::assertSame('Lottery coupon', $couponPrize['itemDescriptions'][0]['label']);
        self::assertSame(1, $couponPrize['itemDescriptions'][0]['quantity']);
        self::assertTrue($couponPrize['itemDescriptions'][0]['online']);

        $physicalPrize = $this->createPrize('Combo prize', [[
            'type' => 'physical',
            'config' => ['name' => 'Plush toy', 'quantity' => 2, 'description' => 'Soft toy'],
        ]]);
        self::assertSame('Plush toy × 2', $physicalPrize['itemDescriptions'][0]['display']);

        $adminFormPrize = $this->request('POST', '/api/v1/manage/lottery-prizes', [
            'name' => 'Admin form prize',
            'rewardItems' => [['type' => 'physical', 'config' => ['name' => 'Form item', 'quantity' => 1]]],
        ], 'admin');
        self::assertSame(201, $adminFormPrize->getStatusCode(), $adminFormPrize->getContent());
        self::assertSame('Form item', $this->data($adminFormPrize)['items'][0]['config']['name']);
        $adminFormUpdate = $this->request('PUT', '/api/v1/manage/lottery-prizes/'.$this->data($adminFormPrize)['id'], [
            'rewardItems' => [['type' => 'physical', 'config' => ['name' => 'Form item edited', 'quantity' => 2]]],
        ], 'admin');
        self::assertSame(200, $adminFormUpdate->getStatusCode(), $adminFormUpdate->getContent());
        self::assertSame('Form item edited', $this->data($adminFormUpdate)['items'][0]['config']['name']);
        self::assertSame(2, $this->data($adminFormUpdate)['itemDescriptions'][0]['quantity']);
        $missingCampaign = $this->request('POST', '/api/v1/manage/lottery-campaign-prizes', [
            'prizeId' => $physicalPrize['id'],
            'weight' => 1,
        ], 'admin');
        self::assertSame(400, $missingCampaign->getStatusCode(), $missingCampaign->getContent());
        self::assertSame(404, $this->request('GET', '/api/v1/manage/lottery-campaigns/'.$campaign['id'].'/prizes', null, 'admin')->getStatusCode());

        $issuerScope = $this->request('POST', '/api/v1/manage/lottery-campaign-prizes', [
            'campaignId' => $campaign['id'],
            'prizeId' => $physicalPrize['id'],
            'weight' => 1,
            'redemptionScope' => 'issuer_store',
        ], 'admin');
        self::assertSame(400, $issuerScope->getStatusCode(), $issuerScope->getContent());

        $firstEntry = $this->createEntry($campaign['id'], $physicalPrize['id'], [
            'weight' => 600000,
            'redemptionScope' => 'selected_stores',
            'selectedStoreUuids' => [$this->storeA->getUuid()],
        ]);
        self::assertSame(600000, $firstEntry['weight']);
        self::assertSame('selected_stores', $firstEntry['redemptionScope']);
        self::assertSame([$this->storeA->getUuid()], $firstEntry['selectedStoreUuids']);

        foreach ([
            ['weight' => 0],
            ['displayName' => ''],
            ['weight' => 500000, 'perUserTotalLimit' => 0],
            ['weight' => 500000, 'totalLimit' => 1, 'perUserTotalLimit' => 2],
            ['weight' => 500000, 'redeemValidUntil' => $longAgo],
            ['weight' => 500000, 'redemptionScope' => 'selected_stores', 'selectedStoreUuids' => []],
            ['weight' => 500000, 'redemptionScope' => 'issuer_store'],
            ['weight' => 500000, 'redeemValidDays' => 0],
            ['weight' => 500000, 'unknown' => true],
        ] as $invalid) {
            $response = $this->request('POST', '/api/v1/manage/lottery-campaign-prizes', [
                'campaignId' => $campaign['id'],
                'prizeId' => $couponPrize['id'],
                ...$invalid,
            ], 'admin');
            self::assertSame(400, $response->getStatusCode(), $response->getContent());
        }
        $missingWeight = $this->request('POST', '/api/v1/manage/lottery-campaign-prizes', [
            'campaignId' => $campaign['id'],
            'prizeId' => $couponPrize['id'],
        ], 'admin');
        self::assertSame(400, $missingWeight->getStatusCode(), $missingWeight->getContent());
        $missingPrize = $this->request('POST', '/api/v1/manage/lottery-campaign-prizes', [
            'campaignId' => $campaign['id'],
            'prizeId' => '99999999-9999-4999-8999-999999999999',
            'weight' => 1,
        ], 'admin');
        self::assertSame(404, $missingPrize->getStatusCode(), $missingPrize->getContent());

        $secondEntry = $this->createEntry($campaign['id'], $couponPrize['id'], [
            'weight' => 399999,
            'redemptionScope' => 'selected_stores',
            'selectedStoreUuids' => [$this->storeA->getUuid()],
            'redeemValidUntil' => $future,
            'displayName' => 'Coupon second prize',
        ]);
        self::assertSame('Coupon second prize', $secondEntry['displayName']);
        $overSum = $this->request('PUT', '/api/v1/manage/lottery-campaign-prizes/'.$secondEntry['id'], [
            'weight' => 400001,
        ], 'admin');
        self::assertSame(400, $overSum->getStatusCode(), $overSum->getContent());
        $entriesResponse = $this->request('GET', '/api/v1/manage/lottery-campaign-prizes', null, 'admin');
        self::assertSame(200, $entriesResponse->getStatusCode(), $entriesResponse->getContent());
        $entries = $this->data($entriesResponse);
        self::assertCount(2, $entries);
        self::assertSame(399999, $entries[0]['weight']);
        self::assertSame($campaign['id'], $entries[0]['campaignId']);
        self::assertSame($couponPrize['id'], $entries[0]['prizeId']);
        $detail = $this->data($this->request('GET', '/api/v1/manage/lottery-campaigns/'.$campaign['id'], null, 'admin'));
        self::assertCount(2, $detail['prizes']);
        $summary = $this->data($this->request('GET', '/api/v1/manage/lottery-campaigns/'.$campaign['id'].'/summary', null, 'admin'));
        self::assertSame(0, $summary['draws']);
        self::assertCount(2, $summary['perPrize']);
        self::assertSame(600000, $summary['perPrize'][0]['weight']);

        $this->assertError($this->request('DELETE', '/api/v1/manage/lottery-prizes/'.$physicalPrize['id'], null, 'admin'), 409, 'lottery_prize_in_use');
        $this->assertError($this->request('DELETE', '/api/v1/manage/coupon-activities/'.$lotteryActivity['id'], null, 'admin'), 409, 'coupon_activity_used_by_lottery_prize');
        $this->assertError($this->request('DELETE', '/api/v1/manage/coupons/'.$coupon['id'], null, 'admin'), 409, 'coupon_has_activities');

        $draws = $this->request('GET', '/api/v1/manage/lottery-draws', null, 'admin');
        self::assertSame(200, $draws->getStatusCode(), $draws->getContent());
        self::assertSame([], $this->data($draws));
        self::assertSame(0, $this->responseData($draws)['paginator']['total']);
        self::assertSame(200, $this->request('GET', '/api/v1/manage/lottery-draws?limit=0', null, 'admin')->getStatusCode());
        self::assertSame(200, $this->request('GET', '/api/v1/manage/lottery-awards', null, 'admin')->getStatusCode());
        self::assertSame(200, $this->request('GET', '/api/v1/manage/lottery-redemptions', null, 'admin')->getStatusCode());
        self::assertSame(403, $this->request('GET', '/api/v1/manage/lottery-awards', null, 'customer')->getStatusCode());

        self::assertSame(204, $this->request('DELETE', '/api/v1/manage/lottery-campaigns/'.$campaign['id'], null, 'admin')->getStatusCode());
        self::assertSame(204, $this->request('DELETE', '/api/v1/manage/lottery-prizes/'.$this->data($adminFormPrize)['id'], null, 'admin')->getStatusCode());
        self::assertSame(204, $this->request('DELETE', '/api/v1/manage/lottery-prizes/'.$physicalPrize['id'], null, 'admin')->getStatusCode());
        self::assertSame(204, $this->request('DELETE', '/api/v1/manage/lottery-prizes/'.$couponPrize['id'], null, 'admin')->getStatusCode());
        self::assertSame(204, $this->request('DELETE', '/api/v1/manage/coupon-activities/'.$lotteryActivity['id'], null, 'admin')->getStatusCode());
    }
}
