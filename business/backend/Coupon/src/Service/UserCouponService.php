<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Core\Service\BaseService;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Repository\UserCouponRepository;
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
        $repository = $this->getRepository();
        if (!$repository instanceof UserCouponRepository) {
            throw new \RuntimeException('User coupon repository is not available.');
        }
        return $repository->findForUser($userId);
    }
}
