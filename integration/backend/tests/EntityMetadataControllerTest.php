<?php

declare(strict_types=1);

namespace NsUltimate\Integration\Backend\Tests;

use App\Tests\Integration\DatabaseBootstrapTrait;
use App\Tests\Integration\IntegrationWebTestCase;
use NsUltimate\Business\Printer\Entity\PrinterJob;
use NsUltimate\Integration\Backend\Kernel;

final class EntityMetadataControllerTest extends IntegrationWebTestCase
{
    use DatabaseBootstrapTrait;

    protected function setUp(): void
    {
        $this->bootTestDatabase();
        self::ensureKernelShutdown();
    }

    protected static function getKernelClass(): string
    {
        return Kernel::class;
    }

    public function testEntityDiscoveryReturnsAllMappingsUnlessPaginationIsRequested(): void
    {
        $client = self::createAuthenticatedClient();
        $client->jsonRequest('GET', '/system/entities');
        self::assertResponseIsSuccessful();
        $catalog = json_decode((string) $client->getResponse()->getContent(), true, flags: JSON_THROW_ON_ERROR);
        self::assertContains(PrinterJob::class, $catalog['data']);
        self::assertArrayNotHasKey('paginator', $catalog);

        $client->jsonRequest('GET', '/system/entities?limit=1');
        self::assertResponseIsSuccessful();
        $firstPage = json_decode((string) $client->getResponse()->getContent(), true, flags: JSON_THROW_ON_ERROR);
        self::assertCount(1, $firstPage['data']);
        self::assertCount($firstPage['paginator']['total'], $catalog['data']);

        $client->jsonRequest('GET', '/system/entities?page=2');
        self::assertResponseIsSuccessful();
        $secondPage = json_decode((string) $client->getResponse()->getContent(), true, flags: JSON_THROW_ON_ERROR);
        self::assertSame(2, $secondPage['paginator']['page']);
    }
}
