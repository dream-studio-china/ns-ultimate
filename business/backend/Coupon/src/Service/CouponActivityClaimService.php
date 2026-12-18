<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Core\Service\BaseService;
use NsUltimate\Business\Coupon\Entity\CouponActivityClaim;
use Symfony\Component\DependencyInjection\ContainerInterface;

/** @extends BaseService<CouponActivityClaim> */
final class CouponActivityClaimService extends BaseService
{
    public function __construct(ContainerInterface $container)
    {
        parent::__construct($container, CouponActivityClaim::class);
    }
}
