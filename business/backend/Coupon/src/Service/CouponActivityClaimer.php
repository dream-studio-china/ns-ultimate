<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Identity\Entity\User;
use Doctrine\DBAL\LockMode;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use NsUltimate\Business\Coupon\Entity\CouponActivityClaim;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Exception\CouponException;

/** Claim eligibility, limits and transactional self-claim or administrator issuance. */
final class CouponActivityClaimer
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly CouponIssuer $issuer,
    ) {}

    public function normalizeIp(?string $ip): string
    {
        $value = trim((string) $ip);
        if ($value === '') {
            return 'unknown';
        }
        return mb_substr($value, 0, 45);
    }

    /**
     * @return array{canClaim: bool, reason: ?string, claimedCount: int, remaining: ?int, userClaimedCount: ?int, ipClaimedCount: ?int}
     */
    public function eligibility(CouponActivity $activity, ?User $user, ?string $ip, ?\DateTimeImmutable $now = null): array
    {
        return $this->eligibilityForActivities([$activity], $user, $ip, $now)[$activity->getUuid()];
    }

    /**
     * Batch eligibility for activity lists so claim counts are loaded with grouped queries.
     *
     * @param list<CouponActivity> $activities
     * @return array<string, array{canClaim: bool, reason: ?string, claimedCount: int, remaining: ?int, userClaimedCount: ?int, ipClaimedCount: ?int}>
     */
    public function eligibilityForActivities(array $activities, ?User $user, ?string $ip, ?\DateTimeImmutable $now = null): array
    {
        $now ??= new \DateTimeImmutable();
        $normalizedIp = $ip === null ? null : $this->normalizeIp($ip);
        $counts = $this->claimCounts($activities, $user, $normalizedIp);
        $eligibilities = [];
        foreach ($activities as $activity) {
            $activityCounts = $counts[$activity->getUuid()]
                ?? ['claimedCount' => 0, 'userClaimedCount' => null, 'ipClaimedCount' => null];
            $claimed = $activityCounts['claimedCount'];
            $userClaimed = $activityCounts['userClaimedCount'];
            $ipClaimed = $activityCounts['ipClaimedCount'];
            $remaining = $activity->getTotalLimit() === null ? null : max(0, $activity->getTotalLimit() - $claimed);
            $coupon = $activity->getCoupon();

            $reason = null;
            if (!$activity->isEnabled()) {
                $reason = 'coupon_activity_disabled';
            } elseif (!$activity->allowsIssuanceChannel(CouponActivity::CHANNEL_SELF_CLAIM)) {
                $reason = 'coupon_activity_self_claim_disabled';
            } elseif (!$coupon instanceof Coupon || !$coupon->isEnabled()) {
                $reason = 'coupon_definition_disabled';
            } elseif ($coupon->getValidUntil() !== null && $now > $coupon->getValidUntil()) {
                $reason = 'coupon_definition_expired';
            } elseif ($activity->getStartTime() !== null && $now < $activity->getStartTime()) {
                $reason = 'coupon_activity_not_started';
            } elseif ($activity->getEndTime() !== null && $now > $activity->getEndTime()) {
                $reason = 'coupon_activity_ended';
            } elseif ($activity->getTotalLimit() !== null && $claimed >= $activity->getTotalLimit()) {
                $reason = 'coupon_activity_total_limit_reached';
            } elseif ($userClaimed !== null && $activity->getPerUserLimit() !== null && $userClaimed >= $activity->getPerUserLimit()) {
                $reason = 'coupon_activity_user_limit_reached';
            } elseif ($ipClaimed !== null && $activity->getPerIpLimit() !== null && $ipClaimed >= $activity->getPerIpLimit()) {
                $reason = 'coupon_activity_ip_limit_reached';
            }

            $eligibilities[$activity->getUuid()] = [
                'canClaim' => $reason === null,
                'reason' => $reason,
                'claimedCount' => $claimed,
                'remaining' => $remaining,
                'userClaimedCount' => $userClaimed,
                'ipClaimedCount' => $ipClaimed,
            ];
        }
        return $eligibilities;
    }

    public function claim(CouponActivity $activity, User $user, ?string $ip, ?\DateTimeImmutable $now = null): UserCoupon
    {
        $now ??= new \DateTimeImmutable();
        $ip = $this->normalizeIp($ip);
        return $this->inTransaction(function () use ($activity, $user, $ip, $now): UserCoupon {
            $locked = $this->lockedActivity($activity->getUuid());
            $eligibility = $this->eligibilityForActivities([$locked], $user, $ip, $now)[$locked->getUuid()];
            if (!$eligibility['canClaim']) {
                throw new CouponException($eligibility['reason'] ?? 'coupon_activity_not_claimable');
            }
            $coupon = $locked->getCoupon();
            if ($coupon === null) {
                throw new CouponException('coupon_activity_coupon_missing');
            }
            $userCoupon = $this->issuer->issue(
                $coupon,
                $user,
                ['source' => 'coupon_activity', 'couponActivityUuid' => $locked->getUuid()],
                $now,
                true,
            );
            $this->em->persist(new CouponActivityClaim($locked, $user, $ip, $userCoupon->getUuid(), $now, 'claim'));
            $this->em->flush();
            return $userCoupon;
        });
    }

    /**
     * Administrator batch issuance is governed by the same activity total and per-user limits.
     * Per-IP limits only govern customer self-claim from a client IP.
     *
     * @param list<User> $users
     * @return list<UserCoupon>
     */
    public function issueToUsers(CouponActivity $activity, array $users, ?User $actor = null, ?\DateTimeImmutable $now = null): array
    {
        $now ??= new \DateTimeImmutable();
        $unique = [];
        foreach ($users as $user) {
            if ($user instanceof User && $user->getId() !== null) {
                $unique[$user->getId()] = $user;
            }
        }
        if ($unique === []) {
            throw new \InvalidArgumentException('userUuids must contain valid users.');
        }
        return $this->inTransaction(function () use ($activity, $unique, $actor, $now): array {
            $locked = $this->lockedActivity($activity->getUuid());
            if (!$locked->isEnabled()) {
                throw new CouponException('coupon_activity_disabled');
            }
            if (!$locked->allowsIssuanceChannel(CouponActivity::CHANNEL_ADMIN)) {
                throw new CouponException('coupon_activity_admin_issue_disabled');
            }
            $coupon = $locked->getCoupon();
            if ($coupon === null) {
                throw new CouponException('coupon_activity_coupon_missing');
            }
            if (!$coupon->isEnabled()) {
                throw new CouponException('coupon_definition_disabled');
            }
            if ($coupon->getValidUntil() !== null && $now > $coupon->getValidUntil()) {
                throw new CouponException('coupon_definition_expired');
            }
            if ($locked->getStartTime() !== null && $now < $locked->getStartTime()) {
                throw new CouponException('coupon_activity_not_started');
            }
            if ($locked->getEndTime() !== null && $now > $locked->getEndTime()) {
                throw new CouponException('coupon_activity_ended');
            }
            $claimed = $this->claimCounts([$locked], null, null)[$locked->getUuid()]['claimedCount'];
            if ($locked->getTotalLimit() !== null && $claimed + count($unique) > $locked->getTotalLimit()) {
                throw new CouponException('coupon_activity_total_limit_reached');
            }
            if ($locked->getPerUserLimit() !== null) {
                $perUserCounts = $this->userClaimCounts($locked, $unique);
                foreach ($unique as $userId => $user) {
                    if (($perUserCounts[$userId] ?? 0) + 1 > $locked->getPerUserLimit()) {
                        throw new CouponException('coupon_activity_user_limit_reached');
                    }
                }
            }
            $issued = [];
            foreach ($unique as $user) {
                $userCoupon = $this->issuer->issue(
                    $coupon,
                    $user,
                    [
                        'source' => 'coupon_activity_admin',
                        'couponActivityUuid' => $locked->getUuid(),
                        'issuedByUuid' => $actor?->getUuid(),
                    ],
                    $now,
                    true,
                );
                $this->em->persist(new CouponActivityClaim($locked, $user, '', $userCoupon->getUuid(), $now, 'admin'));
                $issued[] = $userCoupon;
            }
            $this->em->flush();
            return $issued;
        });
    }

    /**
     * Non-mutating lottery availability check used during draw eligibility evaluation.
     *
     * @return array{available: bool, reason: ?string}
     */
    public function lotteryEligibility(CouponActivity $activity, User $user, int $quantity, ?\DateTimeImmutable $now = null): array
    {
        if ($quantity < 1) {
            throw new \InvalidArgumentException('Coupon lottery quantity must be positive.');
        }
        $now ??= new \DateTimeImmutable();
        $reason = null;
        $coupon = $activity->getCoupon();
        if (!$activity->isEnabled()) {
            $reason = 'coupon_activity_disabled';
        } elseif (!$coupon instanceof Coupon || !$coupon->isEnabled()) {
            $reason = 'coupon_definition_disabled';
        } elseif ($coupon->getValidUntil() !== null && $now > $coupon->getValidUntil()) {
            $reason = 'coupon_definition_expired';
        } elseif ($activity->getStartTime() !== null && $now < $activity->getStartTime()) {
            $reason = 'coupon_activity_not_started';
        } elseif ($activity->getEndTime() !== null && $now > $activity->getEndTime()) {
            $reason = 'coupon_activity_ended';
        } elseif (!$activity->allowsIssuanceChannel(CouponActivity::CHANNEL_LOTTERY)) {
            $reason = 'coupon_activity_lottery_disabled';
        } else {
            $counts = $this->claimCounts([$activity], $user, null)[$activity->getUuid()]
                ?? ['claimedCount' => 0, 'userClaimedCount' => 0];
            if ($activity->getTotalLimit() !== null && $counts['claimedCount'] + $quantity > $activity->getTotalLimit()) {
                $reason = 'coupon_activity_total_limit_reached';
            } elseif ($activity->getPerUserLimit() !== null && ($counts['userClaimedCount'] ?? 0) + $quantity > $activity->getPerUserLimit()) {
                $reason = 'coupon_activity_user_limit_reached';
            }
        }
        return ['available' => $reason === null, 'reason' => $reason];
    }

    /**
     * Issue one or more coupons for a lottery award through the activity's shared limits.
     * The caller may already own a transaction; this method then participates in it and
     * leaves commit/rollback to the outer draw transaction.
     *
     * @return list<UserCoupon>
     */
    public function issueForLottery(
        CouponActivity $activity,
        User $user,
        int $quantity,
        string $sourceReference,
        ?\DateTimeImmutable $now = null,
    ): array {
        if ($quantity < 1 || $quantity > 100) {
            throw new \InvalidArgumentException('Coupon lottery quantity must be between 1 and 100.');
        }
        if ($sourceReference === '' || strlen($sourceReference) > 100) {
            throw new \InvalidArgumentException('Coupon lottery source reference must be 1-100 bytes.');
        }
        $now ??= new \DateTimeImmutable();
        return $this->inTransaction(function () use ($activity, $user, $quantity, $sourceReference, $now): array {
            $locked = $this->lockedActivity($activity->getUuid());
            if (!$locked->isEnabled()) {
                throw new CouponException('coupon_activity_disabled');
            }
            if (!$locked->allowsIssuanceChannel(CouponActivity::CHANNEL_LOTTERY)) {
                throw new CouponException('coupon_activity_lottery_disabled');
            }
            $coupon = $locked->getCoupon();
            if ($coupon === null) {
                throw new CouponException('coupon_activity_coupon_missing');
            }
            if (!$coupon->isEnabled()) {
                throw new CouponException('coupon_definition_disabled');
            }
            if ($coupon->getValidUntil() !== null && $now > $coupon->getValidUntil()) {
                throw new CouponException('coupon_definition_expired');
            }
            if ($locked->getStartTime() !== null && $now < $locked->getStartTime()) {
                throw new CouponException('coupon_activity_not_started');
            }
            if ($locked->getEndTime() !== null && $now > $locked->getEndTime()) {
                throw new CouponException('coupon_activity_ended');
            }
            $counts = $this->claimCounts([$locked], $user, null)[$locked->getUuid()]
                ?? ['claimedCount' => 0, 'userClaimedCount' => 0];
            if ($locked->getTotalLimit() !== null && $counts['claimedCount'] + $quantity > $locked->getTotalLimit()) {
                throw new CouponException('coupon_activity_total_limit_reached');
            }
            if ($locked->getPerUserLimit() !== null && ($counts['userClaimedCount'] ?? 0) + $quantity > $locked->getPerUserLimit()) {
                throw new CouponException('coupon_activity_user_limit_reached');
            }
            $issued = [];
            for ($index = 0; $index < $quantity; $index++) {
                $userCoupon = $this->issuer->issue(
                    $coupon,
                    $user,
                    [
                        'source' => 'lottery',
                        'couponActivityUuid' => $locked->getUuid(),
                        'sourceReference' => $sourceReference,
                    ],
                    $now,
                    true,
                );
                $this->em->persist(new CouponActivityClaim($locked, $user, '', $userCoupon->getUuid(), $now, 'lottery', $sourceReference));
                $issued[] = $userCoupon;
            }
            $this->em->flush();
            return $issued;
        });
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
            throw $error;
        }
    }

    private function lockedActivity(string $uuid): CouponActivity
    {
        $query = $this->em->getRepository(CouponActivity::class)->createQueryBuilder('activity')
            ->where('activity.uuid = :uuid')
            ->setParameter('uuid', strtolower($uuid))
            ->getQuery();
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform
            && $this->em->getConnection()->isTransactionActive()) {
            $query->setLockMode(LockMode::PESSIMISTIC_WRITE)->setHint(Query::HINT_REFRESH, true);
        }
        $locked = $query->getOneOrNullResult();
        if (!$locked instanceof CouponActivity) {
            throw new CouponException('coupon_activity_not_found');
        }
        return $locked;
    }

    /**
     * Count claims per activity using grouped queries to avoid per-row list queries.
     * Inside a write transaction, locking reads ensure MySQL REPEATABLE READ callers
     * observe claims committed before the activity row lock was acquired.
     *
     * @param list<CouponActivity> $activities
     * @return array<string, array{claimedCount: int, userClaimedCount: ?int, ipClaimedCount: ?int}>
     */
    private function claimCounts(array $activities, ?User $user, ?string $ip): array
    {
        $idToUuid = [];
        $hasUser = $user instanceof User && $user->getId() !== null;
        foreach ($activities as $activity) {
            $activityId = $activity->getId();
            if ($activityId !== null) {
                $idToUuid[$activityId] = $activity->getUuid();
            }
        }
        $totalCounts = [];
        $userCounts = [];
        $ipCounts = [];
        if ($idToUuid !== []) {
            $ids = array_keys($idToUuid);
            $totalQuery = $this->groupedClaimCountQuery($ids);
            foreach ($this->currentRead($totalQuery->getQuery())->getScalarResult() as $row) {
                $uuid = $idToUuid[(int) $row['activityId']] ?? null;
                if ($uuid !== null) {
                    $totalCounts[$uuid] = (int) $row['metric'];
                }
            }

            if ($hasUser) {
                $userQuery = $this->groupedClaimCountQuery($ids)
                    ->andWhere('claim.user = :user')
                    ->setParameter('user', $user);
                foreach ($this->currentRead($userQuery->getQuery())->getScalarResult() as $row) {
                    $uuid = $idToUuid[(int) $row['activityId']] ?? null;
                    if ($uuid !== null) {
                        $userCounts[$uuid] = (int) $row['metric'];
                    }
                }
            }

            if ($ip !== null) {
                $ipQuery = $this->groupedClaimCountQuery($ids)
                    ->andWhere('claim.ipAddress = :ip')
                    ->andWhere('claim.source = :source')
                    ->setParameter('ip', $ip)
                    ->setParameter('source', 'claim');
                foreach ($this->currentRead($ipQuery->getQuery())->getScalarResult() as $row) {
                    $uuid = $idToUuid[(int) $row['activityId']] ?? null;
                    if ($uuid !== null) {
                        $ipCounts[$uuid] = (int) $row['metric'];
                    }
                }
            }
        }

        $counts = [];
        foreach ($activities as $activity) {
            $uuid = $activity->getUuid();
            $counts[$uuid] = [
                'claimedCount' => $totalCounts[$uuid] ?? 0,
                'userClaimedCount' => $hasUser ? ($userCounts[$uuid] ?? 0) : null,
                'ipClaimedCount' => $ip !== null ? ($ipCounts[$uuid] ?? 0) : null,
            ];
        }
        return $counts;
    }

    /**
     * @param list<int> $activityIds
     */
    private function groupedClaimCountQuery(array $activityIds): \Doctrine\ORM\QueryBuilder
    {
        return $this->em->createQueryBuilder()
            ->select('IDENTITY(claim.activity) AS activityId, COUNT(claim.id) AS metric')
            ->from(CouponActivityClaim::class, 'claim')
            ->where('claim.activity IN (:activities)')
            ->setParameter('activities', $activityIds)
            ->groupBy('claim.activity');
    }

    /**
     * @param array<int, User> $users
     * @return array<int, int>
     */
    private function userClaimCounts(CouponActivity $activity, array $users): array
    {
        $userIds = [];
        foreach ($users as $user) {
            $userId = $user->getId();
            if ($userId !== null) {
                $userIds[] = $userId;
            }
        }
        if ($userIds === []) {
            return [];
        }
        $query = $this->em->createQueryBuilder()
            ->select('IDENTITY(claim.user) AS userId, COUNT(claim.id) AS metric')
            ->from(CouponActivityClaim::class, 'claim')
            ->where('claim.activity = :activity')
            ->andWhere('claim.user IN (:users)')
            ->setParameter('activity', $activity)
            ->setParameter('users', $userIds)
            ->groupBy('claim.user')
            ->getQuery();
        $counts = [];
        foreach ($this->currentRead($query)->getScalarResult() as $row) {
            $counts[(int) $row['userId']] = (int) $row['metric'];
        }
        return $counts;
    }

    /**
     * @template TKey of array-key|null
     * @template TResult
     * @param Query<TKey, TResult> $query
     * @return Query<TKey, TResult>
     */
    private function currentRead(Query $query): Query
    {
        // A plain SELECT can use an older MySQL REPEATABLE READ snapshot even after
        // waiting for the activity row lock. Limit checks must use current reads.
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform
            && $this->em->getConnection()->isTransactionActive()) {
            $query->setLockMode(LockMode::PESSIMISTIC_WRITE);
        }
        return $query;
    }
}
