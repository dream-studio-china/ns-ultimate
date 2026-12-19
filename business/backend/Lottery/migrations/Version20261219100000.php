<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Migrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261219100000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Create lottery campaigns, reusable prizes, draws, awards, grants, redemption and quota state.';
    }

    public function isTransactional(): bool
    {
        return false; // MySQL DDL commits implicitly.
    }

    public function up(Schema $schema): void
    {
        $addition = new Schema();
        $json = ['type' => 'json'];

        $table = $addition->createTable('lottery_campaign');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('name', 'string', ['length' => 120]);
        $table->addColumn('description', 'text', ['notnull' => false]);
        $table->addColumn('store_id', 'integer', ['notnull' => false]);
        $table->addColumn('timezone', 'string', ['length' => 64]);
        $table->addColumn('start_at', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('end_at', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('enabled', 'boolean', ['default' => false]);
        $table->addColumn('probability_mode', 'string', ['length' => 16, 'default' => 'fixed']);
        $table->addColumn('no_prize_weight', 'integer', ['default' => 0]);
        $table->addColumn('per_user_total_limit', 'integer', ['notnull' => false]);
        $table->addColumn('per_user_daily_limit', 'integer', ['notnull' => false]);
        $table->addColumn('default_redemption_mode', 'string', ['length' => 24, 'default' => 'any_store']);
        $table->addColumn('default_redemption_store_uuids', 'json');
        $table->addColumn('created_at', 'datetime_immutable');
        $table->addColumn('updated_at', 'datetime_immutable', ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_lottery_campaign_uuid');
        $table->addIndex(['enabled'], 'idx_lottery_campaign_enabled');
        $table->addForeignKeyConstraint('store', ['store_id'], ['id'], ['onDelete' => 'RESTRICT']);

        $table = $addition->createTable('lottery_prize');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('name', 'string', ['length' => 120]);
        $table->addColumn('description', 'text', ['notnull' => false]);
        $table->addColumn('enabled', 'boolean', ['default' => true]);
        $table->addColumn('created_at', 'datetime_immutable');
        $table->addColumn('updated_at', 'datetime_immutable', ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_lottery_prize_uuid');

        $table = $addition->createTable('lottery_prize_item');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('prize_id', 'integer');
        $table->addColumn('type', 'string', ['length' => 20]);
        $table->addColumn('config', 'json');
        $table->addColumn('sort_order', 'integer', ['default' => 0]);
        $table->setPrimaryKey(['id']);
        $table->addIndex(['type'], 'idx_lottery_prize_item_type');
        $table->addIndex(['prize_id'], 'idx_lottery_prize_item_prize');
        $table->addForeignKeyConstraint('lottery_prize', ['prize_id'], ['id'], ['onDelete' => 'CASCADE']);

        $table = $addition->createTable('lottery_campaign_prize');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('campaign_id', 'integer');
        $table->addColumn('prize_id', 'integer');
        $table->addColumn('display_name', 'string', ['length' => 120]);
        $table->addColumn('enabled', 'boolean', ['default' => true]);
        $table->addColumn('sort_order', 'integer', ['default' => 0]);
        $table->addColumn('weight', 'integer');
        $table->addColumn('total_limit', 'integer', ['notnull' => false]);
        $table->addColumn('daily_limit', 'integer', ['notnull' => false]);
        $table->addColumn('per_user_total_limit', 'integer', ['notnull' => false]);
        $table->addColumn('per_user_daily_limit', 'integer', ['notnull' => false]);
        $table->addColumn('awarded_count', 'integer', ['default' => 0]);
        $table->addColumn('available_from', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('available_until', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('redemption_scope', 'string', ['length' => 24]);
        $table->addColumn('selected_store_uuids', 'json');
        $table->addColumn('redeem_valid_days', 'integer', ['notnull' => false]);
        $table->addColumn('redeem_valid_until', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('created_at', 'datetime_immutable');
        $table->addColumn('updated_at', 'datetime_immutable', ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_lottery_campaign_prize_uuid');
        $table->addIndex(['campaign_id', 'enabled'], 'idx_lottery_campaign_prize_campaign');
        $table->addIndex(['prize_id'], 'idx_lottery_campaign_prize_prize');
        $table->addForeignKeyConstraint('lottery_campaign', ['campaign_id'], ['id'], ['onDelete' => 'CASCADE']);
        $table->addForeignKeyConstraint('lottery_prize', ['prize_id'], ['id'], ['onDelete' => 'RESTRICT']);

        $table = $addition->createTable('lottery_draw');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('campaign_id', 'integer');
        $table->addColumn('user_id', 'integer');
        $table->addColumn('campaign_prize_id', 'integer', ['notnull' => false]);
        $table->addColumn('store_uuid', 'string', ['length' => 36, 'notnull' => false]);
        $table->addColumn('command_uuid', 'string', ['length' => 36]);
        $table->addColumn('result', 'string', ['length' => 12]);
        $table->addColumn('probability_mode', 'string', ['length' => 16]);
        $table->addColumn('roll', 'integer');
        $table->addColumn('total_weight', 'integer');
        $table->addColumn('selected_weight', 'integer', ['default' => 0]);
        $table->addColumn('business_date', 'string', ['length' => 10]);
        $table->addColumn('drawn_at', 'datetime_immutable');
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_lottery_draw_uuid');
        $table->addUniqueIndex(['campaign_id', 'user_id', 'command_uuid'], 'uniq_lottery_draw_idempotency');
        $table->addIndex(['campaign_id', 'business_date'], 'idx_lottery_draw_campaign_date');
        $table->addIndex(['user_id', 'campaign_id', 'business_date'], 'idx_lottery_draw_user_campaign_date');
        $table->addIndex(['campaign_prize_id'], 'idx_lottery_draw_campaign_prize');
        $table->addForeignKeyConstraint('lottery_campaign', ['campaign_id'], ['id'], ['onDelete' => 'RESTRICT']);
        $table->addForeignKeyConstraint('users', ['user_id'], ['id'], ['onDelete' => 'CASCADE']);
        $table->addForeignKeyConstraint('lottery_campaign_prize', ['campaign_prize_id'], ['id'], ['onDelete' => 'RESTRICT']);

        $table = $addition->createTable('lottery_award');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('draw_id', 'integer');
        $table->addColumn('user_id', 'integer');
        $table->addColumn('campaign_id', 'integer');
        $table->addColumn('campaign_prize_id', 'integer');
        $table->addColumn('prize_name', 'string', ['length' => 120]);
        $table->addColumn('prize_description', 'text', ['notnull' => false]);
        $table->addColumn('snapshot', 'json');
        $table->addColumn('redemption_scope', 'string', ['length' => 24]);
        $table->addColumn('selected_store_uuids', 'json');
        $table->addColumn('issuer_store_uuid', 'string', ['length' => 36, 'notnull' => false]);
        $table->addColumn('has_physical', 'boolean', ['default' => false]);
        $table->addColumn('redemption_code', 'string', ['length' => 64, 'notnull' => false]);
        $table->addColumn('expires_at', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('business_date', 'string', ['length' => 10]);
        $table->addColumn('created_at', 'datetime_immutable');
        $table->addColumn('redeemed_at', 'datetime_immutable', ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_lottery_award_uuid');
        $table->addUniqueIndex(['draw_id'], 'uniq_lottery_award_draw');
        $table->addUniqueIndex(['redemption_code'], 'uniq_lottery_award_redemption_code');
        $table->addIndex(['user_id', 'created_at'], 'idx_lottery_award_user');
        $table->addIndex(['campaign_id'], 'idx_lottery_award_campaign');
        $table->addIndex(['campaign_prize_id'], 'idx_lottery_award_campaign_prize');
        $table->addForeignKeyConstraint('lottery_draw', ['draw_id'], ['id'], ['onDelete' => 'CASCADE']);
        $table->addForeignKeyConstraint('users', ['user_id'], ['id'], ['onDelete' => 'CASCADE']);
        $table->addForeignKeyConstraint('lottery_campaign', ['campaign_id'], ['id'], ['onDelete' => 'RESTRICT']);
        $table->addForeignKeyConstraint('lottery_campaign_prize', ['campaign_prize_id'], ['id'], ['onDelete' => 'RESTRICT']);

        $table = $addition->createTable('lottery_reward_grant');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('award_id', 'integer');
        $table->addColumn('position', 'integer');
        $table->addColumn('type', 'string', ['length' => 20]);
        $table->addColumn('config', 'json');
        $table->addColumn('description', 'string', ['length' => 255]);
        $table->addColumn('quantity', 'integer', ['default' => 1]);
        $table->addColumn('status', 'string', ['length' => 20]);
        $table->addColumn('reference', 'json', ['notnull' => false]);
        $table->addColumn('created_at', 'datetime_immutable');
        $table->addColumn('granted_at', 'datetime_immutable', ['notnull' => false]);
        $table->addColumn('redeemed_at', 'datetime_immutable', ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['award_id', 'position'], 'uniq_lottery_reward_grant_item');
        $table->addForeignKeyConstraint('lottery_award', ['award_id'], ['id'], ['onDelete' => 'CASCADE']);

        $table = $addition->createTable('lottery_redemption');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('uuid', 'string', ['length' => 36]);
        $table->addColumn('award_id', 'integer');
        $table->addColumn('store_id', 'integer');
        $table->addColumn('actor_uuid', 'string', ['length' => 36]);
        $table->addColumn('actor_username', 'string', ['length' => 180]);
        $table->addColumn('command_uuid', 'string', ['length' => 36]);
        $table->addColumn('note', 'text', ['notnull' => false]);
        $table->addColumn('item_snapshot', 'json');
        $table->addColumn('redeemed_at', 'datetime_immutable');
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['uuid'], 'uniq_lottery_redemption_uuid');
        $table->addUniqueIndex(['award_id'], 'uniq_lottery_redemption_award');
        $table->addUniqueIndex(['store_id', 'command_uuid'], 'uniq_lottery_redemption_shop_command');
        $table->addForeignKeyConstraint('lottery_award', ['award_id'], ['id'], ['onDelete' => 'CASCADE']);
        $table->addForeignKeyConstraint('store', ['store_id'], ['id'], ['onDelete' => 'RESTRICT']);

        $table = $addition->createTable('lottery_participant');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('campaign_id', 'integer');
        $table->addColumn('user_id', 'integer');
        $table->addColumn('draw_count', 'integer', ['default' => 0]);
        $table->addColumn('win_count', 'integer', ['default' => 0]);
        $table->addColumn('created_at', 'datetime_immutable');
        $table->addColumn('updated_at', 'datetime_immutable', ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['campaign_id', 'user_id'], 'uniq_lottery_participant_campaign_user');
        $table->addForeignKeyConstraint('lottery_campaign', ['campaign_id'], ['id'], ['onDelete' => 'CASCADE']);
        $table->addForeignKeyConstraint('users', ['user_id'], ['id'], ['onDelete' => 'CASCADE']);

        $table = $addition->createTable('lottery_campaign_prize_daily_stat');
        $table->addOption('engine', 'InnoDB');
        $table->addOption('charset', 'utf8mb4');
        $table->addColumn('id', 'integer', ['autoincrement' => true]);
        $table->addColumn('campaign_prize_id', 'integer');
        $table->addColumn('business_date', 'string', ['length' => 10]);
        $table->addColumn('awarded_count', 'integer', ['default' => 0]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['campaign_prize_id', 'business_date'], 'uniq_lottery_prize_daily_stat');
        $table->addForeignKeyConstraint('lottery_campaign_prize', ['campaign_prize_id'], ['id'], ['onDelete' => 'CASCADE']);

        foreach ($addition->toSql($this->platform) as $sql) {
            $this->addSql($sql);
        }
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Preserve lottery campaigns, prizes, draws, awards and redemption history.');
    }
}
