<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Controller\Admin;

use App\Core\Controller\RestController;
use App\Core\View\ApiView;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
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
                $rows[] = $this->presenter->userCoupon($entity, $now);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof UserCoupon ? $this->presenter->userCoupon($entity) : null;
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
        return $this->success($this->presenter->userCoupon($voided), 'User coupon voided');
    }
}
