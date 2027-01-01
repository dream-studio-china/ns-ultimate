<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\MessageHandler;

use App\Trade\Entity\OrderStoreLifecycle;
use App\Trade\Entity\TradeOutboxMessage;
use App\Trade\Message\StoreOrderAcceptedMessage;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Store\Service\AutoConfirmTradeOrderConfirmer;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;

/**
 * Handles orders whose store acceptance happened after creation (for example an
 * inventory-gated acceptance). The frozen acceptance policy is read from the
 * server-created Trade event, never from mutable order metadata.
 */
#[AsMessageHandler(priority: -100)]
final readonly class AutoConfirmOnStoreOrderAcceptedHandler
{
    public function __construct(
        private EntityManagerInterface $em,
        private AutoConfirmTradeOrderConfirmer $confirmer,
    ) {
    }

    public function __invoke(StoreOrderAcceptedMessage $message): void
    {
        $payload = $message->envelope['payload'] ?? null;
        if (!is_array($payload)) {
            throw new \InvalidArgumentException('Invalid store.order.accepted.v1 envelope.');
        }
        $orderUuid = $payload['orderUuid'] ?? null;
        $storeUuid = $payload['storeUuid'] ?? null;
        if (!is_string($orderUuid) || !is_string($storeUuid)) {
            throw new \InvalidArgumentException('Invalid store.order.accepted.v1 envelope.');
        }
        $lifecycle = $this->em->getRepository(OrderStoreLifecycle::class)
            ->findOneBy(['tradeOrderUuid' => $orderUuid, 'storeUuid' => $storeUuid]);
        if (!$lifecycle instanceof OrderStoreLifecycle
            || $lifecycle->getAcceptanceStatus() !== OrderStoreLifecycle::ACCEPTANCE_ACCEPTED) {
            return;
        }
        $created = $this->em->getRepository(TradeOutboxMessage::class)->findOneBy([
            'aggregateId' => $orderUuid,
            'topic' => 'trade.order.created.v1',
        ]);
        $storeSnapshot = $created?->getPayload()['store'] ?? null;
        $requireAcceptance = is_array($storeSnapshot) && ($storeSnapshot['uuid'] ?? null) === $storeUuid
            ? ($storeSnapshot['requireAcceptance'] ?? null)
            : null;
        if (!is_bool($requireAcceptance)) {
            return;
        }
        $this->confirmer->confirmIfEligible($orderUuid, $storeUuid, $requireAcceptance);
    }
}
