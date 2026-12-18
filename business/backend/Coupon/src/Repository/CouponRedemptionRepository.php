<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Repository;

use Doctrine\ORM\EntityRepository;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;

/** @extends EntityRepository<CouponRedemption> */
final class CouponRedemptionRepository extends EntityRepository
{
    /** @return list<CouponRedemption> */
    public function findForOrder(string $orderUuid): array
    {
        return $this->createQueryBuilder('r')
            ->andWhere('r.orderUuid = :orderUuid')
            ->setParameter('orderUuid', $orderUuid)
            ->orderBy('r.id', 'ASC')
            ->getQuery()
            ->getResult();
    }

    public function findOneByCouponAndOrder(int|string $userCoupon, string $orderUuid): ?CouponRedemption
    {
        return $this->findOneBy(['userCoupon' => $userCoupon, 'orderUuid' => $orderUuid]);
    }
}
