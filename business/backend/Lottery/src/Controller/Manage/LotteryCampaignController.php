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
use NsUltimate\Business\Lottery\Entity\LotteryAward;
use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrizeDailyStat;
use NsUltimate\Business\Lottery\Entity\LotteryDraw;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Service\LotteryCampaignService;
use NsUltimate\Business\Lottery\Service\LotteryFinder;
use NsUltimate\Business\Lottery\Service\LotteryPresenter;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/lottery-campaigns', name: 'manage-lottery-campaigns-')]
#[IsGranted('ROLE_ADMIN')]
final class LotteryCampaignController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin, CreateApiViewMixin, UpdateApiViewMixin, DeleteApiViewMixin;

    public function __construct(
        protected readonly LotteryCampaignService $service,
        private readonly LotteryPresenter $presenter,
        private readonly EntityManagerInterface $em,
        private readonly LotteryFinder $finder,
    ) {
    }

    protected function listProcessor(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities->leftJoin('entity.store', 'store')->addSelect('store')
                ->orderBy('entity.id', 'DESC');
        }
        return $entities;
    }

    protected function listResponses(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities = $entities->getQuery()->getResult();
        }
        $entryRepository = $this->em->getRepository(LotteryCampaignPrize::class);
        $rows = [];
        foreach ($entities as $entity) {
            if ($entity instanceof LotteryCampaign) {
                $rows[] = $this->presenter->campaign($entity) + [
                    'prizeCount' => $entryRepository->count(['campaign' => $entity]),
                ];
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        if (!$entity instanceof LotteryCampaign) {
            return null;
        }
        $prizes = $this->em->getRepository(LotteryCampaignPrize::class)->findBy(
            ['campaign' => $entity],
            ['sortOrder' => 'ASC', 'id' => 'ASC'],
        );
        return $this->presenter->campaign($entity) + [
            'prizes' => array_map(fn($entry): array => $this->presenter->campaignPrize($entry), $prizes),
        ];
    }

    protected function afterCreated(object|false $entity): mixed
    {
        return $entity instanceof LotteryCampaign ? $this->presenter->campaign($entity) : $entity;
    }

    protected function afterUpdated(object|false $entity): mixed
    {
        return $entity instanceof LotteryCampaign ? $this->presenter->campaign($entity) : $entity;
    }

    protected function processDeletion(object $entity): ?Response
    {
        if ($entity instanceof LotteryCampaign && ($warning = $this->service->deletionWarning($entity)) !== null) {
            return $this->warning($warning, 409, '', 409);
        }
        return null;
    }

    #[Route('/{id}/summary', name: 'summary', requirements: ['id' => '\\d+|[0-9a-fA-F-]{36}'], methods: ['GET'])]
    public function summaryAction(int|string $id): Response
    {
        try {
            $campaign = $this->finder->campaign($id);
        } catch (LotteryException $error) {
            return $this->warning($error->reason, $error->status, '', $error->status);
        }
        $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        $businessDate = $now->setTimezone(new \DateTimeZone($campaign->getTimezone()))->format('Y-m-d');
        $drawRepository = $this->em->getRepository(LotteryDraw::class);
        $awardRepository = $this->em->getRepository(LotteryAward::class);
        $draws = $drawRepository->count(['campaign' => $campaign]);
        $prizeDraws = $drawRepository->count(['campaign' => $campaign, 'result' => LotteryDraw::RESULT_PRIZE]);
        $awards = $awardRepository->count(['campaign' => $campaign]);
        $redeemed = (int) $awardRepository->createQueryBuilder('award')
            ->select('COUNT(award.id)')
            ->where('award.campaign = :campaign')
            ->andWhere('award.hasPhysical = true')
            ->andWhere('award.redeemedAt IS NOT NULL')
            ->setParameter('campaign', $campaign)
            ->getQuery()->getSingleScalarResult();
        $pending = (int) $awardRepository->createQueryBuilder('award')
            ->select('COUNT(award.id)')
            ->where('award.campaign = :campaign')
            ->andWhere('award.hasPhysical = true')
            ->andWhere('award.redeemedAt IS NULL')
            ->andWhere('(award.expiresAt IS NULL OR award.expiresAt >= :now)')
            ->setParameter('campaign', $campaign)
            ->setParameter('now', $now)
            ->getQuery()->getSingleScalarResult();
        $expired = (int) $awardRepository->createQueryBuilder('award')
            ->select('COUNT(award.id)')
            ->where('award.campaign = :campaign')
            ->andWhere('award.hasPhysical = true')
            ->andWhere('award.redeemedAt IS NULL')
            ->andWhere('award.expiresAt IS NOT NULL')
            ->andWhere('award.expiresAt < :now')
            ->setParameter('campaign', $campaign)
            ->setParameter('now', $now)
            ->getQuery()->getSingleScalarResult();
        $physicalTotal = (int) $awardRepository->createQueryBuilder('award')
            ->select('COUNT(award.id)')
            ->where('award.campaign = :campaign')
            ->andWhere('award.hasPhysical = true')
            ->setParameter('campaign', $campaign)
            ->getQuery()->getSingleScalarResult();
        $entries = $this->em->getRepository(LotteryCampaignPrize::class)->findBy(
            ['campaign' => $campaign],
            ['sortOrder' => 'ASC', 'id' => 'ASC'],
        );
        $perPrize = [];
        foreach ($entries as $entry) {
            $stat = $this->em->getRepository(LotteryCampaignPrizeDailyStat::class)->findOneBy([
                'campaignPrize' => $entry,
                'businessDate' => $businessDate,
            ]);
            $perPrize[] = [
                'id' => $entry->getId(),
                'uuid' => $entry->getUuid(),
                'prizeName' => $entry->getPrize()->getName(),
                'displayName' => $entry->getDisplayName(),
                'weight' => $entry->getWeight(),
                'enabled' => $entry->isEnabled(),
                'awardedCount' => $entry->getAwardedCount(),
                'totalLimit' => $entry->getTotalLimit(),
                'remaining' => $entry->getTotalLimit() === null ? null : max(0, $entry->getTotalLimit() - $entry->getAwardedCount()),
                'dailyLimit' => $entry->getDailyLimit(),
                'dailyAwardedCount' => $stat instanceof LotteryCampaignPrizeDailyStat ? $stat->getAwardedCount() : 0,
                'perUserTotalLimit' => $entry->getPerUserTotalLimit(),
                'perUserDailyLimit' => $entry->getPerUserDailyLimit(),
            ];
        }
        return $this->success([
            'campaignUuid' => $campaign->getUuid(),
            'businessDate' => $businessDate,
            'draws' => $draws,
            'prizeDraws' => $prizeDraws,
            'noPrizeDraws' => $draws - $prizeDraws,
            'awards' => $awards,
            'redeemed' => $redeemed,
            'pendingRedemption' => $pending,
            'expired' => $expired,
            'onlineOnly' => max(0, $awards - $physicalTotal),
            'perPrize' => $perPrize,
        ]);
    }
}
