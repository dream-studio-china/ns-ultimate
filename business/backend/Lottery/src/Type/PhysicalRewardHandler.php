<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Type;

use App\Identity\Entity\User;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('ns.lottery.reward_handler')]
final class PhysicalRewardHandler implements LotteryRewardHandlerInterface
{
    public static function type(): string
    {
        return 'physical';
    }

    public function isOnline(): bool
    {
        return false;
    }

    public function validateConfig(array $input): array
    {
        foreach (array_keys($input) as $key) {
            if (!in_array($key, ['name', 'quantity', 'description'], true)) {
                throw new LotteryException('lottery_reward_invalid_config', 400, 'Unknown physical reward field.');
            }
        }
        $name = is_string($input['name'] ?? null) ? trim($input['name']) : '';
        if ($name === '' || mb_strlen($name) > 120) {
            throw new LotteryException('lottery_reward_invalid_config', 400, 'Physical reward name must contain 1-120 characters.');
        }
        $quantity = $input['quantity'] ?? 1;
        if (!is_int($quantity) || $quantity < 1 || $quantity > 100) {
            throw new LotteryException('lottery_reward_invalid_config', 400, 'Physical reward quantity must be an integer between 1 and 100.');
        }
        $description = $input['description'] ?? null;
        if ($description !== null) {
            if (!is_string($description) || mb_strlen(trim($description)) > 500) {
                throw new LotteryException('lottery_reward_invalid_config', 400, 'Physical reward description must be at most 500 characters or null.');
            }
            $description = trim($description);
            if ($description === '') {
                $description = null;
            }
        }
        return ['name' => $name, 'quantity' => $quantity, 'description' => $description];
    }

    public function describe(array $config): array
    {
        $name = is_string($config['name'] ?? null) ? $config['name'] : 'Physical item';
        $quantity = is_int($config['quantity'] ?? null) ? $config['quantity'] : 1;
        return ['label' => $name, 'quantity' => $quantity];
    }

    public function availability(array $config, User $user, \DateTimeImmutable $now): ?string
    {
        return null;
    }

    public function grant(array $config, User $user, string $sourceReference, \DateTimeImmutable $now): array
    {
        throw new \LogicException('Physical rewards are fulfilled through store redemption.');
    }
}
