<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Entity;

use App\Identity\Entity\User;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'lottery_participant')]
#[ORM\UniqueConstraint(name: 'uniq_lottery_participant_campaign_user', columns: ['campaign_id', 'user_id'])]
class LotteryParticipant
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\ManyToOne(targetEntity: LotteryCampaign::class)]
    #[ORM\JoinColumn(name: 'campaign_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private LotteryCampaign $campaign;

    #[ORM\ManyToOne(targetEntity: User::class)]
    #[ORM\JoinColumn(name: 'user_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private User $user;

    #[ORM\Column(name: 'draw_count', type: 'integer', options: ['default' => 0])]
    private int $drawCount = 0;

    #[ORM\Column(name: 'win_count', type: 'integer', options: ['default' => 0])]
    private int $winCount = 0;

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    private \DateTimeImmutable $createdAt;

    #[ORM\Column(name: 'updated_at', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $updatedAt = null;

    public function __construct(LotteryCampaign $campaign, User $user)
    {
        $this->campaign = $campaign;
        $this->user = $user;
        $this->createdAt = new \DateTimeImmutable();
    }

    public function getId(): ?int { return $this->id; }
    public function getCampaign(): LotteryCampaign { return $this->campaign; }
    public function getUser(): User { return $this->user; }
    public function getDrawCount(): int { return $this->drawCount; }
    public function getWinCount(): int { return $this->winCount; }
    public function recordDraw(bool $won): self
    {
        $this->drawCount++;
        if ($won) {
            $this->winCount++;
        }
        $this->updatedAt = new \DateTimeImmutable();
        return $this;
    }
    public function getCreatedAt(): \DateTimeImmutable { return $this->createdAt; }
    public function getUpdatedAt(): ?\DateTimeImmutable { return $this->updatedAt; }
}
