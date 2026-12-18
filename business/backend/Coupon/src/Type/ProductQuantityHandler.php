<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('ns.coupon.type')]
final class ProductQuantityHandler implements CouponTypeHandlerInterface
{
    public static function type(): string
    {
        return 'product_quantity';
    }

    public function validateConfig(array $input): array
    {
        CouponConfig::assertKeys($input, ['scope', 'quantity']);
        $scope = CouponScope::normalize(
            $input['scope'] ?? [],
            [CouponScope::PRODUCTS, CouponScope::SPECIFICATIONS],
        );
        if (($scope[CouponScope::PRODUCTS] ?? []) === [] && ($scope[CouponScope::SPECIFICATIONS] ?? []) === []) {
            throw new \InvalidArgumentException('scope must select at least one product or specification.');
        }
        return [
            'scope' => $scope,
            'quantity' => CouponConfig::positiveInt($input['quantity'] ?? null, 'quantity'),
        ];
    }

    public function describe(array $config): array
    {
        return [
            'name' => 'Product quantity',
            'summary' => sprintf('Discounts up to %s matching units to zero', $config['quantity'] ?? 0),
            'fields' => [
                ['key' => 'scope', 'type' => 'scope', 'required' => true, 'scope_keys' => ['product_uuids', 'specification_uuids']],
                ['key' => 'quantity', 'type' => 'integer', 'required' => true, 'min' => 1],
            ],
        ];
    }

    public function calculate(CouponCalculationInput $input, array $config): CouponCalculationResult
    {
        $scope = CouponScope::fromArray($config['scope'] ?? []);
        $remaining = (int) ($config['quantity'] ?? 0);
        $matched = false;
        $discounts = [];
        foreach ($input->lines as $line) {
            if (!$scope->matches($line)) {
                continue;
            }
            $matched = true;
            if ($remaining <= 0) {
                continue;
            }
            $take = min($remaining, $line->quantity);
            $discount = $take === $line->quantity
                ? $line->price
                : intdiv($line->price * $take, $line->quantity);
            $discount = min($discount, $line->price);
            if ($discount > 0) {
                $discounts[$line->index] = ($discounts[$line->index] ?? 0) + $discount;
            }
            $remaining -= $take;
        }
        if (!$matched) {
            return CouponCalculationResult::notApplicable('coupon_scope_not_matched');
        }
        return CouponCalculationResult::lineDiscounts($discounts);
    }
}
