<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'lottery_prize_item')]
#[ORM\Index(name: 'idx_lottery_prize_item_type', columns: ['type'])]
class LotteryPrizeItem
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\ManyToOne(targetEntity: LotteryPrize::class, inversedBy: 'items')]
    #[ORM\JoinColumn(name: 'prize_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private ?LotteryPrize $prize = null;

    #[ORM\Column(type: 'string', length: 20)]
    private string $type = '';

    /** @var array<string, mixed> */
    #[ORM\Column(type: 'json')]
    private array $config = [];

    #[ORM\Column(name: 'sort_order', type: 'integer', options: ['default' => 0])]
    private int $sortOrder = 0;

    /** @param array<string, mixed> $config */
    public function __construct(string $type = '', array $config = [], int $sortOrder = 0)
    {
        $this->type = $type;
        $this->config = $config;
        $this->sortOrder = $sortOrder;
    }

    public function getId(): ?int { return $this->id; }
    public function getPrize(): ?LotteryPrize { return $this->prize; }
    public function setPrize(?LotteryPrize $prize): self { $this->prize = $prize; return $this; }
    public function getType(): string { return $this->type; }
    public function setType(string $type): self { $this->type = $type; return $this; }
    /** @return array<string, mixed> */
    public function getConfig(): array { return $this->config; }
    /** @param array<string, mixed> $config */
    public function setConfig(array $config): self { $this->config = $config; return $this; }
    public function getSortOrder(): int { return $this->sortOrder; }
    public function setSortOrder(int $sortOrder): self { $this->sortOrder = $sortOrder; return $this; }
}
