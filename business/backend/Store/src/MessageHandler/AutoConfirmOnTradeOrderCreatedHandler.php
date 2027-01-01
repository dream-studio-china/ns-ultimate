<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\MessageHandler;

use App\Trade\Message\TradeOrderCreatedMessage;
use NsUltimate\Business\Store\Service\AutoConfirmTradeOrderConfirmer;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;

/**
 * Runs after the core Store projection handler, so the StoreOrder exists and the
 * frozen acceptance policy snapshot has already been applied. Automatic confirmation
 * still depends on the Trade workflow guards and only advances a pending order.
 */
#[AsMessageHandler(priority: -100)]
final readonly class AutoConfirmOnTradeOrderCreatedHandler
{
    public function __construct(private AutoConfirmTradeOrderConfirmer $confirmer)
    {
    }

    public function __invoke(TradeOrderCreatedMessage $message): void
    {
        $payload = $message->envelope['payload'] ?? null;
        if (!is_array($payload)) {
            throw new \InvalidArgumentException('Invalid trade.order.created.v1 envelope.');
        }
        $orderUuid = $payload['orderUuid'] ?? null;
        $storeSnapshot = $payload['store'] ?? null;
        $storeUuid = is_array($storeSnapshot) ? ($storeSnapshot['uuid'] ?? null) : null;
        $requireAcceptance = is_array($storeSnapshot) ? ($storeSnapshot['requireAcceptance'] ?? null) : null;
        if (!is_string($orderUuid) || !is_string($storeUuid) || !is_bool($requireAcceptance)) {
            throw new \InvalidArgumentException('Trade order event does not include a valid Store policy snapshot.');
        }
        $this->confirmer->confirmIfEligible($orderUuid, $storeUuid, $requireAcceptance);
    }
}
