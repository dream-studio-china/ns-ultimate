<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Controller\App;

use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use App\Store\Entity\Store;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Lottery\Entity\LotteryAward;
use NsUltimate\Business\Lottery\Entity\LotteryCampaign;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Service\LotteryDrawService;
use NsUltimate\Business\Lottery\Service\LotteryFinder;
use NsUltimate\Business\Lottery\Service\LotteryPresenter;
use NsUltimate\Business\Lottery\Service\LotteryValidator;
use App\Core\Controller\RestController;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[IsGranted('ROLE_USER')]
final class LotteryController extends RestController
{
    public function __construct(
        private readonly LoggerInterface $logger,
        private readonly EntityManagerInterface $em,
        private readonly LotteryFinder $finder,
        private readonly LotteryDrawService $draws,
        private readonly LotteryPresenter $presenter,
    ) {
    }

    #[Route('/app/lottery-campaigns', name: 'app-lottery-campaigns', methods: ['GET'])]
    public function campaigns(Request $request): Response
    {
        return $this->respond(function () use ($request): array {
            $user = $this->user();
            $store = $this->storeContext($request->query->get('storeUuid'));
            $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
            $builder = $this->em->createQueryBuilder()->select('campaign')
                ->from(LotteryCampaign::class, 'campaign')
                ->where('campaign.enabled = true');
            if ($store instanceof Store) {
                $builder->andWhere('campaign.store IS NULL OR campaign.store = :store')->setParameter('store', $store);
            } else {
                $builder->andWhere('campaign.store IS NULL');
            }
            $campaigns = $builder->orderBy('campaign.id', 'DESC')->getQuery()->getResult();
            $entryRepository = $this->em->getRepository(LotteryCampaignPrize::class);
            $rows = [];
            foreach ($campaigns as $campaign) {
                if (!$campaign instanceof LotteryCampaign) {
                    continue;
                }
                $state = $this->draws->campaignState($user, $campaign, $store?->getUuid(), $now);
                $entries = $entryRepository->findBy(['campaign' => $campaign], ['sortOrder' => 'ASC', 'id' => 'ASC']);
                $publicEntries = [];
                foreach ($entries as $entry) {
                    if ($entry->isEnabled() && $entry->getPrize()->isEnabled()) {
                        $publicEntries[] = $this->presenter->campaignPrizePublic($entry);
                    }
                }
                $rows[] = $this->presenter->campaignPublic($campaign) + [
                    'state' => $state,
                    'prizes' => $publicEntries,
                ];
            }
            return $rows;
        });
    }

    #[Route('/app/lottery-campaigns/{campaignUuid}', name: 'app-lottery-campaign-detail', requirements: ['campaignUuid' => '[0-9a-fA-F-]{36}'], methods: ['GET'])]
    public function campaignDetail(string $campaignUuid, Request $request): Response
    {
        return $this->respond(function () use ($campaignUuid, $request): array {
            $user = $this->user();
            $campaign = $this->finder->campaign($campaignUuid);
            if (!$campaign->isEnabled()) {
                throw new LotteryException('lottery_campaign_not_found', 404);
            }
            $store = $this->storeContext($request->query->get('storeUuid'));
            $state = $this->draws->campaignState($user, $campaign, $store?->getUuid());
            $entries = $this->em->getRepository(LotteryCampaignPrize::class)->findBy(
                ['campaign' => $campaign],
                ['sortOrder' => 'ASC', 'id' => 'ASC'],
            );
            $publicEntries = [];
            foreach ($entries as $entry) {
                if ($entry->isEnabled() && $entry->getPrize()->isEnabled()) {
                    $publicEntries[] = $this->presenter->campaignPrizePublic($entry);
                }
            }
            return $this->presenter->campaignPublic($campaign) + [
                'state' => $state,
                'prizes' => $publicEntries,
            ];
        });
    }

    #[Route('/app/lottery-campaigns/{campaignUuid}/draw', name: 'app-lottery-draw', requirements: ['campaignUuid' => '[0-9a-fA-F-]{36}'], methods: ['POST'])]
    public function draw(string $campaignUuid, Request $request): Response
    {
        return $this->respond(function () use ($campaignUuid, $request): array {
            return $this->draws->draw($this->user(), $campaignUuid, $this->body($request));
        });
    }

    #[Route('/app/lottery-awards', name: 'app-lottery-awards', methods: ['GET'])]
    public function awards(): Response
    {
        return $this->respond(function (): array {
            $user = $this->user();
            $awards = $this->em->getRepository(LotteryAward::class)->findBy(
                ['user' => $user],
                ['id' => 'DESC'],
                200,
            );
            $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
            return array_map(fn(LotteryAward $award): array => $this->presenter->awardCustomer($award, $now), $awards);
        });
    }

    #[Route('/app/lottery-awards/{awardUuid}', name: 'app-lottery-award-detail', requirements: ['awardUuid' => '[0-9a-fA-F-]{36}'], methods: ['GET'])]
    public function awardDetail(string $awardUuid): Response
    {
        return $this->respond(function () use ($awardUuid): array {
            $user = $this->user();
            $award = UUID::is_valid(strtolower($awardUuid))
                ? $this->em->getRepository(LotteryAward::class)->findOneBy(['uuid' => strtolower($awardUuid)])
                : null;
            if (!$award instanceof LotteryAward || $award->getUser()->getId() !== $user->getId()) {
                throw new LotteryException('lottery_award_not_found', 404);
            }
            return $this->presenter->awardCustomer($award);
        });
    }

    private function respond(callable $action): Response
    {
        try {
            $response = $this->success($action());
        } catch (LotteryException $error) {
            $response = $this->warning($error->reason, $error->status, '', $error->status);
        } catch (HttpException $error) {
            $response = $this->warning($error->getMessage(), $error->getStatusCode(), '', $error->getStatusCode());
        } catch (AccessDeniedException $error) {
            throw $error;
        } catch (\Throwable $error) {
            $this->logger->error('Lottery request failed.', ['exception' => $error]);
            $response = $this->warning('lottery_operation_failed', 500, '', 500);
        }
        $response->setPrivate();
        $response->headers->addCacheControlDirective('no-store');
        $response->headers->set('Vary', 'Authorization');
        return $response;
    }

    /** @return array<string, mixed> */
    private function body(Request $request, int $maxBytes = 262144): array
    {
        if (strlen($request->getContent()) > $maxBytes) {
            throw new HttpException(413, 'request_too_large');
        }
        $raw = trim($request->getContent());
        if ($raw === '') {
            return [];
        }
        try {
            $data = json_decode($raw, true, 64, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new LotteryException('invalid_json', 400);
        }
        if (!is_array($data) || (array_is_list($data) && $data !== [])) {
            throw new LotteryException('invalid_json', 400);
        }
        return $data;
    }

    private function user(): User
    {
        $user = $this->getUser();
        if (!$user instanceof User || $user->getId() === null) {
            throw new LotteryException('access_denied', 403);
        }
        return $user;
    }

    private function storeContext(mixed $raw): ?Store
    {
        $uuid = LotteryValidator::nullableUuid($raw, 'storeUuid');
        if ($uuid === null) {
            return null;
        }
        $store = $this->finder->storeByUuid($uuid);
        if (!$store instanceof Store || !$store->isActive()) {
            throw new LotteryException('lottery_store_unavailable', 400);
        }
        return $store;
    }
}
