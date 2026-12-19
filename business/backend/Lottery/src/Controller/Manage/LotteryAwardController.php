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
use NsUltimate\Business\Lottery\Entity\LotteryRedemption;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Service\LotteryAwardRecordService;
use NsUltimate\Business\Lottery\Service\LotteryFinder;
use NsUltimate\Business\Lottery\Service\LotteryPresenter;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/lottery-awards', name: 'manage-lottery-awards-')]
#[IsGranted('ROLE_ADMIN')]
final class LotteryAwardController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin;

    public function __construct(
        protected readonly LotteryAwardRecordService $service,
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
            $entities->join('entity.user', 'awardUser')->andWhere('awardUser.uuid = :awardUser')->setParameter('awardUser', strtolower($user));
        }
        $status = $request->query->get('status');
        if ($status !== null && $status !== '') {
            $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
            if ($status === 'completed') {
                $entities->andWhere('entity.hasPhysical = false');
            } elseif ($status === 'redeemed') {
                $entities->andWhere('entity.hasPhysical = true')->andWhere('entity.redeemedAt IS NOT NULL');
            } elseif ($status === 'pending_redemption') {
                $entities->andWhere('entity.hasPhysical = true')->andWhere('entity.redeemedAt IS NULL')
                    ->andWhere('(entity.expiresAt IS NULL OR entity.expiresAt >= :statusNow)')->setParameter('statusNow', $now);
            } elseif ($status === 'expired') {
                $entities->andWhere('entity.hasPhysical = true')->andWhere('entity.redeemedAt IS NULL')
                    ->andWhere('entity.expiresAt IS NOT NULL')->andWhere('entity.expiresAt < :statusNow')->setParameter('statusNow', $now);
            } else {
                return [];
            }
        }
        return $entities->orderBy('entity.id', 'DESC')->getQuery()->getResult();
    }

    protected function listResponses(mixed $entities): mixed
    {
        $redemptionRepository = $this->em->getRepository(LotteryRedemption::class);
        $rows = [];
        foreach (is_iterable($entities) ? $entities : [] as $award) {
            if ($award instanceof LotteryAward) {
                $redemption = $redemptionRepository->findOneBy(['award' => $award]);
                $rows[] = $this->presenter->awardAdmin($award, $redemption instanceof LotteryRedemption ? $redemption : null);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        if (!$entity instanceof LotteryAward) {
            return null;
        }
        $redemption = $this->em->getRepository(LotteryRedemption::class)->findOneBy(['award' => $entity]);
        return $this->presenter->awardAdmin($entity, $redemption instanceof LotteryRedemption ? $redemption : null);
    }
}
