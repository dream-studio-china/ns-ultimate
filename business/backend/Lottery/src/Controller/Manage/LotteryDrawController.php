<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Controller\Manage;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Core\View\ApiView;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Lottery\Entity\LotteryAward;
use NsUltimate\Business\Lottery\Entity\LotteryDraw;
use NsUltimate\Business\Lottery\Entity\LotteryRedemption;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Service\LotteryDrawRecordService;
use NsUltimate\Business\Lottery\Service\LotteryFinder;
use NsUltimate\Business\Lottery\Service\LotteryPresenter;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/lottery-draws', name: 'manage-lottery-draws-')]
#[IsGranted('ROLE_ADMIN')]
final class LotteryDrawController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin;

    public function __construct(
        protected readonly LotteryDrawRecordService $service,
        private readonly LotteryPresenter $presenter,
        private readonly EntityManagerInterface $em,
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
        if ($campaign !== null && $campaign !== '') {
            try {
                $entities->andWhere('entity.campaign = :campaign')->setParameter('campaign', $this->finder->campaign((string) $campaign));
            } catch (LotteryException) {
                return [];
            }
        }
        $user = $request->query->get('user');
        if ($user !== null && $user !== '') {
            if (!is_string($user) || !UUID::is_valid(strtolower($user))) {
                return [];
            }
            $entities->join('entity.user', 'drawUser')->andWhere('drawUser.uuid = :drawUser')->setParameter('drawUser', strtolower($user));
        }
        $result = $request->query->get('result');
        if ($result !== null && $result !== '') {
            if (!in_array($result, [LotteryDraw::RESULT_PRIZE, LotteryDraw::RESULT_NO_PRIZE], true)) {
                return [];
            }
            $entities->andWhere('entity.result = :result')->setParameter('result', $result);
        }
        $store = $request->query->get('storeUuid');
        if ($store !== null && $store !== '') {
            if (!is_string($store) || !UUID::is_valid(strtolower($store))) {
                return [];
            }
            $entities->andWhere('entity.storeUuid = :store')->setParameter('store', strtolower($store));
        }
        return $entities->orderBy('entity.id', 'DESC')->getQuery()->getResult();
    }

    protected function listResponses(mixed $entities): mixed
    {
        $rows = [];
        foreach (is_iterable($entities) ? $entities : [] as $draw) {
            if ($draw instanceof LotteryDraw) {
                $rows[] = $this->presenter->drawAdmin($draw);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        if (!$entity instanceof LotteryDraw) {
            return null;
        }
        $award = $this->em->getRepository(LotteryAward::class)->findOneBy(['draw' => $entity]);
        $effectiveAward = $award instanceof LotteryAward ? $award : null;
        $redemption = $effectiveAward !== null
            ? $this->em->getRepository(LotteryRedemption::class)->findOneBy(['award' => $effectiveAward])
            : null;
        return $this->presenter->drawAdmin($entity) + [
            'award' => $effectiveAward !== null
                ? $this->presenter->awardAdmin($effectiveAward, $redemption instanceof LotteryRedemption ? $redemption : null)
                : null,
        ];
    }
}
