<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

final readonly class CouponCalculationLine
{
    /**
     * @param list<string> $categoryUuids
     */
    public function __construct(
        public int $index,
        public string $specificationUuid,
        public string $productUuid,
        public array $categoryUuids,
        public int $quantity,
        public int $unitPrice,
        public int $price,
    ) {}
}
