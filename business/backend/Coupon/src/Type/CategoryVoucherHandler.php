<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('ns.coupon.type')]
final class CategoryVoucherHandler implements CouponTypeHandlerInterface
{
    public static function type(): string
    {
        return 'category_voucher';
    }

    public function validateConfig(array $input): array
    {
        CouponConfig::assertKeys($input, ['scope', 'amount', 'min_spend']);
        $scope = CouponScope::normalize($input['scope'] ?? [], [CouponScope::CATEGORIES]);
        if (($scope[CouponScope::CATEGORIES] ?? []) === []) {
            throw new \InvalidArgumentException('scope must select at least one category.');
        }
        return [
            'scope' => $scope,
            'amount' => CouponConfig::positiveInt($input['amount'] ?? null, 'amount'),
            'min_spend' => array_key_exists('min_spend', $input)
                ? CouponConfig::nonNegativeInt($input['min_spend'], 'min_spend')
                : 0,
        ];
    }

    public function describe(array $config): array
    {
        return [
            'name' => 'Category voucher',
            'summary' => sprintf('Voucher of %s minor units capped by eligible category subtotal', $config['amount'] ?? 0),
            'fields' => [
                ['key' => 'scope', 'type' => 'scope', 'required' => true, 'scope_keys' => ['category_uuids']],
                ['key' => 'amount', 'type' => 'integer', 'required' => true, 'unit' => 'minor'],
                ['key' => 'min_spend', 'type' => 'integer', 'required' => false, 'unit' => 'minor', 'default' => 0],
            ],
        ];
    }

    public function calculate(CouponCalculationInput $input, array $config): CouponCalculationResult
    {
        $scope = CouponScope::fromArray($config['scope'] ?? []);
        $eligible = [];
        $eligibleSubtotal = 0;
        foreach ($input->lines as $line) {
            if ($scope->matches($line)) {
                $eligible[] = $line;
                $eligibleSubtotal += $line->price;
            }
        }
        if ($eligible === []) {
            return CouponCalculationResult::notApplicable('coupon_scope_not_matched');
        }
        $minSpend = (int) ($config['min_spend'] ?? 0);
        if ($eligibleSubtotal < $minSpend) {
            return CouponCalculationResult::notApplicable('coupon_min_spend_not_met');
        }
        $amount = min((int) ($config['amount'] ?? 0), $eligibleSubtotal, $input->totalAmount);
        return CouponCalculationResult::orderDiscount($amount);
    }
}
