<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use App\Core\Service\BaseService;
use NsUltimate\Business\Lottery\Entity\LotteryCampaignPrize;
use NsUltimate\Business\Lottery\Entity\LotteryPrize;
use NsUltimate\Business\Lottery\Entity\LotteryPrizeItem;
use NsUltimate\Business\Lottery\Exception\LotteryException;
use NsUltimate\Business\Lottery\Type\LotteryRewardRegistry;
use Symfony\Component\DependencyInjection\ContainerInterface;

/** @extends BaseService<LotteryPrize> */
final class LotteryPrizeService extends BaseService
{
    private const FIELDS = ['name', 'description', 'enabled', 'items'];

    public function __construct(
        ContainerInterface $container,
        private readonly LotteryRewardRegistry $rewards,
    ) {
        parent::__construct($container, LotteryPrize::class);
    }

    /**
     * @param array<string, mixed>|null $data
     */
    public function update(mixed $object, ?array $data = null, bool $noFlush = false): object|false
    {
        if (!$object instanceof LotteryPrize || $data === null) {
            return parent::update($object, $data, $noFlush);
        }
        LotteryValidator::allowKeys($data, self::FIELDS);
        $creating = $object->getId() === null;
        if ($creating) {
            foreach (['name', 'items'] as $required) {
                if (!array_key_exists($required, $data)) {
                    throw new LotteryException('invalid_fields', 400, $required.' is required.');
                }
            }
        }
        return $this->inTransaction(function () use ($object, $data, $creating, $noFlush): LotteryPrize {
            $this->apply($object, $data, $creating);
            $this->em->persist($object);
            if (!$noFlush) {
                $this->em->flush();
            }
            return $object;
        });
    }

    public function deletionWarning(LotteryPrize $prize): ?string
    {
        return $this->em->getRepository(LotteryCampaignPrize::class)->count(['prize' => $prize]) > 0
            ? 'lottery_prize_in_use'
            : null;
    }

    /** @param array<string, mixed> $data */
    private function apply(LotteryPrize $prize, array $data, bool $creating): void
    {
        if (array_key_exists('name', $data)) {
            $prize->setName(LotteryValidator::requiredString($data['name'], 'name', 120));
        }
        if (array_key_exists('description', $data)) {
            $prize->setDescription(LotteryValidator::nullableText($data['description'], 'description', 5000));
        }
        if (array_key_exists('enabled', $data)) {
            $prize->setEnabled(LotteryValidator::boolean($data['enabled'], 'enabled'));
        }
        if (array_key_exists('items', $data)) {
            $items = $data['items'];
            if (!is_array($items) || !array_is_list($items) || $items === [] || count($items) > 20) {
                throw new LotteryException('invalid_fields', 400, 'items must contain 1-20 reward items.');
            }
            $validated = [];
            foreach ($items as $item) {
                if (!is_array($item) || array_is_list($item) && $item !== []) {
                    throw new LotteryException('invalid_fields', 400, 'Each reward item must be an object.');
                }
                LotteryValidator::allowKeys($item, ['type', 'config'], 'reward item');
                $type = $item['type'] ?? null;
                if (!is_string($type) || $type === '') {
                    throw new LotteryException('invalid_fields', 400, 'Reward item type is required.');
                }
                $config = $item['config'] ?? [];
                if (!is_array($config) || ($config !== [] && array_is_list($config))) {
                    throw new LotteryException('invalid_fields', 400, 'Reward item config must be an object.');
                }
                $validated[] = [$type, $this->rewards->validateConfig($type, $config)];
            }
            $prize->clearItems();
            foreach ($validated as $index => [$type, $canonical]) {
                $prize->addItem(new LotteryPrizeItem($type, $canonical, $index));
            }
        } elseif ($creating) {
            throw new LotteryException('invalid_fields', 400, 'items is required.');
        }
        $prize->touch();
    }

    /**
     * @template T
     * @param callable(): T $callback
     * @return T
     */
    private function inTransaction(callable $callback): mixed
    {
        $connection = $this->em->getConnection();
        $ownsTransaction = !$connection->isTransactionActive();
        if ($ownsTransaction) {
            $connection->beginTransaction();
        }
        try {
            $result = $callback();
            if ($ownsTransaction) {
                $connection->commit();
            }
            return $result;
        } catch (\Throwable $error) {
            if ($ownsTransaction && $connection->isTransactionActive()) {
                $connection->rollBack();
            }
            if ($ownsTransaction) {
                $this->em->clear();
            }
            throw $error;
        }
    }
}
