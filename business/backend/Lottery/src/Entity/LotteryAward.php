<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Entity;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use Doctrine\Common\Collections\ArrayCollection;
use Doctrine\Common\Collections\Collection;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'lottery_award')]
#[ORM\UniqueConstraint(name: 'uniq_lottery_award_uuid', columns: ['uuid'])]
#[ORM\UniqueConstraint(name: 'uniq_lottery_award_draw', columns: ['draw_id'])]
#[ORM\UniqueConstraint(name: 'uniq_lottery_award_redemption_code', columns: ['redemption_code'])]
#[ORM\Index(name: 'idx_lottery_award_user', columns: ['user_id', 'created_at'])]
#[ORM\Index(name: 'idx_lottery_award_campaign', columns: ['campaign_id'])]
class LotteryAward
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\Column(type: 'string', length: 36, unique: true)]
    private string $uuid;

    #[ORM\OneToOne(targetEntity: LotteryDraw::class)]
    #[ORM\JoinColumn(name: 'draw_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private LotteryDraw $draw;

    #[ORM\ManyToOne(targetEntity: User::class)]
    #[ORM\JoinColumn(name: 'user_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private User $user;

    #[ORM\ManyToOne(targetEntity: LotteryCampaign::class)]
    #[ORM\JoinColumn(name: 'campaign_id', referencedColumnName: 'id', nullable: false, onDelete: 'RESTRICT')]
    private LotteryCampaign $campaign;

    #[ORM\ManyToOne(targetEntity: LotteryCampaignPrize::class)]
    #[ORM\JoinColumn(name: 'campaign_prize_id', referencedColumnName: 'id', nullable: false, onDelete: 'RESTRICT')]
    private LotteryCampaignPrize $campaignPrize;

    #[ORM\Column(name: 'prize_name', type: 'string', length: 120)]
    private string $prizeName = '';

    #[ORM\Column(name: 'prize_description', type: 'text', nullable: true)]
    private ?string $prizeDescription = null;

    /** @var array<string, mixed> */
    #[ORM\Column(type: 'json')]
    private array $snapshot = [];

    #[ORM\Column(name: 'redemption_scope', type: 'string', length: 24)]
    private string $redemptionScope = LotteryCampaign::SCOPE_ANY_STORE;

    /** @var list<string> */
    #[ORM\Column(name: 'selected_store_uuids', type: 'json')]
    private array $selectedStoreUuids = [];

    #[ORM\Column(name: 'issuer_store_uuid', type: 'string', length: 36, nullable: true)]
    private ?string $issuerStoreUuid = null;

    #[ORM\Column(name: 'has_physical', type: 'boolean', options: ['default' => false])]
    private bool $hasPhysical = false;

    #[ORM\Column(name: 'redemption_code', type: 'string', length: 64, nullable: true)]
    private ?string $redemptionCode = null;

    #[ORM\Column(name: 'expires_at', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $expiresAt = null;

    #[ORM\Column(name: 'business_date', type: 'string', length: 10)]
    private string $businessDate = '';

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    private \DateTimeImmutable $createdAt;

    #[ORM\Column(name: 'redeemed_at', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $redeemedAt = null;

    /** @var Collection<int, LotteryRewardGrant> */
    #[ORM\OneToMany(targetEntity: LotteryRewardGrant::class, mappedBy: 'award', cascade: ['persist', 'remove'], orphanRemoval: true)]
    #[ORM\OrderBy(['position' => 'ASC', 'id' => 'ASC'])]
    private Collection $grants;

    public function __construct(LotteryDraw $draw, User $user, LotteryCampaign $campaign, LotteryCampaignPrize $campaignPrize, string $businessDate, \DateTimeImmutable $createdAt)
    {
        $this->uuid = UUID::v4();
        $this->draw = $draw;
        $this->user = $user;
        $this->campaign = $campaign;
        $this->campaignPrize = $campaignPrize;
        $this->businessDate = $businessDate;
        $this->createdAt = $createdAt;
        $this->prizeName = $campaignPrize->getDisplayName();
        $this->prizeDescription = $campaignPrize->getPrize()->getDescription();
        $this->grants = new ArrayCollection();
    }

    public function getId(): ?int { return $this->id; }
    public function getUuid(): string { return $this->uuid; }
    public function getDraw(): LotteryDraw { return $this->draw; }
    public function getUser(): User { return $this->user; }
    public function getCampaign(): LotteryCampaign { return $this->campaign; }
    public function getCampaignPrize(): LotteryCampaignPrize { return $this->campaignPrize; }
    public function getPrizeName(): string { return $this->prizeName; }
    public function setPrizeName(string $name): self { $this->prizeName = $name; return $this; }
    public function getPrizeDescription(): ?string { return $this->prizeDescription; }
    public function setPrizeDescription(?string $description): self { $this->prizeDescription = $description; return $this; }
    /** @return array<string, mixed> */
    public function getSnapshot(): array { return $this->snapshot; }
    /** @param array<string, mixed> $snapshot */
    public function setSnapshot(array $snapshot): self { $this->snapshot = $snapshot; return $this; }
    public function getRedemptionScope(): string { return $this->redemptionScope; }
    public function setRedemptionScope(string $scope): self { $this->redemptionScope = $scope; return $this; }
    /** @return list<string> */
    public function getSelectedStoreUuids(): array { return $this->selectedStoreUuids; }
    /** @param list<string> $uuids */
    public function setSelectedStoreUuids(array $uuids): self { $this->selectedStoreUuids = array_values($uuids); return $this; }
    public function getIssuerStoreUuid(): ?string { return $this->issuerStoreUuid; }
    public function setIssuerStoreUuid(?string $uuid): self { $this->issuerStoreUuid = $uuid; return $this; }
    public function hasPhysicalItems(): bool { return $this->hasPhysical; }
    public function getHasPhysical(): bool { return $this->hasPhysical; }
    public function setHasPhysical(bool $hasPhysical): self { $this->hasPhysical = $hasPhysical; return $this; }
    public function getRedemptionCode(): ?string { return $this->redemptionCode; }
    public function setRedemptionCode(?string $code): self { $this->redemptionCode = $code; return $this; }
    public function getExpiresAt(): ?\DateTimeImmutable { return $this->expiresAt; }
    public function setExpiresAt(?\DateTimeImmutable $expiresAt): self { $this->expiresAt = $expiresAt; return $this; }
    public function getBusinessDate(): string { return $this->businessDate; }
    public function getCreatedAt(): \DateTimeImmutable { return $this->createdAt; }
    public function getRedeemedAt(): ?\DateTimeImmutable { return $this->redeemedAt; }
    public function setRedeemedAt(?\DateTimeImmutable $redeemedAt): self { $this->redeemedAt = $redeemedAt; return $this; }
    /** @return Collection<int, LotteryRewardGrant> */
    public function getGrants(): Collection { return $this->grants; }
    public function addGrant(LotteryRewardGrant $grant): self
    {
        if (!$this->grants->contains($grant)) {
            $this->grants->add($grant);
            $grant->setAward($this);
        }
        return $this;
    }
}
