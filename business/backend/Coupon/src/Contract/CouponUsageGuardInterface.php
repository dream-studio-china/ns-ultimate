<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Contract;

use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponActivity;

/**
 * Extension point for business modules that reference coupon definitions or
 * activities and must prevent their hard deletion.
 */
interface CouponUsageGuardInterface
{
    /** Return a stable warning code when the coupon is referenced, otherwise null. */
    public function couponDeletionWarning(Coupon $coupon): ?string;

    /** Return a stable warning code when the activity is referenced, otherwise null. */
    public function activityDeletionWarning(CouponActivity $activity): ?string;
}
