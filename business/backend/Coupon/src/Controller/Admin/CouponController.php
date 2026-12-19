<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Controller\Admin;

use App\Core\Controller\RestController;
use App\Core\View\ApiView;
use App\Core\View\CreateApiViewMixin;
use App\Core\View\DeleteApiViewMixin;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use App\Core\View\UpdateApiViewMixin;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Coupon\Contract\CouponUsageGuardInterface;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Service\CouponPresenter;
use NsUltimate\Business\Coupon\Service\CouponService;
use NsUltimate\Business\Coupon\Type\CouponTypeRegistry;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/coupons', name: 'manage-coupons-')]
#[IsGranted('ROLE_ADMIN')]
final class CouponController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin, CreateApiViewMixin, UpdateApiViewMixin, DeleteApiViewMixin;

    /** @var list<string> */
    protected array $requiredCreateProperties = ['name', 'type', 'config'];

    /** @var list<string> */
    protected array $acceptedCreateProperties = ['name', 'description', 'type', 'config', 'storeCode', 'enabled', 'validDays', 'validUntil'];

    /** @var list<string> */
    protected array $acceptedUpdateProperties = ['name', 'description', 'type', 'config', 'storeCode', 'enabled', 'validDays', 'validUntil'];

    /** @param iterable<CouponUsageGuardInterface> $usageGuards */
    public function __construct(
        protected readonly CouponService $service,
        private readonly CouponPresenter $presenter,
        private readonly CouponTypeRegistry $types,
        private readonly EntityManagerInterface $em,
        #[AutowireIterator('ns.coupon.usage_guard')]
        private readonly iterable $usageGuards = [],
    ) {
    }

    protected function listResponses(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities = $entities->getQuery()->getResult();
        }
        $rows = [];
        foreach ($entities as $entity) {
            if ($entity instanceof Coupon) {
                $rows[] = $this->presenter->coupon($entity);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof Coupon ? $this->presenter->coupon($entity) : null;
    }

    protected function afterCreated(object|false $entity): mixed
    {
        return $entity instanceof Coupon ? $this->presenter->coupon($entity) : $entity;
    }

    protected function afterUpdated(object|false $entity): mixed
    {
        return $entity instanceof Coupon ? $this->presenter->coupon($entity) : $entity;
    }

    protected function processDeletion(object $entity): ?Response
    {
        if ($entity instanceof Coupon && $this->em->getRepository(UserCoupon::class)->count(['coupon' => $entity]) > 0) {
            return $this->warning('coupon_has_issued_instances', 409, '', 409);
        }
        if ($entity instanceof Coupon && $this->em->getRepository(CouponActivity::class)->count(['coupon' => $entity]) > 0) {
            return $this->warning('coupon_has_activities', 409, '', 409);
        }
        if ($entity instanceof Coupon) {
            foreach ($this->usageGuards as $guard) {
                if ($guard instanceof CouponUsageGuardInterface && ($warning = $guard->couponDeletionWarning($entity)) !== null) {
                    return $this->warning($warning, 409, '', 409);
                }
            }
        }
        return null;
    }

    #[Route('/types', name: 'types', methods: ['GET'])]
    public function typesAction(): Response
    {
        return $this->success($this->types->catalog());
    }

}
