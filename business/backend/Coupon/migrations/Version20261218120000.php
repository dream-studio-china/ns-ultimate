<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Migrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261218120000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Create coupon activities with claim limits and durable claim records.';
    }

    public function isTransactional(): bool
    {
        return false; // MySQL DDL commits implicitly.
    }

    public function up(Schema $schema): void
    {
        $addition = new Schema();

        $table = $addition->createTable('coupon_activity');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('name', 'string', ['length' => 120]);
        $table->addColumn('description', 'text', ['notnull' => false]);
        $table->addColumn('coupon_id', 'integer', ['notnull' => false]);
        $table->addColumn('enabled', 'boolean', ['default' => false]);
        $table->addColumn('start_time', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('end_time', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('total_limit', 'integer', ['notnull' => false]);
        $table->addColumn('per_user_limit', 'integer', ['notnull' => false]);
        $table->addColumn('per_ip_limit', 'integer', ['notnull' => false]);
        $table->addColumn('created_at', 'datetime_immutable');
        $table->addColumn('updated_at', 'datetime_immutable', ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_coupon_activity_uuid');
        $table->addIndex(['enabled'], 'idx_coupon_activity_enabled');
        $table->addForeignKeyConstraint('coupon', ['coupon_id'], ['id'], ['onDelete' => 'RESTRICT']);

        $table = $addition->createTable('coupon_activity_claim');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('activity_id', 'integer');
        $table->addColumn('user_id', 'integer');
        $table->addColumn('ip_address', 'string', ['length' => 45]);
        $table->addColumn('user_coupon_uuid', 'string', ['length' => 36]);
        $table->addColumn('claimed_at', 'datetime_immutable');
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_coupon_activity_claim_uuid');
        $table->addIndex(['activity_id', 'user_id'], 'idx_coupon_activity_claim_user');
        $table->addIndex(['activity_id', 'ip_address'], 'idx_coupon_activity_claim_ip');
        $table->addForeignKeyConstraint('coupon_activity', ['activity_id'], ['id'], ['onDelete' => 'RESTRICT']);
        $table->addForeignKeyConstraint('users', ['user_id'], ['id'], ['onDelete' => 'CASCADE']);

        foreach ($addition->toSql($this->platform) as $sql) {
            $this->addSql($sql);
        }
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Preserve coupon activity and claim history.');
    }
}
