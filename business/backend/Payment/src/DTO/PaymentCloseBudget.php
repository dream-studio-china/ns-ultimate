<?php

declare(strict_types=1);

namespace NsUltimate\Business\Payment\DTO;

use Symfony\Component\HttpKernel\Exception\HttpException;

/** One monotonic deadline for all provider work in a closure command. */
final class PaymentCloseBudget
{
    private readonly \Closure $now;
    private readonly float $deadline;

    /** @param (\Closure(): float)|null $now Monotonic time in seconds */
    public function __construct(float $seconds = 25.0, ?\Closure $now = null)
    {
        $this->now = $now ?? static fn (): float => hrtime(true) / 1e9;
        $this->deadline = ($this->now)() + $seconds;
    }

    public function remainingSeconds(): float
    {
        $remaining = $this->deadline - ($this->now)();
        if ($remaining <= 0) throw new HttpException(502, 'payment_close_timeout');
        return $remaining;
    }
}
