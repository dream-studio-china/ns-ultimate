<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Type;

use App\Identity\Entity\User;

interface LotteryRewardHandlerInterface
{
    public static function type(): string;

    public function isOnline(): bool;

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function validateConfig(array $input): array;

    /**
     * @param array<string, mixed> $config
     * @return array{label: string, quantity: int}
     */
    public function describe(array $config): array;

    /**
     * Return a stable unavailable reason or null when the reward can be granted now.
     *
     * @param array<string, mixed> $config
     */
    public function availability(array $config, User $user, \DateTimeImmutable $now): ?string;

    /**
     * @param array<string, mixed> $config
     * @return array<string, mixed> reference metadata persisted on the reward grant
     */
    public function grant(array $config, User $user, string $sourceReference, \DateTimeImmutable $now): array;
}
