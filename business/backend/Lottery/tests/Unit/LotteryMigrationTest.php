<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Tests\Unit;

use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Schema\Schema;
use NsUltimate\Business\Lottery\Migrations\Version20261219100000;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

require_once __DIR__.'/../../migrations/Version20261219100000.php';

final class LotteryMigrationTest extends TestCase
{
    public function testMigrationCreatesAllLotteryTablesAndIndexes(): void
    {
        $connection = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $migration = new Version20261219100000($connection, new NullLogger());
        $migration->up(new Schema());
        foreach ($migration->getSql() as $query) {
            $connection->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }
        $schema = $connection->createSchemaManager();
        $tables = $schema->listTableNames();
        foreach ([
            'lottery_campaign', 'lottery_prize', 'lottery_prize_item', 'lottery_campaign_prize',
            'lottery_draw', 'lottery_award', 'lottery_reward_grant', 'lottery_redemption',
            'lottery_participant', 'lottery_campaign_prize_daily_stat',
        ] as $table) {
            self::assertContains($table, $tables);
        }
        $drawIndexes = array_map(static fn($index): string => (string) $index->getName(), $schema->listTableIndexes('lottery_draw'));
        self::assertContains('uniq_lottery_draw_idempotency', $drawIndexes);
        self::assertContains('idx_lottery_draw_user_campaign_date', $drawIndexes);
        $awardIndexes = array_map(static fn($index): string => (string) $index->getName(), $schema->listTableIndexes('lottery_award'));
        self::assertContains('uniq_lottery_award_redemption_code', $awardIndexes);
        $redemptionIndexes = array_map(static fn($index): string => (string) $index->getName(), $schema->listTableIndexes('lottery_redemption'));
        self::assertContains('uniq_lottery_redemption_award', $redemptionIndexes);
        self::assertContains('uniq_lottery_redemption_shop_command', $redemptionIndexes);
    }
}
