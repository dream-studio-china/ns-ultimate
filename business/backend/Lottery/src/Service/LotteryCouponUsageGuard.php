<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Coupon\Contract\CouponUsageGuardInterface;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use NsUltimate\Business\Lottery\Entity\LotteryPrizeItem;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('ns.coupon.usage_guard')]
final class LotteryCouponUsageGuard implements CouponUsageGuardInterface
{
    public function __construct(private readonly EntityManagerInterface $em) {}

    public function couponDeletionWarning(Coupon $coupon): ?string
    {
        return null;
    }

    public function activityDeletionWarning(CouponActivity $activity): ?string
    {
        $items = $this->em->getRepository(LotteryPrizeItem::class)->findBy(['type' => 'coupon']);
        foreach ($items as $item) {
            if (($item->getConfig()['couponActivityUuid'] ?? null) === $activity->getUuid()) {
                return 'coupon_activity_used_by_lottery_prize';
            }
        }
        return null;
    }
}
