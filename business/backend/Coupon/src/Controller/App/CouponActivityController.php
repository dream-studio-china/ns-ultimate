<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Controller\App;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Core\View\ApiViewMessages;
use App\Identity\Entity\User;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use NsUltimate\Business\Coupon\Exception\CouponException;
use NsUltimate\Business\Coupon\Service\CouponActivityClaimer;
use NsUltimate\Business\Coupon\Service\CouponPresenter;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/app/coupon-activities', name: 'app-coupon-activities-')]
#[IsGranted('ROLE_USER')]
final class CouponActivityController extends RestController
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly CouponPresenter $presenter,
        private readonly CouponActivityClaimer $claimer,
    ) {
    }

    #[Route('', name: 'list', methods: ['GET'])]
    public function listAction(Request $request): Response
    {
        $user = $this->getUser();
        if (!$user instanceof User || $user->getId() === null) {
            return $this->warning(ApiViewMessages::ACCESS_DENIED, 401, '', 401);
        }
        $now = new \DateTimeImmutable();
        /** @var list<CouponActivity> $activities */
        $activities = $this->em->createQueryBuilder()
            ->select('activity')
            ->from(CouponActivity::class, 'activity')
            ->leftJoin('activity.coupon', 'coupon')
            ->addSelect('coupon')
            ->andWhere('activity.enabled = true')
            ->andWhere('activity.endTime IS NULL OR activity.endTime >= :now')
            ->setParameter('now', $now)
            ->orderBy('activity.createdAt', 'DESC')
            ->addOrderBy('activity.id', 'DESC')
            ->setMaxResults(100)
            ->getQuery()
            ->getResult();
        $activities = array_values(array_filter(
            $activities,
            static fn(CouponActivity $activity): bool => $activity->allowsIssuanceChannel(CouponActivity::CHANNEL_SELF_CLAIM),
        ));
        $ip = $request->getClientIp();
        $rows = $this->presenter->activities($activities, $user, $ip, $now);
        $response = $this->success($rows);
        $response->setPrivate();
        $response->headers->addCacheControlDirective('no-store');
        return $response;
    }

    #[Route('/{id}/claim', name: 'claim', requirements: ['id' => '\\d+|[0-9a-fA-F-]{36}'], methods: ['POST'])]
    public function claimAction(int|string $id, Request $request): Response
    {
        $user = $this->getUser();
        if (!$user instanceof User || $user->getId() === null) {
            return $this->warning(ApiViewMessages::ACCESS_DENIED, 401, '', 401);
        }
        $repository = $this->em->getRepository(CouponActivity::class);
        $activity = is_int($id) || ctype_digit((string) $id)
            ? $repository->find((int) $id)
            : (UUID::is_valid((string) $id) ? $repository->findOneBy(['uuid' => strtolower((string) $id)]) : null);
        if (!$activity instanceof CouponActivity) {
            return $this->warning('coupon_activity_not_found', 404, '', 404);
        }
        try {
            $userCoupon = $this->claimer->claim($activity, $user, $request->getClientIp());
        } catch (CouponException|\InvalidArgumentException $error) {
            return $this->warning($error->getMessage(), 400, '', 400);
        }
        return $this->success($this->presenter->customerUserCoupon($userCoupon), 'Coupon claimed', 201);
    }
}
