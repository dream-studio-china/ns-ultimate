<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

final class CouponConfig
{
    /**
     * @param array<string, mixed> $input
     * @param list<string> $allowed
     */
    public static function assertKeys(array $input, array $allowed): void
    {
        if ($input !== [] && array_is_list($input)) {
            throw new \InvalidArgumentException('Coupon config must be an object.');
        }
        $unknown = array_diff(array_keys($input), $allowed);
        if ($unknown !== []) {
            throw new \InvalidArgumentException('Unsupported coupon config field: '.implode(', ', $unknown));
        }
    }

    public static function positiveInt(mixed $value, string $field): int
    {
        if (!is_int($value) || $value < 1) {
            throw new \InvalidArgumentException($field.' must be a positive integer in minor units.');
        }
        return $value;
    }

    public static function nonNegativeInt(mixed $value, string $field): int
    {
        if (!is_int($value) || $value < 0) {
            throw new \InvalidArgumentException($field.' must be a non-negative integer in minor units.');
        }
        return $value;
    }
}
