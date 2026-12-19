<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Tests\Unit;

use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Service\LotterySelection;
use PHPUnit\Framework\TestCase;

final class LotterySelectionTest extends TestCase
{
    public function testFixedModeSelectsConfiguredRangesAndMapsGapsToNoPrize(): void
    {
        $eligible = [
            ['key' => 10, 'weight' => 100],
            ['key' => 20, 'weight' => 250],
        ];
        self::assertSame(10, LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 1));
        self::assertSame(10, LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 100));
        self::assertSame(20, LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 101));
        self::assertSame(20, LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 350));
        self::assertNull(LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 351));
        self::assertNull(LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 1_000_000));
    }

    public function testFixedModeDoesNotShiftOtherPrizeProbabilityWhenOneIsUnavailable(): void
    {
        // Only the second prize is eligible; 1..100 belongs to unavailable prize and becomes no-prize.
        $eligible = [
            ['key' => null, 'weight' => 100],
            ['key' => 20, 'weight' => 250],
        ];
        self::assertNull(LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 100));
        self::assertSame(20, LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 101));
        self::assertSame(20, LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 102));
        self::assertSame(20, LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 350));
        self::assertNull(LotterySelection::select(LotteryCampaign::MODE_FIXED, $eligible, 0, 351));
    }

    public function testWeightedModeRenormalizesWithNoPrizeWeight(): void
    {
        $eligible = [
            ['key' => 1, 'weight' => 2],
            ['key' => 2, 'weight' => 3],
        ];
        self::assertSame(10, LotterySelection::weightedTotal($eligible, 5));
        self::assertSame(1, LotterySelection::select(LotteryCampaign::MODE_WEIGHTED, $eligible, 5, 1));
        self::assertSame(1, LotterySelection::select(LotteryCampaign::MODE_WEIGHTED, $eligible, 5, 2));
        self::assertSame(2, LotterySelection::select(LotteryCampaign::MODE_WEIGHTED, $eligible, 5, 3));
        self::assertSame(2, LotterySelection::select(LotteryCampaign::MODE_WEIGHTED, $eligible, 5, 5));
        self::assertNull(LotterySelection::select(LotteryCampaign::MODE_WEIGHTED, $eligible, 5, 6));
        self::assertNull(LotterySelection::select(LotteryCampaign::MODE_WEIGHTED, $eligible, 5, 9));
        self::assertNull(LotterySelection::select(LotteryCampaign::MODE_WEIGHTED, $eligible, 5, 10));
        self::assertSame(1, LotterySelection::select(LotteryCampaign::MODE_WEIGHTED, [['key' => 1, 'weight' => 5]], 0, 5));
    }

    public function testInvalidRollsAndModesAreRejected(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        LotterySelection::select(LotteryCampaign::MODE_FIXED, [['key' => 1, 'weight' => 1]], 0, 0);
    }

    public function testInvalidWeightedRollIsRejected(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        LotterySelection::select(LotteryCampaign::MODE_WEIGHTED, [['key' => 1, 'weight' => 1]], 0, 2);
    }
}
