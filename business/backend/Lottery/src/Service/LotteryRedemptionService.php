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
use NsUltimate\Business\Lottery\Entity\LotteryRedemption;
use NsUltimate\Business\Lottery\Entity\LotteryRewardGrant;
use NsUltimate\Business\Lottery\Exception\LotteryException;

final class LotteryRedemptionService
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly LotteryScopeService $scopes,
        private readonly LotteryPresenter $presenter,
    ) {}

    /** @return array<string, mixed> */
    public function lookup(Store $store, mixed $rawCode): array
    {
        $code = $this->normalizeCode($rawCode);
        $award = $this->em->getRepository(LotteryAward::class)->findOneBy(['redemptionCode' => $code]);
        if (!$award instanceof LotteryAward) {
            throw new LotteryException('lottery_award_not_found', 404);
        }
        $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        $redemption = $this->em->getRepository(LotteryRedemption::class)->findOneBy(['award' => $award]);
        $reason = $this->unavailableReason($award, $store, $now, $redemption instanceof LotteryRedemption);
        return [
            'storeUuid' => $store->getUuid(),
            'storeName' => $store->getName(),
            'awardUuid' => $award->getUuid(),
            'campaignName' => $award->getCampaign()->getName(),
            'prizeName' => $award->getPrizeName(),
            'prizeDescription' => $award->getPrizeDescription(),
            'status' => $this->presenter->awardStatus($award, $now),
            'expiresAt' => $this->presenter->date($award->getExpiresAt()),
            'items' => $this->grantItems($award),
            'canRedeem' => $reason === null,
            'reason' => $reason,
            'redeemedAt' => $this->presenter->date($award->getRedeemedAt()),
            'redemption' => $redemption instanceof LotteryRedemption ? [
                'uuid' => $redemption->getUuid(),
                'storeUuid' => $redemption->getStore()->getUuid(),
                'storeName' => $redemption->getStore()->getName(),
                'redeemedAt' => $this->presenter->date($redemption->getRedeemedAt()),
            ] : null,
        ];
    }

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function confirm(Store $store, User $actor, array $input): array
    {
        LotteryValidator::allowKeys($input, ['code', 'commandUuid', 'note']);
        $code = $this->normalizeCode($input['code'] ?? null);
        if (!array_key_exists('commandUuid', $input)) {
            throw new LotteryException('invalid_fields', 400, 'commandUuid is required.');
        }
        $commandUuid = LotteryValidator::uuid($input['commandUuid'], 'commandUuid');
        $note = $input['note'] ?? null;
        if ($note !== null) {
            if (!is_string($note) || mb_strlen(trim($note)) > 500) {
                throw new LotteryException('invalid_fields', 400, 'note must be at most 500 characters or null.');
            }
            $note = trim($note);
            if ($note === '') {
                $note = null;
            }
        }

        return $this->inTransaction(function () use ($store, $actor, $code, $commandUuid, $note): array {
            $lockedStore = $this->lockedStore($store);
            $award = $this->lockedAwardByCode($code);
            if (!$award instanceof LotteryAward) {
                throw new LotteryException('lottery_award_not_found', 404);
            }
            $existingCommand = $this->em->getRepository(LotteryRedemption::class)->findOneBy([
                'store' => $lockedStore,
                'commandUuid' => $commandUuid,
            ]);
            if ($existingCommand instanceof LotteryRedemption) {
                if ($existingCommand->getAward()->getId() === $award->getId()) {
                    return $this->presenter->redemptionReceipt($existingCommand);
                }
                throw new LotteryException('lottery_redemption_command_conflict', 409, 'The command UUID was already used for another redemption.');
            }
            $existingAward = $this->em->getRepository(LotteryRedemption::class)->findOneBy(['award' => $award]);
            if ($existingAward instanceof LotteryRedemption) {
                throw new LotteryException('lottery_award_already_redeemed', 409, 'The award was already redeemed.');
            }
            $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
            $reason = $this->unavailableReason($award, $lockedStore, $now, false);
            if ($reason !== null) {
                throw new LotteryException($reason, 409);
            }
            $items = [];
            foreach ($award->getGrants() as $grant) {
                if ($grant->getStatus() === LotteryRewardGrant::STATUS_PENDING) {
                    $items[] = [
                        'type' => $grant->getType(),
                        'description' => $grant->getDescription(),
                        'quantity' => $grant->getQuantity(),
                    ];
                    $grant->markRedeemed($now);
                }
            }
            if ($items === []) {
                throw new LotteryException('lottery_award_no_physical_items', 409);
            }
            $redemption = new LotteryRedemption(
                $award,
                $lockedStore,
                $actor->getUuid(),
                $actor->getUsername(),
                $commandUuid,
                $note,
                $items,
                $now,
            );
            $award->setRedeemedAt($now);
            $this->em->persist($redemption);
            $this->em->flush();
            return $this->presenter->redemptionReceipt($redemption);
        });
    }

    private function unavailableReason(LotteryAward $award, Store $store, \DateTimeImmutable $now, bool $alreadyRedeemed): ?string
    {
        if (!$award->hasPhysicalItems()) {
            return 'lottery_award_no_physical_items';
        }
        if ($alreadyRedeemed || $award->getRedeemedAt() !== null) {
            return 'lottery_award_already_redeemed';
        }
        if ($award->getExpiresAt() !== null && $now > $award->getExpiresAt()) {
            return 'lottery_award_expired';
        }
        if (!$store->isActive()) {
            return 'lottery_store_unavailable';
        }
        if (!$this->scopes->canRedeemAt(
            $award->getCampaign(),
            $award->getRedemptionScope(),
            $award->getSelectedStoreUuids(),
            $award->getIssuerStoreUuid(),
            $store,
        )) {
            return 'lottery_redemption_store_not_allowed';
        }
        foreach ($award->getGrants() as $grant) {
            if ($grant->getStatus() === LotteryRewardGrant::STATUS_PENDING) {
                return null;
            }
        }
        return 'lottery_award_no_physical_items';
    }

    /** @return list<array<string, mixed>> */
    private function grantItems(LotteryAward $award): array
    {
        $items = [];
        foreach ($award->getGrants() as $grant) {
            $items[] = [
                'type' => $grant->getType(),
                'description' => $grant->getDescription(),
                'quantity' => $grant->getQuantity(),
                'status' => $grant->getStatus(),
            ];
        }
        return $items;
    }

    private function normalizeCode(mixed $raw): string
    {
        if (!is_string($raw)) {
            throw new LotteryException('invalid_fields', 400, 'code is required.');
        }
        $code = strtoupper(trim($raw));
        if ($code === '' || strlen($code) > 64) {
            throw new LotteryException('invalid_fields', 400, 'code must contain 1-64 characters.');
        }
        return $code;
    }

    private function lockedStore(Store $store): Store
    {
        $query = $this->em->createQueryBuilder()
            ->select('store')
            ->from(Store::class, 'store')
            ->where('store.id = :id')
            ->setParameter('id', $store->getId())
            ->getQuery();
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform && $this->em->getConnection()->isTransactionActive()) {
            $query->setLockMode(LockMode::PESSIMISTIC_WRITE)->setHint(Query::HINT_REFRESH, true);
        }
        $locked = $query->getOneOrNullResult();
        if (!$locked instanceof Store) {
            throw new LotteryException('lottery_store_unavailable', 409);
        }
        return $locked;
    }

    private function lockedAwardByCode(string $code): ?LotteryAward
    {
        $query = $this->em->createQueryBuilder()
            ->select('award')
            ->from(LotteryAward::class, 'award')
            ->where('award.redemptionCode = :code')
            ->setParameter('code', $code)
            ->getQuery();
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform && $this->em->getConnection()->isTransactionActive()) {
            $query->setLockMode(LockMode::PESSIMISTIC_WRITE)->setHint(Query::HINT_REFRESH, true);
        }
        $award = $query->getOneOrNullResult();
        return $award instanceof LotteryAward ? $award : null;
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
