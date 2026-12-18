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

/** Claim eligibility, limits and transactional self-claim issuance. */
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
            $ipClaimed = (int) $repository->count(['activity' => $activity, 'ipAddress' => $ip]);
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
        $connection = $this->em->getConnection();
        $ownsTransaction = !$connection->isTransactionActive();
        if ($ownsTransaction) {
            $connection->beginTransaction();
        }
        try {
            $locked = $this->em->getRepository(CouponActivity::class)->findOneBy(['uuid' => $activity->getUuid()]);
            if (!$locked instanceof CouponActivity) {
                throw new CouponException('coupon_activity_not_found');
            }
            if (!$connection->getDatabasePlatform() instanceof SQLitePlatform) {
                $this->em->refresh($locked, LockMode::PESSIMISTIC_WRITE);
            }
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
            $this->em->persist(new CouponActivityClaim($locked, $user, $ip, $userCoupon->getUuid(), $now));
            $this->em->flush();
            if ($ownsTransaction) {
                $connection->commit();
            }
            return $userCoupon;
        } catch (\Throwable $error) {
            if ($ownsTransaction && $connection->isTransactionActive()) {
                $connection->rollBack();
            }
            throw $error;
        }
    }
}
