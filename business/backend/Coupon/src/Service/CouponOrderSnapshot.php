<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Core\Utils\UUID;
use NsUltimate\Business\Coupon\Exception\CouponException;

/**
 * Display-only coupon snapshot persisted in trade_order.metadata._coupon.
 * Lifecycle and redemption state live in Coupon entities.
 */
final class CouponOrderSnapshot
{
    public const METADATA_KEY = '_coupon';

    /**
     * @param array<string, mixed>|null $meta
     * @return array{userCouponUuid: string, couponName: string, type: string, discountAmount: int, currency: string, recordedAt: string}|null
     */
    public static function fromPricingMeta(?array $meta): ?array
    {
        if ($meta === null || !is_array($meta['coupon'] ?? null)) {
            return null;
        }
        $coupon = $meta['coupon'];
        $uuid = $coupon['userCouponUuid'] ?? null;
        if (!is_string($uuid) || !UUID::is_valid($uuid)) {
            throw new CouponException('coupon_invalid_snapshot');
        }
        $amount = $coupon['discountAmount'] ?? null;
        $currency = $coupon['currency'] ?? null;
        if (!is_int($amount) || $amount < 0 || !is_string($currency) || strlen($currency) !== 3) {
            throw new CouponException('coupon_invalid_snapshot');
        }
        return [
            'userCouponUuid' => strtolower($uuid),
            'couponName' => is_string($coupon['couponName'] ?? null) ? $coupon['couponName'] : '',
            'type' => is_string($coupon['type'] ?? null) ? $coupon['type'] : '',
            'discountAmount' => $amount,
            'currency' => $currency,
            'recordedAt' => (new \DateTimeImmutable())->format(\DATE_ATOM),
        ];
    }

    /**
     * @param array<string, mixed>|null $metadata
     * @param array<string, mixed>|null $snapshot
     * @return array<string, mixed>
     */
    public static function attach(?array $metadata, ?array $snapshot): array
    {
        $metadata ??= [];
        if ($snapshot !== null) {
            $metadata[self::METADATA_KEY] = $snapshot;
        }
        return $metadata;
    }

    /**
     * Replace any inherited or caller-supplied coupon snapshot.
     *
     * @param array<string, mixed>|null $metadata
     * @param array<string, mixed>|null $snapshot
     * @return array<string, mixed>
     */
    public static function replace(?array $metadata, ?array $snapshot): array
    {
        $metadata ??= [];
        unset($metadata[self::METADATA_KEY]);
        return self::attach($metadata, $snapshot);
    }

    /**
     * @param array<string, mixed>|null $metadata
     * @return array{userCouponUuid: string, couponName: string, type: string, discountAmount: int, currency: string, recordedAt?: string}|null
     */
    public static function fromStored(?array $metadata): ?array
    {
        if ($metadata === null || !array_key_exists(self::METADATA_KEY, $metadata)) {
            return null;
        }
        $coupon = $metadata[self::METADATA_KEY];
        if (!is_array($coupon) || !is_string($coupon['userCouponUuid'] ?? null) || !UUID::is_valid($coupon['userCouponUuid'])) {
            throw new CouponException('coupon_invalid_snapshot');
        }
        $amount = $coupon['discountAmount'] ?? null;
        $currency = $coupon['currency'] ?? null;
        if (!is_int($amount) || $amount < 0 || !is_string($currency) || strlen($currency) !== 3) {
            throw new CouponException('coupon_invalid_snapshot');
        }
        $snapshot = [
            'userCouponUuid' => strtolower($coupon['userCouponUuid']),
            'couponName' => is_string($coupon['couponName'] ?? null) ? $coupon['couponName'] : '',
            'type' => is_string($coupon['type'] ?? null) ? $coupon['type'] : '',
            'discountAmount' => $amount,
            'currency' => $currency,
        ];
        if (is_string($coupon['recordedAt'] ?? null)) {
            $snapshot['recordedAt'] = $coupon['recordedAt'];
        }
        return $snapshot;
    }

    /**
     * @param array<string, mixed>|null $metadata
     * @param array<string, mixed>|null $stored
     * @return array<string, mixed>
     */
    public static function preserveStored(?array $metadata, ?array $stored): array
    {
        try {
            $snapshot = self::fromStored($stored === null ? null : [self::METADATA_KEY => $stored]);
        } catch (CouponException) {
            $snapshot = null;
        }
        return self::replace($metadata, $snapshot);
    }
}
