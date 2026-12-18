<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use App\Trade\Service\Pricing\PriceCalculationContext;
use App\Trade\Service\Pricing\PriceCalculatorInterface;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Type\CouponCalculationInput;
use NsUltimate\Business\Coupon\Type\CouponTypeRegistry;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

#[AutoconfigureTag('trade.price_calculator')]
final class CouponPricingCalculator implements PriceCalculatorInterface
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly CouponTypeRegistry $types,
        private readonly CouponLineEnricher $lines,
        private readonly TokenStorageInterface $tokenStorage,
    ) {}

    public static function getPriority(): int
    {
        return 70;
    }

    public function calculate(PriceCalculationContext $context): void
    {
        $explicitUser = null;
        $hasExplicitUser = array_key_exists('__couponUser', $context->meta);
        if ($hasExplicitUser) {
            $explicitUser = $context->meta['__couponUser'];
            unset($context->meta['__couponUser']);
        }
        if (!array_key_exists('coupon', $context->meta)) {
            return;
        }
        $selection = $context->meta['coupon'];
        if (!is_array($selection) || array_diff(array_keys($selection), ['userCouponUuid']) !== []) {
            throw new CouponException('coupon_invalid_selection');
        }
        $uuid = $selection['userCouponUuid'] ?? null;
        if (!is_string($uuid) || !UUID::is_valid($uuid)) {
            throw new CouponException('coupon_invalid_selection');
        }
        if ($hasExplicitUser) {
            $user = $explicitUser instanceof User ? $explicitUser : null;
        } else {
            $tokenUser = $this->tokenStorage->getToken()?->getUser();
            $user = $tokenUser instanceof User ? $tokenUser : ($context->user instanceof User ? $context->user : null);
        }
        if (!$user instanceof User || $user->getId() === null) {
            throw new CouponException('coupon_user_required');
        }
        $userCoupon = $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => strtolower($uuid)]);
        if (!$userCoupon instanceof UserCoupon) {
            throw new CouponException('coupon_not_found');
        }
        if ($userCoupon->getUser()->getId() !== $user->getId()) {
            throw new CouponException('coupon_not_owned');
        }
        $now = new \DateTimeImmutable();
        if ($userCoupon->getStatus() !== UserCoupon::STATUS_AVAILABLE) {
            throw new CouponException('coupon_not_available');
        }
        if ($now < $userCoupon->getValidFrom()) {
            throw new CouponException('coupon_not_yet_valid');
        }
        if ($userCoupon->isExpiredAt($now)) {
            throw new CouponException('coupon_expired');
        }
        $storeCode = $context->storeCode ?? '';
        if ($userCoupon->getStoreCode() !== '' && $userCoupon->getStoreCode() !== $storeCode) {
            throw new CouponException('coupon_store_mismatch');
        }

        $input = new CouponCalculationInput(
            $this->lines->enrich($context->items),
            max(0, $context->totalAmount),
            $context->currency,
            $context->storeCode,
            $now,
        );
        $result = $this->types->get($userCoupon->getType())->calculate($input, $userCoupon->getConfig());
        if (!$result->applicable) {
            throw new CouponException($result->reason ?? 'coupon_not_applicable');
        }

        $originalTotal = max(0, $context->totalAmount);
        $budget = $originalTotal;
        $lineDiscounts = [];
        foreach ($result->lineDiscounts as $index => $amount) {
            if ($budget <= 0) {
                break;
            }
            $item = $context->items[$index] ?? null;
            if (!is_array($item)) {
                continue;
            }
            $cap = min(max(0, (int) ($item['price'] ?? 0)), $budget, max(0, $amount));
            if ($cap <= 0) {
                continue;
            }
            $lineDiscounts[$index] = $cap;
            $budget -= $cap;
        }
        $orderDiscount = min(max(0, $result->orderDiscount), $budget);
        $totalDiscount = array_sum($lineDiscounts) + $orderDiscount;
        if ($totalDiscount <= 0) {
            throw new CouponException('coupon_not_applicable');
        }
        foreach ($lineDiscounts as $index => $amount) {
            $context->items[$index]['price'] = max(0, (int) ($context->items[$index]['price'] ?? 0) - $amount);
        }
        $context->totalAmount = max(0, $originalTotal - $totalDiscount);
        $context->meta['coupon'] = [
            'userCouponUuid' => $userCoupon->getUuid(),
            'couponName' => $userCoupon->getCoupon()->getName(),
            'type' => $userCoupon->getType(),
            'discountAmount' => $totalDiscount,
            'currency' => $context->currency,
        ];
    }
}
