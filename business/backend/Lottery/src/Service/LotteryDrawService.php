<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use App\Identity\Entity\User;
use App\Store\Entity\Store;
use Doctrine\DBAL\LockMode;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query;
use NsUltimate\Business\Lottery\Entity\LotteryAward;
use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrizeDailyStat;
use NsUltimate\Business\Lottery\Entity\LotteryDraw;
use NsUltimate\Business\Lottery\Entity\LotteryParticipant;
use NsUltimate\Business\Lottery\Entity\LotteryRewardGrant;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Type\LotteryRewardRegistry;

final class LotteryDrawService
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly LotteryFinder $finder,
        private readonly LotteryRewardRegistry $rewards,
        private readonly LotteryPresenter $presenter,
        private readonly LotteryRandomizerInterface $randomizer,
    ) {}

    /**
     * Non-mutating campaign availability for customer listings/detail.
     *
     * @return array<string, mixed>
     */
    public function campaignState(User $user, LotteryCampaign $campaign, ?string $requestedStoreUuid, ?\DateTimeImmutable $now = null): array
    {
        $requested = LotteryValidator::nullableUuid($requestedStoreUuid, 'storeUuid');
        $store = $this->resolveStoreContext($campaign, $requested);
        $now ??= new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        $businessDate = $this->businessDate($campaign, $now);
        $participant = $this->em->getRepository(LotteryParticipant::class)->findOneBy([
            'campaign' => $campaign,
            'user' => $user,
        ]);
        $drawCount = $participant instanceof LotteryParticipant ? $participant->getDrawCount() : 0;
        $dailyDrawCount = $this->dailyDrawCount($campaign, $user, $businessDate);
        $phase = 'active';
        $reason = null;
        if ($campaign->getStartAt() !== null && $now < $campaign->getStartAt()) {
            $phase = 'upcoming';
        } elseif ($campaign->getEndAt() !== null && $now > $campaign->getEndAt()) {
            $phase = 'ended';
        }
        if (!$campaign->isEnabled()) {
            $reason = 'lottery_campaign_disabled';
        } elseif ($phase === 'upcoming') {
            $reason = 'lottery_campaign_not_started';
        } elseif ($phase === 'ended') {
            $reason = 'lottery_campaign_ended';
        } elseif ($campaign->getPerUserTotalLimit() !== null && $drawCount >= $campaign->getPerUserTotalLimit()) {
            $reason = 'lottery_draw_limit_reached';
        } elseif ($campaign->getPerUserDailyLimit() !== null && $dailyDrawCount >= $campaign->getPerUserDailyLimit()) {
            $reason = 'lottery_draw_daily_limit_reached';
        } elseif ($this->eligibleEntries($campaign, $user, $now, $businessDate) === []) {
            $reason = 'lottery_no_prizes_available';
        }
        return [
            'canDraw' => $reason === null,
            'reason' => $reason,
            'phase' => $phase,
            'storeUuid' => $store?->getUuid(),
            'drawCount' => $drawCount,
            'dailyDrawCount' => $dailyDrawCount,
            'remainingTotal' => $campaign->getPerUserTotalLimit() === null ? null : max(0, $campaign->getPerUserTotalLimit() - $drawCount),
            'remainingDaily' => $campaign->getPerUserDailyLimit() === null ? null : max(0, $campaign->getPerUserDailyLimit() - $dailyDrawCount),
            'businessDate' => $businessDate,
        ];
    }

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function draw(User $user, string $campaignUuid, array $input, ?\DateTimeImmutable $now = null): array
    {
        LotteryValidator::allowKeys($input, ['commandUuid', 'storeUuid']);
        if (!array_key_exists('commandUuid', $input)) {
            throw new LotteryException('invalid_fields', 400, 'commandUuid is required.');
        }
        $commandUuid = LotteryValidator::uuid($input['commandUuid'], 'commandUuid');
        $requestedStoreUuid = LotteryValidator::nullableUuid($input['storeUuid'] ?? null, 'storeUuid');
        $campaignUuid = LotteryValidator::uuid($campaignUuid, 'campaign');
        $now ??= new \DateTimeImmutable('now', new \DateTimeZone('UTC'));

        return $this->inTransaction(function () use ($user, $campaignUuid, $commandUuid, $requestedStoreUuid, $now): array {
            $campaign = $this->lockedCampaign($campaignUuid);
            $existing = $this->em->getRepository(LotteryDraw::class)->findOneBy([
                'campaign' => $campaign,
                'user' => $user,
                'commandUuid' => $commandUuid,
            ]);
            if ($existing instanceof LotteryDraw) {
                if ($this->normalizeStoreUuid($existing->getStoreUuid()) !== $requestedStoreUuid) {
                    throw new LotteryException('lottery_idempotency_conflict', 409, 'The command UUID was already used with a different request.');
                }
                $award = $this->em->getRepository(LotteryAward::class)->findOneBy(['draw' => $existing]);
                return $this->presentDrawResult($existing, $award instanceof LotteryAward ? $award : null, $now);
            }

            $store = $this->resolveStoreContext($campaign, $requestedStoreUuid);
            if (!$campaign->isEnabled()) {
                throw new LotteryException('lottery_campaign_disabled', 400);
            }
            if ($campaign->getStartAt() !== null && $now < $campaign->getStartAt()) {
                throw new LotteryException('lottery_campaign_not_started', 400);
            }
            if ($campaign->getEndAt() !== null && $now > $campaign->getEndAt()) {
                throw new LotteryException('lottery_campaign_ended', 400);
            }
            $businessDate = $this->businessDate($campaign, $now);

            $participant = $this->lockedParticipant($campaign, $user);
            $drawCount = $participant instanceof LotteryParticipant ? $participant->getDrawCount() : 0;
            if ($campaign->getPerUserTotalLimit() !== null && $drawCount >= $campaign->getPerUserTotalLimit()) {
                throw new LotteryException('lottery_draw_limit_reached', 400);
            }
            $dailyDrawCount = $this->dailyDrawCount($campaign, $user, $businessDate);
            if ($campaign->getPerUserDailyLimit() !== null && $dailyDrawCount >= $campaign->getPerUserDailyLimit()) {
                throw new LotteryException('lottery_draw_daily_limit_reached', 400);
            }
            if (!$participant instanceof LotteryParticipant) {
                $participant = new LotteryParticipant($campaign, $user);
                $this->em->persist($participant);
            }

            $mode = $campaign->getProbabilityMode();
            $entries = $this->campaignPrizes($campaign, true);
            $eligible = [];
            $byId = [];
            $eligibleCount = 0;
            foreach ($entries as $entry) {
                $available = $this->entryAvailability($user, $entry, $now, $businessDate) === null;
                $key = $available ? (int) $entry->getId() : null;
                if ($key !== null) {
                    $eligibleCount++;
                    $byId[$key] = $entry;
                }
                if ($mode === LotteryCampaign::MODE_FIXED) {
                    $eligible[] = ['key' => $key, 'weight' => $entry->getWeight()];
                } elseif ($key !== null) {
                    $eligible[] = ['key' => $key, 'weight' => $entry->getWeight()];
                }
            }
            if ($eligibleCount === 0) {
                throw new LotteryException('lottery_no_prizes_available', 409, 'No prizes are currently available.');
            }

            if ($mode === LotteryCampaign::MODE_FIXED) {
                $totalWeight = LotterySelection::FIXED_DENOMINATOR;
                $roll = $this->randomizer->between(1, $totalWeight);
            } else {
                $totalWeight = LotterySelection::weightedTotal($eligible, $campaign->getNoPrizeWeight());
                if ($totalWeight < 1) {
                    throw new LotteryException('lottery_no_prizes_available', 409, 'No prizes are currently available.');
                }
                $roll = $this->randomizer->between(1, $totalWeight);
            }
            $selectedKey = LotterySelection::select($mode, $eligible, $campaign->getNoPrizeWeight(), $roll);
            $selected = $selectedKey !== null ? ($byId[$selectedKey] ?? null) : null;
            if ($selectedKey !== null && !$selected instanceof LotteryCampaignPrize) {
                throw new \LogicException('Selected campaign prize is missing.');
            }

            $draw = new LotteryDraw($campaign, $user, $commandUuid, $businessDate, $now);
            $draw->setStoreUuid($store?->getUuid());
            $draw->setProbabilityMode($mode);
            $draw->setRoll($roll);
            $draw->setTotalWeight($totalWeight);
            $draw->setSelectedWeight($selected?->getWeight() ?? 0);
            $this->em->persist($draw);

            if (!$selected instanceof LotteryCampaignPrize) {
                $draw->setResult(LotteryDraw::RESULT_NO_PRIZE);
                $participant->recordDraw(false);
                $this->em->flush();
                return $this->presentDrawResult($draw, null, $now);
            }

            $draw->setResult(LotteryDraw::RESULT_PRIZE);
            $draw->setCampaignPrize($selected);
            $award = new LotteryAward($draw, $user, $campaign, $selected, $businessDate, $now);
            $award->setRedemptionScope($selected->getRedemptionScope());
            $award->setSelectedStoreUuids($selected->getSelectedStoreUuids());
            $award->setIssuerStoreUuid($campaign->getStore()?->getUuid());
            $items = array_values($selected->getPrize()->getItems()->toArray());
            $hasPhysical = false;
            foreach ($items as $item) {
                if (!$this->rewards->isOnline($item->getType())) {
                    $hasPhysical = true;
                }
            }
            $award->setHasPhysical($hasPhysical);
            if ($hasPhysical) {
                $expiresAt = null;
                if ($selected->getRedeemValidDays() !== null) {
                    $expiresAt = $now->modify('+'.$selected->getRedeemValidDays().' days');
                }
                if ($selected->getRedeemValidUntil() !== null) {
                    $expiresAt = $expiresAt === null ? $selected->getRedeemValidUntil() : min($expiresAt, $selected->getRedeemValidUntil());
                }
                $award->setExpiresAt($expiresAt);
                $award->setRedemptionCode($this->newRedemptionCode());
            }
            $this->em->persist($award);

            $snapshotItems = [];
            foreach ($items as $position => $item) {
                $type = $item->getType();
                $config = $item->getConfig();
                $online = $this->rewards->isOnline($type);
                $description = $this->rewards->display($type, $config);
                $quantity = $this->rewards->describe($type, $config)['quantity'];
                $grant = new LotteryRewardGrant($position, $type, $config, mb_substr($description, 0, 255), $quantity, $online, $now);
                $award->addGrant($grant);
                $snapshotItems[] = [
                    'type' => $type,
                    'config' => $config,
                    'description' => $description,
                    'quantity' => $quantity,
                    'online' => $online,
                ];
                if ($online) {
                    $reference = $this->rewards->grant($type, $config, $user, $award->getUuid(), $now);
                    $grant->setReference($reference);
                }
            }
            $award->setSnapshot([
                'prizeUuid' => $selected->getPrize()->getUuid(),
                'prizeName' => $award->getPrizeName(),
                'description' => $award->getPrizeDescription(),
                'items' => $snapshotItems,
                'redemptionScope' => $award->getRedemptionScope(),
                'selectedStoreUuids' => $award->getSelectedStoreUuids(),
                'issuerStoreUuid' => $award->getIssuerStoreUuid(),
                'redeemValidDays' => $selected->getRedeemValidDays(),
                'redeemValidUntil' => $this->presenter->date($selected->getRedeemValidUntil()),
            ]);

            $selected->incrementAwardedCount();
            $stat = $this->em->getRepository(LotteryCampaignPrizeDailyStat::class)->findOneBy([
                'campaignPrize' => $selected,
                'businessDate' => $businessDate,
            ]);
            if (!$stat instanceof LotteryCampaignPrizeDailyStat) {
                $stat = new LotteryCampaignPrizeDailyStat($selected, $businessDate);
                $this->em->persist($stat);
            }
            $stat->incrementAwardedCount();
            $participant->recordDraw(true);
            $this->em->flush();
            return $this->presentDrawResult($draw, $award, $now);
        });
    }

    /** @return array<string, mixed> */
    private function presentDrawResult(LotteryDraw $draw, ?LotteryAward $award, \DateTimeImmutable $now): array
    {
        return [
            'drawUuid' => $draw->getUuid(),
            'campaignUuid' => $draw->getCampaign()->getUuid(),
            'result' => $draw->getResult(),
            'drawnAt' => $this->presenter->date($draw->getDrawnAt()),
            'storeUuid' => $draw->getStoreUuid(),
            'award' => $award instanceof LotteryAward ? $this->presenter->awardCustomer($award, $now) : null,
        ];
    }

    private function resolveStoreContext(LotteryCampaign $campaign, ?string $requestedStoreUuid): ?Store
    {
        $campaignStore = $campaign->getStore();
        if ($campaignStore instanceof Store) {
            if ($requestedStoreUuid === null) {
                throw new LotteryException('lottery_store_required', 400, 'A store context is required for this campaign.');
            }
            if ($requestedStoreUuid !== $campaignStore->getUuid()) {
                throw new LotteryException('lottery_store_mismatch', 400, 'Store context does not match the campaign store.');
            }
            if (!$campaignStore->isActive()) {
                throw new LotteryException('lottery_store_unavailable', 400, 'Store is not active.');
            }
            return $campaignStore;
        }
        if ($requestedStoreUuid === null) {
            return null;
        }
        $store = $this->finder->storeByUuid($requestedStoreUuid);
        if (!$store instanceof Store || !$store->isActive()) {
            throw new LotteryException('lottery_store_unavailable', 400, 'Store is not active.');
        }
        return $store;
    }

    private function normalizeStoreUuid(?string $uuid): ?string
    {
        return $uuid === null ? null : strtolower($uuid);
    }

    private function businessDate(LotteryCampaign $campaign, \DateTimeImmutable $now): string
    {
        return $now->setTimezone(new \DateTimeZone($campaign->getTimezone()))->format('Y-m-d');
    }

    private function dailyDrawCount(LotteryCampaign $campaign, User $user, string $businessDate): int
    {
        return (int) $this->em->createQueryBuilder()
            ->select('COUNT(draw.id)')
            ->from(LotteryDraw::class, 'draw')
            ->where('draw.campaign = :campaign')
            ->andWhere('draw.user = :user')
            ->andWhere('draw.businessDate = :date')
            ->setParameter('campaign', $campaign)
            ->setParameter('user', $user)
            ->setParameter('date', $businessDate)
            ->getQuery()
            ->getSingleScalarResult();
    }

    /** @return list<LotteryCampaignPrize> */
    private function eligibleEntries(LotteryCampaign $campaign, User $user, \DateTimeImmutable $now, string $businessDate): array
    {
        $eligible = [];
        foreach ($this->campaignPrizes($campaign, false) as $entry) {
            if ($this->entryAvailability($user, $entry, $now, $businessDate) === null) {
                $eligible[] = $entry;
            }
        }
        return $eligible;
    }

    private function entryAvailability(User $user, LotteryCampaignPrize $entry, \DateTimeImmutable $now, string $businessDate): ?string
    {
        if (!$entry->isEnabled() || !$entry->getPrize()->isEnabled()) {
            return 'lottery_prize_disabled';
        }
        if ($entry->getAvailableFrom() !== null && $now < $entry->getAvailableFrom()) {
            return 'lottery_prize_not_started';
        }
        if ($entry->getAvailableUntil() !== null && $now > $entry->getAvailableUntil()) {
            return 'lottery_prize_ended';
        }
        if ($entry->getTotalLimit() !== null && $entry->getAwardedCount() >= $entry->getTotalLimit()) {
            return 'lottery_prize_total_limit_reached';
        }
        if ($entry->getDailyLimit() !== null) {
            $stat = $this->em->getRepository(LotteryCampaignPrizeDailyStat::class)->findOneBy([
                'campaignPrize' => $entry,
                'businessDate' => $businessDate,
            ]);
            if ($stat instanceof LotteryCampaignPrizeDailyStat && $stat->getAwardedCount() >= $entry->getDailyLimit()) {
                return 'lottery_prize_daily_limit_reached';
            }
        }
        $awards = $this->em->getRepository(LotteryAward::class);
        if ($entry->getPerUserTotalLimit() !== null && $awards->count(['campaignPrize' => $entry, 'user' => $user]) >= $entry->getPerUserTotalLimit()) {
            return 'lottery_prize_user_limit_reached';
        }
        if ($entry->getPerUserDailyLimit() !== null && $awards->count(['campaignPrize' => $entry, 'user' => $user, 'businessDate' => $businessDate]) >= $entry->getPerUserDailyLimit()) {
            return 'lottery_prize_user_daily_limit_reached';
        }
        foreach ($entry->getPrize()->getItems() as $item) {
            try {
                $reason = $this->rewards->availability($item->getType(), $item->getConfig(), $user, $now);
            } catch (LotteryException) {
                return 'lottery_reward_unavailable';
            }
            if ($reason !== null) {
                return $reason;
            }
        }
        return null;
    }

    /** @return list<LotteryCampaignPrize> */
    private function campaignPrizes(LotteryCampaign $campaign, bool $lock): array
    {
        $query = $this->em->createQueryBuilder()
            ->select('entry')
            ->from(LotteryCampaignPrize::class, 'entry')
            ->where('entry.campaign = :campaign')
            ->setParameter('campaign', $campaign)
            ->orderBy('entry.sortOrder', 'ASC')
            ->addOrderBy('entry.id', 'ASC')
            ->getQuery();
        if ($lock && !$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform && $this->em->getConnection()->isTransactionActive()) {
            $query->setLockMode(LockMode::PESSIMISTIC_WRITE)->setHint(Query::HINT_REFRESH, true);
        }
        /** @var list<LotteryCampaignPrize> $entries */
        $entries = $query->getResult();
        return $entries;
    }

    private function lockedCampaign(string $uuid): LotteryCampaign
    {
        $query = $this->em->createQueryBuilder()
            ->select('campaign')
            ->from(LotteryCampaign::class, 'campaign')
            ->where('campaign.uuid = :uuid')
            ->setParameter('uuid', strtolower($uuid))
            ->getQuery();
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform && $this->em->getConnection()->isTransactionActive()) {
            $query->setLockMode(LockMode::PESSIMISTIC_WRITE)->setHint(Query::HINT_REFRESH, true);
        }
        $campaign = $query->getOneOrNullResult();
        if (!$campaign instanceof LotteryCampaign) {
            throw new LotteryException('lottery_campaign_not_found', 404);
        }
        return $campaign;
    }

    private function lockedParticipant(LotteryCampaign $campaign, User $user): ?LotteryParticipant
    {
        $query = $this->em->createQueryBuilder()
            ->select('participant')
            ->from(LotteryParticipant::class, 'participant')
            ->where('participant.campaign = :campaign')
            ->andWhere('participant.user = :user')
            ->setParameter('campaign', $campaign)
            ->setParameter('user', $user)
            ->getQuery();
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform && $this->em->getConnection()->isTransactionActive()) {
            $query->setLockMode(LockMode::PESSIMISTIC_WRITE)->setHint(Query::HINT_REFRESH, true);
        }
        $participant = $query->getOneOrNullResult();
        return $participant instanceof LotteryParticipant ? $participant : null;
    }

    private function newRedemptionCode(): string
    {
        for ($attempt = 0; $attempt < 10; $attempt++) {
            $code = strtoupper(bin2hex(random_bytes(20)));
            if ($this->em->getRepository(LotteryAward::class)->findOneBy(['redemptionCode' => $code]) === null) {
                return $code;
            }
        }
        throw new \RuntimeException('Unable to generate a unique redemption code.');
    }

    /**
     * @template T
     * @param callable(): T $callback
     * @return T
     */
    private function inTransaction(callable $callback): mixed
    {
        $connection = $this->em->getConnection();
        $ownsTransaction = !$connection->isTransactionActive();
        if ($ownsTransaction) {
            $connection->beginTransaction();
        }
        try {
            $result = $callback();
            if ($ownsTransaction) {
                $connection->commit();
            }
            return $result;
        } catch (\Throwable $error) {
            if ($ownsTransaction && $connection->isTransactionActive()) {
                $connection->rollBack();
            }
            if ($ownsTransaction) {
                $this->em->clear();
            }
            throw $error;
        }
    }
}
