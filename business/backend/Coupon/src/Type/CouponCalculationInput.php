<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

final readonly class CouponCalculationInput
{
    /**
     * @param list<CouponCalculationLine> $lines
     */
    public function __construct(
        public array $lines,
        public int $totalAmount,
        public string $currency,
        public ?string $storeCode,
        public \DateTimeImmutable $now,
    ) {}
}
