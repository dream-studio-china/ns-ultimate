<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Adapter;

use App\Trade\Entity\Order;
use App\Trade\Event\OrderCancelledEvent;
use App\Trade\Event\OrderPaidEvent;
use App\Trade\Event\OrderRefundedEvent;
use NsUltimate\Business\Coupon\Service\CouponLifecycleService;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\Workflow\Event\CompletedEvent;

final class CouponOrderLifecycleSubscriber implements EventSubscriberInterface
{
    public function __construct(private readonly CouponLifecycleService $lifecycle) {}

    public static function getSubscribedEvents(): array
    {
        return [
            OrderPaidEvent::class => 'onPaid',
            OrderCancelledEvent::class => 'onCancelled',
            OrderRefundedEvent::class => 'onRefunded',
            'workflow.order.completed.merge' => 'onMerged',
        ];
    }

    public function onPaid(OrderPaidEvent $event): void
    {
        $this->lifecycle->redeemForOrder($event->order);
    }

    public function onCancelled(OrderCancelledEvent $event): void
    {
        $this->lifecycle->releaseForOrder($event->order);
    }

    public function onRefunded(OrderRefundedEvent $event): void
    {
        $this->lifecycle->refundForOrder($event->order);
    }

    /** @param CompletedEvent<object> $event */
    public function onMerged(CompletedEvent $event): void
    {
        $subject = $event->getSubject();
        if ($subject instanceof Order) {
            $this->lifecycle->releaseForOrder($subject);
        }
    }
}
