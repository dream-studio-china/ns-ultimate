<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Controller\Bootstrap;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Store\Repository\StoreRepository;
use NsUltimate\Business\Counter\Entity\Counter;
use NsUltimate\Business\Counter\Service\CounterService;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;

/** Public, minimal counter lookup used to resolve the Store before WeChat OAuth. */
#[Route('/public/counters', name: 'public-counters-')]
final class CounterBootstrapController extends RestController
{
    public function __construct(
        private readonly CounterService $counterService,
        private readonly StoreRepository $storeRepository,
    ) {
    }

    #[Route('/{id}', name: 'bootstrap', requirements: ['id' => '\\d+|[0-9a-fA-F-]{36}'], methods: ['GET'])]
    public function bootstrapAction(int|string $id): Response
    {
        $criteria = UUID::is_valid((string) $id) ? ['uuid' => (string) $id] : ['id' => (int) $id];
        $counter = $this->counterService->get($criteria, false);
        if (!$counter instanceof Counter || !$counter->isEnabled()) {
            return $this->warning('Counter not found.', 404, '', 404);
        }

        $store = $this->storeRepository->findOneByUuid($counter->getStoreUuid());
        if ($store === null || !$store->isActive()) {
            return $this->warning('Store not found.', 404, '', 404);
        }

        return $this->success([
            'counter' => [
                'id' => $counter->getId(),
                'uuid' => $counter->getUuid(),
                'code' => $counter->getCode(),
                'name' => $counter->getName(),
                'sort' => $counter->getSort(),
            ],
            'store' => [
                'uuid' => $store->getUuid(),
                'code' => $store->getCode(),
                'name' => $store->getName(),
                'currency' => $store->getCurrency(),
            ],
        ]);
    }
}
