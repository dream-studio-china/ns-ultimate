<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Core\Service\BaseService;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use Symfony\Component\DependencyInjection\ContainerInterface;

/** @extends BaseService<UserCoupon> */
final class UserCouponService extends BaseService
{
    public function __construct(ContainerInterface $container)
    {
        parent::__construct($container, UserCoupon::class);
    }

    /** @return list<UserCoupon> */
    public function forUser(int $userId): array
    {
        /** @var list<UserCoupon> $rows */
        $rows = $this->getEntityManager()->createQueryBuilder()
            ->select('uc')
            ->from(UserCoupon::class, 'uc')
            ->andWhere('IDENTITY(uc.user) = :userId')
            ->setParameter('userId', $userId)
            ->orderBy('uc.issuedAt', 'DESC')
            ->addOrderBy('uc.id', 'DESC')
            ->getQuery()
            ->getResult();
        return $rows;
    }

    public function canDelete(UserCoupon $userCoupon): bool
    {
        if (!in_array($userCoupon->getStatus(), [UserCoupon::STATUS_AVAILABLE, UserCoupon::STATUS_VOID], true)) {
            return false;
        }
        return $this->getEntityManager()->getRepository(CouponRedemption::class)->count(['userCoupon' => $userCoupon]) === 0;
    }
}
