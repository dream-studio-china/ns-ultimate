<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Migrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261218090000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Create coupon definitions, issued user coupons and redemption records.';
    }

    public function isTransactional(): bool
    {
        return false; // MySQL DDL commits implicitly.
    }

    public function up(Schema $schema): void
    {
        $addition = new Schema();

        $table = $addition->createTable('coupon');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('name', 'string', ['length' => 120]);
        $table->addColumn('description', 'text', ['notnull' => false]);
        $table->addColumn('type', 'string', ['length' => 50]);
        $table->addColumn('config', 'json');
        $table->addColumn('store_code', 'string', ['length' => 50, 'default' => '']);
        $table->addColumn('enabled', 'boolean', ['default' => false]);
        $table->addColumn('valid_days', 'integer', ['notnull' => false]);
        $table->addColumn('valid_until', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('created_at', 'datetime_immutable');
        $table->addColumn('updated_at', 'datetime_immutable', ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_coupon_uuid');
        $table->addIndex(['enabled'], 'idx_coupon_enabled');

        $table = $addition->createTable('coupon_user_coupon');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('coupon_id', 'integer');
        $table->addColumn('user_id', 'integer');
        $table->addColumn('type', 'string', ['length' => 50]);
        $table->addColumn('config', 'json');
        $table->addColumn('store_code', 'string', ['length' => 50, 'default' => '']);
        $table->addColumn('status', 'string', ['length' => 20, 'default' => 'available']);
        $table->addColumn('valid_from', 'datetime_immutable');
        $table->addColumn('valid_until', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('locked_order_uuid', 'string', ['length' => 36, 'notnull' => false]);
        $table->addColumn('locked_at', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('redeemed_at', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('voided_at', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('issued_at', 'datetime_immutable');
        $table->addColumn('metadata', 'json', ['notnull' => false]);
        $table->addColumn('updated_at', 'datetime_immutable', ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_coupon_user_coupon_uuid');
        $table->addIndex(['user_id', 'status'], 'idx_coupon_user_coupon_user_status');
        $table->addIndex(['locked_order_uuid'], 'idx_coupon_user_coupon_locked_order');
        $table->addForeignKeyConstraint('coupon', ['coupon_id'], ['id'], ['onDelete' => 'RESTRICT']);
        $table->addForeignKeyConstraint('users', ['user_id'], ['id'], ['onDelete' => 'CASCADE']);

        $table = $addition->createTable('coupon_redemption');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('user_coupon_id', 'integer');
        $table->addColumn('order_uuid', 'string', ['length' => 36]);
        $table->addColumn('status', 'string', ['length' => 20]);
        $table->addColumn('discount_amount', 'integer');
        $table->addColumn('currency', 'string', ['length' => 3]);
        $table->addColumn('type', 'string', ['length' => 50]);
        $table->addColumn('config', 'json');
        $table->addColumn('coupon_name', 'string', ['length' => 120]);
        $table->addColumn('locked_at', 'datetime_immutable');
        $table->addColumn('redeemed_at', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('released_at', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('refunded_at', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('updated_at', 'datetime_immutable', ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_coupon_redemption_uuid');
        $table->addUniqueIndex(['user_coupon_id', 'order_uuid'], 'uniq_coupon_redemption_coupon_order');
        $table->addIndex(['order_uuid', 'status'], 'idx_coupon_redemption_order');
        $table->addForeignKeyConstraint('coupon_user_coupon', ['user_coupon_id'], ['id'], ['onDelete' => 'RESTRICT']);

        foreach ($addition->toSql($this->platform) as $sql) {
            $this->addSql($sql);
        }
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Preserve coupon definitions and redemption history.');
    }
}
