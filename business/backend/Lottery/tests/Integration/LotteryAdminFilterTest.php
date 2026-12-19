<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Tests\Integration;

require_once __DIR__.'/LotteryTestSupport.php';

final class LotteryAdminFilterTest extends LotteryTestSupport
{
    /** @return array<mixed> */
    private function filteredRows(string $path, string $expression, int $limit = 100): array
    {
        $query = http_build_query(['@filter' => $expression, 'limit' => $limit]);
        $response = $this->request('GET', $path.'?'.$query, null, 'admin');
        self::assertSame(200, $response->getStatusCode(), $response->getContent());
        $payload = $this->responseData($response);
        self::assertIsArray($payload['data'] ?? null);
        self::assertIsArray($payload['paginator'] ?? null);
        return $payload['data'];
    }

    private function assertFilterCount(string $path, string $expression, int $expected): void
    {
        $rows = $this->filteredRows($path, $expression);
        self::assertCount($expected, $rows, $path.' :: '.$expression);
    }

    public function testStandardAdminListFiltersAcrossAllResources(): void
    {
        // Campaign A: global, weighted, physical award redeemed by staff through the store route.
        $campaignA = $this->createCampaign([
            'name' => 'Filter Alpha',
            'timezone' => 'Asia/Shanghai',
            'probabilityMode' => 'weighted',
            'noPrizeWeight' => 0,
            'defaultRedemptionMode' => 'any_store',
        ]);
        $prizeA = $this->createPrize('Filter Prize One', [[
            'type' => 'physical',
            'config' => ['name' => 'One', 'quantity' => 1],
        ]]);
        $this->createEntry($campaignA['id'], $prizeA['id'], [
            'weight' => 1,
            'displayName' => 'Alpha Entry',
            'redemptionScope' => 'any_store',
            'redeemValidDays' => 7,
        ]);
        $drawA1 = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaignA['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
        ], 'customer'));
        $drawA2 = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaignA['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
        ], 'other'));
        $confirm = $this->request('POST', '/api/v1/store/'.$this->storeA->getUuid().'/lottery/redemptions/confirm', [
            'code' => $drawA1['award']['redemptionCode'],
            'commandUuid' => $this->commandUuid(),
            'note' => 'Filter note',
        ], 'staffA');
        self::assertSame(200, $confirm->getStatusCode(), $confirm->getContent());

        // Campaign B: store-scoped, fixed mode, coupon award completed, then disabled.
        $campaignB = $this->createCampaign([
            'name' => 'Filter Beta',
            'storeUuid' => $this->storeA->getUuid(),
            'timezone' => 'UTC',
            'probabilityMode' => 'fixed',
            'defaultRedemptionMode' => 'issuer_store',
        ]);
        $coupon = $this->createCouponDefinition();
        $activity = $this->createCouponActivity($coupon['id'], ['totalLimit' => 5, 'perUserLimit' => 5]);
        $prizeB = $this->createPrize('Filter Coupon Prize', [[
            'type' => 'coupon',
            'config' => ['couponActivityUuid' => $activity['uuid'], 'quantity' => 1],
        ]]);
        $entryB = $this->createEntry($campaignB['id'], $prizeB['id'], [
            'weight' => 1_000_000,
            'displayName' => 'Beta Entry',
            'redemptionScope' => 'issuer_store',
        ]);
        $drawB = $this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaignB['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
            'storeUuid' => $this->storeA->getUuid(),
        ], 'customer');
        self::assertSame(200, $drawB->getStatusCode(), $drawB->getContent());
        self::assertSame(200, $this->request('PUT', '/api/v1/manage/lottery-campaigns/'.$campaignB['id'], ['enabled' => false], 'admin')->getStatusCode());
        self::assertSame(200, $this->request('PUT', '/api/v1/manage/lottery-campaign-prizes/'.$entryB['id'], ['enabled' => false], 'admin')->getStatusCode());
        self::assertSame(200, $this->request('PUT', '/api/v1/manage/lottery-prizes/'.$prizeB['id'], ['enabled' => false], 'admin')->getStatusCode());

        // Campaign C: global physical award expired in storage.
        $campaignC = $this->createCampaign([
            'name' => 'Filter Gamma',
            'timezone' => 'Asia/Shanghai',
            'probabilityMode' => 'fixed',
            'defaultRedemptionMode' => 'any_store',
        ]);
        $prizeC = $this->createPrize('Filter Prize Three', [[
            'type' => 'physical',
            'config' => ['name' => 'Three', 'quantity' => 1],
        ]]);
        $this->createEntry($campaignC['id'], $prizeC['id'], [
            'weight' => 1_000_000,
            'displayName' => 'Gamma Entry',
            'redemptionScope' => 'any_store',
            'redeemValidDays' => 7,
        ]);
        $drawC = $this->data($this->request('POST', '/api/v1/app/lottery-campaigns/'.$campaignC['uuid'].'/draw', [
            'commandUuid' => $this->commandUuid(),
        ], 'other'));
        $this->em->getConnection()->executeStatement(
            "UPDATE lottery_award SET expires_at = '2000-01-01 00:00:00' WHERE uuid = :uuid",
            ['uuid' => $drawC['award']['uuid']],
        );
        $this->em->clear();
        $year = (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format('Y');

        // Campaigns.
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', "entity.getName() matches 'alpha'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', "entity.getStore().getUuid() == '".$this->storeA->getUuid()."'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', "entity.getTimezone() matches 'Asia'", 2);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', "entity.getTimezone() matches 'UTC'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', 'entity.getEnabled() == 1', 2);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', 'entity.getEnabled() == 0', 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', "entity.getProbabilityMode() == 'weighted'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', "entity.getProbabilityMode() == 'fixed'", 2);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', "entity.getDefaultRedemptionMode() == 'issuer_store'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', "entity.getDefaultRedemptionMode() == 'any_store'", 2);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', "entity.getCreatedAt() >= '2000-01-01 00:00:00'", 3);
        $this->assertFilterCount('/api/v1/manage/lottery-campaigns', "entity.getCreatedAt() <= '2000-01-01 23:59:59'", 0);

        // Reusable prizes.
        $this->assertFilterCount('/api/v1/manage/lottery-prizes', "entity.getName() matches 'coupon'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-prizes', 'entity.getEnabled() == 1', 2);
        $this->assertFilterCount('/api/v1/manage/lottery-prizes', 'entity.getEnabled() == 0', 1);
        $this->assertFilterCount('/api/v1/manage/lottery-prizes', "entity.getItems().getType() == 'physical'", 2);
        $this->assertFilterCount('/api/v1/manage/lottery-prizes', "entity.getItems().getType() == 'coupon'", 1);

        // Campaign prize entries.
        $this->assertFilterCount('/api/v1/manage/lottery-campaign-prizes', 'entity.getCampaign().getId() == '.$campaignA['id'], 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaign-prizes', 'entity.getPrize().getId() == '.$prizeB['id'], 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaign-prizes', "entity.getDisplayName() matches 'gamma'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaign-prizes', 'entity.getEnabled() == 1', 2);
        $this->assertFilterCount('/api/v1/manage/lottery-campaign-prizes', 'entity.getEnabled() == 0', 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaign-prizes', "entity.getRedemptionScope() == 'issuer_store'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-campaign-prizes', "entity.getRedemptionScope() == 'any_store'", 2);

        // Draws.
        $this->assertFilterCount('/api/v1/manage/lottery-draws', 'entity.getCampaign().getId() == '.$campaignA['id'], 2);
        $this->assertFilterCount('/api/v1/manage/lottery-draws', "entity.getUser().getUsername() matches 'lottery-customer'", 2);
        $this->assertFilterCount('/api/v1/manage/lottery-draws', "entity.getResult() == 'prize'", 4);
        $this->assertFilterCount('/api/v1/manage/lottery-draws', "entity.getResult() == 'no_prize'", 0);
        $this->assertFilterCount('/api/v1/manage/lottery-draws', "entity.getProbabilityMode() == 'weighted'", 2);
        $this->assertFilterCount('/api/v1/manage/lottery-draws', "entity.getProbabilityMode() == 'fixed'", 2);
        $this->assertFilterCount('/api/v1/manage/lottery-draws', "entity.getStoreUuid() == '".$this->storeA->getUuid()."'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-draws', "entity.getBusinessDate() matches '".$year."'", 4);
        $this->assertFilterCount('/api/v1/manage/lottery-draws', "entity.getDrawnAt() >= '2000-01-01 00:00:00'", 4);
        $this->assertFilterCount('/api/v1/manage/lottery-draws', "entity.getDrawnAt() <= '2000-01-01 23:59:59'", 0);

        // Awards, including derived status filters.
        $this->assertFilterCount('/api/v1/manage/lottery-awards', 'entity.getCampaign().getId() == '.$campaignA['id'], 2);
        $this->assertFilterCount('/api/v1/manage/lottery-awards', "entity.getUser().getUsername() matches 'lottery-customer'", 2);
        $this->assertFilterCount('/api/v1/manage/lottery-awards', "entity.getPrizeName() matches 'beta'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-awards', "entity.getRedemptionScope() == 'issuer_store'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-awards', "entity.getRedemptionScope() == 'any_store'", 3);
        $this->assertFilterCount('/api/v1/manage/lottery-awards', "entity.getRedemptionCode() matches '".substr((string) $drawA2['award']['redemptionCode'], 0, 8)."'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-awards', "entity.getCreatedAt() >= '2000-01-01 00:00:00'", 4);
        $this->assertFilterCount('/api/v1/manage/lottery-awards', "entity.getCreatedAt() <= '2000-01-01 23:59:59'", 0);
        // Exercise the generated expressions for all four derived statuses.
        $now = (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format('Y-m-d H:i:s');
        $statusExpression = static fn(string $status): string => "(entity.getHasPhysical() == 0 && '".$status."' == 'completed')"
            ." || (entity.getHasPhysical() == 1 && entity.getRedeemedAt() && '".$status."' == 'redeemed')"
            ." || (entity.getHasPhysical() == 1 && !entity.getRedeemedAt() && (entity.getExpiresAt() >= '".$now."' || !entity.getExpiresAt()) && '".$status."' == 'pending_redemption')"
            ." || (entity.getHasPhysical() == 1 && !entity.getRedeemedAt() && entity.getExpiresAt() < '".$now."' && '".$status."' == 'expired')";
        $this->assertFilterCount('/api/v1/manage/lottery-awards', $statusExpression('completed'), 1);
        $this->assertFilterCount('/api/v1/manage/lottery-awards', $statusExpression('redeemed'), 1);
        $this->assertFilterCount('/api/v1/manage/lottery-awards', $statusExpression('pending_redemption'), 1);
        $this->assertFilterCount('/api/v1/manage/lottery-awards', $statusExpression('expired'), 1);

        // Redemptions.
        $this->assertFilterCount('/api/v1/manage/lottery-redemptions', 'entity.getAward().getCampaign().getId() == '.$campaignA['id'], 1);
        $this->assertFilterCount('/api/v1/manage/lottery-redemptions', "entity.getAward().getUser().getUsername() matches 'lottery-customer'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-redemptions', "entity.getStore().getUuid() == '".$this->storeA->getUuid()."'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-redemptions', "entity.getActorUsername() matches 'lottery-staff-a'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-redemptions', "entity.getNote() matches 'Filter'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-redemptions', "entity.getRedeemedAt() >= '2000-01-01 00:00:00'", 1);
        $this->assertFilterCount('/api/v1/manage/lottery-redemptions', "entity.getRedeemedAt() <= '2000-01-01 23:59:59'", 0);

        // Filtered pagination retains the full filtered total.
        $page = $this->request('GET', '/api/v1/manage/lottery-awards?'.http_build_query([
            '@filter' => "entity.getUser().getUsername() matches 'lottery-customer'",
            'limit' => 1,
            'page' => 1,
        ]), null, 'admin');
        self::assertSame(200, $page->getStatusCode(), $page->getContent());
        $pagePayload = $this->responseData($page);
        self::assertCount(1, $pagePayload['data']);
        self::assertSame(2, $pagePayload['paginator']['total']);
        self::assertTrue($pagePayload['paginator']['has_next']);
    }
}
