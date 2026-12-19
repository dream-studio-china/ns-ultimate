<?php

declare(strict_types=1);

namespace NsUltimate\Business\HuifuFin\Service\Payment;

use App\Payment\Entity\Invoice;
use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\HuifuFin\Entity\HuifuPaymentAttempt;
use NsUltimate\Business\Payment\Contract\InvoiceRepricingGuardInterface;

/** Fail closed when a Huifu attempt is active, unresolved or already settled. */
final class HuifuInvoiceRepricingGuard implements InvoiceRepricingGuardInterface
{
    private const BLOCKING_STATUSES = [
        HuifuPaymentAttempt::STATUS_CREATED,
        HuifuPaymentAttempt::STATUS_SUBMITTED,
        HuifuPaymentAttempt::STATUS_PENDING,
        HuifuPaymentAttempt::STATUS_UNKNOWN,
        HuifuPaymentAttempt::STATUS_SUCCEEDED,
    ];

    public function __construct(private readonly EntityManagerInterface $em) {}

    public function blocksRepricing(Invoice $invoice): bool
    {
        if ($invoice->getId() === null) {
            return false;
        }
        $count = $this->em->createQueryBuilder()
            ->select('COUNT(attempt.id)')
            ->from(HuifuPaymentAttempt::class, 'attempt')
            ->where('attempt.invoice = :invoice')
            ->andWhere('(attempt.status IN (:blocking) OR (attempt.status = :closed AND attempt.providerTransStatus = :paid))')
            ->setParameter('invoice', $invoice)
            ->setParameter('blocking', self::BLOCKING_STATUSES)
            ->setParameter('closed', HuifuPaymentAttempt::STATUS_CLOSED)
            ->setParameter('paid', 'S')
            ->getQuery()
            ->getSingleScalarResult();

        return (int) $count > 0;
    }
}
