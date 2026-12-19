<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Controller\Manage;

use App\Core\Controller\RestController;
use App\Core\View\ApiView;
use App\Core\View\CreateApiViewMixin;
use App\Core\View\DeleteApiViewMixin;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use App\Core\View\UpdateApiViewMixin;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Entity\LotteryPrize;
use NsUltimate\Business\Lottery\Service\LotteryPresenter;
use NsUltimate\Business\Lottery\Service\LotteryPrizeService;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/lottery-prizes', name: 'manage-lottery-prizes-')]
#[IsGranted('ROLE_ADMIN')]
final class LotteryPrizeController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin, CreateApiViewMixin, UpdateApiViewMixin, DeleteApiViewMixin;

    public function __construct(
        protected readonly LotteryPrizeService $service,
        private readonly LotteryPresenter $presenter,
        private readonly EntityManagerInterface $em,
    ) {
    }

    /** @param array<string, mixed> $content
     * @return array<string, mixed> */
    protected function processCreateContent(array $content, object $entity): array
    {
        return $this->normalizeRewardItems($content);
    }

    /** @param array<string, mixed> $content
     * @return array<string, mixed> */
    protected function processUpdateContent(array $content, ?object $entity = null): array
    {
        return $this->normalizeRewardItems($content);
    }

    /** @param array<string, mixed> $content
     * @return array<string, mixed> */
    private function normalizeRewardItems(array $content): array
    {
        if (array_key_exists('rewardItems', $content)) {
            if (!array_key_exists('items', $content)) {
                $content['items'] = $content['rewardItems'];
            }
            unset($content['rewardItems']);
        }
        return $content;
    }

    protected function listProcessor(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities->orderBy('entity.id', 'DESC');
        }
        return $entities;
    }

    protected function listResponses(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities = $entities->getQuery()->getResult();
        }
        $entries = $this->em->getRepository(LotteryCampaignPrize::class);
        $rows = [];
        foreach ($entities as $prize) {
            if ($prize instanceof LotteryPrize) {
                $rows[] = $this->presenter->prize($prize) + [
                    'usageCount' => $entries->count(['prize' => $prize]),
                ];
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof LotteryPrize ? $this->presenter->prize($entity) : null;
    }

    protected function afterCreated(object|false $entity): mixed
    {
        return $entity instanceof LotteryPrize ? $this->presenter->prize($entity) : $entity;
    }

    protected function afterUpdated(object|false $entity): mixed
    {
        return $entity instanceof LotteryPrize ? $this->presenter->prize($entity) : $entity;
    }

    protected function processDeletion(object $entity): ?Response
    {
        if ($entity instanceof LotteryPrize && ($warning = $this->service->deletionWarning($entity)) !== null) {
            return $this->warning($warning, 409, '', 409);
        }
        return null;
    }
}
