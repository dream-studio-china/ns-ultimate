<?php

declare(strict_types=1);

namespace NsUltimate\Business\Accounting\Migrations;

use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261215100000 extends AbstractMigration
{
    public function getDescription(): string { return 'Retire the separate store cash register and use journal vouchers directly.'; }
    public function isTransactional(): bool { return false; }

    public function up(Schema $schema): void
    {
        $manager = $this->connection->createSchemaManager();
        foreach (['ns_accounting_cash_mapping', 'ns_accounting_cash_category', 'ns_store_cash_entry'] as $table) {
            if ($manager->tablesExist([$table])) {
                $this->connection->executeStatement('DROP TABLE '.$table);
            }
        }
        if (!$manager->tablesExist(['ns_accounting_journal'])) {
            return;
        }
        $indexes = $manager->listTableIndexes('ns_accounting_journal');
        if (isset($indexes['uniq_acct_cash_source'])) {
            $sql = $this->connection->getDatabasePlatform() instanceof SQLitePlatform
                ? 'DROP INDEX uniq_acct_cash_source'
                : 'DROP INDEX uniq_acct_cash_source ON ns_accounting_journal';
            $this->connection->executeStatement($sql);
        }
        $columns = $manager->listTableColumns('ns_accounting_journal');
        if (isset($columns['cash_source_uuid'])) {
            $this->connection->executeStatement('ALTER TABLE ns_accounting_journal DROP COLUMN cash_source_uuid');
        }
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Store cash history and journal source links are retired.');
    }
}
