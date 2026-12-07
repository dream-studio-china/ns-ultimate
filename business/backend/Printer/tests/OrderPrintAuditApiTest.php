<?php

declare(strict_types=1);

namespace NsUltimate\Business\Printer\Tests;

use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Store\Entity\Store;
use App\Trade\Entity\Order;
use App\Trade\Entity\OrderItem;
use App\Trade\Entity\OrderStoreLifecycle;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Business\Printer\Entity\PrinterAccount;
use NsUltimate\Business\Printer\Entity\PrinterDevice;
use NsUltimate\Business\Printer\Entity\PrinterJob;
use NsUltimate\Business\Printer\Entity\PrinterOrderRequest;
use NsUltimate\Business\Printer\Entity\PrinterOrderRule;
use NsUltimate\Business\Printer\Entity\PrinterTemplate;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class OrderPrintAuditApiTest extends KernelTestCase
{
    private const PATH = '/api/v1/manage/printer/order-audit';

    protected static function getKernelClass(): string { return Kernel::class; }

    public function testAuditsExistingEvidenceWithoutWritingOrContactingPrinters(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $schema = new SchemaTool($em);
        $metadata = $em->getMetadataFactory()->getAllMetadata();
        if ($em->getConnection()->createSchemaManager()->listTableNames() !== []) {
            $schema->dropSchema($metadata);
        }
        $schema->createSchema($metadata);
        $store = new Store('audit-main', 'Audit main');
        $other = new Store('audit-other', 'Audit other');
        $admin = (new User())->setEmail('print-audit@example.test')->setUsername('print-audit')->setRoles(['ROLE_ADMIN']);
        $account = new PrinterAccount('Audit provider', PrinterAccount::PROVIDER_XPYUN, '');
        $device = new PrinterDevice($account, 'Kitchen', 'audit-serial', PrinterDevice::KIND_RECEIPT, $store->getUuid());
        $definition = ['kind' => 'receipt', 'nodes' => [['type' => 'text', 'value' => 'Offline test']]];
        $template = new PrinterTemplate('Kitchen receipt', PrinterDevice::KIND_RECEIPT, $definition);
        $rule = (new PrinterOrderRule())->setStoreUuid($store->getUuid())->setName('Current rule')
            ->setEnabled(true)->setEvents(['confirmed'])
            ->setConditions([['field' => 'metadata.labelTest', 'operator' => 'not_exists']])
            ->setDeviceUuid($device->getUuid())->setTemplateUuid($template->getUuid());
        foreach ([$admin, $store, $other, $account, $device, $template, $rule] as $entity) {
            $em->persist($entity);
        }
        $labelDevice = new PrinterDevice($account, 'Label printer', 'audit-label-serial', PrinterDevice::KIND_LABEL, $store->getUuid(), null, 50, 40);
        $labelDefinition = ['kind' => 'label', 'widthMm' => 50, 'heightMm' => 40, 'nodes' => [['type' => 'labelText', 'x' => 8, 'y' => 8, 'value' => 'Label']]];
        $labelTemplate = new PrinterTemplate('Audit label', PrinterDevice::KIND_LABEL, $labelDefinition);
        $labelRule = (new PrinterOrderRule())->setStoreUuid($store->getUuid())->setName('Label rule')
            ->setEnabled(true)->setEvents(['confirmed'])
            ->setConditions([['field' => 'metadata.labelTest', 'operator' => 'equals', 'value' => true]])
            ->setDeviceUuid($labelDevice->getUuid())->setTemplateUuid($labelTemplate->getUuid());
        foreach ([$labelDevice, $labelTemplate, $labelRule] as $entity) {
            $em->persist($entity);
        }
        $labelOrder = (new Order())->setStatus(Order::STATUS_CONFIRMED)->setMetadata(['labelTest' => true])->setTotalAmount(500)
            ->addItem((new OrderItem())->setProductSnapshot(['name' => 'Label item'])->setQuantity(1));
        $em->persist($labelOrder);
        $em->persist(new OrderStoreLifecycle($labelOrder->getUuid(), $store->getUuid()));
        $labelData = ['order' => ['uuid' => $labelOrder->getUuid(), 'items' => [['name' => 'Label item', 'quantity' => 1]]]];
        $labelRequest = new PrinterOrderRequest(hash('sha256', 'label-printed'), $labelOrder->getUuid(), $store->getUuid(), $labelRule->getUuid(), 'confirmed', [...$labelRule->toRule(), 'templateSnapshot' => $labelDefinition, 'ticketMode' => 'single'], $labelData);
        $em->persist($labelRequest->markProcessed());
        $em->persist((new PrinterJob($labelDevice, 1, $labelDefinition, $labelData, 'Label', PrinterOrderRequest::jobKey($labelRequest->getRequestKey()), $labelRule->getUuid()))->markPrinted());
        $orders = [];
        foreach (['matched', 'extra', 'review', 'missing', 'recovered', 'no-job', 'output-limit', 'no-request', 'other'] as $scenario) {
            $order = (new Order())->setStatus(Order::STATUS_CONFIRMED)->setTotalAmount(1234)
                ->addItem((new OrderItem())->setProductSnapshot(['name' => 'Test item'])->setQuantity(2));
            $orders[$scenario] = $order;
            $em->persist($order);
            $em->persist(new OrderStoreLifecycle($order->getUuid(), ($scenario === 'other' ? $other : $store)->getUuid()));
            if (in_array($scenario, ['no-request', 'other'], true)) {
                continue;
            }
            $config = [...$rule->toRule(), 'name' => 'Historical rule', 'templateSnapshot' => $definition, 'ticketMode' => 'single'];
            $data = ['order' => ['uuid' => $order->getUuid(), 'items' => [['name' => 'Selected item', 'quantity' => 1]]]];
            if ($scenario === 'output-limit') {
                $queued = new PrinterOrderRequest(hash('sha256', $scenario), $order->getUuid(), $store->getUuid(), $rule->getUuid(), 'confirmed', $config, []);
                $em->persist($queued->markFailed('output_limit'));
                continue;
            }
            $queued = new PrinterOrderRequest(hash('sha256', $scenario), $order->getUuid(), $store->getUuid(), $rule->getUuid(), 'confirmed', $config, $data);
            $em->persist($queued->markProcessed());
            if ($scenario === 'no-job') {
                continue;
            }
            $job = new PrinterJob($device, 1, $definition, $data, 'Receipt', PrinterOrderRequest::jobKey($queued->getRequestKey()), $rule->getUuid());
            $em->persist(match ($scenario) {
                'review' => $job->submitted('unconfirmed'),
                'missing', 'recovered' => $job->failed('offline_test'),
                default => $job->markPrinted(),
            });
            if (in_array($scenario, ['extra', 'recovered'], true)) {
                $em->persist((new PrinterJob($device, 1, $definition, $data, 'Receipt', 'additional-'.$scenario, $rule->getUuid()))->markPrinted());
            }
            // An unrelated admin test job with caller-provided order data is not order printing evidence.
            $em->persist((new PrinterJob($device, 1, $definition, $data, 'Test', 'ad-hoc-'.$scenario))->markPrinted());
        }
        $em->flush();
        $jobCount = $em->getRepository(PrinterJob::class)->count();
        $token = self::getContainer()->get(TokenManager::class)->createAccessToken($admin);
        self::assertContains($this->get()->getStatusCode(), [401, 403]);

        $response = $this->get('?store='.$store->getUuid().'&kind=receipt', $token);
        self::assertSame(200, $response->getStatusCode(), $response->getContent());
        $items = [];
        foreach ($this->data($response)['items'] as $row) {
            $items[$row['order']['uuid']] = $row['audit'];
        }
        self::assertCount(8, $items);
        foreach (['matched' => 'matched', 'extra' => 'extra', 'review' => 'review', 'missing' => 'missing',
            'recovered' => 'matched', 'no-job' => 'missing', 'output-limit' => 'missing', 'no-request' => 'review'] as $scenario => $expected) {
            self::assertSame($expected, $items[$orders[$scenario]->getUuid()]['status'], $scenario);
        }
        self::assertSame(1, $items[$orders['extra']->getUuid()]['extra']);
        self::assertSame(1, $items[$orders['no-job']->getUuid()]['missing']);
        self::assertSame(0, $items[$orders['no-request']->getUuid()]['expected']);
        self::assertSame(['current_rule_gap'], $items[$orders['no-request']->getUuid()]['issues']);
        self::assertSame(['output_limit'], $items[$orders['output-limit']->getUuid()]['issues']);
        self::assertSame(0, $items[$orders['output-limit']->getUuid()]['expected']);

        $trace = $this->data($this->get('/'.$orders['extra']->getUuid(), $token));
        self::assertSame('Test item', $trace['items'][0]['name']);
        self::assertSame('Historical rule', $trace['audit']['rules'][0]['name']);
        self::assertSame('Kitchen receipt', $trace['audit']['rules'][0]['templateName']);
        self::assertSame(['exact', 'snapshot'], array_column($trace['audit']['rules'][0]['tickets'][0]['jobs'], 'link'));
        self::assertSame('Selected item', $trace['audit']['rules'][0]['tickets'][0]['items'][0]['name']);
        self::assertSame(1, $trace['audit']['rules'][0]['tickets'][0]['items'][0]['quantity']);
        self::assertSame([], $trace['audit']['unlinkedJobs']);
        $extraSummary = $items[$orders['extra']->getUuid()];
        self::assertSame($extraSummary, array_intersect_key($trace['audit'], $extraSummary));
        $labelItems = $this->data($this->get('?store='.$store->getUuid().'&kind=label', $token))['items'];
        self::assertCount(1, $labelItems);
        self::assertSame($labelOrder->getUuid(), $labelItems[0]['order']['uuid']);
        self::assertSame('matched', $labelItems[0]['audit']['status']);
        self::assertSame(['label'], $labelItems[0]['audit']['kinds']);
        self::assertSame([], $this->data($this->get('?from=2000-01-01&to=2000-01-01', $token))['items']);
        self::assertSame(422, $this->get('?from=2026-02-31&to=2026-02-31', $token)->getStatusCode());
        self::assertSame('audit-other', $this->data($this->get('/stores?q=audit-other', $token))['items'][0]['code']);
        self::assertSame($jobCount, $em->getRepository(PrinterJob::class)->count());
        self::assertSame(8, $em->getRepository(PrinterOrderRequest::class)->count());

        for ($i = 0; $i < 205; ++$i) {
            $draft = new Order();
            $em->persist($draft);
            $em->persist(new OrderStoreLifecycle($draft->getUuid(), $store->getUuid()));
        }
        $em->flush();
        $queries = self::getContainer()->get('doctrine.debug_data_holder');
        $queries->reset();
        $overview = $this->data($this->get('?store='.$store->getUuid(), $token));
        self::assertCount(214, $overview['items']);
        $requestScans = $snapshotJobQueries = [];
        foreach (array_merge(...array_values($queries->getData())) as $query) {
            if (preg_match('/FROM printer_order_request\b.*\border_uuid IN /i', $query['sql'])) {
                $requestScans[] = $query['sql'];
            }
            if (preg_match('/\btemplate_snapshot\b.*FROM printer_job\b/i', $query['sql'])) {
                $snapshotJobQueries[] = array_values($query['params']);
            }
        }
        self::assertCount(1, $requestScans, 'An overview crossing the old 100-order batch boundaries should scan print requests once.');
        self::assertStringNotContainsString('print_data', $requestScans[0]);
        self::assertStringNotContainsString('configuration', explode('JSON_EXTRACT', $requestScans[0], 2)[0]);
        self::assertCount(1, $snapshotJobQueries);
        self::assertEqualsCanonicalizing(['additional-extra', 'additional-recovered'], $snapshotJobQueries[0], 'Exact dispatches do not need their full snapshots.');
    }

    private function get(string $suffix = '', ?string $token = null): Response
    {
        $request = Request::create(self::PATH.$suffix, 'GET', server: $token === null ? [] : ['HTTP_AUTHORIZATION' => 'Bearer '.$token]);
        $response = self::$kernel->handle($request);
        self::$kernel->terminate($request, $response);
        return $response;
    }

    /** @return array<string, mixed> */
    private function data(Response $response): array
    {
        self::assertSame(200, $response->getStatusCode(), $response->getContent());
        return json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR);
    }
}
