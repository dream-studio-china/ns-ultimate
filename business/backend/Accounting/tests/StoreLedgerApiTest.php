<?php

declare(strict_types=1);

namespace NsUltimate\Business\Accounting\Tests;

use App\Authorization\Entity\Assignment;
use App\Authorization\Entity\Role;
use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use App\Identity\Security\TokenManager;
use App\Store\Entity\Membership;
use App\Store\Entity\Store;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use NsUltimate\Integration\Backend\Kernel;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class StoreLedgerApiTest extends KernelTestCase
{
    protected static function getKernelClass(): string { return Kernel::class; }

    public function testStoreReadersAndWritersStayWithinTheBoundStore(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $metadata = $em->getMetadataFactory()->getAllMetadata();
        $tool = new SchemaTool($em);
        $tool->dropSchema($metadata);
        $tool->createSchema($metadata);
        $seed = new CommandTester((new Application(self::$kernel))->find('app:accounting:seed-authorization'));
        self::assertSame(0, $seed->execute([]));
        $readerRole = $em->getRepository(Role::class)->findOneBy(['code' => 'store_accounting_reader']);
        $writerRole = $em->getRepository(Role::class)->findOneBy(['code' => 'store_accounting_writer']);
        $managerRole = $em->getRepository(Role::class)->findOneBy(['code' => 'store_accounting_manager']);
        self::assertNotNull($readerRole);
        self::assertNotNull($writerRole);
        self::assertNotNull($managerRole);
        $a = new Store('ledger-a', 'Ledger A');
        $b = new Store('ledger-b', 'Ledger B');
        $c = new Store('ledger-c', 'Ledger C');
        $manager = (new User())->setUsername('ledger-manager')->setEmail('ledger-manager@example.test');
        $sharedManager = (new User())->setUsername('shared-manager')->setEmail('shared-manager@example.test');
        $writer = (new User())->setUsername('ledger-writer')->setEmail('ledger-writer@example.test');
        $storeManager = (new User())->setUsername('store-manager')->setEmail('store-manager@example.test');
        $otherWriter = (new User())->setUsername('other-writer')->setEmail('other-writer@example.test');
        $head = (new User())->setUsername('ledger-head')->setEmail('ledger-head@example.test')->setRoles(['ROLE_ADMIN']);
        foreach ([$a, $b, $c, $manager, $sharedManager, $writer, $storeManager, $otherWriter, $head,
            new Membership($a, $manager->getUuid(), Membership::ROLE_MANAGER),
            new Membership($c, $sharedManager->getUuid(), Membership::ROLE_MANAGER),
            new Membership($c, $writer->getUuid(), Membership::ROLE_MANAGER),
            new Membership($c, $storeManager->getUuid(), Membership::ROLE_MANAGER),
            new Membership($b, $otherWriter->getUuid(), Membership::ROLE_MANAGER),
            new Assignment($readerRole, $sharedManager->getUuid(), Assignment::SCOPE_STORE, $c->getUuid()),
            new Assignment($writerRole, $writer->getUuid(), Assignment::SCOPE_STORE, $c->getUuid()),
            new Assignment($managerRole, $storeManager->getUuid(), Assignment::SCOPE_STORE, $c->getUuid()),
            new Assignment($writerRole, $otherWriter->getUuid(), Assignment::SCOPE_STORE, $b->getUuid()),
            new Assignment($readerRole, $manager->getUuid(), Assignment::SCOPE_STORE, $a->getUuid()),
        ] as $record) {
            $em->persist($record);
        }
        $em->flush();
        $tokens = self::getContainer()->get(TokenManager::class);
        $headToken = $tokens->createAccessToken($head);
        $managerToken = $tokens->createAccessToken($manager);
        $sharedToken = $tokens->createAccessToken($sharedManager);
        $writerToken = $tokens->createAccessToken($writer);
        $storeManagerToken = $tokens->createAccessToken($storeManager);
        $otherWriterToken = $tokens->createAccessToken($otherWriter);
        $finance = '/finance/accounting';
        $initial = ['entity' => 'Fixture ledger', 'currency' => 'CNY', 'scale' => 2, 'timezone' => 'UTC', 'opening_date' => '2026-01-01'];
        $this->data($this->call($finance.'/books', $headToken, $initial));
        $books = [];
        $journals = [];
        foreach ([$a, $b] as $i => $store) {
            $params = $initial + ['store_uuid' => $store->getUuid()];
            $book = $this->data($this->call($finance.'/books', $headToken, $params));
            self::assertSame($book['id'], $this->data($this->call($finance.'/books', $headToken, $params))['id']);
            $path = $finance.'/book/'.$book['id'];
            $books[] = $path;
            self::assertSame($store->getUuid(), $this->data($this->call($path.'/workspace', $headToken))['book']['store_uuid']);
            foreach (['CASH' => ['asset', 'debit'], 'EQUITY' => ['equity', 'credit']] as $code => [$class, $side]) {
                $this->data($this->call($path.'/ledger-accounts', $headToken, [
                    'code' => $code, 'name' => $code, 'classification' => $class, 'normal_side' => $side, 'active' => true, 'postable' => true,
                ]));
            }
            $this->data($this->call($path.'/commands/approve-zero-opening', $headToken, ['reason' => 'Fixture', 'command_id' => UUID::v4()]));
            $amount = (string) ($i + 1);
            $journal = $this->data($this->call($path.'/journals', $headToken, [
                'origin' => 'manual', 'summary' => 'Fixture book '.$i, 'accounting_date' => '2026-01-01', 'evidence' => 'Restricted',
                'attachments' => ['https://example.test/fixture.pdf'], 'metadata' => ['ref' => 'restricted'],
                'lines' => [['account_code' => 'CASH', 'side' => 'debit', 'amount' => $amount],
                            ['account_code' => 'EQUITY', 'side' => 'credit', 'amount' => $amount]],
            ]));
            $journals[] = $journal['id'];
            self::assertSame('2026-1', $this->data($this->call($path.'/commands/post', $headToken, [
                'id' => $journal['id'], 'revision' => $journal['revision'], 'command_id' => UUID::v4(),
            ]))['number']);
        }
        $own = '/store/'.$a->getUuid().'/accounting';
        $other = '/store/'.$b->getUuid().'/accounting';
        $range = '?from=2026-01-01&to=2026-01-31&account=CASH';
        self::assertSame($a->getUuid(), $this->data($this->call($own.'/workspace', $managerToken))['book']['store_uuid']);
        self::assertSame([$journals[0]], array_column($this->data($this->call($own.'/journals', $managerToken)), 'id'));
        $detail = $this->data($this->call($own.'/journals/'.$journals[0], $managerToken));
        foreach (['metadata', 'evidence'] as $field) {
            self::assertArrayNotHasKey($field, $detail);
        }
        self::assertSame(['https://example.test/fixture.pdf'], $detail['attachments']);
        self::assertSame(404, $this->call($own.'/journals/'.$journals[1], $managerToken)->getStatusCode());
        self::assertSame(403, $this->call($other.'/journals', $managerToken)->getStatusCode());
        self::assertSame(403, $this->call($other.'/reports/ledger/csv'.$range, $managerToken)->getStatusCode());
        self::assertSame(400, $this->call($own.'/reports/ledger/csv'.$range.'&book_id=1', $managerToken)->getStatusCode());
        self::assertSame(403, $this->call($finance.'/workspace', $managerToken)->getStatusCode());
        self::assertSame([], $this->data($this->call($finance.'/journals', $headToken)));
        self::assertSame('1', $this->data($this->call($own.'/reports/ledger'.$range, $managerToken))[0]['amount']);
        self::assertSame('1', $this->data($this->call($own.'/reports/trial?from=2026-01-01&to=2026-01-31', $managerToken))[0]['closing_debit']);
        $csv = $this->call($own.'/reports/ledger/csv'.$range, $managerToken);
        self::assertSame(200, $csv->getStatusCode());
        self::assertStringContainsString($journals[0], $csv->getContent());
        self::assertStringNotContainsString($journals[1], $csv->getContent());
        self::assertSame(403, $this->call($own.'/journals', $managerToken, [])->getStatusCode());

        $shared = $books[0];
        $binding = ['store_uuid' => $c->getUuid()];
        $sharedStore = '/store/'.$c->getUuid().'/accounting';
        self::assertSame(404, $this->call($sharedStore.'/workspace', $sharedToken)->getStatusCode());
        self::assertSame(403, $this->call($finance.'/available-stores', $managerToken)->getStatusCode());
        $available = $this->data($this->call($finance.'/available-stores?q=LEDGER', $headToken));
        self::assertSame([['uuid' => $c->getUuid(), 'code' => 'ledger-c', 'name' => 'Ledger C']], $available['stores']);
        self::assertSame([], $this->data($this->call($finance.'/available-stores?q=%25', $headToken))['stores']);
        self::assertSame(409, $this->call($shared.'/commands/bind-store', $headToken, ['store_uuid' => $b->getUuid()])->getStatusCode());
        self::assertSame($binding, $this->data($this->call($shared.'/commands/bind-store', $headToken, $binding)));
        self::assertSame($binding, $this->data($this->call($shared.'/commands/bind-store', $headToken, $binding)));
        self::assertSame([], $this->data($this->call($finance.'/available-stores?q=ledger-c', $headToken))['stores']);
        self::assertSame(409, $this->call($finance.'/books', $headToken, $initial + $binding)->getStatusCode());
        self::assertSame($c->getUuid(), $this->data($this->call($sharedStore.'/workspace', $sharedToken))['book']['store_uuid']);

        $draft = ['origin' => 'manual', 'summary' => 'Shared ledger fixture', 'accounting_date' => '2026-01-05',
            'lines' => [['account_code' => 'CASH', 'side' => 'debit', 'amount' => '7'], ['account_code' => 'EQUITY', 'side' => 'credit', 'amount' => '7']]];
        self::assertSame(409, $this->call($shared.'/journals', $headToken, $draft + ['store_uuid' => $b->getUuid()])->getStatusCode());
        $cJournal = $this->data($this->call($shared.'/journals', $headToken, $draft + $binding));
        $hqJournal = $this->data($this->call($shared.'/journals', $headToken, $draft));
        self::assertSame($c->getUuid(), $cJournal['store_uuid']);
        self::assertNull($hqJournal['store_uuid']);
        foreach ([$cJournal, $hqJournal] as $offset => $entry) {
            self::assertSame('2026-'.($offset + 2), $this->data($this->call($shared.'/commands/post', $headToken, [
                'id' => $entry['id'], 'revision' => $entry['revision'], 'command_id' => UUID::v4(),
            ]))['number']);
        }
        self::assertCount(3, $this->data($this->call($shared.'/journals', $headToken)));
        self::assertSame([$journals[0]], array_column($this->data($this->call($own.'/journals', $managerToken)), 'id'));
        self::assertSame([$cJournal['id']], array_column($this->data($this->call($sharedStore.'/journals', $sharedToken)), 'id'));
        self::assertSame(403, $this->call($sharedStore.'/reports/ledger/csv'.$range, $managerToken)->getStatusCode());
        self::assertSame(404, $this->call($own.'/journals/'.$cJournal['id'], $managerToken)->getStatusCode());
        self::assertSame(404, $this->call($sharedStore.'/journals/'.$hqJournal['id'], $sharedToken)->getStatusCode());
        $later = '?from=2026-01-06&to=2026-01-31';
        $trial = $this->data($this->call($own.'/reports/trial'.$later, $managerToken));
        self::assertSame('1', $trial[0]['opening_debit']);
        $trial = $this->data($this->call($sharedStore.'/reports/trial'.$later, $sharedToken));
        self::assertSame('7', $trial[0]['opening_debit']);
        $csv = $this->call($sharedStore.'/reports/ledger/csv'.$range, $sharedToken);
        self::assertSame(200, $csv->getStatusCode());
        self::assertStringContainsString($cJournal['id'], $csv->getContent());
        self::assertStringNotContainsString($journals[0], $csv->getContent());
        self::assertStringNotContainsString($hqJournal['id'], $csv->getContent());

        $reversed = $this->data($this->call($shared.'/commands/reverse', $headToken, [
            'id' => $cJournal['id'], 'accounting_date' => '2026-01-07', 'reason' => 'Fixture reversal', 'command_id' => UUID::v4(),
        ]));
        self::assertSame($c->getUuid(), $this->data($this->call($sharedStore.'/journals/'.$reversed['id'], $sharedToken))['store_uuid']);
        self::assertSame(404, $this->call($own.'/journals/'.$reversed['id'], $managerToken)->getStatusCode());

        $quickBase = ['accounting_date' => '2026-01-08', 'summary' => 'Store freight',
            'lines' => [['account_code' => 'EQUITY', 'side' => 'debit', 'amount' => '12000'], ['account_code' => 'CASH', 'side' => 'credit', 'amount' => '12000']]];
        $storeMetadata = ['schema' => 1, 'data' => [
            'template' => 'store_expense',
            'category' => ['code' => 'EQUITY', 'name' => 'Equity', 'classification' => 'expense'],
            'purchase' => ['item' => 'Coffee beans', 'quantity' => '2.5', 'unit' => 'kg', 'baseUnit' => 'g', 'baseQuantity' => '2500', 'unitPrice' => '0.048'],
            'reference' => 'INV-1',
        ]];
        $attachments = ['https://example.test/delivery.pdf'];
        $quickDraft = $quickBase + ['metadata' => $storeMetadata, 'attachments' => $attachments];
        self::assertSame(403, $this->call($sharedStore.'/journals', $sharedToken, $quickDraft)->getStatusCode());
        self::assertSame(403, $this->call('/store/'.$a->getUuid().'/accounting/journals', $writerToken, $quickDraft)->getStatusCode());
        self::assertSame(400, $this->call($sharedStore.'/journals', $writerToken, $quickDraft + ['store_uuid' => $a->getUuid()])->getStatusCode());
        foreach ([
            ['metadata' => []],
            ['metadata' => ['ref' => 'missing-envelope']],
            ['metadata' => ['schema' => '1', 'data' => []]],
            ['metadata' => ['schema' => 1, 'data' => ['blob' => str_repeat('a', 8200)]]],
            ['attachments' => 'not-an-array'],
            ['attachments' => ['not-a-url']],
            ['attachments' => array_fill(0, 21, 'https://example.test/a.pdf')],
        ] as $invalid) {
            self::assertSame(400, $this->call($sharedStore.'/journals', $writerToken, $quickBase + $invalid)->getStatusCode());
        }
        $created = $this->data($this->call($sharedStore.'/journals', $writerToken, $quickDraft + ['command_id' => UUID::v4()]));
        self::assertSame('draft', $created['state']);
        self::assertSame($c->getUuid(), $created['store_uuid']);
        self::assertSame('2026-01-08', $created['accounting_date']);
        self::assertSame(['12000', '12000'], array_column($created['lines'], 'amount'));
        self::assertSame(1, $created['metadata']['schema']);
        self::assertSame('INV-1', $created['metadata']['data']['reference']);
        self::assertSame('0.048', $created['metadata']['data']['purchase']['unitPrice']);
        self::assertSame($attachments, $created['attachments']);
        self::assertArrayNotHasKey('cash_source_uuid', $created);
        $storeDetail = $this->data($this->call($sharedStore.'/journals/'.$created['id'], $sharedToken));
        self::assertSame('INV-1', $storeDetail['metadata']['data']['reference']);
        self::assertSame($attachments, $storeDetail['attachments']);
        self::assertArrayNotHasKey('evidence', $storeDetail);
        $sameCommand = ['command_id' => UUID::v4()];
        $retried = $this->data($this->call($sharedStore.'/journals', $writerToken, $quickDraft + $sameCommand));
        $replay = $this->data($this->call($sharedStore.'/journals', $writerToken, $quickDraft + $sameCommand));
        self::assertSame($retried['id'], $replay['id']);
        self::assertSame(409, $this->call($sharedStore.'/journals', $writerToken, ['summary' => 'Changed'] + $quickDraft + $sameCommand)->getStatusCode());
        $changedMetadata = $storeMetadata;
        $changedMetadata['data']['reference'] = 'INV-2';
        self::assertSame(409, $this->call($sharedStore.'/journals', $writerToken, $quickBase + ['metadata' => $changedMetadata] + $sameCommand)->getStatusCode());
        self::assertSame(403, $this->call($sharedStore.'/journals/'.$retried['id'].'/post', $writerToken, ['revision' => $retried['revision'], 'command_id' => UUID::v4()])->getStatusCode());
        self::assertSame(404, $this->call($sharedStore.'/journals/'.$hqJournal['id'].'/post', $storeManagerToken, ['revision' => $hqJournal['revision'], 'command_id' => UUID::v4()])->getStatusCode());
        $postInput = ['revision' => $retried['revision'], 'command_id' => UUID::v4()];
        $posted = $this->data($this->call($sharedStore.'/journals/'.$retried['id'].'/post', $storeManagerToken, $postInput));
        self::assertSame('posted', $posted['state']);
        self::assertNotNull($posted['number']);
        self::assertSame('INV-1', $posted['metadata']['data']['reference']);
        self::assertSame($attachments, $posted['attachments']);
        self::assertSame($posted['id'], $this->data($this->call($sharedStore.'/journals/'.$retried['id'].'/post', $storeManagerToken, $postInput))['id']);
        self::assertSame(409, $this->call($sharedStore.'/journals/'.$retried['id'].'/void', $storeManagerToken, [
            'revision' => $posted['revision'], 'reason' => 'Cannot void posted', 'command_id' => UUID::v4(),
        ])->getStatusCode());

        $toVoid = $this->data($this->call($sharedStore.'/journals', $writerToken, ['summary' => 'Duplicate'] + $quickDraft));
        $voidInput = ['revision' => $toVoid['revision'], 'reason' => 'Duplicate entry', 'command_id' => UUID::v4()];
        $voided = $this->data($this->call($sharedStore.'/journals/'.$toVoid['id'].'/void', $writerToken, $voidInput));
        self::assertSame('voided', $voided['state']);
        self::assertSame(404, $this->call('/store/'.$b->getUuid().'/accounting/journals/'.$toVoid['id'].'/void', $otherWriterToken, $voidInput)->getStatusCode());

        $unbind = ['reason' => 'Incorrect assignment', 'command_id' => UUID::v4()];
        self::assertSame(409, $this->call($shared.'/commands/unbind-store', $headToken, ['id' => $c->getUuid()] + $unbind)->getStatusCode());
        $temporary = new Store('ledger-temp', 'Temporary binding');
        $em->persist($temporary);
        $em->flush();
        $temporaryUuid = $temporary->getUuid();
        $this->data($this->call($shared.'/commands/bind-store', $headToken, ['store_uuid' => $temporaryUuid]));
        $unbind += ['id' => $temporaryUuid];
        self::assertSame(403, $this->call($shared.'/commands/unbind-store', $writerToken, $unbind)->getStatusCode());
        self::assertSame(['id' => $temporaryUuid], $this->data($this->call($shared.'/commands/unbind-store', $headToken, $unbind)));
        $this->data($this->call($books[1].'/commands/bind-store', $headToken, ['store_uuid' => $temporaryUuid]));
        self::assertSame(['id' => $temporaryUuid], $this->data($this->call($shared.'/commands/unbind-store', $headToken, $unbind)));
        self::assertContains($temporaryUuid, $this->data($this->call($books[1].'/workspace', $headToken))['store_uuids']);

        $voidStore = new Store('ledger-void', 'Voided journal store');
        $em->persist($voidStore);
        $em->flush();
        $voidUuid = $voidStore->getUuid();
        $this->data($this->call($shared.'/commands/bind-store', $headToken, ['store_uuid' => $voidUuid]));
        $voidDraft = $this->data($this->call($shared.'/journals', $headToken, $draft + ['store_uuid' => $voidUuid]));
        self::assertSame($voidUuid, $voidDraft['store_uuid']);
        self::assertSame(409, $this->call($shared.'/commands/unbind-store', $headToken, [
            'id' => $voidUuid, 'reason' => 'Move store to correct book', 'command_id' => UUID::v4(),
        ])->getStatusCode());
        $this->data($this->call($shared.'/commands/void-draft', $headToken, [
            'id' => $voidDraft['id'], 'revision' => $voidDraft['revision'], 'reason' => 'Remove test draft', 'command_id' => UUID::v4(),
        ]));
        self::assertSame(['id' => $voidUuid], $this->data($this->call($shared.'/commands/unbind-store', $headToken, [
            'id' => $voidUuid, 'reason' => 'Move store to correct book', 'command_id' => UUID::v4(),
        ])));
        self::assertContains($voidUuid, array_column($this->data($this->call($finance.'/available-stores?q=ledger-void', $headToken))['stores'], 'uuid'));
        $this->data($this->call($books[1].'/commands/bind-store', $headToken, ['store_uuid' => $voidUuid]));
        self::assertContains($voidUuid, $this->data($this->call($books[1].'/workspace', $headToken))['store_uuids']);
    }

    private function call(string $path, string $token, ?array $body = null, string $method = ''): Response
    {
        return self::$kernel->handle(Request::create('/api/v1'.$path, $method !== '' ? $method : ($body === null ? 'GET' : 'POST'),
            server: ['HTTP_AUTHORIZATION' => 'Bearer '.$token, 'CONTENT_TYPE' => 'application/json'],
            content: $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR)));
    }

    private function data(Response $response): array
    {
        self::assertContains($response->getStatusCode(), [200, 201], $response->getContent());

        return json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR)['data'];
    }
}
