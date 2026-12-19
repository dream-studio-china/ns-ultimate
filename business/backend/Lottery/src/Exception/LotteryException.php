<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Exception;

/**
 * Stable lottery error code. The exception message is always the stable code
 * so core controller mixins return it consistently in warning responses.
 */
final class LotteryException extends \InvalidArgumentException
{
    public function __construct(
        public readonly string $reason,
        public readonly int $status = 400,
        public readonly string $detail = '',
    ) {
        parent::__construct($reason);
    }
}
