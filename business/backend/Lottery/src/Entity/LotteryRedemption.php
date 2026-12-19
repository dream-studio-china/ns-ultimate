<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Entity;

use App\Core\Utils\UUID;
use App\Store\Entity\Store;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'lottery_redemption')]
#[ORM\UniqueConstraint(name: 'uniq_lottery_redemption_uuid', columns: ['uuid'])]
#[ORM\UniqueConstraint(name: 'uniq_lottery_redemption_award', columns: ['award_id'])]
#[ORM\UniqueConstraint(name: 'uniq_lottery_redemption_shop_command', columns: ['store_id', 'command_uuid'])]
class LotteryRedemption
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\Column(type: 'string', length: 36, unique: true)]
    private string $uuid;

    #[ORM\OneToOne(targetEntity: LotteryAward::class)]
    #[ORM\JoinColumn(name: 'award_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private LotteryAward $award;

    #[ORM\ManyToOne(targetEntity: Store::class)]
    #[ORM\JoinColumn(name: 'store_id', referencedColumnName: 'id', nullable: false, onDelete: 'RESTRICT')]
    private Store $store;

    #[ORM\Column(name: 'actor_uuid', type: 'string', length: 36)]
    private string $actorUuid = '';

    #[ORM\Column(name: 'actor_username', type: 'string', length: 180)]
    private string $actorUsername = '';

    #[ORM\Column(name: 'command_uuid', type: 'string', length: 36)]
    private string $commandUuid = '';

    #[ORM\Column(type: 'text', nullable: true)]
    private ?string $note = null;

    /** @var list<array<string, mixed>> */
    #[ORM\Column(name: 'item_snapshot', type: 'json')]
    private array $itemSnapshot = [];

    #[ORM\Column(name: 'redeemed_at', type: 'datetime_immutable')]
    private \DateTimeImmutable $redeemedAt;

    /**
     * @param list<array<string, mixed>> $itemSnapshot
     */
    public function __construct(
        LotteryAward $award,
        Store $store,
        string $actorUuid,
        string $actorUsername,
        string $commandUuid,
        ?string $note,
        array $itemSnapshot,
        \DateTimeImmutable $redeemedAt,
    ) {
        $this->uuid = UUID::v4();
        $this->award = $award;
        $this->store = $store;
        $this->actorUuid = $actorUuid;
        $this->actorUsername = $actorUsername;
        $this->commandUuid = $commandUuid;
        $this->note = $note;
        $this->itemSnapshot = $itemSnapshot;
        $this->redeemedAt = $redeemedAt;
    }

    public function getId(): ?int { return $this->id; }
    public function getUuid(): string { return $this->uuid; }
    public function getAward(): LotteryAward { return $this->award; }
    public function getStore(): Store { return $this->store; }
    public function getActorUuid(): string { return $this->actorUuid; }
    public function getActorUsername(): string { return $this->actorUsername; }
    public function getCommandUuid(): string { return $this->commandUuid; }
    public function getNote(): ?string { return $this->note; }
    /** @return list<array<string, mixed>> */
    public function getItemSnapshot(): array { return $this->itemSnapshot; }
    public function getRedeemedAt(): \DateTimeImmutable { return $this->redeemedAt; }
}
