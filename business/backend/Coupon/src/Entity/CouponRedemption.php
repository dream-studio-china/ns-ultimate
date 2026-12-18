<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Entity;

use App\Core\Utils\UUID;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity(repositoryClass: \NsUltimate\Business\Coupon\Repository\CouponRedemptionRepository::class)]
#[ORM\Table(name: 'coupon_redemption')]
#[ORM\UniqueConstraint(name: 'uniq_coupon_redemption_uuid', columns: ['uuid'])]
#[ORM\UniqueConstraint(name: 'uniq_coupon_redemption_coupon_order', columns: ['user_coupon_id', 'order_uuid'])]
#[ORM\Index(name: 'idx_coupon_redemption_order', columns: ['order_uuid', 'status'])]
class CouponRedemption
{
    public const STATUS_LOCKED = 'locked';
    public const STATUS_REDEEMED = 'redeemed';
    public const STATUS_RELEASED = 'released';
    public const STATUS_REFUNDED = 'refunded';

    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\Column(type: 'string', length: 36, unique: true)]
    private string $uuid;

    #[ORM\ManyToOne(targetEntity: UserCoupon::class)]
    #[ORM\JoinColumn(name: 'user_coupon_id', referencedColumnName: 'id', nullable: false, onDelete: 'RESTRICT')]
    private UserCoupon $userCoupon;

    #[ORM\Column(type: 'string', length: 36)]
    private string $orderUuid;

    #[ORM\Column(type: 'string', length: 20)]
    private string $status = self::STATUS_LOCKED;

    #[ORM\Column(type: 'integer')]
    private int $discountAmount = 0;

    #[ORM\Column(type: 'string', length: 3)]
    private string $currency = 'CNY';

    #[ORM\Column(type: 'string', length: 50)]
    private string $type = '';

    /** @var array<string, mixed> */
    #[ORM\Column(type: 'json')]
    private array $config = [];

    #[ORM\Column(type: 'string', length: 120)]
    private string $couponName = '';

    #[ORM\Column(type: 'datetime_immutable')]
    private \DateTimeImmutable $lockedAt;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $redeemedAt = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $releasedAt = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $refundedAt = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $updatedAt = null;

    /** @param array<string, mixed> $config */
    public function __construct(UserCoupon $userCoupon, string $orderUuid, int $discountAmount, string $currency, string $type, array $config, string $couponName, \DateTimeImmutable $lockedAt)
    {
        $this->uuid = UUID::v4();
        $this->userCoupon = $userCoupon;
        $this->orderUuid = $orderUuid;
        $this->discountAmount = $discountAmount;
        $this->currency = $currency;
        $this->type = $type;
        $this->config = $config;
        $this->couponName = $couponName;
        $this->lockedAt = $lockedAt;
    }

    public function getId(): ?int { return $this->id; }
    public function getUuid(): string { return $this->uuid; }
    public function getUserCoupon(): UserCoupon { return $this->userCoupon; }
    public function getOrderUuid(): string { return $this->orderUuid; }
    public function getStatus(): string { return $this->status; }
    public function getDiscountAmount(): int { return $this->discountAmount; }
    public function getCurrency(): string { return $this->currency; }
    public function getType(): string { return $this->type; }
    /** @return array<string, mixed> */
    public function getConfig(): array { return $this->config; }
    public function getCouponName(): string { return $this->couponName; }
    public function getLockedAt(): \DateTimeImmutable { return $this->lockedAt; }
    public function getRedeemedAt(): ?\DateTimeImmutable { return $this->redeemedAt; }
    public function getReleasedAt(): ?\DateTimeImmutable { return $this->releasedAt; }
    public function getRefundedAt(): ?\DateTimeImmutable { return $this->refundedAt; }
    public function getUpdatedAt(): ?\DateTimeImmutable { return $this->updatedAt; }

    public function redeem(\DateTimeImmutable $now): void
    {
        if ($this->status === self::STATUS_REDEEMED) {
            return;
        }
        if ($this->status !== self::STATUS_LOCKED) {
            throw new \LogicException('coupon_redemption_not_locked');
        }
        $this->status = self::STATUS_REDEEMED;
        $this->redeemedAt = $now;
        $this->touch();
    }

    public function release(\DateTimeImmutable $now): void
    {
        if ($this->status !== self::STATUS_LOCKED) {
            return;
        }
        $this->status = self::STATUS_RELEASED;
        $this->releasedAt = $now;
        $this->touch();
    }

    public function refund(\DateTimeImmutable $now): void
    {
        if ($this->status === self::STATUS_REFUNDED) {
            return;
        }
        if ($this->status === self::STATUS_RELEASED) {
            return;
        }
        $this->status = self::STATUS_REFUNDED;
        $this->refundedAt = $now;
        $this->touch();
    }

    private function touch(): self
    {
        $this->updatedAt = new \DateTimeImmutable();
        return $this;
    }
}
