<?php

declare(strict_types=1);

namespace NsUltimate\Business\Accounting\Controller\Store;

use App\Core\Controller\RestController;
use App\Core\Utils\UUID;
use App\Identity\Entity\User;
use App\Store\Entity\Store;
use App\Store\Service\StoreServiceInterface;
use App\Store\View\StoreScopedAuthorizationApiMixin;
use NsUltimate\Business\Accounting\Controller\LedgerControllerSupport;
use NsUltimate\Business\Accounting\Controller\LedgerCsv;
use NsUltimate\Business\Accounting\Repository\LedgerReadRepository;
use NsUltimate\Business\Accounting\Service\JournalEntryService;
use NsUltimate\Business\Accounting\Service\LedgerCommands;
use NsUltimate\Business\Accounting\Service\LedgerError;
use NsUltimate\Business\Accounting\Service\LedgerInput;
use NsUltimate\Business\Accounting\Service\LedgerPage;
use NsUltimate\Business\Accounting\Service\LedgerWorkspace;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

#[Route('/store/{scopeId}/accounting', name: 'ledger_', requirements: ['scopeId' => '[0-9a-fA-F-]{36}'])]
final class StoreLedgerController extends RestController
{
    use StoreScopedAuthorizationApiMixin, LedgerControllerSupport;

    public function __construct(
        private readonly StoreServiceInterface $stores,
        private readonly LedgerWorkspace $workspace,
        private readonly JournalEntryService $journals,
        private readonly LedgerReadRepository $queries,
        private readonly LedgerCommands $commands,
    ) {}

    #[Route('/workspace', name: 'workspace', methods: ['GET'])]
    public function workspace(Request $request): Response
    {
        [$id, $uuid] = $this->authorizedScope();
        LedgerInput::fields($this->ledgerParameters($request));

        $workspace = $this->workspace->setup($id);
        $workspace['book']['store_uuid'] = $uuid;

        return $this->success((object) $workspace);
    }

    #[Route('/journals', name: 'journals', methods: ['GET'])]
    public function journals(Request $request): Response
    {
        [$id, $uuid] = $this->authorizedScope();
        $params = $this->ledgerParameters($request);
        [$page, $limit] = LedgerPage::window($params);

        return $this->success($this->journals->registerPage($this->journals->registerQuery($params, $id, $uuid), $page, $limit));
    }

    #[Route('/journals', name: 'journal_create', methods: ['POST'])]
    public function createJournal(Request $request): Response
    {
        [$bookId, $uuid] = $this->authorizedScope('store:accounting:write');
        $user = $this->ledgerUser();
        $data = $this->ledgerPayload($request);
        LedgerInput::fields($data, 'accounting_date', 'summary', 'lines', 'attachments', 'metadata', 'command_id');
        $command = $data['command_id'] ?? UUID::v4();
        $result = $this->commands->execute($user->getUuid(), 'create-draft', [
            'origin' => 'manual',
            'accounting_date' => $data['accounting_date'] ?? null,
            'summary' => $data['summary'] ?? null,
            'lines' => $data['lines'] ?? null,
            'evidence' => '',
            'attachments' => $data['attachments'] ?? [],
            'metadata' => LedgerInput::storeMetadata($data['metadata'] ?? (object) []),
            'store_uuid' => $uuid,
            'command_id' => $command,
        ], $bookId, null, $uuid);

        return $this->success((object) $this->queries->journal($result['id'], false, $bookId, $uuid), status: 201);
    }

    #[Route('/journals/{id}', name: 'journal', requirements: ['id' => '[0-9a-fA-F-]{36}'], methods: ['GET'])]
    public function journal(string $id, Request $request): Response
    {
        [$bookId, $uuid] = $this->authorizedScope();
        LedgerInput::fields($this->ledgerParameters($request));

        return $this->success((object) $this->queries->journal($id, false, $bookId, $uuid));
    }

    #[Route('/journals/{id}/post', name: 'journal_post', requirements: ['id' => '[0-9a-fA-F-]{36}'], methods: ['POST'])]
    public function postJournal(string $id, Request $request): Response
    {
        [$bookId, $uuid] = $this->authorizedScope('store:accounting:post');
        $user = $this->ledgerUser();
        $id = LedgerInput::uuid($id);
        $data = $this->ledgerPayload($request);
        LedgerInput::fields($data, 'revision', 'command_id');
        $this->commands->execute($user->getUuid(), 'post', [
            'id' => $id,
            'revision' => $data['revision'] ?? null,
            'command_id' => $data['command_id'] ?? UUID::v4(),
        ], $bookId, null, $uuid);

        return $this->success((object) $this->queries->journal($id, false, $bookId, $uuid));
    }

    #[Route('/journals/{id}/void', name: 'journal_void', requirements: ['id' => '[0-9a-fA-F-]{36}'], methods: ['POST'])]
    public function voidJournal(string $id, Request $request): Response
    {
        [$bookId, $uuid] = $this->authorizedScope('store:accounting:write');
        $user = $this->ledgerUser();
        $id = LedgerInput::uuid($id);
        $data = $this->ledgerPayload($request);
        LedgerInput::fields($data, 'revision', 'reason', 'command_id');
        $this->commands->execute($user->getUuid(), 'void-draft', [
            'id' => $id,
            'revision' => $data['revision'] ?? null,
            'reason' => $data['reason'] ?? null,
            'command_id' => $data['command_id'] ?? UUID::v4(),
        ], $bookId, null, $uuid);

        return $this->success((object) $this->queries->journal($id, false, $bookId, $uuid));
    }

    #[Route('/reports/{kind}', name: 'report', methods: ['GET'])]
    public function report(string $kind, Request $request): Response
    {
        [$id, $uuid] = $this->authorizedScope();
        $data = $this->queries->report($kind, $this->ledgerParameters($request), bookId: $id, storeUuid: $uuid);
        $context = array_intersect_key($data, array_flip(['cutoff', 'currency', 'scale', 'opening', 'totals']));

        return $this->success(new LedgerPage($data['rows'], $data['total'], $data['page'], $data['limit'], ['report' => ['kind' => $kind] + $context]));
    }

    #[Route('/reports/{kind}/csv', name: 'export', methods: ['GET'])]
    public function export(string $kind, Request $request): Response
    {
        [$id, $uuid] = $this->authorizedScope();

        return LedgerCsv::response($kind, $this->queries->report($kind, $this->ledgerParameters($request), true, $id, $uuid));
    }

    private function ledgerUser(): User
    {
        $user = $this->getUser();
        if (!$user instanceof User) {
            throw new LedgerError('authentication_required', 401);
        }

        return $user;
    }

    /** @return array{int, string} */
    private function authorizedScope(string ...$permissions): array
    {
        try {
            $store = $this->storeForAuthorization();
            $this->denyAccessUnlessGranted('store:accounting:read', $store);
            foreach ($permissions as $permission) {
                $this->denyAccessUnlessGranted($permission, $store);
            }
        } catch (AccessDeniedException) {
            throw new LedgerError('finance_access_required', 403);
        }

        $uuid = $store->getUuid();

        return [$this->workspace->forStore($uuid), $uuid];
    }

    protected function storeScopedFilter(Store $store): array { return ['book' => $this->workspace->forStore($store->getUuid()), 'storeUuid' => $store->getUuid()]; }
    protected function storeService(): StoreServiceInterface { return $this->stores; }
}
