<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Controller\Store;

use App\Core\Controller\RestController;
use App\Store\Entity\Store;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Counter\Service\StoreTradeOrders;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Http\Attribute\IsGranted;

/** Store-scoped historical Trade order reads, independent of active counter sessions. */
#[Route('/store/{scopeId}/trade-orders', name: 'store-trade-orders-', requirements: ['scopeId' => '[0-9a-fA-F-]{36}'])]
#[IsGranted('ROLE_USER')]
final class TradeOrdersController extends RestController
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly StoreTradeOrders $orders,
        private readonly LoggerInterface $logger,
    ) {}

    private function store(string $scopeId): Store
    {
        $store = $this->em->getRepository(Store::class)->findOneBy(['uuid' => strtolower($scopeId)]);
        if (!$store instanceof Store) throw new AccessDeniedException();
        $this->denyAccessUnlessGranted('store:counter_order:read', $store);

        return $store;
    }

    /** @param callable(): array<string, mixed> $action */
    private function respond(callable $action): JsonResponse
    {
        $headers = ['Cache-Control' => 'no-store, private', 'Vary' => 'Authorization'];
        try {
            return new JsonResponse(['code' => 0, 'data' => $action()], 200, $headers);
        } catch (AccessDeniedException $error) {
            throw $error;
        } catch (HttpException $error) {
            return new JsonResponse(['code' => $error->getStatusCode(), 'message' => $error->getMessage()], $error->getStatusCode(), $headers);
        } catch (\InvalidArgumentException) {
            return new JsonResponse(['code' => 422, 'message' => 'invalid_query'], 422, $headers);
        } catch (\Throwable $error) {
            $this->logger->error('Store trade order request failed.', ['exception' => $error]);
            return new JsonResponse(['code' => 500, 'message' => 'trade_order_request_failed'], 500, $headers);
        }
    }

    #[Route('', name: 'list', methods: ['GET'])]
    public function list(Request $request, string $scopeId): JsonResponse
    {
        $store = $this->store($scopeId);

        return $this->respond(fn(): array => $this->orders->list($store, $request->query));
    }

    #[Route('/{tradeOrderUuid}', name: 'detail', methods: ['GET'], requirements: ['tradeOrderUuid' => '[0-9a-fA-F-]{36}'])]
    public function detail(string $scopeId, string $tradeOrderUuid): JsonResponse
    {
        $store = $this->store($scopeId);

        return $this->respond(fn(): array => $this->orders->detail($store, $tradeOrderUuid));
    }
}
