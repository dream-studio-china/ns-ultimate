<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use App\Core\Service\BaseService;
use Doctrine\DBAL\LockMode;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\Query;
use NsUltimate\Business\Lottery\Entity\LotteryAward;
use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrizeDailyStat;
use NsUltimate\Business\Lottery\Entity\LotteryPrize;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @extends BaseService<LotteryCampaignPrize> */
final class LotteryCampaignPrizeService extends BaseService
{
    private const FIELDS = [
        'prizeId', 'displayName', 'enabled', 'sortOrder', 'weight',
        'totalLimit', 'dailyLimit', 'perUserTotalLimit', 'perUserDailyLimit',
        'availableFrom', 'availableUntil', 'redemptionScope', 'selectedStoreUuids',
        'redeemValidDays', 'redeemValidUntil',
    ];

    public function __construct(
        ContainerInterface $container,
        private readonly LotteryFinder $finder,
        private readonly LotteryScopeService $scopes,
    ) {
        parent::__construct($container, LotteryCampaignPrize::class);
    }

    /**
     * @param array<string, mixed>|null $data
     */
    public function update(mixed $object, ?array $data = null, bool $noFlush = false): object|false
    {
        if (!$object instanceof LotteryCampaignPrize || $data === null) {
            return parent::update($object, $data, $noFlush);
        }
        LotteryValidator::allowKeys($data, self::FIELDS);
        $creating = $object->getId() === null;
        if ($creating) {
            foreach (['prizeId', 'weight'] as $required) {
                if (!array_key_exists($required, $data)) {
                    throw new LotteryException('invalid_fields', 400, $required.' is required.');
                }
            }
            $campaign = $object->getCampaign();
            return $this->inTransaction(function () use ($object, $campaign, $data, $noFlush): LotteryCampaignPrize {
                $lockedCampaign = $this->lockedCampaign($campaign);
                $prize = $this->resolvePrize($data['prizeId']);
                $object->setCampaign($lockedCampaign);
                $object->setPrize($prize);
                $object->setDisplayName($prize->getName());
                $this->apply($lockedCampaign, $object, $data, true);
                $this->em->persist($object);
                if (!$noFlush) {
                    $this->em->flush();
                }
                return $object;
            });
        }
        return $this->inTransaction(function () use ($object, $data, $noFlush): LotteryCampaignPrize {
            $campaign = $object->getCampaign();
            $lockedCampaign = $this->lockedCampaign($campaign);
            $this->em->refresh($object);
            if ($object->getCampaign()->getId() !== $lockedCampaign->getId()) {
                throw new LotteryException('lottery_campaign_prize_not_found', 404);
            }
            $this->apply($lockedCampaign, $object, $data, false);
            if (!$noFlush) {
                $this->em->flush();
            }
            return $object;
        });
    }

    public function deletionWarning(LotteryCampaignPrize $entry): ?string
    {
        return $entry->getAwardedCount() > 0 || $this->em->getRepository(LotteryAward::class)->count(['campaignPrize' => $entry]) > 0
            ? 'lottery_campaign_prize_has_awards'
            : null;
    }

    private function resolvePrize(mixed $value): LotteryPrize
    {
        try {
            if (is_int($value) || (is_string($value) && ctype_digit($value))) {
                return $this->finder->prize((int) $value);
            }
            if (is_string($value)) {
                return $this->finder->prize($value);
            }
        } catch (LotteryException $error) {
            if ($error->status === 404) {
                throw new NotFoundHttpException($error->reason);
            }
            throw $error;
        }
        throw new LotteryException('invalid_fields', 400, 'prizeId must be a prize ID or UUID.');
    }

    /** @param array<string, mixed> $data */
    private function apply(LotteryCampaign $campaign, LotteryCampaignPrize $entry, array $data, bool $creating): void
    {
        if (array_key_exists('prizeId', $data) && !$creating) {
            $entry->setPrize($this->resolvePrize($data['prizeId']));
        }
        if (array_key_exists('displayName', $data)) {
            $entry->setDisplayName(LotteryValidator::requiredString($data['displayName'], 'displayName', 120));
        }
        if (array_key_exists('enabled', $data)) {
            $entry->setEnabled(LotteryValidator::boolean($data['enabled'], 'enabled'));
        }
        if (array_key_exists('sortOrder', $data)) {
            $entry->setSortOrder(LotteryValidator::integer($data['sortOrder'], 'sortOrder', 0, 1000000, 0));
        }
        if (array_key_exists('weight', $data)) {
            $entry->setWeight(LotteryValidator::integer($data['weight'], 'weight', 1, LotterySelection::MAX_WEIGHT));
        }
        foreach (['totalLimit', 'dailyLimit', 'perUserTotalLimit', 'perUserDailyLimit'] as $field) {
            if (array_key_exists($field, $data)) {
                $setter = 'set'.ucfirst($field);
                $entry->$setter(LotteryValidator::nullablePositiveInt($data[$field], $field));
            }
        }
        $this->assertLimitRelations($entry);

        if (array_key_exists('availableFrom', $data)) {
            $entry->setAvailableFrom(LotteryValidator::date($data['availableFrom'], 'availableFrom'));
        }
        if (array_key_exists('availableUntil', $data)) {
            $entry->setAvailableUntil(LotteryValidator::date($data['availableUntil'], 'availableUntil'));
        }
        if ($entry->getAvailableFrom() !== null && $entry->getAvailableUntil() !== null && $entry->getAvailableFrom() >= $entry->getAvailableUntil()) {
            throw new LotteryException('invalid_fields', 400, 'availableFrom must be before availableUntil.');
        }

        $mode = array_key_exists('redemptionScope', $data) ? $data['redemptionScope'] : $entry->getRedemptionScope();
        if (!is_string($mode)) {
            throw new LotteryException('invalid_fields', 400, 'redemptionScope must be a string.');
        }
        if ($creating && !array_key_exists('redemptionScope', $data)) {
            $mode = $campaign->getDefaultRedemptionMode();
        }
        $storeUuids = array_key_exists('selectedStoreUuids', $data)
            ? LotteryValidator::uuidList($data['selectedStoreUuids'], 'selectedStoreUuids')
            : ($creating && $mode === $campaign->getDefaultRedemptionMode()
                ? $campaign->getDefaultRedemptionStoreUuids()
                : $entry->getSelectedStoreUuids());
        if ($creating && !array_key_exists('redemptionScope', $data) && $mode !== LotteryCampaign::SCOPE_SELECTED_STORES) {
            $storeUuids = [];
        }
        $scope = $this->scopes->validate($campaign->getStore(), $mode, $storeUuids);
        $entry->setRedemptionScope($scope['mode']);
        $entry->setSelectedStoreUuids($scope['storeUuids']);

        if (array_key_exists('redeemValidDays', $data)) {
            $entry->setRedeemValidDays(LotteryValidator::nullablePositiveInt($data['redeemValidDays'], 'redeemValidDays', 36500));
        }
        if (array_key_exists('redeemValidUntil', $data)) {
            $entry->setRedeemValidUntil(LotteryValidator::date($data['redeemValidUntil'], 'redeemValidUntil'));
        }
        if ($entry->getRedeemValidUntil() !== null && $entry->getRedeemValidUntil() <= new \DateTimeImmutable('now', new \DateTimeZone('UTC'))) {
            throw new LotteryException('invalid_fields', 400, 'redeemValidUntil must be in the future.');
        }

        if ($campaign->getProbabilityMode() === LotteryCampaign::MODE_FIXED) {
            $entries = $this->em->getRepository(LotteryCampaignPrize::class)->findBy(['campaign' => $campaign]);
            $sum = 0;
            foreach ($entries as $candidate) {
                if ($candidate->getId() !== null && $candidate->getId() === $entry->getId()) {
                    continue;
                }
                $sum += $candidate->getWeight();
            }
            $sum += $entry->getWeight();
            if ($sum > LotterySelection::FIXED_DENOMINATOR) {
                throw new LotteryException('invalid_fields', 400, 'Fixed-mode prize weights cannot exceed 1000000.');
            }
        }

        if (!$creating) {
            $this->assertLimitsNotBelowIssued($campaign, $entry);
        }
        $entry->touch();
    }

    private function assertLimitRelations(LotteryCampaignPrize $entry): void
    {
        $total = $entry->getTotalLimit();
        $daily = $entry->getDailyLimit();
        $perUserTotal = $entry->getPerUserTotalLimit();
        $perUserDaily = $entry->getPerUserDailyLimit();
        if ($total !== null && $perUserTotal !== null && $perUserTotal > $total) {
            throw new LotteryException('invalid_fields', 400, 'perUserTotalLimit cannot exceed totalLimit.');
        }
        if ($daily !== null && $perUserDaily !== null && $perUserDaily > $daily) {
            throw new LotteryException('invalid_fields', 400, 'perUserDailyLimit cannot exceed dailyLimit.');
        }
    }

    private function assertLimitsNotBelowIssued(LotteryCampaign $campaign, LotteryCampaignPrize $entry): void
    {
        if ($entry->getTotalLimit() !== null && $entry->getTotalLimit() < $entry->getAwardedCount()) {
            throw new LotteryException('lottery_prize_limit_below_issued', 400, 'totalLimit cannot be lower than issued awards.');
        }
        $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        $businessDate = $now->setTimezone(new \DateTimeZone($campaign->getTimezone()))->format('Y-m-d');
        if ($entry->getDailyLimit() !== null) {
            $stat = $this->em->getRepository(LotteryCampaignPrizeDailyStat::class)->findOneBy([
                'campaignPrize' => $entry,
                'businessDate' => $businessDate,
            ]);
            $todayIssued = $stat instanceof LotteryCampaignPrizeDailyStat ? $stat->getAwardedCount() : 0;
            if ($entry->getDailyLimit() < $todayIssued) {
                throw new LotteryException('lottery_prize_limit_below_issued', 400, 'dailyLimit cannot be lower than today\'s issued awards.');
            }
        }
        if ($entry->getPerUserTotalLimit() !== null) {
            $max = $this->maxPerUserAwards($entry, null);
            if ($entry->getPerUserTotalLimit() < $max) {
                throw new LotteryException('lottery_prize_limit_below_issued', 400, 'perUserTotalLimit cannot be lower than an existing user\'s awards.');
            }
        }
        if ($entry->getPerUserDailyLimit() !== null) {
            $max = $this->maxPerUserAwards($entry, $businessDate);
            if ($entry->getPerUserDailyLimit() < $max) {
                throw new LotteryException('lottery_prize_limit_below_issued', 400, 'perUserDailyLimit cannot be lower than an existing user\'s daily awards.');
            }
        }
    }

    private function maxPerUserAwards(LotteryCampaignPrize $entry, ?string $businessDate): int
    {
        $builder = $this->em->createQueryBuilder()
            ->select('COUNT(award.id) AS metric')
            ->from(LotteryAward::class, 'award')
            ->where('award.campaignPrize = :entry')
            ->setParameter('entry', $entry)
            ->groupBy('award.user')
            ->orderBy('metric', 'DESC')
            ->setMaxResults(1);
        if ($businessDate !== null) {
            $builder->andWhere('award.businessDate = :date')->setParameter('date', $businessDate);
        }
        $rows = $builder->getQuery()->getScalarResult();
        return isset($rows[0]['metric']) ? (int) $rows[0]['metric'] : 0;
    }

    private function lockedCampaign(LotteryCampaign $campaign): LotteryCampaign
    {
        $query = $this->em->createQueryBuilder()
            ->select('campaign')
            ->from(LotteryCampaign::class, 'campaign')
            ->where('campaign.id = :id')
            ->setParameter('id', $campaign->getId())
            ->getQuery();
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform && $this->em->getConnection()->isTransactionActive()) {
            $query->setLockMode(LockMode::PESSIMISTIC_WRITE)->setHint(Query::HINT_REFRESH, true);
        }
        $locked = $query->getOneOrNullResult();
        if (!$locked instanceof LotteryCampaign) {
            throw new LotteryException('lottery_campaign_not_found', 404);
        }
        return $locked;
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
