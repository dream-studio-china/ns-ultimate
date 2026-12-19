<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Migrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261219080000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Add coupon activity issuance channels and lottery claim source references.';
    }

    public function isTransactional(): bool
    {
        return false; // MySQL DDL commits implicitly.
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE coupon_activity ADD COLUMN issuance_channels JSON DEFAULT NULL');
        $this->addSql('ALTER TABLE coupon_activity_claim ADD COLUMN source_reference VARCHAR(100) DEFAULT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Preserve coupon activity issuance channels and claim source references.');
    }
}
