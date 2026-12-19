<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use App\Store\Entity\Store;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Exception\LotteryException;

final class LotteryScopeService
{
    public function __construct(private readonly EntityManagerInterface $em) {}

    /**
     * @param list<string> $storeUuids
     * @return array{mode: string, storeUuids: list<string>}
     */
    public function validate(?Store $campaignStore, string $mode, array $storeUuids): array
    {
        if (!in_array($mode, LotteryCampaign::REDEMPTION_SCOPES, true)) {
            throw new LotteryException('invalid_fields', 400, 'Unsupported redemption scope.');
        }
        if ($mode === LotteryCampaign::SCOPE_ISSUER_STORE) {
            if (!$campaignStore instanceof Store) {
                throw new LotteryException('invalid_fields', 400, 'issuer_store redemption scope requires a store campaign.');
            }
            return ['mode' => $mode, 'storeUuids' => []];
        }
        if ($mode === LotteryCampaign::SCOPE_ANY_STORE) {
            return ['mode' => $mode, 'storeUuids' => []];
        }
        if ($storeUuids === []) {
            throw new LotteryException('invalid_fields', 400, 'selected_stores redemption scope requires at least one store.');
        }
        $found = $this->em->getRepository(Store::class)->findBy(['uuid' => $storeUuids]);
        $foundUuids = [];
        foreach ($found as $store) {
            $foundUuids[$store->getUuid()] = true;
        }
        foreach ($storeUuids as $uuid) {
            if (!isset($foundUuids[$uuid])) {
                throw new LotteryException('invalid_fields', 400, 'Selected redemption store not found.');
            }
        }
        return ['mode' => $mode, 'storeUuids' => array_values($storeUuids)];
    }

    /** @param list<string> $selectedStoreUuids */
    public function canRedeemAt(LotteryCampaign $campaign, string $scope, array $selectedStoreUuids, ?string $issuerStoreUuid, Store $store): bool
    {
        if (!$store->isActive()) {
            return false;
        }
        return match ($scope) {
            LotteryCampaign::SCOPE_ISSUER_STORE => $issuerStoreUuid !== null && $issuerStoreUuid === $store->getUuid(),
            LotteryCampaign::SCOPE_SELECTED_STORES => in_array($store->getUuid(), $selectedStoreUuids, true),
            LotteryCampaign::SCOPE_ANY_STORE => true,
            default => false,
        };
    }
}
