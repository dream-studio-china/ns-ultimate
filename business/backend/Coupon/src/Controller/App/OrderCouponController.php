<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Controller\App;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Service\OrderCouponRepricingService;
use NsUltimate\Business\Store\Service\OrderPaymentProjection;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/app/orders/{orderUuid}/coupon', name: 'app-order-coupon-', requirements: ['orderUuid' => '[0-9a-fA-F-]{36}'])]
#[IsGranted('ROLE_USER')]
final class OrderCouponController extends RestController
{
    public function __construct(
        private readonly OrderCouponRepricingService $service,
        private readonly OrderPaymentProjection $projection,
    ) {}

    #[Route('', name: 'apply', methods: ['POST'])]
    public function applyAction(string $orderUuid, Request $request): Response
    {
        $user = $this->getUser();
        if (!$user instanceof User) {
            return $this->warning('ACCESS_DENIED', 401, '', 401);
        }
        try {
            $data = $this->decodeObject($request);
            if (array_diff(array_keys($data), ['userCouponUuid']) !== []) {
                throw new HttpException(400, 'invalid_fields');
            }
            $userCouponUuid = $data['userCouponUuid'] ?? null;
            if (!is_string($userCouponUuid) || !UUID::is_valid($userCouponUuid)) {
                throw new CouponException('coupon_invalid_selection');
            }
            $this->service->apply($orderUuid, $user, $userCouponUuid);
            return $this->success($this->projection->projectUuid($orderUuid), 'Coupon applied');
        } catch (CouponException $error) {
            return $this->warning($error->getMessage(), 400, '', 400);
        } catch (HttpException $error) {
            return $this->warning($error->getMessage(), $error->getStatusCode(), '', $error->getStatusCode());
        }
    }

    #[Route('', name: 'clear', methods: ['DELETE'])]
    public function clearAction(string $orderUuid, Request $request): Response
    {
        $user = $this->getUser();
        if (!$user instanceof User) {
            return $this->warning('ACCESS_DENIED', 401, '', 401);
        }
        try {
            $raw = trim($request->getContent());
            if ($raw !== '') {
                $data = $this->decodeObject($request);
                if ($data !== []) {
                    throw new HttpException(400, 'invalid_fields');
                }
            }
            $this->service->clear($orderUuid, $user);
            return $this->success($this->projection->projectUuid($orderUuid), 'Coupon cleared');
        } catch (CouponException $error) {
            return $this->warning($error->getMessage(), 400, '', 400);
        } catch (HttpException $error) {
            return $this->warning($error->getMessage(), $error->getStatusCode(), '', $error->getStatusCode());
        }
    }

    /** @return array<string, mixed> */
    private function decodeObject(Request $request): array
    {
        if (strlen($request->getContent()) > 8192) {
            throw new HttpException(400, 'invalid_json');
        }
        try {
            $data = json_decode($request->getContent(), true, 32, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new HttpException(400, 'invalid_json');
        }
        if (!is_array($data)) {
            throw new HttpException(400, 'invalid_json');
        }
        if ($data !== [] && array_is_list($data)) {
            throw new HttpException(400, 'invalid_json');
        }

        return $data;
    }
}
