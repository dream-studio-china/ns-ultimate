<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Tests\Unit;

use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Service\CouponOrderSnapshot;
use PHPUnit\Framework\TestCase;

final class CouponOrderSnapshotTest extends TestCase
{
    private const UUID = '11111111-1111-4111-8111-111111111111';

    public function testBuildsDisplaySnapshotFromPricingMetaOnly(): void
    {
        $snapshot = CouponOrderSnapshot::fromPricingMeta(['coupon' => [
            'userCouponUuid' => self::UUID,
            'couponName' => 'Five off',
            'type' => 'fixed_reduction',
            'discountAmount' => 500,
            'currency' => 'CNY',
            'config' => ['amount' => 500],
        ]]);
        self::assertNotNull($snapshot);
        self::assertSame(self::UUID, $snapshot['userCouponUuid']);
        self::assertSame('Five off', $snapshot['couponName']);
        self::assertSame(500, $snapshot['discountAmount']);
        self::assertSame('CNY', $snapshot['currency']);
        self::assertArrayNotHasKey('config', $snapshot);
        self::assertNotFalse(strtotime($snapshot['recordedAt']));
        self::assertNull(CouponOrderSnapshot::fromPricingMeta([]));
    }

    public function testRejectsMalformedPricingSnapshotAndReplacesCallerMetadata(): void
    {
        foreach ([
            ['coupon' => ['userCouponUuid' => 'bad', 'discountAmount' => 1, 'currency' => 'CNY']],
            ['coupon' => ['userCouponUuid' => self::UUID, 'discountAmount' => -1, 'currency' => 'CNY']],
            ['coupon' => ['userCouponUuid' => self::UUID, 'discountAmount' => 1, 'currency' => 'CN']],
        ] as $meta) {
            try {
                CouponOrderSnapshot::fromPricingMeta($meta);
                self::fail('Malformed snapshot must be rejected.');
            } catch (CouponException $error) {
                self::assertSame('coupon_invalid_snapshot', $error->reason);
            }
        }
        $metadata = CouponOrderSnapshot::replace(['custom' => 'kept', '_coupon' => ['forged' => true]], null);
        self::assertSame(['custom' => 'kept'], $metadata);
    }

    public function testStoredSnapshotPreservationStripsForgedOrMalformedValues(): void
    {
        $stored = [
            'userCouponUuid' => self::UUID,
            'couponName' => 'Stored',
            'type' => 'free_order',
            'discountAmount' => 900,
            'currency' => 'CNY',
        ];
        $preserved = CouponOrderSnapshot::preserveStored(['custom' => 'kept'], $stored);
        self::assertSame('Stored', $preserved['_coupon']['couponName']);
        self::assertSame('kept', $preserved['custom']);

        $stripped = CouponOrderSnapshot::preserveStored(['custom' => 'kept', '_coupon' => ['forged' => true]], ['forged' => true]);
        self::assertSame(['custom' => 'kept'], $stripped);
        self::assertSame(['custom' => 'kept'], CouponOrderSnapshot::preserveStored(['custom' => 'kept'], null));
        self::assertNull(CouponOrderSnapshot::fromStored(['custom' => 'kept']));
    }

    public function testFromStoredKeepsOnlyKnownDisplayFields(): void
    {
        $snapshot = CouponOrderSnapshot::fromStored(['_coupon' => [
            'userCouponUuid' => strtoupper(self::UUID),
            'couponName' => 'Stored',
            'type' => 'free_order',
            'discountAmount' => 0,
            'currency' => 'CNY',
            'recordedAt' => '2026-12-18T10:00:00+00:00',
            'extra' => 'ignored',
        ]]);
        self::assertNotNull($snapshot);
        self::assertSame(self::UUID, $snapshot['userCouponUuid']);
        self::assertArrayNotHasKey('extra', $snapshot);
        self::assertSame('2026-12-18T10:00:00+00:00', $snapshot['recordedAt']);
    }
}
