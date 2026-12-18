<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Entity;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'coupon_user_coupon')]
#[ORM\UniqueConstraint(name: 'uniq_coupon_user_coupon_uuid', columns: ['uuid'])]
#[ORM\Index(name: 'idx_coupon_user_coupon_user_status', columns: ['user_id', 'status'])]
#[ORM\Index(name: 'idx_coupon_user_coupon_locked_order', columns: ['locked_order_uuid'])]
class UserCoupon
{
    public const STATUS_AVAILABLE = 'available';
    public const STATUS_LOCKED = 'locked';
    public const STATUS_REDEEMED = 'redeemed';
    public const STATUS_VOID = 'void';

    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\Column(type: 'string', length: 36, unique: true)]
    private string $uuid;

    #[ORM\ManyToOne(targetEntity: Coupon::class)]
    #[ORM\JoinColumn(name: 'coupon_id', referencedColumnName: 'id', nullable: false, onDelete: 'RESTRICT')]
    private Coupon $coupon;

    #[ORM\ManyToOne(targetEntity: User::class)]
    #[ORM\JoinColumn(name: 'user_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private User $user;

    #[ORM\Column(type: 'string', length: 50)]
    private string $type = '';

    /** @var array<string, mixed> */
    #[ORM\Column(type: 'json')]
    private array $config = [];

    #[ORM\Column(type: 'string', length: 50, options: ['default' => ''])]
    private string $storeCode = '';

    #[ORM\Column(type: 'string', length: 20, options: ['default' => 'available'])]
    private string $status = self::STATUS_AVAILABLE;

    #[ORM\Column(type: 'datetime_immutable')]
    private \DateTimeImmutable $validFrom;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $validUntil = null;

    #[ORM\Column(type: 'string', length: 36, nullable: true)]
    private ?string $lockedOrderUuid = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $lockedAt = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $redeemedAt = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $voidedAt = null;

    #[ORM\Column(type: 'datetime_immutable')]
    private \DateTimeImmutable $issuedAt;

    /** @var array<string, mixed>|null */
    #[ORM\Column(type: 'json', nullable: true)]
    private ?array $metadata = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $updatedAt = null;

    /** @param array<string, mixed> $config */
    public function __construct(Coupon $coupon, User $user, string $type, array $config, string $storeCode, \DateTimeImmutable $validFrom, ?\DateTimeImmutable $validUntil, ?\DateTimeImmutable $issuedAt = null)
    {
        $this->uuid = UUID::v4();
        $this->coupon = $coupon;
        $this->user = $user;
        $this->type = $type;
        $this->config = $config;
        $this->storeCode = $storeCode;
        $this->validFrom = $validFrom;
        $this->validUntil = $validUntil;
        $this->issuedAt = $issuedAt ?? $validFrom;
    }

    public function __toString(): string
    {
        return $this->uuid;
    }

    public function getId(): ?int { return $this->id; }
    public function getUuid(): string { return $this->uuid; }
    public function getCoupon(): Coupon { return $this->coupon; }
    public function getUser(): User { return $this->user; }
    public function getType(): string { return $this->type; }
    /** @return array<string, mixed> */
    public function getConfig(): array { return $this->config; }
    public function getStoreCode(): string { return $this->storeCode; }
    public function getStatus(): string { return $this->status; }
    public function getValidFrom(): \DateTimeImmutable { return $this->validFrom; }
    public function getValidUntil(): ?\DateTimeImmutable { return $this->validUntil; }
    public function getLockedOrderUuid(): ?string { return $this->lockedOrderUuid; }
    public function getLockedAt(): ?\DateTimeImmutable { return $this->lockedAt; }
    public function getRedeemedAt(): ?\DateTimeImmutable { return $this->redeemedAt; }
    public function getVoidedAt(): ?\DateTimeImmutable { return $this->voidedAt; }
    public function getIssuedAt(): \DateTimeImmutable { return $this->issuedAt; }
    /** @return array<string, mixed>|null */
    public function getMetadata(): ?array { return $this->metadata; }
    /** @param array<string, mixed>|null $metadata */
    public function setMetadata(?array $metadata): self { $this->metadata = $metadata; return $this->touch(); }
    public function getUpdatedAt(): ?\DateTimeImmutable { return $this->updatedAt; }

    public function isValidAt(\DateTimeImmutable $now): bool
    {
        if ($now < $this->validFrom) {
            return false;
        }
        return $this->validUntil === null || $now <= $this->validUntil;
    }

    public function isExpiredAt(\DateTimeImmutable $now): bool
    {
        return $this->validUntil !== null && $now > $this->validUntil;
    }

    public function lock(string $orderUuid, \DateTimeImmutable $now): void
    {
        if ($this->status !== self::STATUS_AVAILABLE) {
            throw new \LogicException('coupon_not_available');
        }
        if (!$this->isValidAt($now)) {
            throw new \LogicException('coupon_expired');
        }
        $this->status = self::STATUS_LOCKED;
        $this->lockedOrderUuid = $orderUuid;
        $this->lockedAt = $now;
        $this->touch();
    }

    public function release(\DateTimeImmutable $now): void
    {
        if ($this->status !== self::STATUS_LOCKED) {
            throw new \LogicException('coupon_not_locked');
        }
        $this->lockedOrderUuid = null;
        $this->lockedAt = null;
        if ($this->isValidAt($now)) {
            $this->status = self::STATUS_AVAILABLE;
        } else {
            $this->status = self::STATUS_VOID;
            $this->voidedAt = $now;
        }
        $this->touch();
    }

    public function redeem(\DateTimeImmutable $now): void
    {
        if ($this->status !== self::STATUS_LOCKED) {
            throw new \LogicException('coupon_not_locked');
        }
        $this->status = self::STATUS_REDEEMED;
        $this->redeemedAt = $now;
        $this->touch();
    }

    public function transferTo(User $user, \DateTimeImmutable $now): void
    {
        if ($this->status !== self::STATUS_AVAILABLE) {
            throw new \LogicException('coupon_transfer_unavailable');
        }
        if ($now < $this->validFrom) {
            throw new \LogicException('coupon_not_yet_valid');
        }
        if ($this->isExpiredAt($now)) {
            throw new \LogicException('coupon_expired');
        }
        $this->user = $user;
        $this->touch();
    }

    public function void(\DateTimeImmutable $now): void
    {
        if ($this->status === self::STATUS_REDEEMED) {
            throw new \LogicException('coupon_already_redeemed');
        }
        if ($this->status === self::STATUS_LOCKED) {
            throw new \LogicException('coupon_locked_by_order');
        }
        if ($this->status === self::STATUS_VOID) {
            return;
        }
        $this->status = self::STATUS_VOID;
        $this->voidedAt = $now;
        $this->touch();
    }

    public function derivedStatus(\DateTimeImmutable $now): string
    {
        if ($this->status === self::STATUS_AVAILABLE && !$this->isValidAt($now)) {
            return 'expired';
        }
        return $this->status;
    }

    private function touch(): self
    {
        $this->updatedAt = new \DateTimeImmutable();
        return $this;
    }
}
