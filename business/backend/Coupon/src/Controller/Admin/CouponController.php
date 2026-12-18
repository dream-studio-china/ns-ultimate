<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Controller\Admin;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Core\View\ApiView;
use App\Core\View\CreateApiViewMixin;
use App\Core\View\DeleteApiViewMixin;
use App\Core\View\DetailApiViewMixin;
use App\Core\View\ListApiViewMixin;
use App\Core\View\UpdateApiViewMixin;
use App\Identity\Entity\User;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use NsUltimate\Business\Coupon\Entity\UserCoupon;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Service\CouponIssuer;
use NsUltimate\Business\Coupon\Service\CouponPresenter;
use NsUltimate\Business\Coupon\Service\CouponService;
use NsUltimate\Business\Coupon\Type\CouponTypeRegistry;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/coupons', name: 'manage-coupons-')]
#[IsGranted('ROLE_ADMIN')]
final class CouponController extends RestController
{
    use ApiView, ListApiViewMixin, DetailApiViewMixin, CreateApiViewMixin, UpdateApiViewMixin, DeleteApiViewMixin;

    /** @var list<string> */
    protected array $requiredCreateProperties = ['name', 'type', 'config'];

    /** @var list<string> */
    protected array $acceptedCreateProperties = ['name', 'description', 'type', 'config', 'storeCode', 'enabled', 'validDays', 'validUntil'];

    /** @var list<string> */
    protected array $acceptedUpdateProperties = ['name', 'description', 'type', 'config', 'storeCode', 'enabled', 'validDays', 'validUntil'];

    public function __construct(
        protected readonly CouponService $service,
        private readonly CouponIssuer $issuer,
        private readonly CouponPresenter $presenter,
        private readonly CouponTypeRegistry $types,
        private readonly EntityManagerInterface $em,
    ) {
    }

    protected function listResponses(mixed $entities): mixed
    {
        if ($entities instanceof QueryBuilder) {
            $entities = $entities->getQuery()->getResult();
        }
        $rows = [];
        foreach ($entities as $entity) {
            if ($entity instanceof Coupon) {
                $rows[] = $this->presenter->coupon($entity);
            }
        }
        return $rows;
    }

    protected function detailResponse(?object $entity): mixed
    {
        return $entity instanceof Coupon ? $this->presenter->coupon($entity) : null;
    }

    protected function afterCreated(object|false $entity): mixed
    {
        return $entity instanceof Coupon ? $this->presenter->coupon($entity) : $entity;
    }

    protected function afterUpdated(object|false $entity): mixed
    {
        return $entity instanceof Coupon ? $this->presenter->coupon($entity) : $entity;
    }

    protected function processDeletion(object $entity): ?Response
    {
        if ($entity instanceof Coupon && $this->em->getRepository(UserCoupon::class)->count(['coupon' => $entity]) > 0) {
            return $this->warning('coupon_has_issued_instances', 409, '', 409);
        }
        if ($entity instanceof Coupon && $this->em->getRepository(CouponActivity::class)->count(['coupon' => $entity]) > 0) {
            return $this->warning('coupon_has_activities', 409, '', 409);
        }
        return null;
    }

    #[Route('/types', name: 'types', methods: ['GET'])]
    public function typesAction(): Response
    {
        return $this->success($this->types->catalog());
    }

    #[Route('/{id}/issue', name: 'issue', requirements: ['id' => '\\d+|[0-9a-fA-F-]{36}'], methods: ['POST'])]
    public function issueAction(int|string $id, Request $request): Response
    {
        $coupon = $this->service->get($this->mixIdToCommonFilter($id), false);
        if (!$coupon instanceof Coupon) {
            return $this->warning('Coupon not found.', 404, '', 404);
        }
        try {
            $content = json_decode($request->getContent(), true, 32, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return $this->warning('Invalid JSON request.', 400, '', 400);
        }
        if (!is_array($content) || $content === [] || array_is_list($content) || array_diff(array_keys($content), ['userUuids', 'userUuid']) !== []) {
            return $this->warning('userUuids is required.', 400, '', 400);
        }
        $raw = $content['userUuids'] ?? (array_key_exists('userUuid', $content) ? [$content['userUuid']] : null);
        if (!is_array($raw) || !array_is_list($raw) || $raw === [] || count($raw) > 100) {
            return $this->warning('userUuids must contain 1-100 user UUIDs.', 400, '', 400);
        }
        $uuids = [];
        foreach ($raw as $value) {
            if (!is_string($value) || !UUID::is_valid(strtolower($value))) {
                return $this->warning('userUuids must contain valid UUIDs.', 400, '', 400);
            }
            $uuids[strtolower($value)] = true;
        }
        $users = $this->em->getRepository(User::class)->findBy(['uuid' => array_keys($uuids)]);
        $byUuid = [];
        foreach ($users as $user) {
            $byUuid[$user->getUuid()] = $user;
        }
        foreach (array_keys($uuids) as $uuid) {
            if (!isset($byUuid[$uuid])) {
                return $this->warning('User not found: '.$uuid, 404, '', 404);
            }
        }
        try {
            $issued = $this->service->wrapInTransaction(function () use ($coupon, $uuids, $byUuid): array {
                $result = [];
                foreach (array_keys($uuids) as $uuid) {
                    $result[] = $this->issuer->issue($coupon, $byUuid[$uuid], ['source' => 'admin'], null, true);
                }
                $this->em->flush();
                return $result;
            });
        } catch (CouponException|\InvalidArgumentException $error) {
            return $this->warning($error->getMessage(), 400, '', 400);
        }
        return $this->success(array_map(fn(UserCoupon $uc): array => $this->presenter->userCoupon($uc), $issued), 'Coupons issued', 201);
    }
}
