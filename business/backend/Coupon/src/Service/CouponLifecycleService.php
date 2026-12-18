<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Identity\Entity\User;
use App\Trade\Entity\Order;
use Doctrine\DBAL\LockMode;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Coupon\Entity\CouponRedemption;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Exception\CouponException;

final class CouponLifecycleService
{
    public function __construct(private readonly EntityManagerInterface $em) {}

    /**
     * @param array<string, mixed> $snapshot
     */
    public function lockForOrder(Order $order, array $snapshot): CouponRedemption
    {
        $uuid = $snapshot['userCouponUuid'] ?? null;
        if (!is_string($uuid)) {
            throw new CouponException('coupon_invalid_snapshot');
        }
        $userCoupon = $this->lockedCoupon($uuid);
        if (!$userCoupon instanceof UserCoupon) {
            throw new CouponException('coupon_not_found');
        }
        $orderUser = $order->getUser();
        if ($orderUser === null || $orderUser->getId() === null || $userCoupon->getUser()->getId() !== $orderUser->getId()) {
            throw new CouponException('coupon_not_owned');
        }
        $existing = $this->em->getRepository(CouponRedemption::class)->findOneBy([
            'userCoupon' => $userCoupon,
            'orderUuid' => $order->getUuid(),
        ]);
        if ($existing instanceof CouponRedemption) {
            return $existing;
        }
        $now = new \DateTimeImmutable();
        if ($userCoupon->getStatus() !== UserCoupon::STATUS_AVAILABLE) {
            throw new CouponException('coupon_not_available');
        }
        if ($now < $userCoupon->getValidFrom()) {
            throw new CouponException('coupon_not_yet_valid');
        }
        if ($userCoupon->isExpiredAt($now)) {
            throw new CouponException('coupon_expired');
        }
        $metadata = $order->getMetadata() ?? [];
        $storeCode = is_array($metadata['_store'] ?? null) ? (string) ($metadata['_store']['code'] ?? '') : '';
        if ($userCoupon->getStoreCode() !== '' && $userCoupon->getStoreCode() !== $storeCode) {
            throw new CouponException('coupon_store_mismatch');
        }
        $currency = $snapshot['currency'] ?? null;
        $amount = $snapshot['discountAmount'] ?? null;
        if (!is_int($amount) || $amount < 0 || !is_string($currency) || strtoupper($currency) !== strtoupper($order->getCurrency())) {
            throw new CouponException('coupon_currency_mismatch');
        }
        try {
            $userCoupon->lock($order->getUuid(), $now);
        } catch (\LogicException $error) {
            throw new CouponException($error->getMessage());
        }
        $redemption = new CouponRedemption(
            $userCoupon,
            $order->getUuid(),
            $amount,
            $currency,
            $userCoupon->getType(),
            $userCoupon->getConfig(),
            $userCoupon->getCoupon()->getName(),
            $now,
        );
        $this->em->persist($redemption);
        return $redemption;
    }

    public function redeemForOrder(Order $order, bool $flush = false): void
    {
        $now = new \DateTimeImmutable();
        $changed = false;
        foreach ($this->redemptionsForOrder($order) as $redemption) {
            if ($redemption->getStatus() === CouponRedemption::STATUS_REDEEMED) {
                continue;
            }
            if ($redemption->getStatus() !== CouponRedemption::STATUS_LOCKED) {
                continue;
            }
            $userCoupon = $this->lockedCoupon($redemption->getUserCoupon()->getUuid());
            if (!$userCoupon instanceof UserCoupon) {
                continue;
            }
            if ($userCoupon->getStatus() === UserCoupon::STATUS_LOCKED && $userCoupon->getLockedOrderUuid() === $order->getUuid()) {
                $userCoupon->redeem($now);
            } elseif ($userCoupon->getStatus() !== UserCoupon::STATUS_REDEEMED) {
                continue;
            }
            $redemption->redeem($now);
            $changed = true;
        }
        if ($changed && $flush) {
            $this->em->flush();
        }
    }

    public function releaseForOrder(Order $order, bool $flush = false): void
    {
        $now = new \DateTimeImmutable();
        $changed = false;
        foreach ($this->redemptionsForOrder($order) as $redemption) {
            if ($redemption->getStatus() !== CouponRedemption::STATUS_LOCKED) {
                continue;
            }
            $userCoupon = $this->lockedCoupon($redemption->getUserCoupon()->getUuid());
            if ($userCoupon instanceof UserCoupon && $userCoupon->getStatus() === UserCoupon::STATUS_LOCKED && $userCoupon->getLockedOrderUuid() === $order->getUuid()) {
                $userCoupon->release($now);
            }
            $redemption->release($now);
            $changed = true;
        }
        if ($changed && $flush) {
            $this->em->flush();
        }
    }

    public function refundForOrder(Order $order, bool $flush = false): void
    {
        $now = new \DateTimeImmutable();
        $changed = false;
        foreach ($this->redemptionsForOrder($order) as $redemption) {
            if (in_array($redemption->getStatus(), [CouponRedemption::STATUS_RELEASED, CouponRedemption::STATUS_REFUNDED], true)) {
                continue;
            }
            $userCoupon = $this->lockedCoupon($redemption->getUserCoupon()->getUuid());
            if ($userCoupon instanceof UserCoupon && $userCoupon->getStatus() === UserCoupon::STATUS_LOCKED && $userCoupon->getLockedOrderUuid() === $order->getUuid()) {
                $userCoupon->redeem($now);
            }
            $redemption->refund($now);
            $changed = true;
        }
        if ($changed && $flush) {
            $this->em->flush();
        }
    }

    public function voidCoupon(UserCoupon $userCoupon, ?string $reason = null, ?\DateTimeImmutable $now = null, bool $flush = true): UserCoupon
    {
        return $this->withLockedCoupon($userCoupon->getUuid(), $flush, function (UserCoupon $managed) use ($reason, $now): UserCoupon {
            $now ??= new \DateTimeImmutable();
            try {
                $managed->void($now);
            } catch (\LogicException $error) {
                throw new CouponException($error->getMessage());
            }
            $redemptions = $this->em->getRepository(CouponRedemption::class)->findBy([
                'userCoupon' => $managed,
                'status' => CouponRedemption::STATUS_LOCKED,
            ]);
            foreach ($redemptions as $redemption) {
                $redemption->release($now);
            }
            if ($reason !== null) {
                $metadata = $managed->getMetadata() ?? [];
                $metadata['void_reason'] = $reason;
                $managed->setMetadata($metadata);
            }
            return $managed;
        });
    }

    public function transferCoupon(UserCoupon $userCoupon, User $target, ?string $reason = null, ?\DateTimeImmutable $now = null, bool $flush = true): UserCoupon
    {
        return $this->withLockedCoupon($userCoupon->getUuid(), $flush, function (UserCoupon $managed) use ($target, $reason, $now): UserCoupon {
            $now ??= new \DateTimeImmutable();
            $from = $managed->getUser();
            if ($from->getId() !== null && $from->getId() === $target->getId()) {
                throw new CouponException('coupon_transfer_same_user');
            }
            try {
                $managed->transferTo($target, $now);
            } catch (\LogicException $error) {
                throw new CouponException($error->getMessage());
            }
            $metadata = $managed->getMetadata() ?? [];
            $transfers = is_array($metadata['transfers'] ?? null) ? array_values($metadata['transfers']) : [];
            $transfers[] = [
                'fromUserUuid' => $from->getUuid(),
                'toUserUuid' => $target->getUuid(),
                'reason' => $reason,
                'at' => $now->format(\DATE_ATOM),
            ];
            if (count($transfers) > 20) {
                $transfers = array_slice($transfers, -20);
            }
            $metadata['transfers'] = $transfers;
            $managed->setMetadata($metadata);
            return $managed;
        });
    }

    public function deleteUnusedCoupon(UserCoupon $userCoupon, bool $flush = true): void
    {
        $this->withLockedCoupon($userCoupon->getUuid(), $flush, function (UserCoupon $managed): null {
            if (!in_array($managed->getStatus(), [UserCoupon::STATUS_AVAILABLE, UserCoupon::STATUS_VOID], true)) {
                throw new CouponException('user_coupon_not_deletable');
            }
            if ($this->em->getRepository(CouponRedemption::class)->count(['userCoupon' => $managed]) > 0) {
                throw new CouponException('user_coupon_not_deletable');
            }
            $this->em->remove($managed);
            return null;
        });
    }

    /**
     * @template T
     * @param callable(UserCoupon): T $callback
     * @return T
     */
    private function withLockedCoupon(string $uuid, bool $flush, callable $callback): mixed
    {
        $connection = $this->em->getConnection();
        $ownsTransaction = !$connection->isTransactionActive();
        if ($ownsTransaction) {
            $connection->beginTransaction();
        }
        try {
            $managed = $this->lockedCoupon($uuid);
            if (!$managed instanceof UserCoupon) {
                throw new CouponException('coupon_not_found');
            }
            $result = $callback($managed);
            if ($flush) {
                $this->em->flush();
            }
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

    /** @return list<CouponRedemption> */
    private function redemptionsForOrder(Order $order): array
    {
        return $this->em->getRepository(CouponRedemption::class)->findBy(['orderUuid' => $order->getUuid()]);
    }

    private function lockedCoupon(string $uuid): ?UserCoupon
    {
        $userCoupon = $this->em->getRepository(UserCoupon::class)->findOneBy(['uuid' => strtolower($uuid)]);
        if (!$userCoupon instanceof UserCoupon) {
            return null;
        }
        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform
            && $this->em->getConnection()->isTransactionActive()) {
            $this->em->refresh($userCoupon, LockMode::PESSIMISTIC_WRITE);
        }
        return $userCoupon;
    }
}
