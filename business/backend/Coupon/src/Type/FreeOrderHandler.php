<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('ns.coupon.type')]
final class FreeOrderHandler implements CouponTypeHandlerInterface
{
    public static function type(): string
    {
        return 'free_order';
    }

    public function validateConfig(array $input): array
    {
        CouponConfig::assertKeys($input, ['max_discount', 'min_spend']);
        $maxDiscount = null;
        if (array_key_exists('max_discount', $input) && $input['max_discount'] !== null) {
            $maxDiscount = CouponConfig::positiveInt($input['max_discount'], 'max_discount');
        }
        return [
            'max_discount' => $maxDiscount,
            'min_spend' => array_key_exists('min_spend', $input)
                ? CouponConfig::nonNegativeInt($input['min_spend'], 'min_spend')
                : 0,
        ];
    }

    public function describe(array $config): array
    {
        return [
            'name' => 'Free order',
            'summary' => 'Waives the payable goods amount'.(isset($config['max_discount']) && $config['max_discount'] !== null ? ' capped at '.$config['max_discount'].' minor units' : ''),
            'fields' => [
                ['key' => 'max_discount', 'type' => 'integer', 'required' => false, 'unit' => 'minor', 'nullable' => true],
                ['key' => 'min_spend', 'type' => 'integer', 'required' => false, 'unit' => 'minor', 'default' => 0],
            ],
        ];
    }

    public function calculate(CouponCalculationInput $input, array $config): CouponCalculationResult
    {
        $minSpend = $config['min_spend'] ?? 0;
        if ($input->totalAmount < $minSpend) {
            return CouponCalculationResult::notApplicable('coupon_min_spend_not_met');
        }
        $amount = $input->totalAmount;
        if (isset($config['max_discount']) && $config['max_discount'] !== null) {
            $amount = min($amount, (int) $config['max_discount']);
        }
        return CouponCalculationResult::orderDiscount($amount);
    }
}
