<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Controller\App;

use App\Core\Controller\RestController;
use App\Core\View\ApiViewMessages;
use App\Identity\Entity\User;
use NsUltimate\Business\Coupon\Service\CouponPresenter;
use NsUltimate\Business\Coupon\Service\UserCouponService;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

final class CouponController extends RestController
{
    public function __construct(
        private readonly UserCouponService $service,
        private readonly CouponPresenter $presenter,
    ) {
    }

    #[Route('/app/coupons', name: 'app-coupons-list', methods: ['GET'])]
    #[IsGranted('ROLE_USER')]
    public function listAction(): Response
    {
        $user = $this->getUser();
        if (!$user instanceof User || $user->getId() === null) {
            return $this->warning(ApiViewMessages::ACCESS_DENIED, 401, '', 401);
        }
        $now = new \DateTimeImmutable();
        $rows = array_map(
            fn($userCoupon): array => $this->presenter->customerUserCoupon($userCoupon, $now),
            $this->service->forUser($user->getId()),
        );
        $response = $this->success($rows);
        $response->setPrivate();
        $response->headers->addCacheControlDirective('no-store');
        return $response;
    }
}
