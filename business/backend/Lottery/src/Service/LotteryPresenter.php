<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Lottery\Entity\LotteryAward;
use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Entity\LotteryDraw;
use NsUltimate\Business\Lottery\Entity\LotteryPrize;
use NsUltimate\Business\Lottery\Entity\LotteryPrizeItem;
use NsUltimate\Business\Lottery\Entity\LotteryRedemption;
use NsUltimate\Business\Lottery\Entity\LotteryRewardGrant;
use NsUltimate\Business\Lottery\Type\LotteryRewardRegistry;

final class LotteryPresenter
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly LotteryRewardRegistry $rewards,
    ) {}

    public function date(?\DateTimeInterface $date): ?string
    {
        return $date?->format(\DATE_ATOM);
    }

    /** @return array<string, mixed> */
    public function campaign(LotteryCampaign $campaign): array
    {
        $store = $campaign->getStore();
        return [
            'id' => $campaign->getId(),
            'uuid' => $campaign->getUuid(),
            'name' => $campaign->getName(),
            'description' => $campaign->getDescription(),
            'storeUuid' => $store?->getUuid(),
            'storeName' => $store?->getName(),
            'storeCode' => $store?->getCode(),
            'timezone' => $campaign->getTimezone(),
            'startAt' => $this->date($campaign->getStartAt()),
            'endAt' => $this->date($campaign->getEndAt()),
            'enabled' => $campaign->isEnabled(),
            'probabilityMode' => $campaign->getProbabilityMode(),
            'noPrizeWeight' => $campaign->getNoPrizeWeight(),
            'perUserTotalLimit' => $campaign->getPerUserTotalLimit(),
            'perUserDailyLimit' => $campaign->getPerUserDailyLimit(),
            'defaultRedemptionMode' => $campaign->getDefaultRedemptionMode(),
            'defaultRedemptionStoreUuids' => $campaign->getDefaultRedemptionStoreUuids(),
            'defaultRedemptionStores' => $this->storeOptions($campaign->getDefaultRedemptionStoreUuids()),
            'createdAt' => $this->date($campaign->getCreatedAt()),
            'updatedAt' => $this->date($campaign->getUpdatedAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function campaignPublic(LotteryCampaign $campaign): array
    {
        $store = $campaign->getStore();
        return [
            'uuid' => $campaign->getUuid(),
            'name' => $campaign->getName(),
            'description' => $campaign->getDescription(),
            'store' => $store instanceof \App\Store\Entity\Store ? [
                'uuid' => $store->getUuid(),
                'name' => $store->getName(),
                'code' => $store->getCode(),
            ] : null,
            'timezone' => $campaign->getTimezone(),
            'startAt' => $this->date($campaign->getStartAt()),
            'endAt' => $this->date($campaign->getEndAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function prize(LotteryPrize $prize): array
    {
        $items = array_map(static fn(LotteryPrizeItem $item): array => [
            'type' => $item->getType(),
            'config' => $item->getConfig(),
        ], array_values($prize->getItems()->toArray()));
        return [
            'id' => $prize->getId(),
            'uuid' => $prize->getUuid(),
            'name' => $prize->getName(),
            'description' => $prize->getDescription(),
            'enabled' => $prize->isEnabled(),
            'items' => $items,
            'rewardItems' => $items,
            'itemDescriptions' => array_map(fn(LotteryPrizeItem $item): array => $this->prizeItemAdmin($item), array_values($prize->getItems()->toArray())),
            'createdAt' => $this->date($prize->getCreatedAt()),
            'updatedAt' => $this->date($prize->getUpdatedAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function prizeItemAdmin(LotteryPrizeItem $item): array
    {
        $description = $this->describeItem($item->getType(), $item->getConfig());
        return [
            'id' => $item->getId(),
            'type' => $item->getType(),
            'config' => $item->getConfig(),
            'label' => $description['label'],
            'quantity' => $description['quantity'],
            'display' => $description['label'].' × '.$description['quantity'],
            'online' => $this->isOnline($item->getType()),
            'sortOrder' => $item->getSortOrder(),
        ];
    }

    /** @return list<array<string, mixed>> */
    public function prizeItemsPublic(LotteryPrize $prize): array
    {
        $items = [];
        foreach ($prize->getItems() as $item) {
            $description = $this->describeItem($item->getType(), $item->getConfig());
            $items[] = [
                'type' => $item->getType(),
                'label' => $description['label'],
                'quantity' => $description['quantity'],
                'display' => $description['label'].' × '.$description['quantity'],
            ];
        }
        return $items;
    }

    /** @return array<string, mixed> */
    public function campaignPrize(LotteryCampaignPrize $entry): array
    {
        $prize = $entry->getPrize();
        return [
            'id' => $entry->getId(),
            'uuid' => $entry->getUuid(),
            'campaignId' => $entry->getCampaign()->getId(),
            'campaignUuid' => $entry->getCampaign()->getUuid(),
            'campaignName' => $entry->getCampaign()->getName(),
            'prizeId' => $prize->getId(),
            'prizeUuid' => $prize->getUuid(),
            'prizeName' => $prize->getName(),
            'prizeDescription' => $prize->getDescription(),
            'prizeEnabled' => $prize->isEnabled(),
            'items' => $this->prizeItemsPublic($prize),
            'displayName' => $entry->getDisplayName(),
            'enabled' => $entry->isEnabled(),
            'sortOrder' => $entry->getSortOrder(),
            'weight' => $entry->getWeight(),
            'totalLimit' => $entry->getTotalLimit(),
            'dailyLimit' => $entry->getDailyLimit(),
            'perUserTotalLimit' => $entry->getPerUserTotalLimit(),
            'perUserDailyLimit' => $entry->getPerUserDailyLimit(),
            'awardedCount' => $entry->getAwardedCount(),
            'remaining' => $entry->getTotalLimit() === null ? null : max(0, $entry->getTotalLimit() - $entry->getAwardedCount()),
            'availableFrom' => $this->date($entry->getAvailableFrom()),
            'availableUntil' => $this->date($entry->getAvailableUntil()),
            'redemptionScope' => $entry->getRedemptionScope(),
            'selectedStoreUuids' => $entry->getSelectedStoreUuids(),
            'selectedStores' => $this->storeOptions($entry->getSelectedStoreUuids()),
            'redeemValidDays' => $entry->getRedeemValidDays(),
            'redeemValidUntil' => $this->date($entry->getRedeemValidUntil()),
            'createdAt' => $this->date($entry->getCreatedAt()),
            'updatedAt' => $this->date($entry->getUpdatedAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function campaignPrizePublic(LotteryCampaignPrize $entry): array
    {
        $prize = $entry->getPrize();
        return [
            'uuid' => $entry->getUuid(),
            'name' => $entry->getDisplayName(),
            'description' => $prize->getDescription(),
            'items' => $this->prizeItemsPublic($prize),
        ];
    }

    /** @return array<string, mixed> */
    public function drawAdmin(LotteryDraw $draw): array
    {
        $entry = $draw->getCampaignPrize();
        return [
            'id' => $draw->getId(),
            'uuid' => $draw->getUuid(),
            'campaignUuid' => $draw->getCampaign()->getUuid(),
            'campaignName' => $draw->getCampaign()->getName(),
            'userUuid' => $draw->getUser()->getUuid(),
            'username' => $draw->getUser()->getUsername(),
            'campaignPrizeUuid' => $entry?->getUuid(),
            'prizeName' => $entry?->getDisplayName(),
            'storeUuid' => $draw->getStoreUuid(),
            'commandUuid' => $draw->getCommandUuid(),
            'result' => $draw->getResult(),
            'probabilityMode' => $draw->getProbabilityMode(),
            'roll' => $draw->getRoll(),
            'totalWeight' => $draw->getTotalWeight(),
            'selectedWeight' => $draw->getSelectedWeight(),
            'businessDate' => $draw->getBusinessDate(),
            'drawnAt' => $this->date($draw->getDrawnAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function awardAdmin(LotteryAward $award, ?LotteryRedemption $redemption = null): array
    {
        $result = [
            'id' => $award->getId(),
            'uuid' => $award->getUuid(),
            'campaignUuid' => $award->getCampaign()->getUuid(),
            'campaignName' => $award->getCampaign()->getName(),
            'drawUuid' => $award->getDraw()->getUuid(),
            'campaignPrizeUuid' => $award->getCampaignPrize()->getUuid(),
            'userUuid' => $award->getUser()->getUuid(),
            'username' => $award->getUser()->getUsername(),
            'prizeName' => $award->getPrizeName(),
            'prizeDescription' => $award->getPrizeDescription(),
            'snapshot' => $award->getSnapshot(),
            'redemptionScope' => $award->getRedemptionScope(),
            'selectedStoreUuids' => $award->getSelectedStoreUuids(),
            'selectedStores' => $this->storeOptions($award->getSelectedStoreUuids()),
            'issuerStoreUuid' => $award->getIssuerStoreUuid(),
            'hasPhysical' => $award->hasPhysicalItems(),
            'redemptionCode' => $award->getRedemptionCode(),
            'expiresAt' => $this->date($award->getExpiresAt()),
            'businessDate' => $award->getBusinessDate(),
            'status' => $this->awardStatus($award),
            'createdAt' => $this->date($award->getCreatedAt()),
            'redeemedAt' => $this->date($award->getRedeemedAt()),
            'grants' => array_map(fn(LotteryRewardGrant $grant): array => $this->grantAdmin($grant), array_values($award->getGrants()->toArray())),
            'redemption' => $redemption instanceof LotteryRedemption ? $this->redemptionAdmin($redemption) : null,
        ];
        return $result;
    }

    /** @return array<string, mixed> */
    public function grantAdmin(LotteryRewardGrant $grant): array
    {
        return [
            'id' => $grant->getId(),
            'position' => $grant->getPosition(),
            'type' => $grant->getType(),
            'config' => $grant->getConfig(),
            'description' => $grant->getDescription(),
            'quantity' => $grant->getQuantity(),
            'status' => $grant->getStatus(),
            'reference' => $grant->getReference(),
            'createdAt' => $this->date($grant->getCreatedAt()),
            'grantedAt' => $this->date($grant->getGrantedAt()),
            'redeemedAt' => $this->date($grant->getRedeemedAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function awardCustomer(LotteryAward $award, ?\DateTimeImmutable $now = null): array
    {
        return [
            'uuid' => $award->getUuid(),
            'campaignUuid' => $award->getCampaign()->getUuid(),
            'campaignName' => $award->getCampaign()->getName(),
            'prizeName' => $award->getPrizeName(),
            'prizeDescription' => $award->getPrizeDescription(),
            'status' => $this->awardStatus($award, $now),
            'hasPhysical' => $award->hasPhysicalItems(),
            'redemptionCode' => $award->getRedemptionCode(),
            'expiresAt' => $this->date($award->getExpiresAt()),
            'drawnAt' => $this->date($award->getDraw()->getDrawnAt()),
            'createdAt' => $this->date($award->getCreatedAt()),
            'redeemedAt' => $this->date($award->getRedeemedAt()),
            'grants' => array_map(fn(LotteryRewardGrant $grant): array => $this->grantCustomer($grant), array_values($award->getGrants()->toArray())),
        ];
    }

    /** @return array<string, mixed> */
    public function grantCustomer(LotteryRewardGrant $grant): array
    {
        $reference = $grant->getReference();
        $publicReference = null;
        if (is_array($reference) && isset($reference['userCouponUuids']) && is_array($reference['userCouponUuids'])) {
            $publicReference = ['userCouponUuids' => array_values($reference['userCouponUuids'])];
        }
        return [
            'type' => $grant->getType(),
            'description' => $grant->getDescription(),
            'quantity' => $grant->getQuantity(),
            'status' => $grant->getStatus(),
            'reference' => $publicReference,
            'grantedAt' => $this->date($grant->getGrantedAt()),
            'redeemedAt' => $this->date($grant->getRedeemedAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function redemptionAdmin(LotteryRedemption $redemption): array
    {
        $award = $redemption->getAward();
        return [
            'id' => $redemption->getId(),
            'uuid' => $redemption->getUuid(),
            'awardUuid' => $award->getUuid(),
            'campaignUuid' => $award->getCampaign()->getUuid(),
            'campaignName' => $award->getCampaign()->getName(),
            'prizeName' => $award->getPrizeName(),
            'userUuid' => $award->getUser()->getUuid(),
            'username' => $award->getUser()->getUsername(),
            'storeUuid' => $redemption->getStore()->getUuid(),
            'storeName' => $redemption->getStore()->getName(),
            'actorUuid' => $redemption->getActorUuid(),
            'actorUsername' => $redemption->getActorUsername(),
            'commandUuid' => $redemption->getCommandUuid(),
            'note' => $redemption->getNote(),
            'itemSnapshot' => $redemption->getItemSnapshot(),
            'redeemedAt' => $this->date($redemption->getRedeemedAt()),
        ];
    }

    /** @return array<string, mixed> */
    public function redemptionReceipt(LotteryRedemption $redemption): array
    {
        $award = $redemption->getAward();
        return [
            'redemptionUuid' => $redemption->getUuid(),
            'awardUuid' => $award->getUuid(),
            'status' => 'redeemed',
            'storeUuid' => $redemption->getStore()->getUuid(),
            'storeName' => $redemption->getStore()->getName(),
            'operatorUuid' => $redemption->getActorUuid(),
            'operatorUsername' => $redemption->getActorUsername(),
            'commandUuid' => $redemption->getCommandUuid(),
            'note' => $redemption->getNote(),
            'redeemedAt' => $this->date($redemption->getRedeemedAt()),
            'items' => $redemption->getItemSnapshot(),
        ];
    }

    public function awardStatus(LotteryAward $award, ?\DateTimeImmutable $now = null): string
    {
        if (!$award->hasPhysicalItems()) {
            return 'completed';
        }
        if ($award->getRedeemedAt() !== null) {
            return 'redeemed';
        }
        $now ??= new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        if ($award->getExpiresAt() !== null && $now > $award->getExpiresAt()) {
            return 'expired';
        }
        return 'pending_redemption';
    }

    /** @param list<string> $uuids
     * @return list<array{uuid: string, name: string, code: string, status: string}> */
    public function storeOptions(array $uuids): array
    {
        if ($uuids === []) {
            return [];
        }
        $stores = $this->em->getRepository(\App\Store\Entity\Store::class)->findBy(['uuid' => $uuids]);
        $byUuid = [];
        foreach ($stores as $store) {
            $byUuid[$store->getUuid()] = [
                'uuid' => $store->getUuid(),
                'name' => $store->getName(),
                'code' => $store->getCode(),
                'status' => $store->getStatus(),
            ];
        }
        $result = [];
        foreach ($uuids as $uuid) {
            if (isset($byUuid[$uuid])) {
                $result[] = $byUuid[$uuid];
            }
        }
        return $result;
    }

    /** @param array<string, mixed> $config
     * @return array{label: string, quantity: int} */
    private function describeItem(string $type, array $config): array
    {
        try {
            return $this->rewards->describe($type, $config);
        } catch (\Throwable) {
            return ['label' => $type, 'quantity' => is_int($config['quantity'] ?? null) ? $config['quantity'] : 1];
        }
    }

    private function isOnline(string $type): bool
    {
        try {
            return $this->rewards->isOnline($type);
        } catch (\Throwable) {
            return false;
        }
    }
}
