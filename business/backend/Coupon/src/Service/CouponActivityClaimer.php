<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Identity\Entity\User;
use Doctrine\DBAL\LockMode;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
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
        $now ??= new \DateTimeImmutable();
        $ip = $ip === null ? null : $this->normalizeIp($ip);
        $repository = $this->em->getRepository(CouponActivityClaim::class);
        $claimed = (int) $repository->count(['activity' => $activity]);
        $userClaimed = null;
        $ipClaimed = null;
        if ($user instanceof User && $user->getId() !== null) {
            $userClaimed = (int) $repository->count(['activity' => $activity, 'user' => $user]);
        }
        if ($ip !== null) {
            $ipClaimed = (int) $repository->count(['activity' => $activity, 'ipAddress' => $ip, 'source' => 'claim']);
        }
        $remaining = $activity->getTotalLimit() === null ? null : max(0, $activity->getTotalLimit() - $claimed);

        $reason = null;
        if (!$activity->isEnabled()) {
            $reason = 'coupon_activity_disabled';
        } elseif (!$activity->getCoupon()?->isEnabled()) {
            $reason = 'coupon_definition_disabled';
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

        return [
            'canClaim' => $reason === null,
            'reason' => $reason,
            'claimedCount' => $claimed,
            'remaining' => $remaining,
            'userClaimedCount' => $userClaimed,
            'ipClaimedCount' => $ipClaimed,
        ];
    }

    public function claim(CouponActivity $activity, User $user, ?string $ip, ?\DateTimeImmutable $now = null): UserCoupon
    {
        $now ??= new \DateTimeImmutable();
        $ip = $this->normalizeIp($ip);
        return $this->inTransaction(function () use ($activity, $user, $ip, $now): UserCoupon {
            $locked = $this->lockedActivity($activity->getUuid());
            $eligibility = $this->eligibility($locked, $user, $ip, $now);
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
            $coupon = $locked->getCoupon();
            if ($coupon === null) {
                throw new CouponException('coupon_activity_coupon_missing');
            }
            if (!$coupon->isEnabled()) {
                throw new CouponException('coupon_definition_disabled');
            }
            if ($locked->getStartTime() !== null && $now < $locked->getStartTime()) {
                throw new CouponException('coupon_activity_not_started');
            }
            if ($locked->getEndTime() !== null && $now > $locked->getEndTime()) {
                throw new CouponException('coupon_activity_ended');
            }
            $repository = $this->em->getRepository(CouponActivityClaim::class);
            $claimed = (int) $repository->count(['activity' => $locked]);
            if ($locked->getTotalLimit() !== null && $claimed + count($unique) > $locked->getTotalLimit()) {
                throw new CouponException('coupon_activity_total_limit_reached');
            }
            if ($locked->getPerUserLimit() !== null) {
                foreach ($unique as $user) {
                    $existing = (int) $repository->count(['activity' => $locked, 'user' => $user]);
                    if ($existing + 1 > $locked->getPerUserLimit()) {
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
        $locked = $this->em->getRepository(CouponActivity::class)->findOneBy(['uuid' => $uuid]);
        if (!$locked instanceof CouponActivity) {
            throw new CouponException('coupon_activity_not_found');
        }
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform
            && $this->em->getConnection()->isTransactionActive()) {
            $this->em->refresh($locked, LockMode::PESSIMISTIC_WRITE);
        }
        return $locked;
    }
}
