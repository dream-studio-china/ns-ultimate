<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Service;

use App\Payment\Entity\Invoice;
use App\Store\Entity\Store;
use App\Trade\Entity\Order;
use Doctrine\DBAL\LockMode;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query;
use NsUltimate\Business\Counter\Entity\Counter;
use NsUltimate\Business\Counter\Entity\CounterSession;
use NsUltimate\Business\Counter\Entity\OrderCounter;

final class CounterSessionService
{
    public const TERMINAL_ORDER_STATUSES = [
        Order::STATUS_COMPLETED, Order::STATUS_CANCELLED, Order::STATUS_REFUNDED, 'merged',
    ];

    public const CLOSE_REASON_ORDERS_COMPLETED = 'orders_completed';
    public const CLOSE_REASON_CUTOFF_TIME = 'cutoff_time';

    public function __construct(private readonly EntityManagerInterface $em) {}

    /** The caller owns the transaction, including the eventual flush. */
    public function lockCounter(Counter $counter): void
    {
        $connection = $this->em->getConnection();
        if (!$connection->isTransactionActive()) {
            throw new \LogicException('Counter session operations require an explicit transaction before flush.');
        }
        if ($counter->getId() === null) {
            throw new \LogicException('Counter session operations require a persisted counter.');
        }
        if ($connection->getDatabasePlatform() instanceof SQLitePlatform) {
            // SQLite has no row locks: acquire its writer lock before reading session state.
            $connection->executeStatement('UPDATE counter SET id = id WHERE id = ?', [$counter->getId()]);
        } else {
            $this->em->lock($counter, LockMode::PESSIMISTIC_WRITE);
        }
    }

    public function activeSession(Counter $counter): ?CounterSession
    {
        $this->lockCounter($counter);
        // A locking/current read avoids an older MySQL REPEATABLE READ snapshot.
        return $this->em->createQueryBuilder()->select('session')->from(CounterSession::class, 'session')
            ->where('session.counter = :counter')->andWhere('session.endedAt IS NULL')
            ->setParameter('counter', $counter)->getQuery()->setLockMode(LockMode::PESSIMISTIC_WRITE)
            ->setHint(Query::HINT_REFRESH, true)->getOneOrNullResult();
    }

    public function assign(OrderCounter $binding): CounterSession
    {
        $counter = $binding->getCounter();
        if (!$counter instanceof Counter) {
            throw new \InvalidArgumentException('A counter is required for an order binding.');
        }
        $session = null;
        // Reuse an unflushed session created earlier in this same unit of work.
        foreach ($this->em->getUnitOfWork()->getScheduledEntityInsertions() as $scheduled) {
            if ($scheduled instanceof CounterSession && $scheduled->getCounter() === $counter && $scheduled->getEndedAt() === null) {
                $session = $scheduled;
                break;
            }
        }
        if (!$session instanceof CounterSession) {
            $session = $this->activeSession($counter);
            if ($session instanceof CounterSession && $this->closeReason($session, new \DateTimeImmutable()) !== null) {
                $this->endBeforeAssignment($session);
                $session = null;
            }
        }
        if (!$session instanceof CounterSession) {
            $session = new CounterSession($counter);
            $this->em->persist($session);
        }
        // Never trust a client-supplied session, including one that has already ended.
        $binding->setCounterSession($session);
        return $session;
    }

    public function end(Counter $counter): CounterSession
    {
        $session = $this->activeSession($counter);
        if (!$session instanceof CounterSession) {
            throw new \DomainException('There is no active counter session.');
        }
        if ($this->closeReason($session, new \DateTimeImmutable(), manual: true) === null) {
            throw new \DomainException('The session has missing orders or orders that are not yet closed.');
        }
        $session->end();
        return $session;
    }

    public static function isSettled(Order $order): bool
    {
        return in_array($order->getStatus(), self::TERMINAL_ORDER_STATUSES, true)
            || (in_array($order->getStatus(), [Order::STATUS_PAID, Order::STATUS_FULFILLED], true)
                && $order->getPaymentStatus() === Invoice::STATUS_PAID && $order->getPaidAt() !== null);
    }

    /** @return 'orders_completed'|'cutoff_time'|null */
    public function closeIfDue(CounterSession $expected, \DateTimeImmutable $now, ?Order $trigger = null): ?string
    {
        $session = $this->activeSession($expected->getCounter());
        if ($session === null || $session->getId() !== $expected->getId()) {
            return null;
        }
        $reason = $this->closeReason($session, $now, $trigger);
        if ($reason !== null) {
            $session->end();
        }
        return $reason;
    }

    private function endBeforeAssignment(CounterSession $session): void
    {
        $session->end();
        if ($session->getId() === null) {
            return;
        }
        // Assign runs during onFlush, where a new session is inserted before the old
        // session update. Release the unique active key before that insert happens.
        $this->em->getConnection()->executeStatement(
            'UPDATE counter_session SET ended_at = ?, active_counter_uuid = NULL, revision = revision + 1 WHERE id = ?',
            [$session->getEndedAt()?->format('Y-m-d H:i:s'), $session->getId()],
        );
    }

    /** @return 'orders_completed'|'cutoff_time'|null */
    private function closeReason(CounterSession $session, \DateTimeImmutable $now, ?Order $trigger = null, bool $manual = false): ?string
    {
        $query = $this->em->createQueryBuilder()->select('binding')->from(OrderCounter::class, 'binding')
            ->where('binding.counterSession = :session')->setParameter('session', $session)
            ->orderBy('binding.tradeOrderUuid', 'ASC')->getQuery();
        $query->setLockMode(LockMode::PESSIMISTIC_WRITE)->setHint(Query::HINT_REFRESH, true);
        $bindings = $query->getResult();
        $foundTrigger = $trigger === null;
        $hasPaid = false;
        foreach ($bindings as $binding) {
            $orderQuery = $this->em->createQueryBuilder()->select('tradeOrder')->from(Order::class, 'tradeOrder')
                ->where('tradeOrder.uuid = :uuid')->setParameter('uuid', $binding->getTradeOrderUuid())->getQuery();
            $orderQuery->setLockMode(LockMode::PESSIMISTIC_WRITE);
            // The workflow subject has not flushed its new status yet.
            if ($binding->getTradeOrderUuid() === $trigger?->getUuid()) {
                $foundTrigger = true;
            } else {
                $orderQuery->setHint(Query::HINT_REFRESH, true);
            }
            $order = $orderQuery->getOneOrNullResult();
            if (!$order instanceof Order || !self::isSettled($order)) {
                return null;
            }
            $hasPaid = $hasPaid || !in_array($order->getStatus(), self::TERMINAL_ORDER_STATUSES, true);
        }
        if (!$foundTrigger) {
            return null;
        }
        if ($manual || (!$hasPaid && $bindings !== [])) {
            return self::CLOSE_REASON_ORDERS_COMPLETED;
        }
        $store = $this->em->getRepository(Store::class)->findOneBy(['uuid' => $session->getCounter()->getStoreUuid()]);
        if ($hasPaid && ($store?->getSettings()['counter']['closeOnPayment'] ?? true) === true) {
            return self::CLOSE_REASON_ORDERS_COMPLETED;
        }
        return $store !== null && $session->getStartedAt() < CounterSessionCutoff::latestBefore($store, $now)
            ? self::CLOSE_REASON_CUTOFF_TIME : null;
    }
}
