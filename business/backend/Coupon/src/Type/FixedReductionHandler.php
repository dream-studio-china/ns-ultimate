<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('ns.coupon.type')]
final class FixedReductionHandler implements CouponTypeHandlerInterface
{
    public static function type(): string
    {
        return 'fixed_reduction';
    }

    public function validateConfig(array $input): array
    {
        CouponConfig::assertKeys($input, ['amount', 'min_spend']);
        $config = ['amount' => CouponConfig::positiveInt($input['amount'] ?? null, 'amount')];
        $config['min_spend'] = array_key_exists('min_spend', $input)
            ? CouponConfig::nonNegativeInt($input['min_spend'], 'min_spend')
            : 0;
        return $config;
    }

    public function describe(array $config): array
    {
        return [
            'name' => 'Fixed reduction',
            'summary' => sprintf('Reduce %s minor units, minimum spend %s', $config['amount'] ?? 0, $config['min_spend'] ?? 0),
            'fields' => [
                ['key' => 'amount', 'type' => 'integer', 'required' => true, 'unit' => 'minor'],
                ['key' => 'min_spend', 'type' => 'integer', 'required' => false, 'unit' => 'minor', 'default' => 0],
            ],
        ];
    }

    public function calculate(CouponCalculationInput $input, array $config): CouponCalculationResult
    {
        $amount = $config['amount'] ?? 0;
        $minSpend = $config['min_spend'] ?? 0;
        if ($input->totalAmount < $minSpend) {
            return CouponCalculationResult::notApplicable('coupon_min_spend_not_met');
        }
        return CouponCalculationResult::orderDiscount(min($amount, $input->totalAmount));
    }
}
