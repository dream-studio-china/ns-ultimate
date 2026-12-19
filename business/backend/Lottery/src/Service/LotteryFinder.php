<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use App\Core\Utils\UUID;
use App\Store\Entity\Store;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Entity\LotteryPrize;
use NsUltimate\Business\Lottery\Exception\LotteryException;

final class LotteryFinder
{
    public function __construct(private readonly EntityManagerInterface $em) {}

    public function campaign(int|string $id, string $reason = 'lottery_campaign_not_found'): LotteryCampaign
    {
        $repository = $this->em->getRepository(LotteryCampaign::class);
        $campaign = null;
        if (is_int($id) || ctype_digit($id)) {
            $campaign = $repository->find((int) $id);
        } elseif (UUID::is_valid(strtolower($id))) {
            $campaign = $repository->findOneBy(['uuid' => strtolower($id)]);
        }
        if (!$campaign instanceof LotteryCampaign) {
            throw new LotteryException($reason, 404);
        }
        return $campaign;
    }

    public function prize(int|string $id, string $reason = 'lottery_prize_not_found'): LotteryPrize
    {
        $repository = $this->em->getRepository(LotteryPrize::class);
        $prize = null;
        if (is_int($id) || ctype_digit($id)) {
            $prize = $repository->find((int) $id);
        } elseif (UUID::is_valid(strtolower($id))) {
            $prize = $repository->findOneBy(['uuid' => strtolower($id)]);
        }
        if (!$prize instanceof LotteryPrize) {
            throw new LotteryException($reason, 404);
        }
        return $prize;
    }

    public function campaignPrize(LotteryCampaign $campaign, int|string $id): LotteryCampaignPrize
    {
        $repository = $this->em->getRepository(LotteryCampaignPrize::class);
        $entry = null;
        if (is_int($id) || ctype_digit($id)) {
            $entry = $repository->find((int) $id);
        } elseif (UUID::is_valid(strtolower($id))) {
            $entry = $repository->findOneBy(['uuid' => strtolower($id)]);
        }
        if (!$entry instanceof LotteryCampaignPrize || $entry->getCampaign()->getId() !== $campaign->getId()) {
            throw new LotteryException('lottery_campaign_prize_not_found', 404);
        }
        return $entry;
    }

    public function storeByUuid(string $uuid): ?Store
    {
        $uuid = strtolower(trim($uuid));
        if (!UUID::is_valid($uuid)) {
            return null;
        }
        $store = $this->em->getRepository(Store::class)->findOneBy(['uuid' => $uuid]);
        return $store instanceof Store ? $store : null;
    }

    public function storeByUuidOrFail(string $uuid, string $reason = 'lottery_store_unavailable', int $status = 400): Store
    {
        $store = $this->storeByUuid($uuid);
        if (!$store instanceof Store) {
            throw new LotteryException($reason, $status);
        }
        return $store;
    }
}
