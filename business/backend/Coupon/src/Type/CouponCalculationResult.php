<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

final readonly class CouponCalculationResult
{
    /**
     * @param array<int, int> $lineDiscounts index => discount amount in minor units
     */
    private function __construct(
        public bool $applicable,
        public int $orderDiscount,
        public array $lineDiscounts,
        public ?string $reason,
    ) {}

    public static function orderDiscount(int $amount): self
    {
        return new self(true, max(0, $amount), [], null);
    }

    /**
     * @param array<int, int> $lineDiscounts
     */
    public static function lineDiscounts(array $lineDiscounts): self
    {
        $filtered = [];
        foreach ($lineDiscounts as $index => $amount) {
            if ($amount > 0) {
                $filtered[(int) $index] = $amount;
            }
        }
        return new self(true, 0, $filtered, null);
    }

    public static function notApplicable(string $reason): self
    {
        return new self(false, 0, [], $reason);
    }

    public function discountAmount(): int
    {
        return $this->orderDiscount + array_sum($this->lineDiscounts);
    }
}
