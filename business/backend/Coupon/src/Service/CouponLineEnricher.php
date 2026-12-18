<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Core\Utils\UUID;
use App\Store\Entity\Specification;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Coupon\Type\CouponCalculationLine;

final class CouponLineEnricher
{
    public function __construct(private readonly EntityManagerInterface $em) {}

    /**
     * @param list<array<string, mixed>> $items
     * @return list<CouponCalculationLine>
     */
    public function enrich(array $items): array
    {
        $lines = [];
        $cache = [];
        foreach (array_values($items) as $index => $item) {
            $specificationUuid = $item['specificationUuid'] ?? $item['specSnapshot']['uuid'] ?? '';
            $specificationUuid = is_string($specificationUuid) ? strtolower($specificationUuid) : '';
            $productUuid = $item['productSnapshot']['uuid'] ?? '';
            $productUuid = is_string($productUuid) ? strtolower($productUuid) : '';
            $specificationId = $item['specificationId'] ?? $item['specSnapshot']['id'] ?? null;

            $cacheKey = $specificationUuid !== '' ? 'u:'.$specificationUuid : (is_numeric($specificationId) ? 'i:'.(int) $specificationId : null);
            if ($cacheKey !== null && !isset($cache[$cacheKey])) {
                $cache[$cacheKey] = $this->categoryUuids($specificationUuid, is_numeric($specificationId) ? (int) $specificationId : null, $productUuid);
            }
            $categories = $cacheKey !== null ? ($cache[$cacheKey] ?? []) : [];

            $quantity = (int) ($item['quantity'] ?? 0);
            $unitPrice = (int) ($item['unitPrice'] ?? 0);
            $price = (int) ($item['price'] ?? 0);
            if ($quantity < 1) {
                continue;
            }
            $lines[] = new CouponCalculationLine(
                (int) $index,
                $specificationUuid,
                $productUuid,
                $categories,
                $quantity,
                $unitPrice,
                max(0, $price),
            );
        }
        return $lines;
    }

    /**
     * @return list<string>
     */
    private function categoryUuids(string $specificationUuid, ?int $specificationId, string $productUuid): array
    {
        if ($specificationUuid !== '' && UUID::is_valid($specificationUuid)) {
            $specification = $this->em->getRepository(Specification::class)->findOneBy(['uuid' => $specificationUuid]);
        } elseif ($specificationId !== null) {
            $specification = $this->em->getRepository(Specification::class)->find($specificationId);
        } else {
            $specification = null;
        }
        $product = $specification?->getProduct();
        $category = $product?->getCategory();
        $uuids = [];
        $seen = [];
        while ($category !== null) {
            $uuid = strtolower($category->getUuid());
            if (isset($seen[$uuid])) {
                break;
            }
            $seen[$uuid] = true;
            $uuids[] = $uuid;
            $category = $category->getParent();
        }
        sort($uuids, SORT_STRING);
        return $uuids;
    }
}
