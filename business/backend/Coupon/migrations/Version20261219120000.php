<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Migrations;

use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261219120000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Allow new redemption evidence when the same coupon is reapplied to the same order while retaining released history.';
    }

    public function isTransactional(): bool
    {
        return $this->connection->getDatabasePlatform() instanceof SQLitePlatform;
    }

    public function up(Schema $schema): void
    {
        $indexes = $this->connection->createSchemaManager()->listTableIndexes('coupon_redemption');
        if (!isset($indexes['uniq_coupon_redemption_coupon_order'])) {
            return;
        }
        $this->addSql($this->connection->getDatabasePlatform() instanceof SQLitePlatform
            ? 'DROP INDEX uniq_coupon_redemption_coupon_order'
            : 'DROP INDEX uniq_coupon_redemption_coupon_order ON coupon_redemption');
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Preserve coupon redemption history for repeated applications.');
    }
}
