<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Repository;

use Doctrine\ORM\EntityRepository;
use NsUltimate\Business\Coupon\Entity\UserCoupon;

/** @extends EntityRepository<UserCoupon> */
final class UserCouponRepository extends EntityRepository
{
    /** @return list<UserCoupon> */
    public function findForUser(int $userId): array
    {
        return $this->createQueryBuilder('uc')
            ->andWhere('IDENTITY(uc.user) = :userId')
            ->setParameter('userId', $userId)
            ->orderBy('uc.issuedAt', 'DESC')
            ->addOrderBy('uc.id', 'DESC')
            ->getQuery()
            ->getResult();
    }

    public function findOneByUuidAndUser(string $uuid, int $userId, bool $lock = false): ?UserCoupon
    {
        $query = $this->createQueryBuilder('uc')
            ->andWhere('uc.uuid = :uuid AND IDENTITY(uc.user) = :userId')
            ->setParameter('uuid', $uuid)
            ->setParameter('userId', $userId)
            ->getQuery();
        if ($lock) {
            $query->setLockMode(\Doctrine\DBAL\LockMode::PESSIMISTIC_WRITE);
        }
        return $query->getOneOrNullResult();
    }
}
