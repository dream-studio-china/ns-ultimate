<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Controller\Manage;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Core\View\ApiView;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Lottery\Entity\LotteryRedemption;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Service\LotteryFinder;
use NsUltimate\Business\Lottery\Service\LotteryPresenter;
use NsUltimate\Business\Lottery\Service\LotteryRedemptionRecordService;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/lottery-redemptions', name: 'manage-lottery-redemptions-')]
#[IsGranted('ROLE_ADMIN')]
final class LotteryRedemptionController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin;

    public function __construct(
        protected readonly LotteryRedemptionRecordService $service,
        private readonly LotteryPresenter $presenter,
        private readonly LotteryFinder $finder,
    ) {
    }

    protected function listProcessor(mixed $entities): mixed
    {
        if (!$entities instanceof QueryBuilder) {
            return $entities;
        }
        $request = $this->getRequestStack()->getCurrentRequest();
        if ($request === null) {
            return [];
        }
        $campaign = $request->query->get('campaign');
        $storeUuid = $request->query->get('storeUuid');
        if ($campaign !== null && $campaign !== '') {
            try {
                $campaignEntity = $this->finder->campaign((string) $campaign);
            } catch (LotteryException) {
                return [];
            }
            $entities->join('entity.award', 'redemptionAward')
                ->andWhere('redemptionAward.campaign = :campaign')
                ->setParameter('campaign', $campaignEntity);
        }
        if ($storeUuid !== null && $storeUuid !== '') {
            if (!is_string($storeUuid) || !UUID::is_valid(strtolower($storeUuid))) {
                return [];
            }
            $entities->join('entity.store', 'redemptionStore')
                ->andWhere('redemptionStore.uuid = :storeUuid')
                ->setParameter('storeUuid', strtolower($storeUuid));
        }
        return $entities->orderBy('entity.id', 'DESC')->getQuery()->getResult();
    }

    protected function listResponses(mixed $entities): mixed
    {
        $rows = [];
        foreach (is_iterable($entities) ? $entities : [] as $redemption) {
            if ($redemption instanceof LotteryRedemption) {
                $rows[] = $this->presenter->redemptionAdmin($redemption);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof LotteryRedemption ? $this->presenter->redemptionAdmin($entity) : null;
    }
}
