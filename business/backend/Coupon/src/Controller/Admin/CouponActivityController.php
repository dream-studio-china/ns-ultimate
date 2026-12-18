<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Controller\Admin;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Core\View\ApiView;
use App\Core\View\CreateApiViewMixin;
use App\Core\View\DeleteApiViewMixin;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use App\Core\View\UpdateApiViewMixin;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use NsUltimate\Business\Coupon\Entity\CouponActivityClaim;
use NsUltimate\Business\Coupon\Service\CouponActivityService;
use NsUltimate\Business\Coupon\Service\CouponPresenter;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/coupon-activities', name: 'manage-coupon-activities-')]
#[IsGranted('ROLE_ADMIN')]
final class CouponActivityController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin, CreateApiViewMixin, UpdateApiViewMixin, DeleteApiViewMixin;

    /** @var list<string> */
    protected array $requiredCreateProperties = ['name', 'couponId'];

    /** @var list<string> */
    protected array $acceptedCreateProperties = ['name', 'description', 'couponId', 'enabled', 'startTime', 'endTime', 'totalLimit', 'perUserLimit', 'perIpLimit'];

    /** @var list<string> */
    protected array $acceptedUpdateProperties = ['name', 'description', 'couponId', 'enabled', 'startTime', 'endTime', 'totalLimit', 'perUserLimit', 'perIpLimit'];

    public function __construct(
        protected readonly CouponActivityService $service,
        private readonly CouponPresenter $presenter,
        private readonly EntityManagerInterface $em,
    ) {
    }

    /** @param array<string, mixed> $content
     * @return array<string, mixed> */
    protected function processCreateContent(array $content, object $entity): array
    {
        return $this->resolveCoupon($content, $entity);
    }

    /** @param array<string, mixed> $content
     * @return array<string, mixed> */
    protected function processUpdateContent(array $content, ?object $entity = null): array
    {
        return $this->resolveCoupon($content, $entity);
    }

    /** @param array<string, mixed> $content
     * @return array<string, mixed> */
    private function resolveCoupon(array $content, ?object $entity): array
    {
        if (!$entity instanceof CouponActivity || !array_key_exists('couponId', $content)) {
            return $content;
        }
        $value = $content['couponId'];
        if ($value === null || $value === '') {
            throw new \InvalidArgumentException('couponId is required.');
        }
        $repository = $this->em->getRepository(Coupon::class);
        if (is_int($value) || (is_string($value) && ctype_digit($value))) {
            $coupon = $repository->find((int) $value);
        } elseif (is_string($value) && UUID::is_valid(strtolower($value))) {
            $coupon = $repository->findOneBy(['uuid' => strtolower($value)]);
        } else {
            throw new \InvalidArgumentException('couponId must be a coupon ID or UUID.');
        }
        if (!$coupon instanceof Coupon) {
            throw new NotFoundHttpException('Coupon not found.');
        }
        unset($content['couponId']);
        $content['coupon'] = $coupon->getId();
        return $content;
    }

    protected function listResponses(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities = $entities->getQuery()->getResult();
        }
        $rows = [];
        foreach ($entities as $entity) {
            if ($entity instanceof CouponActivity) {
                $rows[] = $this->presenter->activity($entity);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof CouponActivity ? $this->presenter->activity($entity) : null;
    }

    protected function afterCreated(object|false $entity): mixed
    {
        return $entity instanceof CouponActivity ? $this->presenter->activity($entity) : $entity;
    }

    protected function afterUpdated(object|false $entity): mixed
    {
        return $entity instanceof CouponActivity ? $this->presenter->activity($entity) : $entity;
    }

    protected function processDeletion(object $entity): ?Response
    {
        if ($entity instanceof CouponActivity && $this->em->getRepository(CouponActivityClaim::class)->count(['activity' => $entity]) > 0) {
            return $this->warning('coupon_activity_has_claims', 409, '', 409);
        }
        return null;
    }
}
