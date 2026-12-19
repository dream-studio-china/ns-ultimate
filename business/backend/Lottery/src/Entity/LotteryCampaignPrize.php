<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Entity;

use App\Core\Utils\UUID;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'lottery_campaign_prize')]
#[ORM\UniqueConstraint(name: 'uniq_lottery_campaign_prize_uuid', columns: ['uuid'])]
#[ORM\Index(name: 'idx_lottery_campaign_prize_campaign', columns: ['campaign_id', 'enabled'])]
class LotteryCampaignPrize
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\Column(type: 'string', length: 36, unique: true)]
    private string $uuid;

    #[ORM\ManyToOne(targetEntity: LotteryCampaign::class)]
    #[ORM\JoinColumn(name: 'campaign_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private ?LotteryCampaign $campaign = null;

    #[ORM\ManyToOne(targetEntity: LotteryPrize::class)]
    #[ORM\JoinColumn(name: 'prize_id', referencedColumnName: 'id', nullable: false, onDelete: 'RESTRICT')]
    private ?LotteryPrize $prize = null;

    #[ORM\Column(name: 'display_name', type: 'string', length: 120)]
    private string $displayName = '';

    #[ORM\Column(type: 'boolean', options: ['default' => true])]
    private bool $enabled = true;

    #[ORM\Column(name: 'sort_order', type: 'integer', options: ['default' => 0])]
    private int $sortOrder = 0;

    #[ORM\Column(type: 'integer')]
    private int $weight = 1;

    #[ORM\Column(name: 'total_limit', type: 'integer', nullable: true)]
    private ?int $totalLimit = null;

    #[ORM\Column(name: 'daily_limit', type: 'integer', nullable: true)]
    private ?int $dailyLimit = null;

    #[ORM\Column(name: 'per_user_total_limit', type: 'integer', nullable: true)]
    private ?int $perUserTotalLimit = null;

    #[ORM\Column(name: 'per_user_daily_limit', type: 'integer', nullable: true)]
    private ?int $perUserDailyLimit = null;

    #[ORM\Column(name: 'awarded_count', type: 'integer', options: ['default' => 0])]
    private int $awardedCount = 0;

    #[ORM\Column(name: 'available_from', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $availableFrom = null;

    #[ORM\Column(name: 'available_until', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $availableUntil = null;

    #[ORM\Column(name: 'redemption_scope', type: 'string', length: 24)]
    private string $redemptionScope = LotteryCampaign::SCOPE_ANY_STORE;

    /** @var list<string> */
    #[ORM\Column(name: 'selected_store_uuids', type: 'json')]
    private array $selectedStoreUuids = [];

    #[ORM\Column(name: 'redeem_valid_days', type: 'integer', nullable: true)]
    private ?int $redeemValidDays = null;

    #[ORM\Column(name: 'redeem_valid_until', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $redeemValidUntil = null;

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    private \DateTimeImmutable $createdAt;

    #[ORM\Column(name: 'updated_at', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $updatedAt = null;

    public function __construct(?LotteryCampaign $campaign = null, ?LotteryPrize $prize = null)
    {
        $this->uuid = UUID::v4();
        $this->createdAt = new \DateTimeImmutable();
        if ($campaign instanceof LotteryCampaign) {
            $this->campaign = $campaign;
        }
        if ($prize instanceof LotteryPrize) {
            $this->prize = $prize;
            $this->displayName = $prize->getName();
        }
    }

    public function getId(): ?int { return $this->id; }
    public function getUuid(): string { return $this->uuid; }
    public function getCampaign(): LotteryCampaign
    {
        if (!$this->campaign instanceof LotteryCampaign) {
            throw new \LogicException('Lottery campaign prize has no campaign.');
        }
        return $this->campaign;
    }
    public function setCampaign(LotteryCampaign $campaign): self { $this->campaign = $campaign; return $this->touch(); }
    public function getPrize(): LotteryPrize
    {
        if (!$this->prize instanceof LotteryPrize) {
            throw new \LogicException('Lottery campaign prize has no prize definition.');
        }
        return $this->prize;
    }
    public function setPrize(LotteryPrize $prize): self { $this->prize = $prize; return $this->touch(); }
    public function getDisplayName(): string { return $this->displayName; }
    public function setDisplayName(string $displayName): self { $this->displayName = $displayName; return $this->touch(); }
    public function isEnabled(): bool { return $this->enabled; }
    public function getEnabled(): bool { return $this->enabled; }
    public function setEnabled(bool $enabled): self { $this->enabled = $enabled; return $this->touch(); }
    public function getSortOrder(): int { return $this->sortOrder; }
    public function setSortOrder(int $sortOrder): self { $this->sortOrder = $sortOrder; return $this->touch(); }
    public function getWeight(): int { return $this->weight; }
    public function setWeight(int $weight): self { $this->weight = $weight; return $this->touch(); }
    public function getTotalLimit(): ?int { return $this->totalLimit; }
    public function setTotalLimit(?int $totalLimit): self { $this->totalLimit = $totalLimit; return $this->touch(); }
    public function getDailyLimit(): ?int { return $this->dailyLimit; }
    public function setDailyLimit(?int $dailyLimit): self { $this->dailyLimit = $dailyLimit; return $this->touch(); }
    public function getPerUserTotalLimit(): ?int { return $this->perUserTotalLimit; }
    public function setPerUserTotalLimit(?int $limit): self { $this->perUserTotalLimit = $limit; return $this->touch(); }
    public function getPerUserDailyLimit(): ?int { return $this->perUserDailyLimit; }
    public function setPerUserDailyLimit(?int $limit): self { $this->perUserDailyLimit = $limit; return $this->touch(); }
    public function getAwardedCount(): int { return $this->awardedCount; }
    public function incrementAwardedCount(): self { $this->awardedCount++; return $this->touch(); }
    public function getAvailableFrom(): ?\DateTimeImmutable { return $this->availableFrom; }
    public function setAvailableFrom(?\DateTimeImmutable $value): self { $this->availableFrom = $value; return $this->touch(); }
    public function getAvailableUntil(): ?\DateTimeImmutable { return $this->availableUntil; }
    public function setAvailableUntil(?\DateTimeImmutable $value): self { $this->availableUntil = $value; return $this->touch(); }
    public function getRedemptionScope(): string { return $this->redemptionScope; }
    public function setRedemptionScope(string $value): self { $this->redemptionScope = $value; return $this->touch(); }
    /** @return list<string> */
    public function getSelectedStoreUuids(): array { return $this->selectedStoreUuids; }
    /** @param list<string> $value */
    public function setSelectedStoreUuids(array $value): self { $this->selectedStoreUuids = array_values($value); return $this->touch(); }
    public function getRedeemValidDays(): ?int { return $this->redeemValidDays; }
    public function setRedeemValidDays(?int $value): self { $this->redeemValidDays = $value; return $this->touch(); }
    public function getRedeemValidUntil(): ?\DateTimeImmutable { return $this->redeemValidUntil; }
    public function setRedeemValidUntil(?\DateTimeImmutable $value): self { $this->redeemValidUntil = $value; return $this->touch(); }
    public function getCreatedAt(): \DateTimeImmutable { return $this->createdAt; }
    public function getUpdatedAt(): ?\DateTimeImmutable { return $this->updatedAt; }

    public function touch(): self
    {
        $this->updatedAt = new \DateTimeImmutable();
        return $this;
    }
}
