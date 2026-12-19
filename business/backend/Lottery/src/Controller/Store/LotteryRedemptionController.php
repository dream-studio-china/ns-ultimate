<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Controller\Store;

use App\Identity\Entity\User;
use App\Store\Entity\Store;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Service\LotteryRedemptionService;
use NsUltimate\Business\Lottery\Service\LotteryValidator;
use App\Core\Controller\RestController;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/store/{scopeId}/lottery', name: 'store-lottery-', requirements: ['scopeId' => '[0-9a-fA-F-]{36}'])]
#[IsGranted('ROLE_USER')]
final class LotteryRedemptionController extends RestController
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly LotteryRedemptionService $service,
        private readonly LoggerInterface $logger,
    ) {
    }

    #[Route('/redemptions/lookup', name: 'redemptions-lookup', methods: ['POST'])]
    public function lookup(string $scopeId, Request $request): Response
    {
        return $this->respond(function () use ($scopeId, $request): array {
            $store = $this->store($scopeId, 'store:lottery:read');
            $body = $this->body($request, 16384);
            LotteryValidator::allowKeys($body, ['code']);
            if (!array_key_exists('code', $body)) {
                throw new LotteryException('invalid_fields', 400, 'code is required.');
            }
            return $this->service->lookup($store, $body['code']);
        });
    }

    #[Route('/redemptions/confirm', name: 'redemptions-confirm', methods: ['POST'])]
    public function confirm(string $scopeId, Request $request): Response
    {
        return $this->respond(function () use ($scopeId, $request): array {
            $store = $this->store($scopeId, 'store:lottery:redeem');
            $actor = $this->getUser();
            if (!$actor instanceof User || $actor->getId() === null) {
                throw new AccessDeniedException();
            }
            return $this->service->confirm($store, $actor, $this->body($request, 16384));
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
            $this->logger->error('Store lottery redemption request failed.', ['exception' => $error]);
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

    private function store(string $scopeId, string $permission): Store
    {
        $store = $this->em->getRepository(Store::class)->findOneBy(['uuid' => strtolower($scopeId)]);
        if (!$store instanceof Store) {
            throw new AccessDeniedException();
        }
        $this->denyAccessUnlessGranted($permission, $store);
        return $store;
    }
}
