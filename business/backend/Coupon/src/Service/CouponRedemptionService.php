<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Core\Service\BaseService;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use Symfony\Component\DependencyInjection\ContainerInterface;

/** @extends BaseService<CouponRedemption> */
final class CouponRedemptionService extends BaseService
{
    public function __construct(ContainerInterface $container)
    {
        parent::__construct($container, CouponRedemption::class);
    }
}
