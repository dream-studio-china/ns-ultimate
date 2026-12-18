<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Controller\Admin;

use App\Core\Controller\RestController;
use App\Core\View\ApiView;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Coupon\Entity\CouponActivityClaim;
use NsUltimate\Business\Coupon\Service\CouponActivityClaimService;
use NsUltimate\Business\Coupon\Service\CouponPresenter;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/coupon-activity-claims', name: 'manage-coupon-activity-claims-')]
#[IsGranted('ROLE_ADMIN')]
final class CouponActivityClaimController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin;

    public function __construct(
        protected readonly CouponActivityClaimService $service,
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
            if ($entity instanceof CouponActivityClaim) {
                $rows[] = $this->presenter->activityClaim($entity);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof CouponActivityClaim ? $this->presenter->activityClaim($entity) : null;
    }
}
