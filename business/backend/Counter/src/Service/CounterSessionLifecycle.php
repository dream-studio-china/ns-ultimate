<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Service;

use App\Trade\Entity\Order;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Counter\Entity\CounterSession;
use NsUltimate\Business\Counter\Entity\OrderCounter;

/** Automatically closes counter sessions after their orders end or the local cutoff passes. */
final class CounterSessionLifecycle
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly CounterSessionService $sessions,
    ) {}

    public function orderClosed(Order $order): void
    {
        $bindings = $this->em->getRepository(OrderCounter::class)->findBy(['tradeOrderUuid' => $order->getUuid()]);
        $sessions = [];
        foreach ($bindings as $binding) {
            $counterId = $binding->getCounter()?->getId();
            $session = $binding->getCounterSession();
            if ($counterId === null || !$session instanceof CounterSession || $session->getEndedAt() !== null) {
                continue;
            }
            $sessions[$counterId] = $session;
        }
        if ($sessions === []) {
            return;
        }
        ksort($sessions);
        $this->withTransaction(function () use ($sessions, $order): void {
            foreach ($sessions as $session) {
                $this->sessions->closeIfDue($session, new \DateTimeImmutable(), $order);
            }
        });
    }

    /** @return array{orders_completed: int, cutoff_time: int} */
    public function closeDue(?\DateTimeImmutable $now = null): array
    {
        $now ??= new \DateTimeImmutable();
        $ids = array_map(
            static fn (CounterSession $session): ?int => $session->getId(),
            $this->em->getRepository(CounterSession::class)->findBy(['endedAt' => null]),
        );
        $counts = [
            CounterSessionService::CLOSE_REASON_ORDERS_COMPLETED => 0,
            CounterSessionService::CLOSE_REASON_CUTOFF_TIME => 0,
        ];
        foreach (array_filter($ids) as $id) {
            $reason = $this->withTransaction(function () use ($id, $now): ?string {
                $session = $this->em->getRepository(CounterSession::class)->find($id);
                if (!$session instanceof CounterSession || $session->getEndedAt() !== null) {
                    return null;
                }
                return $this->sessions->closeIfDue($session, $now);
            });
            if (is_string($reason) && isset($counts[$reason])) {
                ++$counts[$reason];
            }
        }
        return $counts;
    }

    private function withTransaction(callable $callback): mixed
    {
        $connection = $this->em->getConnection();
        if ($connection->isTransactionActive()) {
            return $callback();
        }
        $connection->beginTransaction();
        try {
            $result = $callback();
            $this->em->flush();
            $connection->commit();
            return $result;
        } catch (\Throwable $error) {
            if ($connection->isTransactionActive()) {
                $connection->rollBack();
            }
            throw $error;
        }
    }
}
