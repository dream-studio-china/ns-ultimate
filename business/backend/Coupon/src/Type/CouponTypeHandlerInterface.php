<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

interface CouponTypeHandlerInterface
{
    public static function type(): string;

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function validateConfig(array $input): array;

    /**
     * @param array<string, mixed> $config
     * @return array<string, mixed>
     */
    public function describe(array $config): array;

    /**
     * @param array<string, mixed> $config
     */
    public function calculate(CouponCalculationInput $input, array $config): CouponCalculationResult;
}
