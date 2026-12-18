<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Tests\Unit;

use NsUltimate\Business\Coupon\Type\CategoryVoucherHandler;
use NsUltimate\Business\Coupon\Type\CouponCalculationInput;
use NsUltimate\Business\Coupon\Type\CouponCalculationLine;
use NsUltimate\Business\Coupon\Type\CouponTypeRegistry;
use NsUltimate\Business\Coupon\Type\FixedReductionHandler;
use NsUltimate\Business\Coupon\Type\FreeOrderHandler;
use NsUltimate\Business\Coupon\Type\ProductQuantityHandler;
use NsUltimate\Business\Coupon\Type\SecondHalfPriceHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class CouponTypeHandlersTest extends TestCase
{
    private const PRODUCT_A = '11111111-1111-4111-8111-111111111111';
    private const PRODUCT_B = '22222222-2222-4222-8222-222222222222';
    private const SPEC_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    private const SPEC_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    private const CATEGORY_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    private const CATEGORY_CHILD = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    private const CATEGORY_B = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

    public function testRegistryResolvesAllInitialHandlers(): void
    {
        $registry = $this->registry();
        self::assertSame(
            ['category_voucher', 'fixed_reduction', 'free_order', 'product_quantity', 'second_half_price'],
            $registry->types(),
        );
        self::assertCount(5, $registry->catalog());
        self::assertTrue($registry->has('fixed_reduction'));
        self::assertFalse($registry->has('dsl'));
    }

    public function testFixedReductionAppliesMinimumSpendAndCapsAtPayable(): void
    {
        $handler = new FixedReductionHandler();
        $config = $handler->validateConfig(['amount' => 500, 'min_spend' => 1000]);
        $result = $handler->calculate($this->input(1200), $config);
        self::assertTrue($result->applicable);
        self::assertSame(500, $result->discountAmount());
        self::assertSame(0, $handler->calculate($this->input(999), $config)->discountAmount());
        self::assertFalse($handler->calculate($this->input(999), $config)->applicable);
        self::assertSame('coupon_min_spend_not_met', $handler->calculate($this->input(999), $config)->reason);
        self::assertSame(300, $handler->calculate($this->input(300), $handler->validateConfig(['amount' => 500]))->discountAmount());
    }

    public function testFreeOrderUsesOptionalCapAndMinimumSpend(): void
    {
        $handler = new FreeOrderHandler();
        self::assertSame(1200, $handler->calculate($this->input(1200), $handler->validateConfig([]))->discountAmount());
        $capped = $handler->validateConfig(['max_discount' => 400, 'min_spend' => 500]);
        self::assertSame(400, $handler->calculate($this->input(1200), $capped)->discountAmount());
        self::assertSame('coupon_min_spend_not_met', $handler->calculate($this->input(499), $capped)->reason);
    }

    public function testSecondHalfPriceAppliesEverySecondUnitPerSpecificationAndScope(): void
    {
        $handler = new SecondHalfPriceHandler();
        $config = $handler->validateConfig(['scope' => ['specification_uuids' => [self::SPEC_A]]]);
        $input = $this->input(0, [
            $this->line(0, self::SPEC_A, self::PRODUCT_A, 3, 1000, 3000),
            $this->line(1, self::SPEC_B, self::PRODUCT_B, 2, 800, 1600),
        ]);
        $result = $handler->calculate($input, $config);
        // qty 3 => one discounted unit at half of the 1000 unit price.
        self::assertSame([0 => 500], $result->lineDiscounts);
        $everyPair = $handler->calculate($this->input(0, [
            $this->line(0, self::SPEC_A, self::PRODUCT_A, 4, 1000, 4000),
        ]), $config);
        self::assertSame([0 => 1000], $everyPair->lineDiscounts);
        $notMatched = $handler->calculate($this->input(0, [
            $this->line(0, self::SPEC_B, self::PRODUCT_B, 2, 800, 1600),
        ]), $config);
        self::assertFalse($notMatched->applicable);
        self::assertSame('coupon_scope_not_matched', $notMatched->reason);
    }

    public function testProductQuantityDiscountsAtMostConfiguredUnitsAcrossMatchingLines(): void
    {
        $handler = new ProductQuantityHandler();
        $config = $handler->validateConfig([
            'scope' => ['product_uuids' => [self::PRODUCT_A]],
            'quantity' => 3,
        ]);
        $input = $this->input(0, [
            $this->line(0, self::SPEC_A, self::PRODUCT_A, 2, 500, 1000),
            $this->line(1, self::SPEC_A, self::PRODUCT_A, 2, 500, 1000),
            $this->line(2, self::SPEC_B, self::PRODUCT_B, 2, 700, 1400),
        ]);
        $result = $handler->calculate($input, $config);
        self::assertSame([0 => 1000, 1 => 500], $result->lineDiscounts);
        self::assertSame(1500, $result->discountAmount());
        self::assertFalse($handler->calculate($this->input(0, [
            $this->line(0, self::SPEC_B, self::PRODUCT_B, 2, 700, 1400),
        ]), $config)->applicable);
    }

    public function testCategoryVoucherIncludesDescendantCategoriesAndCapsByEligibleSubtotal(): void
    {
        $handler = new CategoryVoucherHandler();
        $config = $handler->validateConfig([
            'scope' => ['category_uuids' => [self::CATEGORY_A]],
            'amount' => 1500,
            'min_spend' => 500,
        ]);
        $input = $this->input(2900, [
            $this->line(0, self::SPEC_A, self::PRODUCT_A, 1, 900, 900, [self::CATEGORY_CHILD, self::CATEGORY_A]),
            $this->line(1, self::SPEC_B, self::PRODUCT_B, 1, 2000, 2000, [self::CATEGORY_B]),
        ]);
        $result = $handler->calculate($input, $config);
        self::assertSame(900, $result->discountAmount());
        self::assertSame(900, $result->orderDiscount);
        self::assertSame([], $result->lineDiscounts);
        self::assertSame('coupon_min_spend_not_met', $handler->calculate($this->input(0, [
            $this->line(0, self::SPEC_A, self::PRODUCT_A, 1, 400, 400, [self::CATEGORY_A]),
        ]), $config)->reason);
        self::assertSame('coupon_scope_not_matched', $handler->calculate($this->input(0, [
            $this->line(0, self::SPEC_B, self::PRODUCT_B, 1, 2000, 2000, [self::CATEGORY_B]),
        ]), $config)->reason);
    }

    public function testConfigValidationRejectsUnknownFieldsAndInvalidUnits(): void
    {
        $cases = [
            [new FixedReductionHandler(), ['amount' => '5']],
            [new FixedReductionHandler(), ['amount' => 0]],
            [new FixedReductionHandler(), ['amount' => 100, 'unexpected' => 1]],
            [new FreeOrderHandler(), ['max_discount' => 0]],
            [new FreeOrderHandler(), ['min_spend' => -1]],
            [new SecondHalfPriceHandler(), ['scope' => ['specification_uuids' => ['not-a-uuid']]]],
            [new SecondHalfPriceHandler(), ['scope' => ['category_uuids' => [self::CATEGORY_A], 'bad' => []]]],
            [new ProductQuantityHandler(), ['scope' => [], 'quantity' => 1]],
            [new ProductQuantityHandler(), ['scope' => ['product_uuids' => [self::PRODUCT_A]], 'quantity' => 0]],
            [new CategoryVoucherHandler(), ['scope' => ['category_uuids' => []], 'amount' => 100]],
            [new CategoryVoucherHandler(), ['scope' => ['category_uuids' => [self::CATEGORY_A]], 'amount' => 100, 'min_spend' => '0']],
        ];
        foreach ($cases as [$handler, $config]) {
            try {
                $handler->validateConfig($config);
                self::fail('Expected invalid config for '.$handler::type());
            } catch (\InvalidArgumentException) {
                self::addToAssertionCount(1);
            }
        }
    }

    /** @return iterable<string, array{0: class-string}> */
    public static function handlerClasses(): iterable
    {
        yield 'fixed' => [FixedReductionHandler::class];
        yield 'free' => [FreeOrderHandler::class];
        yield 'second' => [SecondHalfPriceHandler::class];
        yield 'product' => [ProductQuantityHandler::class];
        yield 'category' => [CategoryVoucherHandler::class];
    }

    #[DataProvider('handlerClasses')]
    public function testDescribeReturnsAdministratorSummaryWithoutThrowingOnEmptyConfig(string $class): void
    {
        /** @var \NsUltimate\Business\Coupon\Type\CouponTypeHandlerInterface $handler */
        $handler = new $class();
        $described = $handler->describe([]);
        self::assertIsString($described['name'] ?? null);
        self::assertIsString($described['summary'] ?? null);
        self::assertIsArray($described['fields'] ?? null);
    }

    private function registry(): CouponTypeRegistry
    {
        return new CouponTypeRegistry([
            new FixedReductionHandler(),
            new FreeOrderHandler(),
            new SecondHalfPriceHandler(),
            new ProductQuantityHandler(),
            new CategoryVoucherHandler(),
        ]);
    }

    /** @param list<CouponCalculationLine> $lines */
    private function input(int $totalAmount, array $lines = []): CouponCalculationInput
    {
        return new CouponCalculationInput($lines, $totalAmount, 'CNY', null, new \DateTimeImmutable('2026-12-18T10:00:00+00:00'));
    }

    /** @param list<string> $categoryUuids */
    private function line(int $index, string $spec, string $product, int $quantity, int $unitPrice, int $price, array $categoryUuids = []): CouponCalculationLine
    {
        return new CouponCalculationLine($index, $spec, $product, $categoryUuids, $quantity, $unitPrice, $price);
    }
}
