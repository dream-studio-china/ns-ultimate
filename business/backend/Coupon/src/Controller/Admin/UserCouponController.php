<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Controller\Admin;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Core\View\ApiView;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use App\Identity\Entity\User;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Service\CouponLifecycleService;
use NsUltimate\Business\Coupon\Service\CouponPresenter;
use NsUltimate\Business\Coupon\Service\UserCouponService;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/user-coupons', name: 'manage-user-coupons-')]
#[IsGranted('ROLE_ADMIN')]
final class UserCouponController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin;

    public function __construct(
        protected readonly UserCouponService $service,
        private readonly CouponPresenter $presenter,
        private readonly CouponLifecycleService $lifecycle,
        private readonly EntityManagerInterface $em,
    ) {
    }

    protected function listResponses(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities = $entities->getQuery()->getResult();
        }
        $now = new \DateTimeImmutable();
        $rows = [];
        foreach ($entities as $entity) {
            if ($entity instanceof UserCoupon) {
                $rows[] = $this->presenter->userCoupon($entity, $now, $this->service->canDelete($entity));
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof UserCoupon ? $this->presenter->userCoupon($entity, null, $this->service->canDelete($entity)) : null;
    }

    #[Route('/{id}/void', name: 'void', requirements: ['id' => '\\d+|[0-9a-fA-F-]{36}'], methods: ['POST'])]
    public function voidAction(int|string $id, Request $request): Response
    {
        $userCoupon = $this->service->get($this->mixIdToCommonFilter($id), false);
        if (!$userCoupon instanceof UserCoupon) {
            return $this->warning('User coupon not found.', 404, '', 404);
        }
        $reason = null;
        if (trim($request->getContent()) !== '') {
            try {
                $content = json_decode($request->getContent(), true, 32, JSON_THROW_ON_ERROR);
            } catch (\JsonException) {
                return $this->warning('Invalid JSON request.', 400, '', 400);
            }
            if (!is_array($content) || ($content !== [] && array_is_list($content)) || array_diff(array_keys($content), ['reason']) !== []) {
                return $this->warning('Only reason is accepted.', 400, '', 400);
            }
            if (array_key_exists('reason', $content)) {
                if ($content['reason'] !== null && (!is_string($content['reason']) || mb_strlen($content['reason']) > 500)) {
                    return $this->warning('reason must be a string of at most 500 characters.', 400, '', 400);
                }
                $reason = $content['reason'];
            }
        }
        try {
            $voided = $this->lifecycle->voidCoupon($userCoupon, $reason);
        } catch (CouponException|\InvalidArgumentException $error) {
            return $this->warning($error->getMessage(), 400, '', 400);
        }
        return $this->success($this->presenter->userCoupon($voided, null, $this->service->canDelete($voided)), 'User coupon voided');
    }

    #[Route('/{id}/transfer', name: 'transfer', requirements: ['id' => '\\d+|[0-9a-fA-F-]{36}'], methods: ['POST'])]
    public function transferAction(int|string $id, Request $request): Response
    {
        $userCoupon = $this->service->get($this->mixIdToCommonFilter($id), false);
        if (!$userCoupon instanceof UserCoupon) {
            return $this->warning('User coupon not found.', 404, '', 404);
        }
        try {
            $content = json_decode($request->getContent(), true, 32, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return $this->warning('Invalid JSON request.', 400, '', 400);
        }
        if (!is_array($content) || $content === [] || array_is_list($content) || array_diff(array_keys($content), ['userUuid', 'reason']) !== []) {
            return $this->warning('userUuid is required.', 400, '', 400);
        }
        $userUuid = $content['userUuid'] ?? null;
        if (!is_string($userUuid) || !UUID::is_valid(strtolower($userUuid))) {
            return $this->warning('userUuid must be a valid UUID.', 400, '', 400);
        }
        $reason = $content['reason'] ?? null;
        if ($reason !== null && (!is_string($reason) || mb_strlen($reason) > 500)) {
            return $this->warning('reason must be a string of at most 500 characters.', 400, '', 400);
        }
        $target = $this->em->getRepository(User::class)->findOneBy(['uuid' => strtolower($userUuid)]);
        if (!$target instanceof User) {
            return $this->warning('User not found.', 404, '', 404);
        }
        try {
            $transferred = $this->lifecycle->transferCoupon($userCoupon, $target, $reason);
        } catch (CouponException|\InvalidArgumentException $error) {
            return $this->warning($error->getMessage(), 400, '', 400);
        }
        return $this->success($this->presenter->userCoupon($transferred, null, $this->service->canDelete($transferred)), 'User coupon transferred');
    }

    #[Route('/{id}', name: 'delete', requirements: ['id' => '\\d+|[0-9a-fA-F-]{36}'], methods: ['DELETE'])]
    public function deleteAction(int|string $id): Response
    {
        $userCoupon = $this->service->get($this->mixIdToCommonFilter($id), false);
        if (!$userCoupon instanceof UserCoupon) {
            return $this->warning('User coupon not found.', 404, '', 404);
        }
        if (!$this->service->canDelete($userCoupon)) {
            return $this->warning('user_coupon_not_deletable', 409, '', 409);
        }
        try {
            $this->lifecycle->deleteUnusedCoupon($userCoupon);
        } catch (CouponException|\InvalidArgumentException $error) {
            return $this->warning($error->getMessage(), 409, '', 409);
        }
        return $this->success('', 'User coupon deleted', 204);
    }
}
