<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\Tests\Integration;

use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Payment\Entity\Invoice;
use App\Trade\Entity\Order;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class AppOrderCancelTest extends KernelTestCase
{
    private EntityManagerInterface $em;
    private User $customer;
    private string $customerToken;

    protected static function getKernelClass(): string
    {
        return Kernel::class;
    }

    protected function setUp(): void
    {
        self::bootKernel();
        $this->em = self::getContainer()->get(EntityManagerInterface::class);
        $tool = new SchemaTool($this->em);
        $metadata = $this->em->getMetadataFactory()->getAllMetadata();
        $tool->dropSchema($metadata);
        $tool->createSchema($metadata);

        $this->customer = (new User())->setUsername('app-cancel-customer')->setEmail('app-cancel@example.test')->setRoles(['ROLE_USER']);
        $this->em->persist($this->customer);
        $this->em->flush();
        $this->customerToken = self::getContainer()->get(TokenManager::class)->createAccessToken($this->customer);
    }

    public function testConfirmedOrderCannotBeCancelledThroughCustomerEndpoint(): void
    {
        $order = $this->createOrder(Order::STATUS_CONFIRMED);
        $invoice = (new Invoice())
            ->setPayer($this->customer)
            ->setStatus(Invoice::STATUS_PENDING)
            ->setAmount(1000)
            ->setCurrency('CNY')
            ->setSourceType('trade_order')
            ->setSourceId($order->getUuid())
            ->setScene(Invoice::SCENE_ORDER)
            ->setPayment(Invoice::PAYMENT_MOCK);
        $order->setInvoiceId($invoice->getUuid())
            ->setInvoiceNo($invoice->getOutTradeNo())
            ->setPaymentStatus(Invoice::STATUS_PENDING)
            ->setPaymentMethod(Invoice::PAYMENT_MOCK);
        $this->em->persist($invoice);
        $this->em->flush();

        $response = $this->post('/api/v1/app/orders/'.$order->getUuid().'/cancel', $this->customerToken);
        self::assertSame(Response::HTTP_BAD_REQUEST, $response->getStatusCode(), $response->getContent());
        $content = json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR);
        self::assertSame(400, $content['code']);
        self::assertSame('Order cannot be cancelled in current status.', $content['message']);

        $this->em->clear();
        $stored = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $order->getUuid()]);
        self::assertInstanceOf(Order::class, $stored);
        self::assertSame(Order::STATUS_CONFIRMED, $stored->getStatus());
        self::assertNull($stored->getCancelledAt());
        self::assertSame($invoice->getUuid(), $stored->getInvoiceId());
        $storedInvoice = $this->em->getRepository(Invoice::class)->findOneBy(['uuid' => $invoice->getUuid()]);
        self::assertInstanceOf(Invoice::class, $storedInvoice);
        self::assertSame(Invoice::STATUS_PENDING, $storedInvoice->getStatus());
    }

    public function testPendingOrderStillCancelsThroughCustomerEndpoint(): void
    {
        $order = $this->createOrder(Order::STATUS_PENDING);

        $response = $this->post('/api/v1/app/orders/'.$order->getUuid().'/cancel', $this->customerToken);
        self::assertSame(Response::HTTP_OK, $response->getStatusCode(), $response->getContent());
        $content = json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR);
        self::assertSame(0, $content['code']);
        self::assertSame(Order::STATUS_CANCELLED, $content['data']['status']);

        $this->em->clear();
        $stored = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $order->getUuid()]);
        self::assertInstanceOf(Order::class, $stored);
        self::assertSame(Order::STATUS_CANCELLED, $stored->getStatus());
    }

    public function testAdministratorCancellationStillAcceptsConfirmedOrder(): void
    {
        $order = $this->createOrder(Order::STATUS_CONFIRMED);
        $admin = (new User())->setUsername('app-cancel-admin')->setEmail('app-cancel-admin@example.test')->setRoles(['ROLE_ADMIN']);
        $this->em->persist($admin);
        $this->em->flush();
        $token = self::getContainer()->get(TokenManager::class)->createAccessToken($admin);

        $response = $this->post('/api/v1/manage/orders/'.$order->getUuid().'/do/cancel', $token);
        self::assertSame(Response::HTTP_OK, $response->getStatusCode(), $response->getContent());

        $this->em->clear();
        $stored = $this->em->getRepository(Order::class)->findOneBy(['uuid' => $order->getUuid()]);
        self::assertInstanceOf(Order::class, $stored);
        self::assertSame(Order::STATUS_CANCELLED, $stored->getStatus());
    }

    private function createOrder(string $status): Order
    {
        $order = (new Order())
            ->setUser($this->customer)
            ->setStatus($status)
            ->setTotalAmount(1000)
            ->setCurrency('CNY');
        $this->em->persist($order);
        $this->em->flush();

        return $order;
    }

    private function post(string $url, string $token): Response
    {
        return self::$kernel->handle(Request::create($url, 'POST', server: [
            'HTTP_AUTHORIZATION' => 'Bearer '.$token,
            'CONTENT_TYPE' => 'application/json',
        ]));
    }
}
