<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('ns.coupon.type')]
final class SecondHalfPriceHandler implements CouponTypeHandlerInterface
{
    public static function type(): string
    {
        return 'second_half_price';
    }

    public function validateConfig(array $input): array
    {
        CouponConfig::assertKeys($input, ['scope']);
        return [
            'scope' => CouponScope::normalize(
                $input['scope'] ?? [],
                [CouponScope::PRODUCTS, CouponScope::SPECIFICATIONS, CouponScope::CATEGORIES],
            ),
        ];
    }

    public function describe(array $config): array
    {
        return [
            'name' => 'Second unit half price',
            'summary' => 'Every second matching unit of the same specification is half price',
            'fields' => [
                ['key' => 'scope', 'type' => 'scope', 'required' => false, 'scope_keys' => ['product_uuids', 'specification_uuids', 'category_uuids']],
            ],
        ];
    }

    public function calculate(CouponCalculationInput $input, array $config): CouponCalculationResult
    {
        $scope = CouponScope::fromArray($config['scope'] ?? []);
        /** @var array<string, list<CouponCalculationLine>> $groups */
        $groups = [];
        foreach ($input->lines as $line) {
            if ($scope->matches($line)) {
                $groups[$line->specificationUuid !== '' ? $line->specificationUuid : 'line:'.$line->index][] = $line;
            }
        }
        if ($groups === []) {
            return CouponCalculationResult::notApplicable('coupon_scope_not_matched');
        }
        $discounts = [];
        foreach ($groups as $lines) {
            $quantity = array_sum(array_map(static fn(CouponCalculationLine $line): int => $line->quantity, $lines));
            $discountedUnits = intdiv($quantity, 2);
            foreach ($lines as $line) {
                if ($discountedUnits <= 0) {
                    break;
                }
                $take = min($discountedUnits, $line->quantity);
                $discount = intdiv($line->price * $take, 2 * $line->quantity);
                $discount = min($discount, $line->price);
                if ($discount > 0) {
                    $discounts[$line->index] = ($discounts[$line->index] ?? 0) + $discount;
                }
                $discountedUnits -= $take;
            }
        }
        return CouponCalculationResult::lineDiscounts($discounts);
    }
}
