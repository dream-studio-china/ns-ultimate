<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

interface LotteryRandomizerInterface
{
    public function between(int $min, int $max): int;
}
