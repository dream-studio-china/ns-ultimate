<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Controller\Manage;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Core\View\ApiView;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use App\Identity\Entity\User;
use App\Store\Entity\Store;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Lottery\Entity\LotteryRedemption;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Service\LotteryFinder;
use NsUltimate\Business\Lottery\Service\LotteryPresenter;
use NsUltimate\Business\Lottery\Service\LotteryRedemptionRecordService;
use NsUltimate\Business\Lottery\Service\LotteryRedemptionService;
use NsUltimate\Business\Lottery\Service\LotteryValidator;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/lottery-redemptions', name: 'manage-lottery-redemptions-')]
#[IsGranted('ROLE_ADMIN')]
final class LotteryRedemptionController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin;

    public function __construct(
        protected readonly LotteryRedemptionRecordService $service,
        private readonly LotteryPresenter $presenter,
        private readonly LotteryFinder $finder,
        private readonly LotteryRedemptionService $redemptions,
        private readonly LoggerInterface $logger,
    ) {
    }

    protected function listProcessor(mixed $entities): mixed
    {
        if (!$entities instanceof QueryBuilder) {
            return $entities;
        }
        $request = $this->getRequestStack()->getCurrentRequest();
        if ($request === null) {
            return [];
        }
        $campaign = $request->query->get('campaign');
        $storeUuid = $request->query->get('storeUuid');
        if ($campaign !== null && $campaign !== '') {
            try {
                $campaignEntity = $this->finder->campaign((string) $campaign);
            } catch (LotteryException) {
                return [];
            }
            $entities->join('entity.award', 'redemptionAward')
                ->andWhere('redemptionAward.campaign = :campaign')
                ->setParameter('campaign', $campaignEntity);
        }
        if ($storeUuid !== null && $storeUuid !== '') {
            if (!is_string($storeUuid) || !UUID::is_valid(strtolower($storeUuid))) {
                return [];
            }
            $entities->join('entity.store', 'redemptionStore')
                ->andWhere('redemptionStore.uuid = :storeUuid')
                ->setParameter('storeUuid', strtolower($storeUuid));
        }
        return $entities->orderBy('entity.id', 'DESC')->getQuery()->getResult();
    }

    protected function listResponses(mixed $entities): mixed
    {
        $rows = [];
        foreach (is_iterable($entities) ? $entities : [] as $redemption) {
            if ($redemption instanceof LotteryRedemption) {
                $rows[] = $this->presenter->redemptionAdmin($redemption);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof LotteryRedemption ? $this->presenter->redemptionAdmin($entity) : null;
    }

    #[Route('/lookup', name: 'lookup', methods: ['POST'])]
    public function lookupAction(Request $request): Response
    {
        return $this->respond(function () use ($request): array {
            $body = $this->body($request);
            LotteryValidator::allowKeys($body, ['storeUuid', 'code']);
            if (!array_key_exists('storeUuid', $body)) {
                throw new LotteryException('invalid_fields', 400, 'storeUuid is required.');
            }
            if (!array_key_exists('code', $body)) {
                throw new LotteryException('invalid_fields', 400, 'code is required.');
            }
            $store = $this->resolveStore($body['storeUuid']);
            return $this->redemptions->lookup($store, $body['code']);
        });
    }

    #[Route('/confirm', name: 'confirm', methods: ['POST'])]
    public function confirmAction(Request $request): Response
    {
        return $this->respond(function () use ($request): array {
            $actor = $this->getUser();
            if (!$actor instanceof User || $actor->getId() === null) {
                throw new AccessDeniedException();
            }
            $body = $this->body($request);
            LotteryValidator::allowKeys($body, ['storeUuid', 'code', 'commandUuid', 'note']);
            if (!array_key_exists('storeUuid', $body)) {
                throw new LotteryException('invalid_fields', 400, 'storeUuid is required.');
            }
            if (!array_key_exists('code', $body)) {
                throw new LotteryException('invalid_fields', 400, 'code is required.');
            }
            $store = $this->resolveStore($body['storeUuid']);
            unset($body['storeUuid']);
            return $this->redemptions->confirm($store, $actor, $body);
        });
    }

    private function resolveStore(mixed $value): Store
    {
        $storeUuid = LotteryValidator::uuid($value, 'storeUuid');
        $store = $this->finder->storeByUuid($storeUuid);
        if (!$store instanceof Store) {
            throw new LotteryException('lottery_store_unavailable', 400);
        }
        return $store;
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
            $this->logger->error('Management lottery redemption request failed.', ['exception' => $error]);
            $response = $this->warning('lottery_operation_failed', 500, '', 500);
        }
        $response->setPrivate();
        $response->headers->addCacheControlDirective('no-store');
        $response->headers->set('Vary', 'Authorization');
        return $response;
    }

    /** @return array<string, mixed> */
    private function body(Request $request, int $maxBytes = 16384): array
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
}
