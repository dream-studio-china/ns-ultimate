<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\Service;

/** Server-side pricing exceptions for items that have already been ordered. */
final class SalesAvailabilityScope
{
    private bool $merging = false;

    /** @var array<string, true> */
    private array $retainedSpecifications = [];

    public function retainsSpecification(string $uuid): bool
    {
        return isset($this->retainedSpecifications[$uuid]);
    }

    /**
     * @template T
     * @param array<string, true> $retainedSpecifications
     * @param callable(): T $calculate
     * @return T
     */
    public function forReplacement(array $retainedSpecifications, callable $calculate): mixed
    {
        $previous = $this->retainedSpecifications;
        $this->retainedSpecifications = $retainedSpecifications;
        try {
            return $calculate();
        } finally {
            $this->retainedSpecifications = $previous;
        }
    }

    public function isMerging(): bool
    {
        return $this->merging;
    }

    /**
     * @template T
     * @param callable(): T $calculate
     * @return T
     */
    public function forMerge(callable $calculate): mixed
    {
        $previous = $this->merging;
        $this->merging = true;
        try {
            return $calculate();
        } finally {
            $this->merging = $previous;
        }
    }
}
