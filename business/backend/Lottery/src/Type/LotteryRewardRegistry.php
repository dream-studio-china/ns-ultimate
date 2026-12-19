<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Type;

use App\Identity\Entity\User;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

final class LotteryRewardRegistry
{
    /** @var array<string, LotteryRewardHandlerInterface> */
    private array $handlers = [];

    /** @param iterable<LotteryRewardHandlerInterface> $handlers */
    public function __construct(#[AutowireIterator('ns.lottery.reward_handler')] iterable $handlers)
    {
        foreach ($handlers as $handler) {
            $this->handlers[$handler::type()] = $handler;
        }
    }

    public function has(string $type): bool
    {
        return isset($this->handlers[$type]);
    }

    public function get(string $type): LotteryRewardHandlerInterface
    {
        if (!isset($this->handlers[$type])) {
            throw new LotteryException('lottery_reward_type_unavailable', 400, 'Unsupported or unavailable reward type.');
        }
        return $this->handlers[$type];
    }

    /** @param array<string, mixed> $input
     * @return array<string, mixed> */
    public function validateConfig(string $type, array $input): array
    {
        return $this->get($type)->validateConfig($input);
    }

    public function isOnline(string $type): bool
    {
        return $this->get($type)->isOnline();
    }

    /** @param array<string, mixed> $config
     * @return array{label: string, quantity: int} */
    public function describe(string $type, array $config): array
    {
        return $this->get($type)->describe($config);
    }

    /** @param array<string, mixed> $config */
    public function display(string $type, array $config): string
    {
        $description = $this->describe($type, $config);
        return $description['label'].' × '.$description['quantity'];
    }

    /** @param array<string, mixed> $config */
    public function availability(string $type, array $config, User $user, \DateTimeImmutable $now): ?string
    {
        return $this->get($type)->availability($config, $user, $now);
    }

    /** @param array<string, mixed> $config
     * @return array<string, mixed> */
    public function grant(string $type, array $config, User $user, string $sourceReference, \DateTimeImmutable $now): array
    {
        return $this->get($type)->grant($config, $user, $sourceReference, $now);
    }

    /** @return list<array{type: string, online: bool}> */
    public function catalog(): array
    {
        $rows = [];
        foreach ($this->handlers as $type => $handler) {
            $rows[] = ['type' => $type, 'online' => $handler->isOnline()];
        }
        usort($rows, static fn(array $a, array $b): int => strcmp($a['type'], $b['type']));
        return $rows;
    }
}
