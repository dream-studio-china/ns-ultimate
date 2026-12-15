<?php

declare(strict_types=1);

namespace NsUltimate\Business\Printer\Tests;

use NsUltimate\Business\Printer\Entity\PrinterOrderRequest;
use NsUltimate\Business\Printer\Service\OrderPrintReconciliation;
use PHPUnit\Framework\TestCase;

final class OrderPrintReconciliationTest extends TestCase
{
    public function testExtraLabelsCannotCancelMissingReceipts(): void
    {
        $receipt = $this->request('receipt-request', 'receipt');
        $label = $this->request('label-request', 'label');
        $printed = $this->job($label, PrinterOrderRequest::jobKey($label['requestKey']), 'printed');
        $reprint = $this->job($label, 'independent-label-job', 'printed');

        $audit = new OrderPrintReconciliation();
        $wholeOrder = $audit->compare([$receipt, $label], [$printed, $reprint], [], '', true);
        self::assertSame('extra', $wholeOrder['status']);
        self::assertSame(1, $wholeOrder['extra']);
        self::assertSame(1, $wholeOrder['missing']);
        self::assertSame('missing', $audit->compare([$receipt, $label], [$printed, $reprint], [], 'receipt', false)['status']);
        self::assertSame('extra', $audit->compare([$receipt, $label], [$printed, $reprint], [], 'label', false)['status']);
    }

    public function testAnAmbiguousReprintDoesNotProveMissingOrExtraOutput(): void
    {
        $first = $this->request('first-run', 'receipt');
        $second = $this->request('second-run', 'receipt');
        $reprint = $this->job($first, 'unattributed-job', 'printed');
        $result = (new OrderPrintReconciliation())->compare([$first, $second], [$reprint], [], '', true);
        self::assertSame('review', $result['status']);
        self::assertSame(0, $result['extra']);
        self::assertSame(0, $result['missing']);
        self::assertSame('unlinked', $result['unlinkedJobs'][0]['link']);
    }

    /** @return array<string, mixed> */
    private function request(string $key, string $kind): array
    {
        return [
            'uuid' => $key, 'requestKey' => $key, 'storeUuid' => 'store', 'caseKey' => $kind.'-rule',
            'status' => 'processed', 'trigger' => 'confirmed', 'printData' => ['order' => ['uuid' => 'order']],
            'configuration' => ['copies' => 1, 'deviceUuid' => $kind.'-device', 'templateSnapshot' => ['kind' => $kind]],
        ];
    }

    /** @param array<string, mixed> $request
     * @return array<string, mixed> */
    private function job(array $request, string $key, string $status): array
    {
        $config = $request['configuration'];
        return [
            'uuid' => $key, 'idempotencyKey' => $key, 'status' => $status, 'ruleUuid' => $request['caseKey'],
            'storeUuid' => $request['storeUuid'], 'copies' => $config['copies'], 'deviceUuid' => $config['deviceUuid'],
            'kind' => $config['templateSnapshot']['kind'], 'templateSnapshot' => $config['templateSnapshot'], 'dataSnapshot' => $request['printData'],
            'deviceName' => 'Test printer', 'providerOrderId' => null, 'errorCode' => null, 'createdAt' => new \DateTimeImmutable(),
        ];
    }
}
