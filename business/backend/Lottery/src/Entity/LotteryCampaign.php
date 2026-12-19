<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Entity;

use App\Core\Utils\UUID;
use App\Store\Entity\Store;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'lottery_campaign')]
#[ORM\UniqueConstraint(name: 'uniq_lottery_campaign_uuid', columns: ['uuid'])]
#[ORM\Index(name: 'idx_lottery_campaign_enabled', columns: ['enabled'])]
class LotteryCampaign
{
    public const MODE_FIXED = 'fixed';
    public const MODE_WEIGHTED = 'weighted';
    /** @var list<string> */
    public const PROBABILITY_MODES = [self::MODE_FIXED, self::MODE_WEIGHTED];

    public const SCOPE_ISSUER_STORE = 'issuer_store';
    public const SCOPE_SELECTED_STORES = 'selected_stores';
    public const SCOPE_ANY_STORE = 'any_store';
    /** @var list<string> */
    public const REDEMPTION_SCOPES = [self::SCOPE_ISSUER_STORE, self::SCOPE_SELECTED_STORES, self::SCOPE_ANY_STORE];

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

    #[ORM\ManyToOne(targetEntity: Store::class)]
    #[ORM\JoinColumn(name: 'store_id', referencedColumnName: 'id', nullable: true, onDelete: 'RESTRICT')]
    private ?Store $store = null;

    #[ORM\Column(type: 'string', length: 64)]
    private string $timezone = 'UTC';

    #[ORM\Column(name: 'start_at', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $startAt = null;

    #[ORM\Column(name: 'end_at', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $endAt = null;

    #[ORM\Column(type: 'boolean', options: ['default' => false])]
    private bool $enabled = false;

    #[ORM\Column(name: 'probability_mode', type: 'string', length: 16, options: ['default' => self::MODE_FIXED])]
    private string $probabilityMode = self::MODE_FIXED;

    #[ORM\Column(name: 'no_prize_weight', type: 'integer', options: ['default' => 0])]
    private int $noPrizeWeight = 0;

    #[ORM\Column(name: 'per_user_total_limit', type: 'integer', nullable: true)]
    private ?int $perUserTotalLimit = null;

    #[ORM\Column(name: 'per_user_daily_limit', type: 'integer', nullable: true)]
    private ?int $perUserDailyLimit = null;

    #[ORM\Column(name: 'default_redemption_mode', type: 'string', length: 24, options: ['default' => self::SCOPE_ANY_STORE])]
    private string $defaultRedemptionMode = self::SCOPE_ANY_STORE;

    /** @var list<string> */
    #[ORM\Column(name: 'default_redemption_store_uuids', type: 'json')]
    private array $defaultRedemptionStoreUuids = [];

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
    public function getStore(): ?Store { return $this->store; }
    public function setStore(?Store $store): self { $this->store = $store; return $this->touch(); }
    public function getTimezone(): string { return $this->timezone; }
    public function setTimezone(string $timezone): self { $this->timezone = $timezone; return $this->touch(); }
    public function getStartAt(): ?\DateTimeImmutable { return $this->startAt; }
    public function setStartAt(?\DateTimeImmutable $startAt): self { $this->startAt = $startAt; return $this->touch(); }
    public function getEndAt(): ?\DateTimeImmutable { return $this->endAt; }
    public function setEndAt(?\DateTimeImmutable $endAt): self { $this->endAt = $endAt; return $this->touch(); }
    public function isEnabled(): bool { return $this->enabled; }
    public function getEnabled(): bool { return $this->enabled; }
    public function setEnabled(bool $enabled): self { $this->enabled = $enabled; return $this->touch(); }
    public function getProbabilityMode(): string { return $this->probabilityMode; }
    public function setProbabilityMode(string $probabilityMode): self { $this->probabilityMode = $probabilityMode; return $this->touch(); }
    public function getNoPrizeWeight(): int { return $this->noPrizeWeight; }
    public function setNoPrizeWeight(int $noPrizeWeight): self { $this->noPrizeWeight = $noPrizeWeight; return $this->touch(); }
    public function getPerUserTotalLimit(): ?int { return $this->perUserTotalLimit; }
    public function setPerUserTotalLimit(?int $perUserTotalLimit): self { $this->perUserTotalLimit = $perUserTotalLimit; return $this->touch(); }
    public function getPerUserDailyLimit(): ?int { return $this->perUserDailyLimit; }
    public function setPerUserDailyLimit(?int $perUserDailyLimit): self { $this->perUserDailyLimit = $perUserDailyLimit; return $this->touch(); }
    public function getDefaultRedemptionMode(): string { return $this->defaultRedemptionMode; }
    public function setDefaultRedemptionMode(string $mode): self { $this->defaultRedemptionMode = $mode; return $this->touch(); }
    /** @return list<string> */
    public function getDefaultRedemptionStoreUuids(): array { return $this->defaultRedemptionStoreUuids; }
    /** @param list<string> $uuids */
    public function setDefaultRedemptionStoreUuids(array $uuids): self { $this->defaultRedemptionStoreUuids = array_values($uuids); return $this->touch(); }
    public function getCreatedAt(): \DateTimeImmutable { return $this->createdAt; }
    public function getUpdatedAt(): ?\DateTimeImmutable { return $this->updatedAt; }

    public function touch(): self
    {
        $this->updatedAt = new \DateTimeImmutable();
        return $this;
    }
}
