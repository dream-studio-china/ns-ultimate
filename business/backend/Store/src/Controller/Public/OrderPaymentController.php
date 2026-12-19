<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\Controller\Public;

use NsUltimate\Business\Store\Service\OrderPaymentProjection;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Routing\Attribute\Route;

/** Public read-only payment-page data, never a payment initiation endpoint. */
final class OrderPaymentController
{
    public function __construct(private readonly OrderPaymentProjection $projection) {}

    #[Route('/public/orders/{orderUuid}/payment', name: 'public-order-payment', methods: ['GET'], requirements: ['orderUuid' => '[0-9a-fA-F-]{36}'])]
    public function payment(string $orderUuid): JsonResponse
    {
        try {
            return new JsonResponse(
                ['code' => 0, 'message' => 'SUCCESS', 'data' => $this->projection->projectUuid($orderUuid)],
                headers: ['Cache-Control' => 'no-store, private', 'Vary' => 'Authorization'],
            );
        } catch (HttpException $error) {
            return $this->error($error->getStatusCode(), $error->getMessage());
        }
    }

    private function error(int $status, string $message): JsonResponse
    {
        return new JsonResponse(['code' => $status, 'message' => $message], $status,
            ['Cache-Control' => 'no-store, private', 'Vary' => 'Authorization']);
    }
}
