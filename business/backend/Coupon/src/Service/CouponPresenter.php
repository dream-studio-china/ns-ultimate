<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Identity\Entity\User;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use NsUltimate\Business\Coupon\Entity\CouponActivityClaim;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Type\CouponTypeRegistry;

final class CouponPresenter
{
    public function __construct(
        private readonly CouponTypeRegistry $types,
        private readonly CouponActivityClaimer $claimer,
    ) {}

    /** @return array<string, mixed> */
    public function coupon(Coupon $coupon): array
    {
        $description = null;
        if ($this->types->has($coupon->getType())) {
            try {
                $description = $this->types->get($coupon->getType())->describe($coupon->getConfig());
            } catch (\Throwable) {
                $description = null;
            }
        }
        return [
            'id' => $coupon->getId(),
            'uuid' => $coupon->getUuid(),
            'name' => $coupon->getName(),
            'description' => $coupon->getDescription(),
            'type' => $coupon->getType(),
            'config' => $coupon->getConfig(),
            'typeDescription' => $description,
            'storeCode' => $coupon->getStoreCode(),
            'enabled' => $coupon->isEnabled(),
            'validDays' => $coupon->getValidDays(),
            'validUntil' => $this->date($coupon->getValidUntil()),
            'createdAt' => $this->date($coupon->getCreatedAt()),
            'updatedAt' => $this->date($coupon->getUpdatedAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function userCoupon(UserCoupon $userCoupon, ?\DateTimeImmutable $now = null, ?bool $canDelete = null): array
    {
        $result = $this->userCouponFields($userCoupon, $now);
        $result['metadata'] = $userCoupon->getMetadata();
        if ($canDelete !== null) {
            $result['canDelete'] = $canDelete;
        }
        return $result;
    }

    /** Customer-facing projection; internal audit metadata remains administrator-only. */
    /** @return array<string, mixed> */
    public function customerUserCoupon(UserCoupon $userCoupon, ?\DateTimeImmutable $now = null): array
    {
        return $this->userCouponFields($userCoupon, $now);
    }

    /** @return array<string, mixed> */
    private function userCouponFields(UserCoupon $userCoupon, ?\DateTimeImmutable $now = null): array
    {
        $now ??= new \DateTimeImmutable();
        $coupon = $userCoupon->getCoupon();
        $user = $userCoupon->getUser();
        return [
            'id' => $userCoupon->getId(),
            'uuid' => $userCoupon->getUuid(),
            'couponUuid' => $coupon->getUuid(),
            'couponName' => $coupon->getName(),
            'userUuid' => $user->getUuid(),
            'username' => $user->getUsername(),
            'type' => $userCoupon->getType(),
            'config' => $userCoupon->getConfig(),
            'storeCode' => $userCoupon->getStoreCode(),
            'status' => $userCoupon->derivedStatus($now),
            'storedStatus' => $userCoupon->getStatus(),
            'validFrom' => $this->date($userCoupon->getValidFrom()),
            'validUntil' => $this->date($userCoupon->getValidUntil()),
            'lockedOrderUuid' => $userCoupon->getLockedOrderUuid(),
            'lockedAt' => $this->date($userCoupon->getLockedAt()),
            'redeemedAt' => $this->date($userCoupon->getRedeemedAt()),
            'voidedAt' => $this->date($userCoupon->getVoidedAt()),
            'issuedAt' => $this->date($userCoupon->getIssuedAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function redemption(CouponRedemption $redemption): array
    {
        return [
            'id' => $redemption->getId(),
            'uuid' => $redemption->getUuid(),
            'userCouponUuid' => $redemption->getUserCoupon()->getUuid(),
            'orderUuid' => $redemption->getOrderUuid(),
            'status' => $redemption->getStatus(),
            'discountAmount' => $redemption->getDiscountAmount(),
            'currency' => $redemption->getCurrency(),
            'type' => $redemption->getType(),
            'config' => $redemption->getConfig(),
            'couponName' => $redemption->getCouponName(),
            'lockedAt' => $this->date($redemption->getLockedAt()),
            'redeemedAt' => $this->date($redemption->getRedeemedAt()),
            'releasedAt' => $this->date($redemption->getReleasedAt()),
            'refundedAt' => $this->date($redemption->getRefundedAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function activity(CouponActivity $activity, ?\DateTimeImmutable $now = null): array
    {
        return $this->activities([$activity], null, null, $now)[0];
    }

    /** @return array<string, mixed> */
    public function activityForUser(CouponActivity $activity, User $user, ?string $ip, ?\DateTimeImmutable $now = null): array
    {
        return $this->activities([$activity], $user, $ip, $now)[0];
    }

    /**
     * @param list<CouponActivity> $activities
     * @return list<array<string, mixed>>
     */
    public function activities(array $activities, ?User $user = null, ?string $ip = null, ?\DateTimeImmutable $now = null): array
    {
        $now ??= new \DateTimeImmutable();
        $eligibilities = $this->claimer->eligibilityForActivities($activities, $user, $ip, $now);
        $rows = [];
        foreach ($activities as $activity) {
            $eligibility = $eligibilities[$activity->getUuid()];
            $row = $this->activityData($activity, $eligibility);
            if ($user instanceof User) {
                $row += [
                    'canClaim' => $eligibility['canClaim'],
                    'reason' => $eligibility['reason'],
                    'userClaimedCount' => $eligibility['userClaimedCount'],
                    'ipClaimedCount' => $eligibility['ipClaimedCount'],
                ];
            }
            $rows[] = $row;
        }
        return $rows;
    }

    /**
     * @param array{claimedCount: int, remaining: ?int} $eligibility
     * @return array<string, mixed>
     */
    private function activityData(CouponActivity $activity, array $eligibility): array
    {
        $coupon = $activity->getCoupon();
        return [
            'id' => $activity->getId(),
            'uuid' => $activity->getUuid(),
            'name' => $activity->getName(),
            'description' => $activity->getDescription(),
            'couponId' => $coupon?->getId(),
            'couponUuid' => $coupon?->getUuid(),
            'couponName' => $coupon?->getName(),
            'couponType' => $coupon?->getType(),
            'storeCode' => $coupon?->getStoreCode(),
            'enabled' => $activity->isEnabled(),
            'startTime' => $this->date($activity->getStartTime()),
            'endTime' => $this->date($activity->getEndTime()),
            'totalLimit' => $activity->getTotalLimit(),
            'perUserLimit' => $activity->getPerUserLimit(),
            'perIpLimit' => $activity->getPerIpLimit(),
            'issuanceChannels' => $activity->getIssuanceChannels(),
            'claimedCount' => $eligibility['claimedCount'],
            'remaining' => $eligibility['remaining'],
            'createdAt' => $this->date($activity->getCreatedAt()),
            'updatedAt' => $this->date($activity->getUpdatedAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function activityClaim(CouponActivityClaim $claim): array
    {
        $activity = $claim->getActivity();
        $user = $claim->getUser();
        return [
            'id' => $claim->getId(),
            'uuid' => $claim->getUuid(),
            'activityUuid' => $activity->getUuid(),
            'activityName' => $activity->getName(),
            'userUuid' => $user->getUuid(),
            'username' => $user->getUsername(),
            'ipAddress' => $claim->getIpAddress(),
            'userCouponUuid' => $claim->getUserCouponUuid(),
            'source' => $claim->getSource(),
            'sourceReference' => $claim->getSourceReference(),
            'claimedAt' => $this->date($claim->getClaimedAt()),
        ];
    }

    private function date(?\DateTimeInterface $date): ?string
    {
        return $date?->format(\DATE_ATOM);
    }
}
