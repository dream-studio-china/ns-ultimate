<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

final class LotteryRandomizer implements LotteryRandomizerInterface
{
    public function between(int $min, int $max): int
    {
        return random_int($min, $max);
    }
}
