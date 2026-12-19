<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Tests\Integration;

use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class LotteryIntegrationTest extends KernelTestCase
{
    protected static function getKernelClass(): string
    {
        return Kernel::class;
    }

    public function testKernelBoots(): void
    {
        self::bootKernel();
        self::assertTrue(self::getContainer()->has('doctrine.orm.entity_manager'));
    }
}
