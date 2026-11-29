<?php

declare(strict_types=1);

namespace NsUltimate\Business\Payment\Contract;

use App\Payment\Entity\Invoice;
use NsUltimate\Business\Payment\DTO\PaymentCloseBudget;
use NsUltimate\Business\Payment\DTO\PaymentCloseResult;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/** Optional channel capability; it never changes the Invoice or Trade order. */
#[AutoconfigureTag('ns.payment.close_gateway')]
interface PaymentCloseGatewayInterface
{
    public static function payment(): string;

    /** Query original attempts without issuing a close, under the caller's Invoice lock and shared deadline. */
    public function inspect(Invoice $invoice, PaymentCloseBudget $budget): PaymentCloseResult;

    /** Confirm all channel attempts are terminal and cannot collect, or fail closed.
     * A verified collection discovered during closure must be returned as payment.
     * Implementations must honor the shared deadline and support retry after a timeout or local rollback. */
    public function close(Invoice $invoice, PaymentCloseBudget $budget): PaymentCloseResult;
}
