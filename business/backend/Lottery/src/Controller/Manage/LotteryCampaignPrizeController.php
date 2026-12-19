<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Controller\Manage;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Core\View\ApiView;
use App\Core\View\CreateApiViewMixin;
use App\Core\View\DeleteApiViewMixin;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use App\Core\View\UpdateApiViewMixin;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Service\LotteryCampaignPrizeService;
use NsUltimate\Business\Lottery\Service\LotteryFinder;
use NsUltimate\Business\Lottery\Service\LotteryPresenter;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/lottery-campaign-prizes', name: 'manage-lottery-campaign-prizes-')]
#[IsGranted('ROLE_ADMIN')]
final class LotteryCampaignPrizeController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin, CreateApiViewMixin, UpdateApiViewMixin, DeleteApiViewMixin;

    public function __construct(
        protected readonly LotteryCampaignPrizeService $service,
        private readonly LotteryPresenter $presenter,
        private readonly LotteryFinder $finder,
    ) {
    }

    /** @param array<string, mixed> $content
     * @return array<string, mixed> */
    protected function processCreateContent(array $content, object $entity): array
    {
        if (!$entity instanceof LotteryCampaignPrize) {
            return $content;
        }
        if (!array_key_exists('campaignId', $content)) {
            throw new LotteryException('invalid_fields', 400, 'campaignId is required.');
        }
        $campaign = $this->resolveCampaign($content['campaignId']);
        unset($content['campaignId']);
        $entity->setCampaign($campaign);
        return $content;
    }

    /** @param array<string, mixed> $content
     * @return array<string, mixed> */
    protected function processUpdateContent(array $content, ?object $entity = null): array
    {
        if (!array_key_exists('campaignId', $content)) {
            return $content;
        }
        $campaignId = $content['campaignId'];
        unset($content['campaignId']);
        if ($entity instanceof LotteryCampaignPrize) {
            $campaign = $this->resolveCampaign($campaignId);
            if ($campaign->getId() !== $entity->getCampaign()->getId()) {
                throw new NotFoundHttpException('lottery_campaign_prize_not_found');
            }
        }
        return $content;
    }

    protected function listProcessor(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities->orderBy('entity.id', 'DESC');
        }
        return $entities;
    }

    protected function listResponses(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities = $entities->getQuery()->getResult();
        }
        $rows = [];
        foreach ($entities as $entry) {
            if ($entry instanceof LotteryCampaignPrize) {
                $rows[] = $this->presenter->campaignPrize($entry);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof LotteryCampaignPrize ? $this->presenter->campaignPrize($entity) : null;
    }

    protected function afterCreated(object|false $entity): mixed
    {
        return $entity instanceof LotteryCampaignPrize ? $this->presenter->campaignPrize($entity) : $entity;
    }

    protected function afterUpdated(object|false $entity): mixed
    {
        return $entity instanceof LotteryCampaignPrize ? $this->presenter->campaignPrize($entity) : $entity;
    }

    protected function processDeletion(object $entity): ?Response
    {
        if ($entity instanceof LotteryCampaignPrize && ($warning = $this->service->deletionWarning($entity)) !== null) {
            return $this->warning($warning, 409, '', 409);
        }
        return null;
    }

    private function resolveCampaign(mixed $value): LotteryCampaign
    {
        try {
            if (is_int($value) || (is_string($value) && ctype_digit($value))) {
                return $this->finder->campaign((int) $value);
            }
            if (is_string($value) && UUID::is_valid(strtolower($value))) {
                return $this->finder->campaign(strtolower($value));
            }
        } catch (LotteryException $error) {
            if ($error->status === 404) {
                throw new NotFoundHttpException($error->reason);
            }
            throw $error;
        }
        throw new LotteryException('invalid_fields', 400, 'campaignId must be a campaign ID or UUID.');
    }
}
