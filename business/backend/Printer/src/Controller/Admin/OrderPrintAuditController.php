<?php

declare(strict_types=1);

namespace NsUltimate\Business\Printer\Controller\Admin;

use NsUltimate\Business\Printer\Service\AdminOrderPrintAudit;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/printer/order-audit', name: 'manage-printer-order-audit-')]
#[IsGranted('ROLE_ADMIN')]
final class OrderPrintAuditController
{
    public function __construct(private readonly AdminOrderPrintAudit $audit) {}

    #[Route('', name: 'list', methods: ['GET'])]
    public function overview(Request $request): JsonResponse
    {
        return $this->response(fn () => $this->audit->overview($request->query));
    }

    #[Route('/stores', name: 'stores', methods: ['GET'])]
    public function stores(Request $request): JsonResponse
    {
        return $this->response(fn () => $this->audit->stores($request->query));
    }

    #[Route('/{uuid}', name: 'detail', requirements: ['uuid' => '[0-9a-fA-F-]{36}'], methods: ['GET'])]
    public function detail(string $uuid, Request $request): JsonResponse
    {
        return $this->response(fn () => $this->audit->detail($uuid, $request->query));
    }

    /** @param callable(): array<string, mixed> $read */
    private function response(callable $read): JsonResponse
    {
        try {
            return new JsonResponse($read());
        } catch (\InvalidArgumentException $exception) {
            if (!in_array($exception->getMessage(), ['invalid_filters', 'invalid_range', 'range_too_broad'], true)) {
                throw $exception;
            }
            return new JsonResponse(['error' => $exception->getMessage()], 422);
        }
    }
}
