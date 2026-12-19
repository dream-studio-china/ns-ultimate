<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use NsUltimate\Business\Lottery\Entity\LotteryCampaign;

/** Pure integer weighted selection used by the draw service and deterministic tests. */
final class LotterySelection
{
    public const FIXED_DENOMINATOR = 1_000_000;
    public const MAX_WEIGHT = 1_000_000;

    /**
     * @param list<array{key: int|null, weight: int}> $eligible in configured deterministic order; null key marks an unavailable fixed-mode entry
     * @return int|null selected key or null for a no-prize result
     */
    public static function select(string $mode, array $eligible, int $noPrizeWeight, int $roll): ?int
    {
        if ($mode === LotteryCampaign::MODE_FIXED) {
            if ($roll < 1 || $roll > self::FIXED_DENOMINATOR) {
                throw new \InvalidArgumentException('Fixed-mode roll must be within 1..1000000.');
            }
            $cursor = 0;
            foreach ($eligible as $entry) {
                $next = $cursor + $entry['weight'];
                if ($roll > $cursor && $roll <= $next) {
                    return $entry['key'];
                }
                $cursor = $next;
            }
            return null;
        }
        if ($mode === LotteryCampaign::MODE_WEIGHTED) {
            $total = $noPrizeWeight;
            foreach ($eligible as $entry) {
                if ($entry['key'] !== null) {
                    $total += $entry['weight'];
                }
            }
            if ($roll < 1 || $roll > $total) {
                throw new \InvalidArgumentException('Weighted-mode roll must be within 1..total weight.');
            }
            $cursor = 0;
            foreach ($eligible as $entry) {
                if ($entry['key'] === null) {
                    continue;
                }
                $cursor += $entry['weight'];
                if ($roll <= $cursor) {
                    return $entry['key'];
                }
            }
            return null;
        }
        throw new \InvalidArgumentException('Unsupported probability mode.');
    }

    /** @param list<array{key: int|null, weight: int}> $eligible */
    public static function weightedTotal(array $eligible, int $noPrizeWeight): int
    {
        $total = $noPrizeWeight;
        foreach ($eligible as $entry) {
            if ($entry['key'] !== null) {
                $total += $entry['weight'];
            }
        }
        return $total;
    }
}
