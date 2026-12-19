<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Type;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Service\CouponActivityClaimer;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('ns.lottery.reward_handler')]
final class CouponRewardHandler implements LotteryRewardHandlerInterface
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly CouponActivityClaimer $claimer,
    ) {}

    public static function type(): string
    {
        return 'coupon';
    }

    public function isOnline(): bool
    {
        return true;
    }

    public function validateConfig(array $input): array
    {
        foreach (array_keys($input) as $key) {
            if (!in_array($key, ['couponActivityUuid', 'quantity'], true)) {
                throw new LotteryException('lottery_reward_invalid_config', 400, 'Unknown coupon reward field.');
            }
        }
        $raw = $input['couponActivityUuid'] ?? null;
        if (!is_string($raw) || !UUID::is_valid(strtolower(trim($raw)))) {
            throw new LotteryException('lottery_reward_invalid_config', 400, 'Coupon activity UUID is required.');
        }
        $activityUuid = strtolower(trim($raw));
        $quantity = $input['quantity'] ?? 1;
        if (!is_int($quantity) || $quantity < 1 || $quantity > 100) {
            throw new LotteryException('lottery_reward_invalid_config', 400, 'Coupon reward quantity must be an integer between 1 and 100.');
        }
        $activity = $this->activity($activityUuid);
        if (!$activity instanceof CouponActivity) {
            throw new LotteryException('lottery_reward_unavailable', 400, 'Coupon activity not found.');
        }
        if (!$activity->allowsIssuanceChannel(CouponActivity::CHANNEL_LOTTERY)) {
            throw new LotteryException('lottery_reward_unavailable', 400, 'Coupon activity does not allow lottery issuance.');
        }
        return ['couponActivityUuid' => $activityUuid, 'quantity' => $quantity];
    }

    public function describe(array $config): array
    {
        $activity = $this->activity((string) ($config['couponActivityUuid'] ?? ''));
        $coupon = $activity?->getCoupon();
        $label = $coupon?->getName() ?? $activity?->getName() ?? 'Coupon';
        $quantity = is_int($config['quantity'] ?? null) ? $config['quantity'] : 1;
        return ['label' => $label, 'quantity' => $quantity];
    }

    public function availability(array $config, User $user, \DateTimeImmutable $now): ?string
    {
        $activity = $this->activity((string) ($config['couponActivityUuid'] ?? ''));
        if (!$activity instanceof CouponActivity) {
            return 'lottery_reward_unavailable';
        }
        $quantity = is_int($config['quantity'] ?? null) ? $config['quantity'] : 1;
        $result = $this->claimer->lotteryEligibility($activity, $user, $quantity, $now);
        return $result['available'] ? null : ($result['reason'] ?? 'lottery_reward_unavailable');
    }

    public function grant(array $config, User $user, string $sourceReference, \DateTimeImmutable $now): array
    {
        $activity = $this->activity((string) ($config['couponActivityUuid'] ?? ''));
        if (!$activity instanceof CouponActivity) {
            throw new LotteryException('lottery_reward_unavailable', 409, 'Coupon activity not found.');
        }
        $quantity = is_int($config['quantity'] ?? null) ? $config['quantity'] : 1;
        try {
            $userCoupons = $this->claimer->issueForLottery($activity, $user, $quantity, $sourceReference, $now);
        } catch (CouponException $error) {
            throw new LotteryException('lottery_reward_unavailable', 409, $error->getMessage());
        }
        return ['userCouponUuids' => array_map(static fn($coupon): string => $coupon->getUuid(), $userCoupons)];
    }

    private function activity(string $uuid): ?CouponActivity
    {
        $uuid = strtolower(trim($uuid));
        if (!UUID::is_valid($uuid)) {
            return null;
        }
        $activity = $this->em->getRepository(CouponActivity::class)->findOneBy(['uuid' => $uuid]);
        return $activity instanceof CouponActivity ? $activity : null;
    }
}
