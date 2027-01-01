<?php

declare(strict_types=1);

namespace NsUltimate\Business\Common\Controller\Public;

use App\Common\Entity\Content as CoreContent;
use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Common\Entity\Content;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/public/advertisements', name: 'public-advertisements-')]
final class AdvertisementController extends RestController
{
    public function __construct(private readonly EntityManagerInterface $em)
    {
    }

    #[Route('', name: 'list', methods: ['GET'])]
    public function list(Request $request): Response
    {
        $placement = trim((string) $request->query->get('placement', 'order_page'));
        if ($placement === '') {
            $placement = 'order_page';
        }
        $storeUuid = trim((string) $request->query->get('storeUuid', ''));
        $storeUuid = $storeUuid === '' ? null : strtolower($storeUuid);

        $contents = $this->em->createQueryBuilder()
            ->select('content')
            ->from(CoreContent::class, 'content')
            ->where('content.metadata IS NOT NULL')
            ->getQuery()
            ->getResult();

        $items = [];
        foreach ($contents as $content) {
            if (!$content instanceof CoreContent) {
                continue;
            }
            $metadata = $content->getMetadata();
            if (!is_array($metadata)) {
                continue;
            }
            $advertisement = $metadata['advertisement'] ?? null;
            if (!is_array($advertisement)) {
                continue;
            }
            if (($advertisement['placement'] ?? null) !== $placement) {
                continue;
            }
            if (($advertisement['enabled'] ?? null) !== true) {
                continue;
            }
            $imageUrl = $advertisement['imageUrl'] ?? null;
            if (!is_string($imageUrl) || trim($imageUrl) === '') {
                continue;
            }

            $adStoreUuid = $advertisement['storeUuid'] ?? null;
            $adStoreUuid = is_string($adStoreUuid) && trim($adStoreUuid) !== ''
                ? strtolower(trim($adStoreUuid))
                : null;
            if ($adStoreUuid !== null && ($storeUuid === null || $adStoreUuid !== $storeUuid)) {
                continue;
            }

            $sortOrder = $content instanceof Content ? $content->getSortOrder() : 0;
            $items[] = [
                'id' => $content->getId(),
                'sortOrder' => $sortOrder,
                'payload' => [
                    'uuid' => $content->getUuid(),
                    'name' => $content->getTitle(),
                    'placement' => $placement,
                    'storeUuid' => $adStoreUuid,
                    'imageUrl' => $imageUrl,
                    'sortOrder' => $sortOrder,
                    'link' => $this->buildLink($advertisement),
                ],
            ];
        }

        usort($items, static function (array $left, array $right): int {
            return [$left['sortOrder'], $left['id']] <=> [$right['sortOrder'], $right['id']];
        });

        return $this->success(array_column($items, 'payload'));
    }

    /**
     * @param array<string, mixed> $advertisement
     * @return array<string, string>|null
     */
    private function buildLink(array $advertisement): ?array
    {
        $linkType = $advertisement['linkType'] ?? null;
        if ($linkType === 'none') {
            return null;
        }

        if ($linkType === 'coupon_activity' || $linkType === 'lottery_campaign') {
            $targetUuid = $advertisement['targetUuid'] ?? null;
            if (!is_string($targetUuid) || !UUID::is_valid($targetUuid)) {
                return null;
            }
            $targetUuid = strtolower($targetUuid);

            return [
                'type' => $linkType,
                'targetUuid' => $targetUuid,
                'url' => $linkType === 'coupon_activity'
                    ? '/h5/coupon/index.html?activity='.$targetUuid
                    : '/h5/lottery/index.html?campaign='.$targetUuid,
            ];
        }

        if ($linkType === 'custom_url') {
            $customUrl = $advertisement['customUrl'] ?? null;
            $safeUrl = is_string($customUrl) ? self::safeCustomUrl($customUrl) : null;
            if ($safeUrl === null) {
                return null;
            }

            return ['type' => 'custom_url', 'url' => $safeUrl];
        }

        return null;
    }

    private static function safeCustomUrl(string $url): ?string
    {
        $url = trim($url);
        if ($url === '' || preg_match('/[\s\x00-\x1F\x7F\\\\]/', $url) === 1) {
            return null;
        }
        if (str_starts_with($url, '//')) {
            return null;
        }
        if (str_starts_with($url, '/')) {
            return $url;
        }

        $parts = parse_url($url);
        if ($parts === false || !isset($parts['scheme'], $parts['host'])) {
            return null;
        }
        if (!in_array(strtolower($parts['scheme']), ['http', 'https'], true)) {
            return null;
        }
        if ($parts['host'] === '') {
            return null;
        }

        return $url;
    }
}
