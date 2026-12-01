<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Exception;

use Symfony\Component\DependencyInjection\Attribute\Exclude;
use Symfony\Component\HttpKernel\Exception\HttpException;

#[Exclude]
final class StaffMergeBlocked extends HttpException
{
    public function __construct(
        public readonly string $reason,
        public readonly ?string $orderUuid = null,
        ?\Throwable $previous = null,
    ) {
        parent::__construct(409, 'staff_order_locked', $previous);
    }
}
