<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Entity;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'lottery_draw')]
#[ORM\UniqueConstraint(name: 'uniq_lottery_draw_uuid', columns: ['uuid'])]
#[ORM\UniqueConstraint(name: 'uniq_lottery_draw_idempotency', columns: ['campaign_id', 'user_id', 'command_uuid'])]
#[ORM\Index(name: 'idx_lottery_draw_campaign_date', columns: ['campaign_id', 'business_date'])]
#[ORM\Index(name: 'idx_lottery_draw_user_campaign_date', columns: ['user_id', 'campaign_id', 'business_date'])]
class LotteryDraw
{
    public const RESULT_PRIZE = 'prize';
    public const RESULT_NO_PRIZE = 'no_prize';

    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\Column(type: 'string', length: 36, unique: true)]
    private string $uuid;

    #[ORM\ManyToOne(targetEntity: LotteryCampaign::class)]
    #[ORM\JoinColumn(name: 'campaign_id', referencedColumnName: 'id', nullable: false, onDelete: 'RESTRICT')]
    private LotteryCampaign $campaign;

    #[ORM\ManyToOne(targetEntity: User::class)]
    #[ORM\JoinColumn(name: 'user_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private User $user;

    #[ORM\ManyToOne(targetEntity: LotteryCampaignPrize::class)]
    #[ORM\JoinColumn(name: 'campaign_prize_id', referencedColumnName: 'id', nullable: true, onDelete: 'RESTRICT')]
    private ?LotteryCampaignPrize $campaignPrize = null;

    #[ORM\Column(name: 'store_uuid', type: 'string', length: 36, nullable: true)]
    private ?string $storeUuid = null;

    #[ORM\Column(name: 'command_uuid', type: 'string', length: 36)]
    private string $commandUuid = '';

    #[ORM\Column(type: 'string', length: 12)]
    private string $result = self::RESULT_NO_PRIZE;

    #[ORM\Column(name: 'probability_mode', type: 'string', length: 16)]
    private string $probabilityMode = LotteryCampaign::MODE_FIXED;

    #[ORM\Column(type: 'integer')]
    private int $roll = 0;

    #[ORM\Column(name: 'total_weight', type: 'integer')]
    private int $totalWeight = 0;

    #[ORM\Column(name: 'selected_weight', type: 'integer', options: ['default' => 0])]
    private int $selectedWeight = 0;

    #[ORM\Column(name: 'business_date', type: 'string', length: 10)]
    private string $businessDate = '';

    #[ORM\Column(name: 'drawn_at', type: 'datetime_immutable')]
    private \DateTimeImmutable $drawnAt;

    public function __construct(LotteryCampaign $campaign, User $user, string $commandUuid, string $businessDate, \DateTimeImmutable $drawnAt)
    {
        $this->uuid = UUID::v4();
        $this->campaign = $campaign;
        $this->user = $user;
        $this->commandUuid = $commandUuid;
        $this->businessDate = $businessDate;
        $this->drawnAt = $drawnAt;
        $this->probabilityMode = $campaign->getProbabilityMode();
    }

    public function getId(): ?int { return $this->id; }
    public function getUuid(): string { return $this->uuid; }
    public function getCampaign(): LotteryCampaign { return $this->campaign; }
    public function getUser(): User { return $this->user; }
    public function getCampaignPrize(): ?LotteryCampaignPrize { return $this->campaignPrize; }
    public function setCampaignPrize(?LotteryCampaignPrize $campaignPrize): self { $this->campaignPrize = $campaignPrize; return $this; }
    public function getStoreUuid(): ?string { return $this->storeUuid; }
    public function setStoreUuid(?string $storeUuid): self { $this->storeUuid = $storeUuid; return $this; }
    public function getCommandUuid(): string { return $this->commandUuid; }
    public function getResult(): string { return $this->result; }
    public function setResult(string $result): self { $this->result = $result; return $this; }
    public function getProbabilityMode(): string { return $this->probabilityMode; }
    public function setProbabilityMode(string $probabilityMode): self { $this->probabilityMode = $probabilityMode; return $this; }
    public function getRoll(): int { return $this->roll; }
    public function setRoll(int $roll): self { $this->roll = $roll; return $this; }
    public function getTotalWeight(): int { return $this->totalWeight; }
    public function setTotalWeight(int $totalWeight): self { $this->totalWeight = $totalWeight; return $this; }
    public function getSelectedWeight(): int { return $this->selectedWeight; }
    public function setSelectedWeight(int $selectedWeight): self { $this->selectedWeight = $selectedWeight; return $this; }
    public function getBusinessDate(): string { return $this->businessDate; }
    public function getDrawnAt(): \DateTimeImmutable { return $this->drawnAt; }
}
