<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Adapter;

use App\Trade\Entity\Order;
use NsUltimate\Business\Counter\Service\CounterSessionLifecycle;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\Workflow\Event\CompletedEvent;

final class OrderClosedSessionSubscriber implements EventSubscriberInterface
{
    public function __construct(private readonly CounterSessionLifecycle $lifecycle) {}

    public static function getSubscribedEvents(): array
    {
        return [
            'workflow.order.completed.pay' => 'onOrderClosed',
            'workflow.order.completed.complete' => 'onOrderClosed',
            'workflow.order.completed.cancel' => 'onOrderClosed',
            'workflow.order.completed.refund' => 'onOrderClosed',
        ];
    }

    /** @param CompletedEvent<object> $event */
    public function onOrderClosed(CompletedEvent $event): void
    {
        $order = $event->getSubject();
        if ($order instanceof Order) {
            $this->lifecycle->orderClosed($order);
        }
    }
}
