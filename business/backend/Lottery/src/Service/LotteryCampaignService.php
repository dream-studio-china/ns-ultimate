<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use App\Core\Service\BaseService;
use App\Store\Entity\Store;
use Doctrine\DBAL\LockMode;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\Query;
use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Entity\LotteryDraw;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use Symfony\Component\DependencyInjection\ContainerInterface;

/** @extends BaseService<LotteryCampaign> */
final class LotteryCampaignService extends BaseService
{
    private const FIELDS = [
        'name', 'description', 'storeUuid', 'timezone', 'startAt', 'endAt', 'enabled',
        'probabilityMode', 'noPrizeWeight', 'perUserTotalLimit', 'perUserDailyLimit',
        'defaultRedemptionMode', 'defaultRedemptionStoreUuids',
    ];

    public function __construct(
        ContainerInterface $container,
        private readonly LotteryFinder $finder,
        private readonly LotteryScopeService $scopes,
    ) {
        parent::__construct($container, LotteryCampaign::class);
    }

    /**
     * @param array<string, mixed>|null $data
     */
    public function update(mixed $object, ?array $data = null, bool $noFlush = false): object|false
    {
        if (!$object instanceof LotteryCampaign || $data === null) {
            return parent::update($object, $data, $noFlush);
        }
        LotteryValidator::allowKeys($data, self::FIELDS);
        $creating = $object->getId() === null;
        if ($creating) {
            foreach (['name', 'timezone'] as $required) {
                if (!array_key_exists($required, $data)) {
                    throw new LotteryException('invalid_fields', 400, $required.' is required.');
                }
            }
        }
        if ($creating) {
            $this->apply($object, $data, true);
            $this->em->persist($object);
            if (!$noFlush) {
                $this->em->flush();
            }
            return $object;
        }
        return $this->inTransaction(function () use ($object, $data, $noFlush): LotteryCampaign {
            $locked = $this->lockedCampaign($object);
            $this->apply($locked, $data, false);
            if (!$noFlush) {
                $this->em->flush();
            }
            return $locked;
        });
    }

    public function deletionWarning(LotteryCampaign $campaign): ?string
    {
        return $this->em->getRepository(LotteryDraw::class)->count(['campaign' => $campaign]) > 0
            ? 'lottery_campaign_has_history'
            : null;
    }

    public function remove(mixed $object): bool
    {
        $entity = $this->get($object);
        if (!$entity instanceof LotteryCampaign) {
            return false;
        }
        return $this->inTransaction(function () use ($entity): bool {
            $locked = $this->lockedCampaign($entity);
            if ($this->em->getRepository(LotteryDraw::class)->count(['campaign' => $locked]) > 0) {
                return false;
            }
            $entries = $this->em->getRepository(LotteryCampaignPrize::class)->findBy(['campaign' => $locked]);
            foreach ($entries as $entry) {
                $this->em->remove($entry);
            }
            $this->em->remove($locked);
            $this->em->flush();
            return true;
        });
    }

    /** @param array<string, mixed> $data */
    private function apply(LotteryCampaign $campaign, array $data, bool $creating): void
    {
        if (array_key_exists('name', $data)) {
            $campaign->setName(LotteryValidator::requiredString($data['name'], 'name', 120));
        }
        if (array_key_exists('description', $data)) {
            $campaign->setDescription(LotteryValidator::nullableText($data['description'], 'description', 5000));
        }

        $storeUuid = array_key_exists('storeUuid', $data)
            ? LotteryValidator::nullableUuid($data['storeUuid'], 'storeUuid')
            : $campaign->getStore()?->getUuid();
        $store = null;
        if ($storeUuid !== null) {
            $store = $this->finder->storeByUuid($storeUuid);
            if (!$store instanceof Store) {
                throw new LotteryException('invalid_fields', 400, 'Store not found.');
            }
        }
        $campaign->setStore($store);

        if (array_key_exists('timezone', $data)) {
            $campaign->setTimezone(LotteryValidator::timezone($data['timezone'], 'timezone'));
        }
        if (array_key_exists('startAt', $data)) {
            $campaign->setStartAt(LotteryValidator::date($data['startAt'], 'startAt'));
        }
        if (array_key_exists('endAt', $data)) {
            $campaign->setEndAt(LotteryValidator::date($data['endAt'], 'endAt'));
        }
        if ($campaign->getStartAt() !== null && $campaign->getEndAt() !== null && $campaign->getStartAt() >= $campaign->getEndAt()) {
            throw new LotteryException('invalid_fields', 400, 'startAt must be before endAt.');
        }
        if (array_key_exists('enabled', $data)) {
            $campaign->setEnabled(LotteryValidator::boolean($data['enabled'], 'enabled'));
        }
        if (array_key_exists('probabilityMode', $data)) {
            $mode = $data['probabilityMode'];
            if (!is_string($mode) || !in_array($mode, LotteryCampaign::PROBABILITY_MODES, true)) {
                throw new LotteryException('invalid_fields', 400, 'probabilityMode must be fixed or weighted.');
            }
            $campaign->setProbabilityMode($mode);
        }
        if (array_key_exists('noPrizeWeight', $data)) {
            $campaign->setNoPrizeWeight(LotteryValidator::integer($data['noPrizeWeight'], 'noPrizeWeight', 0, LotterySelection::MAX_WEIGHT));
        }
        if ($campaign->getProbabilityMode() === LotteryCampaign::MODE_FIXED && $campaign->getNoPrizeWeight() !== 0) {
            throw new LotteryException('invalid_fields', 400, 'noPrizeWeight must be 0 in fixed mode.');
        }
        if (array_key_exists('perUserTotalLimit', $data)) {
            $campaign->setPerUserTotalLimit(LotteryValidator::nullablePositiveInt($data['perUserTotalLimit'], 'perUserTotalLimit'));
        }
        if (array_key_exists('perUserDailyLimit', $data)) {
            $campaign->setPerUserDailyLimit(LotteryValidator::nullablePositiveInt($data['perUserDailyLimit'], 'perUserDailyLimit'));
        }
        $total = $campaign->getPerUserTotalLimit();
        $daily = $campaign->getPerUserDailyLimit();
        if ($total !== null && $daily !== null && $daily > $total) {
            throw new LotteryException('invalid_fields', 400, 'perUserDailyLimit cannot exceed perUserTotalLimit.');
        }

        if (array_key_exists('defaultRedemptionMode', $data)) {
            $mode = $data['defaultRedemptionMode'];
            if (!is_string($mode)) {
                throw new LotteryException('invalid_fields', 400, 'defaultRedemptionMode must be a string.');
            }
            $campaign->setDefaultRedemptionMode($mode);
        } elseif ($creating) {
            $campaign->setDefaultRedemptionMode($store instanceof Store ? LotteryCampaign::SCOPE_ISSUER_STORE : LotteryCampaign::SCOPE_ANY_STORE);
        }
        $defaultStores = array_key_exists('defaultRedemptionStoreUuids', $data)
            ? LotteryValidator::uuidList($data['defaultRedemptionStoreUuids'], 'defaultRedemptionStoreUuids')
            : $campaign->getDefaultRedemptionStoreUuids();
        $scope = $this->scopes->validate($store, $campaign->getDefaultRedemptionMode(), $defaultStores);
        $campaign->setDefaultRedemptionMode($scope['mode']);
        $campaign->setDefaultRedemptionStoreUuids($scope['storeUuids']);

        if (!$creating) {
            $entries = $this->em->getRepository(LotteryCampaignPrize::class)->findBy(['campaign' => $campaign]);
            if ($store === null) {
                foreach ($entries as $entry) {
                    if ($entry->getRedemptionScope() === LotteryCampaign::SCOPE_ISSUER_STORE) {
                        throw new LotteryException('invalid_fields', 400, 'Global campaign cannot keep prizes scoped to the issuer store.');
                    }
                }
            }
            if ($campaign->getProbabilityMode() === LotteryCampaign::MODE_FIXED) {
                $sum = 0;
                foreach ($entries as $entry) {
                    $sum += $entry->getWeight();
                }
                if ($sum > LotterySelection::FIXED_DENOMINATOR) {
                    throw new LotteryException('invalid_fields', 400, 'Fixed-mode prize weights exceed 1000000.');
                }
            }
        }
        $campaign->touch();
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
