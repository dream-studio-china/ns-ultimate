<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\Adapter;

use App\Trade\Entity\Order;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Workflow\Event\GuardEvent;

/**
 * Customer self-service cancellation through the App order endpoint keeps
 * draft and pending orders only. Confirmed orders must be cancelled by staff
 * through the store-scoped flows; other cancellation entry points are unchanged.
 */
final class AppOrderCancelGuard implements EventSubscriberInterface
{
    public function __construct(private readonly RequestStack $requests) {}

    public static function getSubscribedEvents(): array
    {
        return ['workflow.order.guard.cancel' => 'onGuard'];
    }

    /** @param GuardEvent<object> $event */
    public function onGuard(GuardEvent $event): void
    {
        $order = $event->getSubject();
        if (!$order instanceof Order || $order->getStatus() !== Order::STATUS_CONFIRMED) {
            return;
        }
        if ($this->requests->getCurrentRequest()?->attributes->get('_route') === 'app-orders-cancel') {
            $event->setBlocked(true, 'Customer cancellation is limited to draft and pending orders.');
        }
    }
}
