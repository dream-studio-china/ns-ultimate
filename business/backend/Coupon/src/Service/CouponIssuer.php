<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Identity\Entity\User;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Type\CouponTypeRegistry;

final class CouponIssuer
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly CouponTypeRegistry $types,
    ) {}

    /**
     * @param array<string, mixed>|null $metadata
     */
    public function issue(Coupon $definition, User $user, ?array $metadata = null, ?\DateTimeImmutable $now = null, bool $noFlush = false): UserCoupon
    {
        if (!$definition->isEnabled()) {
            throw new CouponException('coupon_definition_disabled');
        }
        $type = $definition->getType();
        $config = $this->types->get($type)->validateConfig($definition->getConfig());
        $now ??= new \DateTimeImmutable();
        $validUntil = null;
        if ($definition->getValidDays() !== null) {
            $validUntil = $now->modify('+'.$definition->getValidDays().' days');
        }
        if ($definition->getValidUntil() !== null) {
            $validUntil = $validUntil === null ? $definition->getValidUntil() : min($validUntil, $definition->getValidUntil());
        }
        if ($validUntil !== null && $validUntil < $now) {
            throw new CouponException('coupon_definition_expired');
        }
        $userCoupon = new UserCoupon(
            $definition,
            $user,
            $type,
            $config,
            $definition->getStoreCode(),
            $now,
            $validUntil,
            $now,
        );
        $userCoupon->setMetadata($metadata);
        $this->em->persist($userCoupon);
        if (!$noFlush) {
            $this->em->flush();
        }
        return $userCoupon;
    }
}
