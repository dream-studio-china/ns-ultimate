<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'lottery_reward_grant')]
#[ORM\UniqueConstraint(name: 'uniq_lottery_reward_grant_item', columns: ['award_id', 'position'])]
class LotteryRewardGrant
{
    public const STATUS_PENDING = 'pending';
    public const STATUS_GRANTED = 'granted';
    public const STATUS_REDEEMED = 'redeemed';

    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\ManyToOne(targetEntity: LotteryAward::class, inversedBy: 'grants')]
    #[ORM\JoinColumn(name: 'award_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private ?LotteryAward $award = null;

    #[ORM\Column(type: 'integer')]
    private int $position = 0;

    #[ORM\Column(type: 'string', length: 20)]
    private string $type = '';

    /** @var array<string, mixed> */
    #[ORM\Column(type: 'json')]
    private array $config = [];

    #[ORM\Column(type: 'string', length: 255)]
    private string $description = '';

    #[ORM\Column(type: 'integer', options: ['default' => 1])]
    private int $quantity = 1;

    #[ORM\Column(type: 'string', length: 20)]
    private string $status = self::STATUS_PENDING;

    /** @var array<string, mixed>|null */
    #[ORM\Column(type: 'json', nullable: true)]
    private ?array $reference = null;

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    private \DateTimeImmutable $createdAt;

    #[ORM\Column(name: 'granted_at', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $grantedAt = null;

    #[ORM\Column(name: 'redeemed_at', type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $redeemedAt = null;

    /** @param array<string, mixed> $config */
    public function __construct(int $position, string $type, array $config, string $description, int $quantity, bool $online, \DateTimeImmutable $now)
    {
        $this->position = $position;
        $this->type = $type;
        $this->config = $config;
        $this->description = $description;
        $this->quantity = $quantity;
        $this->status = $online ? self::STATUS_GRANTED : self::STATUS_PENDING;
        $this->grantedAt = $online ? $now : null;
        $this->createdAt = $now;
    }

    public function getId(): ?int { return $this->id; }
    public function getAward(): ?LotteryAward { return $this->award; }
    public function setAward(?LotteryAward $award): self { $this->award = $award; return $this; }
    public function getPosition(): int { return $this->position; }
    public function getType(): string { return $this->type; }
    /** @return array<string, mixed> */
    public function getConfig(): array { return $this->config; }
    public function getDescription(): string { return $this->description; }
    public function getQuantity(): int { return $this->quantity; }
    public function getStatus(): string { return $this->status; }
    /** @return array<string, mixed>|null */
    public function getReference(): ?array { return $this->reference; }
    /** @param array<string, mixed>|null $reference */
    public function setReference(?array $reference): self { $this->reference = $reference; return $this; }
    public function getCreatedAt(): \DateTimeImmutable { return $this->createdAt; }
    public function getGrantedAt(): ?\DateTimeImmutable { return $this->grantedAt; }
    public function getRedeemedAt(): ?\DateTimeImmutable { return $this->redeemedAt; }

    public function markRedeemed(\DateTimeImmutable $now): self
    {
        $this->status = self::STATUS_REDEEMED;
        $this->redeemedAt = $now;
        return $this;
    }
}
