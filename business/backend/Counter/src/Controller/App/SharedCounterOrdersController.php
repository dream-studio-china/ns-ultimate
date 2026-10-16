<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Controller\App;

use App\Core\Controller\RestController;
use App\Identity\Entity\User;
use App\Store\Repository\StoreRepository;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderItem;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Counter\Entity\Counter;
use NsUltimate\Business\Counter\Entity\OrderCounter;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

/** Provides table-scoped visibility of active orders, including orders placed by other diners. */
#[Route('/app/counters/{counterUuid}/orders', name: 'app-counter-shared-orders-', requirements: ['counterUuid' => '[0-9a-fA-F-]{36}'])]
#[IsGranted('ROLE_USER')]
final class SharedCounterOrdersController extends RestController
{
    public function __construct(
        private readonly EntityManagerInterface $entityManager,
        private readonly StoreRepository $storeRepository,
    ) {
    }

    #[Route('', name: 'list', methods: ['GET'])]
    public function listAction(string $counterUuid): Response
    {
        $counter = $this->entityManager->getRepository(Counter::class)->findOneBy(['uuid' => $counterUuid]);
        if (!$counter instanceof Counter || !$counter->isEnabled()) {
            return $this->warning('Counter not found.', 404, '', 404);
        }

        $store = $this->storeRepository->findOneByUuid($counter->getStoreUuid());
        if ($store === null || !$store->isActive()) {
            return $this->warning('Store not found.', 404, '', 404);
        }

        $currentUser = $this->getUser();
        if (!$currentUser instanceof User) {
            return $this->warning('Authentication required.', 401, '', 401);
        }

        $bindings = $this->entityManager->getRepository(OrderCounter::class)->findBy(
            ['counter' => $counter],
            ['createdAt' => 'DESC'],
            100,
        );
        $orders = [];
        foreach ($bindings as $binding) {
            if (!$binding instanceof OrderCounter) {
                continue;
            }
            $order = $this->entityManager->getRepository(Order::class)->findOneBy([
                'uuid' => $binding->getTradeOrderUuid(),
            ]);
            if (!$order instanceof Order || !in_array($order->getStatus(), [
                Order::STATUS_DRAFT,
                Order::STATUS_PENDING,
                Order::STATUS_CONFIRMED,
            ], true)) {
                continue;
            }

            $items = array_map(static fn (OrderItem $item): array => [
                'specificationUuid' => $item->getSpecificationUuid(),
                'specificationTitle' => $item->getSpecificationTitle(),
                'quantity' => $item->getQuantity(),
                'unitPrice' => $item->getUnitPrice(),
                'price' => $item->getPrice(),
                'specSnapshot' => $item->getSpecSnapshot(),
                'productSnapshot' => $item->getProductSnapshot(),
            ], $order->getItems()->toArray());

            $orders[] = [
                'id' => $order->getId(),
                'uuid' => $order->getUuid(),
                'status' => $order->getStatus(),
                'totalAmount' => $order->getTotalAmount(),
                'currency' => $order->getCurrency(),
                'createdAt' => $order->getCreatedAt(),
                'isMine' => $order->getUser()?->getId() === $currentUser->getId(),
                'guests' => (int) (($order->getMetadata()['guests'] ?? 0)),
                'items' => $items,
            ];
        }

        return $this->success($orders);
    }
}
