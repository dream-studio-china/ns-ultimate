<?php

declare(strict_types=1);

namespace NsUltimate\Business\Printer\Service;

use App\Store\Entity\Store;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderStoreLifecycle;
use NsUltimate\Business\Printer\Adapter\TradeOrderPrintAdapter;
use NsUltimate\Business\Printer\Entity\PrinterOrderRule;
use NsUltimate\Business\Printer\Entity\PrinterTemplate;

/** Live configuration is a diagnostic hint, never evidence of historical print intent. */
final class CurrentOrderPrintEstimate
{
    public function __construct(
        private readonly OrderPrintRuleMatcher $matcher,
        private readonly OrderPrintRuleValidator $validator,
        private readonly TradeOrderPrintAdapter $snapshots,
        private readonly OrderItemFilter $itemFilter,
    ) {}

    /**
     * @param list<PrinterOrderRule> $rules
     * @param array<string, PrinterTemplate> $templates
     * @param list<array<string, mixed>> $requests
     * @return list<array<string, mixed>>
     */
    public function hints(Order $order, Store $store, string $acceptance, array $rules, array $templates, array $requests, string $kind = ''): array
    {
        $events = [];
        if ($order->getPaidAt() !== null || in_array($order->getStatus(), [
            Order::STATUS_CONFIRMED, Order::STATUS_PAID, Order::STATUS_FULFILLED, Order::STATUS_COMPLETED, Order::STATUS_REFUNDED, 'merged',
        ], true)) {
            $events['confirmed'] = Order::STATUS_CONFIRMED;
        }
        if ($order->getPaidAt() !== null || in_array($order->getStatus(), [Order::STATUS_PAID, Order::STATUS_REFUNDED], true)) {
            $events['paid'] = Order::STATUS_PAID;
        }
        if ($acceptance === OrderStoreLifecycle::ACCEPTANCE_ACCEPTED) {
            $events['accepted'] = $order->getStatus();
        }
        if ($events === []) {
            return [];
        }
        $existing = [];
        foreach ($requests as $request) {
            if ($request['trigger'] !== 'manual') {
                $existing[$request['caseKey']][] = $request;
                $events[$request['trigger']] ??= $order->getStatus();
            }
        }
        $orderAtEvent = clone $order;
        $counts = $hints = [];
        foreach ($rules as $rule) {
            $template = $templates[$rule->getTemplateUuid()] ?? null;
            if ($kind !== '' && $template?->getKind() !== $kind) {
                continue;
            }
            $config = $rule->toRule();
            try {
                $this->validator->validate([$config]);
            } catch (\InvalidArgumentException) {
                continue;
            }
            $trigger = null;
            foreach ($events as $event => $status) {
                $orderAtEvent->setStatus($status);
                if ($this->matcher->matches($config, $event, $orderAtEvent)) {
                    $trigger = $event;
                    break;
                }
            }
            if ($trigger === null) {
                continue;
            }
            $recorded = $existing[$rule->getUuid()] ?? [];
            if ($template === null) {
                if ($recorded === []) {
                    $hints[] = OrderPrintReconciliation::rule($config, $trigger, null) + ['unrecorded' => null, 'estimated' => null];
                }
                continue;
            }
            $cacheKey = $template->getTicketMode().':'.$template->getItemFilter();
            if (!array_key_exists($cacheKey, $counts)) {
                $perUnit = $template->getTicketMode() === PrinterTemplate::TICKET_PER_UNIT;
                if (!$this->itemFilter->isFiltering($template->getItemFilter())) {
                    $count = 1;
                    if ($perUnit) {
                        $count = 0;
                        foreach ($order->getItems() as $item) {
                            $count += max(0, $item->getQuantity());
                        }
                    }
                    $counts[$cacheKey] = $count > 500 ? null : $count;
                } else {
                    try {
                        $counts[$cacheKey] = count($this->snapshots->buildPrintData($order, $store, $perUnit, $template->getItemFilter()));
                    } catch (\OverflowException) {
                        $counts[$cacheKey] = null;
                    }
                }
            }
            $count = $counts[$cacheKey];
            $unrecorded = $count === null ? null : max(0, $count - count($recorded));
            if ($unrecorded !== 0 || $recorded === []) {
                $config['ticketMode'] = $template->getTicketMode();
                $config['itemFilter'] = $template->getItemFilter();
                $config['templateName'] = $template->getName();
                $hints[] = OrderPrintReconciliation::rule($config, $trigger, $template->getKind()) + [
                    'unrecorded' => $unrecorded, 'estimated' => $count,
                ];
            }
        }
        return $hints;
    }
}
