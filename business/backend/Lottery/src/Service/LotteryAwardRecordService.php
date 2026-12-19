<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use App\Core\Service\BaseService;
use NsUltimate\Business\Lottery\Entity\LotteryAward;
use Symfony\Component\DependencyInjection\ContainerInterface;

/** @extends BaseService<LotteryAward> */
final class LotteryAwardRecordService extends BaseService
{
    public function __construct(ContainerInterface $container)
    {
        parent::__construct($container, LotteryAward::class);
    }
}
