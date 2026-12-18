<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Tests\Unit;

use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Schema\Schema;
use NsUltimate\Business\Coupon\Migrations\Version20261218090000;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

require_once __DIR__.'/../../migrations/Version20261218090000.php';

final class CouponMigrationTest extends TestCase
{
    public function testInitialMigrationCreatesCouponTablesAndIndexes(): void
    {
        $connection = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $migration = new Version20261218090000($connection, new NullLogger());
        $migration->up(new Schema());
        foreach ($migration->getSql() as $query) {
            $connection->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }
        $schema = $connection->createSchemaManager();
        self::assertSame(
            ['coupon', 'coupon_redemption', 'coupon_user_coupon'],
            $schema->listTableNames(),
        );
        $redemptionIndexes = array_map(
            static fn($index): string => (string) $index->getName(),
            $schema->listTableIndexes('coupon_redemption'),
        );
        self::assertContains('uniq_coupon_redemption_coupon_order', $redemptionIndexes);
        self::assertContains('idx_coupon_redemption_order', $redemptionIndexes);
    }
}
