<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use App\Core\Service\BaseService;
use NsUltimate\Business\Lottery\Entity\LotteryDraw;
use Symfony\Component\DependencyInjection\ContainerInterface;

/** @extends BaseService<LotteryDraw> */
final class LotteryDrawRecordService extends BaseService
{
    public function __construct(ContainerInterface $container)
    {
        parent::__construct($container, LotteryDraw::class);
    }
}
