<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use App\Core\Service\BaseService;
use NsUltimate\Business\Lottery\Entity\LotteryRedemption;
use Symfony\Component\DependencyInjection\ContainerInterface;

/** @extends BaseService<LotteryRedemption> */
final class LotteryRedemptionRecordService extends BaseService
{
    public function __construct(ContainerInterface $container)
    {
        parent::__construct($container, LotteryRedemption::class);
    }
}
