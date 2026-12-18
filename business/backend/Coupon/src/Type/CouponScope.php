<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

use App\Core\Utils\UUID;

final class CouponScope
{
    public const PRODUCTS = 'product_uuids';
    public const SPECIFICATIONS = 'specification_uuids';
    public const CATEGORIES = 'category_uuids';

    /**
     * @param list<string> $productUuids
     * @param list<string> $specificationUuids
     * @param list<string> $categoryUuids
     */
    public function __construct(
        public readonly array $productUuids,
        public readonly array $specificationUuids,
        public readonly array $categoryUuids,
    ) {}

    /**
     * @param list<string> $allowedKeys
     * @return array{product_uuids: list<string>, specification_uuids: list<string>, category_uuids: list<string>}
     */
    public static function normalize(mixed $input, array $allowedKeys): array
    {
        if ($input === null) {
            $input = [];
        }
        if (!is_array($input) || ($input !== [] && array_is_list($input))) {
            throw new \InvalidArgumentException('scope must be an object.');
        }
        $unknown = array_diff(array_keys($input), $allowedKeys);
        if ($unknown !== []) {
            throw new \InvalidArgumentException('scope contains unsupported fields: '.implode(', ', $unknown));
        }
        $result = [
            self::PRODUCTS => [],
            self::SPECIFICATIONS => [],
            self::CATEGORIES => [],
        ];
        foreach ($allowedKeys as $key) {
            if (!array_key_exists($key, $input)) {
                continue;
            }
            $values = $input[$key];
            if (!is_array($values) || !array_is_list($values)) {
                throw new \InvalidArgumentException('scope.'.$key.' must be a list of UUIDs.');
            }
            $normalized = [];
            foreach ($values as $value) {
                if (!is_string($value) || !UUID::is_valid(strtolower($value))) {
                    throw new \InvalidArgumentException('scope.'.$key.' must contain valid UUID values.');
                }
                $normalized[] = strtolower($value);
            }
            $normalized = array_values(array_unique($normalized));
            sort($normalized, SORT_STRING);
            $result[$key] = $normalized;
        }

        return $result;
    }

    /**
     * @param array{product_uuids?: list<string>, specification_uuids?: list<string>, category_uuids?: list<string>} $scope
     */
    public static function fromArray(array $scope): self
    {
        return new self(
            $scope[self::PRODUCTS] ?? [],
            $scope[self::SPECIFICATIONS] ?? [],
            $scope[self::CATEGORIES] ?? [],
        );
    }

    public function isEmpty(): bool
    {
        return $this->productUuids === [] && $this->specificationUuids === [] && $this->categoryUuids === [];
    }

    public function matches(CouponCalculationLine $line): bool
    {
        if ($this->isEmpty()) {
            return true;
        }
        if ($line->specificationUuid !== '' && in_array($line->specificationUuid, $this->specificationUuids, true)) {
            return true;
        }
        if ($line->productUuid !== '' && in_array($line->productUuid, $this->productUuids, true)) {
            return true;
        }
        return array_intersect($line->categoryUuids, $this->categoryUuids) !== [];
    }
}
