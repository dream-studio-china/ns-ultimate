<?php

declare(strict_types=1);

namespace NsUltimate\Business\Common\Tests\Integration;

use App\Common\Entity\Content as CoreContent;
use App\Tests\Integration\DatabaseBootstrapTrait;
use App\Tests\Integration\IntegrationWebTestCase;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;

final class AdvertisementPublicApiTest extends IntegrationWebTestCase
{
    use DatabaseBootstrapTrait;

    protected function setUp(): void
    {
        $this->bootTestDatabase();
        self::ensureKernelShutdown();
    }

    protected static function getKernelClass(): string
    {
        return 'NsUltimate\\Integration\\Backend\\Kernel';
    }

    public function testAdvertisementMetadataSchemaIsEnforced(): void
    {
        $client = self::createAuthenticatedClient();
        $createdIds = [];

        try {
            $valid = $this->createAd($client, $createdIds, [
                'name' => 'Schema valid ad',
                'enabled' => false,
                'sortOrder' => 7,
                'storeUuid' => '11111111-1111-4111-8111-111111111111',
                'linkType' => 'coupon_activity',
                'targetUuid' => '22222222-2222-4222-8222-222222222222',
            ]);
            self::assertSame(7, $valid['sortOrder']);
            self::assertSame('order_page', $valid['metadata']['advertisement']['placement']);
            self::assertSame('11111111-1111-4111-8111-111111111111', $valid['metadata']['advertisement']['storeUuid']);

            $invalidAdvertisements = [
                'missing imageUrl' => ['imageUrl' => null],
                'invalid placement' => ['placement' => 'home_page'],
                'invalid link type' => ['linkType' => 'unknown'],
                'invalid store uuid' => ['storeUuid' => 'not-a-uuid'],
                'invalid target uuid' => ['targetUuid' => 'not-a-uuid'],
                'javascript custom url' => ['linkType' => 'custom_url', 'customUrl' => 'javascript:alert(1)', 'targetUuid' => null],
                'data custom url' => ['linkType' => 'custom_url', 'customUrl' => 'data:text/html,<script>alert(1)</script>', 'targetUuid' => null],
                'protocol relative custom url' => ['linkType' => 'custom_url', 'customUrl' => '//evil.example/path', 'targetUuid' => null],
                'extra field' => ['extra' => true],
                'non boolean enabled' => ['enabled' => 'yes'],
            ];

            foreach ($invalidAdvertisements as $case => $overrides) {
                $advertisement = array_replace([
                    'placement' => 'order_page',
                    'storeUuid' => null,
                    'imageUrl' => '/uploads/202612/banner.webp',
                    'linkType' => 'none',
                    'targetUuid' => null,
                    'customUrl' => null,
                    'enabled' => true,
                ], $overrides);
                if (array_key_exists('imageUrl', $overrides) && $overrides['imageUrl'] === null) {
                    unset($advertisement['imageUrl']);
                }

                $client->jsonRequest('POST', '/api/v1/manage/contents', [
                    'title' => 'Invalid ad: '.$case,
                    'metadata' => ['advertisement' => $advertisement],
                ]);
                self::assertSame(400, $client->getResponse()->getStatusCode(), $case.': '.$client->getResponse()->getContent());
            }
        } finally {
            $this->deleteContents($client, $createdIds);
        }
    }

    public function testPublicAdvertisementsFilterMergeSortAndProjection(): void
    {
        $client = self::createAuthenticatedClient();
        $createdIds = [];
        $storeA = '11111111-1111-4111-8111-111111111111';
        $storeB = '22222222-2222-4222-8222-222222222222';
        $storeC = '33333333-3333-4333-8333-333333333333';

        try {
            $this->createAd($client, $createdIds, ['name' => 'Global second', 'sortOrder' => 20]);
            $this->createAd($client, $createdIds, ['name' => 'Global first', 'sortOrder' => 10]);
            $this->createAd($client, $createdIds, ['name' => 'Store A ad', 'sortOrder' => 5, 'storeUuid' => $storeA]);
            $this->createAd($client, $createdIds, ['name' => 'Store B ad', 'sortOrder' => 1, 'storeUuid' => $storeB]);
            $this->createAd($client, $createdIds, ['name' => 'Disabled ad', 'sortOrder' => 0, 'enabled' => false]);

            $client->setServerParameters([]);
            $global = $this->publicList($client, ['placement' => 'order_page']);
            self::assertSame(['Global first', 'Global second'], array_column($global, 'name'));

            $first = $global[0];
            self::assertSame(['uuid', 'name', 'placement', 'storeUuid', 'imageUrl', 'sortOrder', 'link'], array_keys($first));
            self::assertSame('order_page', $first['placement']);
            self::assertNull($first['storeUuid']);
            self::assertSame('/uploads/202612/banner.webp', $first['imageUrl']);
            self::assertSame(10, $first['sortOrder']);
            self::assertNull($first['link']);

            $storeAResult = $this->publicList($client, ['placement' => 'order_page', 'storeUuid' => $storeA]);
            self::assertSame(['Store A ad', 'Global first', 'Global second'], array_column($storeAResult, 'name'));
            self::assertSame($storeA, $storeAResult[0]['storeUuid']);

            $storeBResult = $this->publicList($client, ['placement' => 'order_page', 'storeUuid' => $storeB]);
            self::assertSame(['Store B ad', 'Global first', 'Global second'], array_column($storeBResult, 'name'));

            $storeCResult = $this->publicList($client, ['placement' => 'order_page', 'storeUuid' => $storeC]);
            self::assertSame(['Global first', 'Global second'], array_column($storeCResult, 'name'));

            $otherPlacement = $this->publicList($client, ['placement' => 'other_placement']);
            self::assertSame([], $otherPlacement);
        } finally {
            $this->deleteContents($client, $createdIds);
        }
    }

    public function testPublicAdvertisementLinkShapes(): void
    {
        $client = self::createAuthenticatedClient();
        $createdIds = [];
        $couponUuid = '44444444-4444-4444-8444-444444444444';
        $lotteryUuid = '55555555-5555-4555-8555-555555555555';

        try {
            $this->createAd($client, $createdIds, [
                'name' => 'Coupon link',
                'sortOrder' => 1,
                'linkType' => 'coupon_activity',
                'targetUuid' => $couponUuid,
            ]);
            $this->createAd($client, $createdIds, [
                'name' => 'Lottery link',
                'sortOrder' => 2,
                'linkType' => 'lottery_campaign',
                'targetUuid' => $lotteryUuid,
            ]);
            $this->createAd($client, $createdIds, [
                'name' => 'Custom link',
                'sortOrder' => 3,
                'linkType' => 'custom_url',
                'customUrl' => 'https://example.test/promo?banner=1',
            ]);
            $this->createAd($client, $createdIds, [
                'name' => 'Image only',
                'sortOrder' => 4,
                'linkType' => 'none',
            ]);

            $client->setServerParameters([]);
            $rows = $this->publicList($client, ['placement' => 'order_page']);
            $byName = [];
            foreach ($rows as $row) {
                $byName[$row['name']] = $row;
            }

            self::assertSame([
                'type' => 'coupon_activity',
                'targetUuid' => $couponUuid,
                'url' => '/h5/coupon/index.html?activity='.$couponUuid,
            ], $byName['Coupon link']['link']);
            self::assertSame([
                'type' => 'lottery_campaign',
                'targetUuid' => $lotteryUuid,
                'url' => '/h5/lottery/index.html?campaign='.$lotteryUuid,
            ], $byName['Lottery link']['link']);
            self::assertSame([
                'type' => 'custom_url',
                'url' => 'https://example.test/promo?banner=1',
            ], $byName['Custom link']['link']);
            self::assertNull($byName['Image only']['link']);
        } finally {
            $this->deleteContents($client, $createdIds);
        }
    }

    /**
     * @param list<int> $createdIds
     * @param array<string, mixed> $overrides
     * @return array<string, mixed>
     */
    private function createAd(KernelBrowser $client, array &$createdIds, array $overrides = []): array
    {
        $advertisement = [
            'placement' => 'order_page',
            'storeUuid' => null,
            'imageUrl' => '/uploads/202612/banner.webp',
            'linkType' => 'none',
            'targetUuid' => null,
            'customUrl' => null,
            'enabled' => true,
        ];
        foreach (['placement', 'storeUuid', 'imageUrl', 'linkType', 'targetUuid', 'customUrl', 'enabled'] as $field) {
            if (array_key_exists($field, $overrides)) {
                $advertisement[$field] = $overrides[$field];
                unset($overrides[$field]);
            }
        }

        $name = $overrides['name'] ?? 'Advertisement';
        unset($overrides['name']);
        $payload = array_replace([
            'title' => $name,
            'sortOrder' => 0,
        ], $overrides);
        $payload['metadata'] = ['advertisement' => $advertisement];

        $client->jsonRequest('POST', '/api/v1/manage/contents', $payload);
        self::assertLessThan(300, $client->getResponse()->getStatusCode(), (string) $client->getResponse()->getContent());
        $data = json_decode((string) $client->getResponse()->getContent(), true, flags: JSON_THROW_ON_ERROR)['data'];
        $createdIds[] = (int) $data['id'];

        return $data;
    }

    /**
     * @param array<string, string> $query
     * @return list<array<string, mixed>>
     */
    private function publicList(KernelBrowser $client, array $query): array
    {
        $client->request('GET', '/api/v1/public/advertisements?'.http_build_query($query));
        self::assertSame(200, $client->getResponse()->getStatusCode(), (string) $client->getResponse()->getContent());
        $data = json_decode((string) $client->getResponse()->getContent(), true, flags: JSON_THROW_ON_ERROR)['data'];
        self::assertIsArray($data);

        return array_values($data);
    }

    /** @param list<int> $ids */
    private function deleteContents(KernelBrowser $client, array $ids): void
    {
        if ($ids === []) {
            return;
        }

        $em = $client->getContainer()->get(EntityManagerInterface::class);
        $em->clear();
        foreach ($ids as $id) {
            $content = $em->find(CoreContent::class, $id);
            if ($content instanceof CoreContent) {
                $em->remove($content);
            }
        }
        $em->flush();
    }
}
