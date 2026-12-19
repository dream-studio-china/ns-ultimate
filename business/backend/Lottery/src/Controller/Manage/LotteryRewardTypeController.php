<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Controller\Manage;

use App\Core\Controller\RestController;
use App\Core\View\ApiView;
use NsUltimate\Business\Lottery\Type\LotteryRewardRegistry;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/manage/lottery-reward-types', name: 'manage-lottery-reward-types-')]
#[IsGranted('ROLE_ADMIN')]
final class LotteryRewardTypeController extends RestController
{
    use ApiView;

    public function __construct(private readonly LotteryRewardRegistry $rewards)
    {
    }

    #[Route('', name: 'list', methods: ['GET'])]
    public function listAction(): Response
    {
        return $this->success($this->rewards->catalog());
    }
}
