<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Migrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261218130000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Record whether a coupon activity claim was self-claimed or issued by an administrator.';
    }

    public function isTransactional(): bool
    {
        return false; // MySQL DDL commits implicitly.
    }

    public function up(Schema $schema): void
    {
        $this->addSql("ALTER TABLE coupon_activity_claim ADD COLUMN source VARCHAR(20) DEFAULT 'claim' NOT NULL");
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Preserve coupon activity claim sources.');
    }
}
