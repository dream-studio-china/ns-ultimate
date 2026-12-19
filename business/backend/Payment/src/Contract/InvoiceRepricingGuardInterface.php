<?php

declare(strict_types=1);

namespace NsUltimate\Business\Payment\Contract;

use App\Payment\Entity\Invoice;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/**
 * Optional read-only provider capability that blocks repricing when an Invoice
 * has an active or unresolved provider payment attempt.
 */
#[AutoconfigureTag('ns.payment.repricing_guard')]
interface InvoiceRepricingGuardInterface
{
    /** Return true when the provider has an active, unresolved or settled attempt for this Invoice. */
    public function blocksRepricing(Invoice $invoice): bool;
}
