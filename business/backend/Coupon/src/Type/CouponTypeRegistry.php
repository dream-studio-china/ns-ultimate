<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Type;

use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

final class CouponTypeRegistry
{
    /** @var array<string, CouponTypeHandlerInterface> */
    private array $handlers = [];

    /** @param iterable<CouponTypeHandlerInterface> $handlers */
    public function __construct(#[AutowireIterator('ns.coupon.type')] iterable $handlers)
    {
        foreach ($handlers as $handler) {
            $this->handlers[$handler::type()] = $handler;
        }
    }

    public function get(string $type): CouponTypeHandlerInterface
    {
        if (!isset($this->handlers[$type])) {
            throw new \InvalidArgumentException('Unsupported coupon type: '.$type);
        }
        return $this->handlers[$type];
    }

    public function has(string $type): bool
    {
        return isset($this->handlers[$type]);
    }

    /** @return list<string> */
    public function types(): array
    {
        $types = array_keys($this->handlers);
        sort($types, SORT_STRING);
        return $types;
    }

    /** @return list<array<string, mixed>> */
    public function catalog(): array
    {
        $catalog = [];
        foreach ($this->handlers as $type => $handler) {
            $catalog[] = ['type' => $type] + $handler->describe([]);
        }
        usort($catalog, static fn(array $a, array $b): int => strcmp((string) $a['type'], (string) $b['type']));
        return $catalog;
    }
}
