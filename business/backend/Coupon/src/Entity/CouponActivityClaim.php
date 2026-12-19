<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Entity;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'coupon_activity_claim')]
#[ORM\UniqueConstraint(name: 'uniq_coupon_activity_claim_uuid', columns: ['uuid'])]
#[ORM\Index(name: 'idx_coupon_activity_claim_user', columns: ['activity_id', 'user_id'])]
#[ORM\Index(name: 'idx_coupon_activity_claim_ip', columns: ['activity_id', 'ip_address'])]
class CouponActivityClaim
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\Column(type: 'string', length: 36, unique: true)]
    private string $uuid;

    #[ORM\ManyToOne(targetEntity: CouponActivity::class)]
    #[ORM\JoinColumn(name: 'activity_id', referencedColumnName: 'id', nullable: false, onDelete: 'RESTRICT')]
    private CouponActivity $activity;

    #[ORM\ManyToOne(targetEntity: User::class)]
    #[ORM\JoinColumn(name: 'user_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private User $user;

    #[ORM\Column(name: 'ip_address', type: 'string', length: 45)]
    private string $ipAddress = '';

    #[ORM\Column(name: 'user_coupon_uuid', type: 'string', length: 36)]
    private string $userCouponUuid = '';

    #[ORM\Column(name: 'source', type: 'string', length: 20, options: ['default' => 'claim'])]
    private string $source = 'claim';

    #[ORM\Column(name: 'source_reference', type: 'string', length: 100, nullable: true)]
    private ?string $sourceReference = null;

    #[ORM\Column(name: 'claimed_at', type: 'datetime_immutable')]
    private \DateTimeImmutable $claimedAt;

    public function __construct(CouponActivity $activity, User $user, string $ipAddress, string $userCouponUuid, \DateTimeImmutable $claimedAt, string $source = 'claim', ?string $sourceReference = null)
    {
        $this->uuid = UUID::v4();
        $this->activity = $activity;
        $this->user = $user;
        $this->ipAddress = $ipAddress;
        $this->userCouponUuid = $userCouponUuid;
        $this->source = $source;
        $this->sourceReference = $sourceReference;
        $this->claimedAt = $claimedAt;
    }

    public function getId(): ?int { return $this->id; }
    public function getUuid(): string { return $this->uuid; }
    public function getActivity(): CouponActivity { return $this->activity; }
    public function getUser(): User { return $this->user; }
    public function getIpAddress(): string { return $this->ipAddress; }
    public function getUserCouponUuid(): string { return $this->userCouponUuid; }
    public function getSource(): string { return $this->source; }
    public function getSourceReference(): ?string { return $this->sourceReference; }
    public function getClaimedAt(): \DateTimeImmutable { return $this->claimedAt; }
}
