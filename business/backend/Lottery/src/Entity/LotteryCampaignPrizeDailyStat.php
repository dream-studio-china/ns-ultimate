<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'lottery_campaign_prize_daily_stat')]
#[ORM\UniqueConstraint(name: 'uniq_lottery_prize_daily_stat', columns: ['campaign_prize_id', 'business_date'])]
class LotteryCampaignPrizeDailyStat
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\ManyToOne(targetEntity: LotteryCampaignPrize::class)]
    #[ORM\JoinColumn(name: 'campaign_prize_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private LotteryCampaignPrize $campaignPrize;

    #[ORM\Column(name: 'business_date', type: 'string', length: 10)]
    private string $businessDate = '';

    #[ORM\Column(name: 'awarded_count', type: 'integer', options: ['default' => 0])]
    private int $awardedCount = 0;

    public function __construct(LotteryCampaignPrize $campaignPrize, string $businessDate)
    {
        $this->campaignPrize = $campaignPrize;
        $this->businessDate = $businessDate;
    }

    public function getId(): ?int { return $this->id; }
    public function getCampaignPrize(): LotteryCampaignPrize { return $this->campaignPrize; }
    public function getBusinessDate(): string { return $this->businessDate; }
    public function getAwardedCount(): int { return $this->awardedCount; }
    public function incrementAwardedCount(): self { $this->awardedCount++; return $this; }
}
