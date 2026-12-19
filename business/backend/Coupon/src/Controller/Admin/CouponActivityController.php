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
use App\Identity\Entity\User;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Coupon\Contract\CouponUsageGuardInterface;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use NsUltimate\Business\Coupon\Entity\CouponActivityClaim;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Service\CouponActivityClaimer;
use NsUltimate\Business\Coupon\Service\CouponActivityService;
use NsUltimate\Business\Coupon\Service\CouponPresenter;
use NsUltimate\Business\Coupon\Service\UserCouponService;
use Symfony\Component\HttpFoundation\Request;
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
    protected array $acceptedCreateProperties = ['name', 'description', 'couponId', 'enabled', 'startTime', 'endTime', 'totalLimit', 'perUserLimit', 'perIpLimit', 'issuanceChannels'];

    /** @var list<string> */
    protected array $acceptedUpdateProperties = ['name', 'description', 'couponId', 'enabled', 'startTime', 'endTime', 'totalLimit', 'perUserLimit', 'perIpLimit', 'issuanceChannels'];

    /** @param iterable<CouponUsageGuardInterface> $usageGuards */
    public function __construct(
        protected readonly CouponActivityService $service,
        private readonly CouponPresenter $presenter,
        private readonly CouponActivityClaimer $claimer,
        private readonly UserCouponService $userCoupons,
        private readonly EntityManagerInterface $em,
        #[AutowireIterator('ns.coupon.usage_guard')]
        private readonly iterable $usageGuards = [],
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
            $entities->leftJoin('entity.coupon', 'coupon')->addSelect('coupon');
            $entities = $entities->getQuery()->getResult();
        }
        $activities = [];
        foreach ($entities as $entity) {
            if ($entity instanceof CouponActivity) {
                $activities[] = $entity;
            }
        }
        return $this->presenter->activities($activities);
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
        if ($entity instanceof CouponActivity) {
            foreach ($this->usageGuards as $guard) {
                if ($guard instanceof CouponUsageGuardInterface && ($warning = $guard->activityDeletionWarning($entity)) !== null) {
                    return $this->warning($warning, 409, '', 409);
                }
            }
        }
        return null;
    }

    #[Route('/{id}/issue', name: 'issue', requirements: ['id' => '\\d+|[0-9a-fA-F-]{36}'], methods: ['POST'])]
    public function issueAction(int|string $id, Request $request): Response
    {
        $activity = $this->service->get($this->mixIdToCommonFilter($id), false);
        if (!$activity instanceof CouponActivity) {
            return $this->warning('coupon_activity_not_found', 404, '', 404);
        }
        try {
            $content = json_decode($request->getContent(), true, 32, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return $this->warning('Invalid JSON request.', 400, '', 400);
        }
        if (!is_array($content) || $content === [] || array_is_list($content) || array_diff(array_keys($content), ['userUuids', 'userUuid']) !== []) {
            return $this->warning('userUuids is required.', 400, '', 400);
        }
        $raw = $content['userUuids'] ?? (array_key_exists('userUuid', $content) ? [$content['userUuid']] : null);
        if (!is_array($raw) || !array_is_list($raw) || $raw === [] || count($raw) > 100) {
            return $this->warning('userUuids must contain 1-100 user UUIDs.', 400, '', 400);
        }
        $uuids = [];
        foreach ($raw as $value) {
            if (!is_string($value) || !UUID::is_valid(strtolower($value))) {
                return $this->warning('userUuids must contain valid UUIDs.', 400, '', 400);
            }
            $uuids[strtolower($value)] = true;
        }
        $users = $this->em->getRepository(User::class)->findBy(['uuid' => array_keys($uuids)]);
        $byUuid = [];
        foreach ($users as $user) {
            $byUuid[$user->getUuid()] = $user;
        }
        foreach (array_keys($uuids) as $uuid) {
            if (!isset($byUuid[$uuid])) {
                return $this->warning('User not found: '.$uuid, 404, '', 404);
            }
        }
        $actor = $this->getUser();
        try {
            $issued = $this->claimer->issueToUsers(
                $activity,
                array_values($byUuid),
                $actor instanceof User ? $actor : null,
            );
        } catch (CouponException|\InvalidArgumentException $error) {
            return $this->warning($error->getMessage(), 400, '', 400);
        }
        return $this->success(
            array_map(
                fn(UserCoupon $userCoupon): array => $this->presenter->userCoupon($userCoupon, null, $this->userCoupons->canDelete($userCoupon)),
                $issued,
            ),
            'Coupons issued',
            201,
        );
    }
}
