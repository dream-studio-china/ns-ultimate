<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Tests\Unit;

use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Schema\Schema;
use NsUltimate\Business\Coupon\Migrations\Version20261218090000;
use NsUltimate\Business\Coupon\Migrations\Version20261218120000;
use NsUltimate\Business\Coupon\Migrations\Version20261218130000;
use NsUltimate\Business\Coupon\Migrations\Version20261219080000;
use NsUltimate\Business\Coupon\Migrations\Version20261219120000;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

require_once __DIR__.'/../../migrations/Version20261218090000.php';
require_once __DIR__.'/../../migrations/Version20261218120000.php';
require_once __DIR__.'/../../migrations/Version20261218130000.php';
require_once __DIR__.'/../../migrations/Version20261219080000.php';
require_once __DIR__.'/../../migrations/Version20261219120000.php';

final class CouponMigrationTest extends TestCase
{
    public function testInitialMigrationCreatesCouponTablesAndIndexes(): void
    {
        $connection = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        foreach ([Version20261218090000::class, Version20261218120000::class, Version20261218130000::class, Version20261219080000::class, Version20261219120000::class] as $class) {
            $migration = new $class($connection, new NullLogger());
            $migration->up(new Schema());
            foreach ($migration->getSql() as $query) {
                $connection->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
            }
        }
        $schema = $connection->createSchemaManager();
        self::assertSame(
            ['coupon', 'coupon_activity', 'coupon_activity_claim', 'coupon_redemption', 'coupon_user_coupon'],
            $schema->listTableNames(),
        );
        $redemptionIndexes = array_map(
            static fn($index): string => (string) $index->getName(),
            $schema->listTableIndexes('coupon_redemption'),
        );
        self::assertNotContains('uniq_coupon_redemption_coupon_order', $redemptionIndexes);
        self::assertContains('idx_coupon_redemption_order', $redemptionIndexes);
        $claimColumns = array_map(static fn($column): string => (string) $column->getName(), $schema->listTableColumns('coupon_activity_claim'));
        self::assertContains('source', $claimColumns);
        self::assertContains('source_reference', $claimColumns);
        $activityColumns = array_column($connection->fetchAllAssociative('PRAGMA table_info(coupon_activity)'), 'name');
        self::assertContains('issuance_channels', $activityColumns);
    }
}
