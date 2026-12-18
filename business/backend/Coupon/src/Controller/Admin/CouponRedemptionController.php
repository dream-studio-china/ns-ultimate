<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Controller\Admin;

use App\Core\Controller\RestController;
use App\Core\View\ApiView;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Service\CouponPresenter;
use NsUltimate\Business\Coupon\Service\CouponRedemptionService;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/coupon-redemptions', name: 'manage-coupon-redemptions-')]
#[IsGranted('ROLE_ADMIN')]
final class CouponRedemptionController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin;

    public function __construct(
        protected readonly CouponRedemptionService $service,
        private readonly CouponPresenter $presenter,
    ) {
    }

    protected function listResponses(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities = $entities->getQuery()->getResult();
        }
        $rows = [];
        foreach ($entities as $entity) {
            if ($entity instanceof CouponRedemption) {
                $rows[] = $this->presenter->redemption($entity);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof CouponRedemption ? $this->presenter->redemption($entity) : null;
    }
}
