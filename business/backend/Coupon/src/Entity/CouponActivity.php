<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Entity;

use App\Core\Utils\UUID;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'coupon_activity')]
#[ORM\UniqueConstraint(name: 'uniq_coupon_activity_uuid', columns: ['uuid'])]
#[ORM\Index(name: 'idx_coupon_activity_enabled', columns: ['enabled'])]
class CouponActivity
{
    public const CHANNEL_SELF_CLAIM = 'self_claim';
    public const CHANNEL_ADMIN = 'admin';
    public const CHANNEL_LOTTERY = 'lottery';
    /** @var list<string> */
    public const ALL_CHANNELS = [self::CHANNEL_SELF_CLAIM, self::CHANNEL_ADMIN, self::CHANNEL_LOTTERY];
    /** @var list<string> */
    public const DEFAULT_CHANNELS = [self::CHANNEL_SELF_CLAIM, self::CHANNEL_ADMIN];

    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\Column(type: 'string', length: 36, unique: true)]
    private string $uuid;

    #[ORM\Column(type: 'string', length: 120)]
    private string $name = '';

    #[ORM\Column(type: 'text', nullable: true)]
    private ?string $description = null;

    #[ORM\ManyToOne(targetEntity: Coupon::class)]
    #[ORM\JoinColumn(name: 'coupon_id', referencedColumnName: 'id', nullable: true, onDelete: 'RESTRICT')]
    private ?Coupon $coupon = null;

    #[ORM\Column(type: 'boolean', options: ['default' => false])]
    private bool $enabled = false;

    #[ORM\Column(name: 'start_time', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $startTime = null;

    #[ORM\Column(name: 'end_time', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $endTime = null;

    #[ORM\Column(name: 'total_limit', type: 'integer', nullable: true)]
    private ?int $totalLimit = null;

    #[ORM\Column(name: 'per_user_limit', type: 'integer', nullable: true)]
    private ?int $perUserLimit = null;

    #[ORM\Column(name: 'per_ip_limit', type: 'integer', nullable: true)]
    private ?int $perIpLimit = null;

    /** @var list<string>|null */
    #[ORM\Column(name: 'issuance_channels', type: 'json', nullable: true)]
    private ?array $issuanceChannels = self::DEFAULT_CHANNELS;

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    private \DateTimeImmutable $createdAt;

    #[ORM\Column(name: 'updated_at', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $updatedAt = null;

    public function __construct()
    {
        $this->uuid = UUID::v4();
        $this->createdAt = new \DateTimeImmutable();
    }

    public function __toString(): string
    {
        return $this->name;
    }

    public function getId(): ?int { return $this->id; }
    public function getUuid(): string { return $this->uuid; }
    public function getName(): string { return $this->name; }
    public function setName(string $name): self { $this->name = $name; return $this->touch(); }
    public function getDescription(): ?string { return $this->description; }
    public function setDescription(?string $description): self { $this->description = $description; return $this->touch(); }
    public function getCoupon(): ?Coupon { return $this->coupon; }
    public function setCoupon(?Coupon $coupon): self { $this->coupon = $coupon; return $this->touch(); }
    public function isEnabled(): bool { return $this->enabled; }
    public function getEnabled(): bool { return $this->enabled; }
    public function setEnabled(bool $enabled): self { $this->enabled = $enabled; return $this->touch(); }
    public function getStartTime(): ?\DateTimeImmutable { return $this->startTime; }
    public function setStartTime(?\DateTimeImmutable $startTime): self { $this->startTime = $startTime; return $this->touch(); }
    public function getEndTime(): ?\DateTimeImmutable { return $this->endTime; }
    public function setEndTime(?\DateTimeImmutable $endTime): self { $this->endTime = $endTime; return $this->touch(); }
    public function getTotalLimit(): ?int { return $this->totalLimit; }
    public function setTotalLimit(?int $totalLimit): self { $this->totalLimit = $totalLimit; return $this->touch(); }
    public function getPerUserLimit(): ?int { return $this->perUserLimit; }
    public function setPerUserLimit(?int $perUserLimit): self { $this->perUserLimit = $perUserLimit; return $this->touch(); }
    public function getPerIpLimit(): ?int { return $this->perIpLimit; }
    public function setPerIpLimit(?int $perIpLimit): self { $this->perIpLimit = $perIpLimit; return $this->touch(); }
    /** @return list<string> */
    public function getIssuanceChannels(): array
    {
        if ($this->issuanceChannels === null) {
            return self::DEFAULT_CHANNELS;
        }
        $channels = [];
        foreach (self::ALL_CHANNELS as $channel) {
            if (in_array($channel, $this->issuanceChannels, true)) {
                $channels[] = $channel;
            }
        }
        return $channels;
    }

    /** @param list<string> $channels */
    public function setIssuanceChannels(array $channels): self
    {
        $normalized = [];
        foreach (self::ALL_CHANNELS as $channel) {
            if (in_array($channel, $channels, true)) {
                $normalized[] = $channel;
            }
        }
        $this->issuanceChannels = $normalized;
        return $this->touch();
    }

    public function allowsIssuanceChannel(string $channel): bool
    {
        return in_array($channel, $this->getIssuanceChannels(), true);
    }

    public function getCreatedAt(): \DateTimeImmutable { return $this->createdAt; }
    public function getUpdatedAt(): ?\DateTimeImmutable { return $this->updatedAt; }

    public function touch(): self
    {
        $this->updatedAt = new \DateTimeImmutable();
        return $this;
    }
}
