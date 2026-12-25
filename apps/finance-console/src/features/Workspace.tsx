import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Home, Landmark, LogOut, ReceiptText, RefreshCw, Scale, Store, UserRound, WalletCards, WifiOff } from 'lucide-react'
import { ApiError, type ApiClient } from '../api/client'
import { readWorkspace } from '../api/finance'
import type { FinanceWorkspace, BoundStore, PurchaseEntryMode } from '../domain/ledger'
import { isUuid } from '../domain/ledger'
import { visibleWorkspacePages } from '../domain/capabilities'
import { useI18n, type MessageKey } from '../i18n'
import { Button, CopyButton, EmptyState, ErrorNotice, IconButton, LanguageToggle, LoadingState, Notice, Sheet } from '../ui'
import { useOnline } from '../shared/use-online'
import { useAi } from './AiContext'
import { AiSettingsSheet } from './AiSettingsSheet'
import { HomePage } from './HomePage'
import { PurchasePage } from './PurchasePage'
import { ReconcilePage } from './ReconcilePage'
import { JournalDetailPage } from './JournalDetailPage'
import { MinePage } from './MinePage'
import { WriteLockContext } from './WriteLock'

export type Scope = 'hq' | 'store'
export type WorkspacePage = 'home' | 'purchase' | 'reconcile' | 'mine'
type Profile = { uuid: string; username?: string | null; email?: string | null; roles: string[] }

interface WorkspaceProps {
  client: ApiClient
  profile: Profile
  bookId: number
  initialScope: Scope | null
  initialStore: string | null
  initialPage?: string | null
  initialJournal: string | null
  onSwitchBook: () => void
  onLogout: () => void
}

const pageMeta: Record<WorkspacePage, { icon: typeof Home; key: MessageKey }> = {
  home: { icon: Home, key: 'home' },
  purchase: { icon: ReceiptText, key: 'purchase' },
  reconcile: { icon: Scale, key: 'reconciliation' },
  mine: { icon: UserRound, key: 'mine' },
}

function useStoreChoices(workspace: FinanceWorkspace | null): BoundStore[] {
  return useMemo(() => {
    if (!workspace) return []
    const byUuid = new Map((workspace.stores ?? []).map((store) => [store.uuid, store]))
    return workspace.store_uuids.map((uuid) => byUuid.get(uuid) ?? { uuid })
  }, [workspace])
}

function storeLabel(store: BoundStore): string {
  return store.name ? `${store.name}${store.code ? ` · ${store.code}` : ''}` : store.uuid
}

export function Workspace({ client, profile, bookId, initialScope, initialStore, initialPage, initialJournal, onSwitchBook, onLogout }: WorkspaceProps) {
  const { t } = useI18n()
  const online = useOnline()
  const { openSettings } = useAi()
  const safeInitialStore = initialStore && isUuid(initialStore) ? initialStore : null
  const safeInitialPage: WorkspacePage = initialPage === 'purchase' || initialPage === 'mine' ? initialPage : 'home'
  const [workspace, setWorkspace] = useState<FinanceWorkspace | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [scope, setScope] = useState<Scope | null>(initialScope)
  const [storeUuid, setStoreUuid] = useState<string | null>(null)
  const [page, setPage] = useState<WorkspacePage>(safeInitialPage)
  const [purchaseEntryMode, setPurchaseEntryMode] = useState<PurchaseEntryMode | null>(null)
  const [journalId, setJournalId] = useState<string | null>(initialScope && initialJournal && isUuid(initialJournal) ? initialJournal : null)
  const [dataVersion, setDataVersion] = useState(0)
  const [storePickerOpen, setStorePickerOpen] = useState(false)
  const [writeLocks, setWriteLocks] = useState(0)
  const beginWrite = useCallback(() => {
    setWriteLocks((count) => count + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      setWriteLocks((count) => Math.max(0, count - 1))
    }
  }, [])
  const writeLocked = writeLocks > 0
  const lockValue = useMemo(() => ({ locked: writeLocked, begin: beginWrite }), [beginWrite, writeLocked])
  const selection = useRef({ scope, storeUuid })
  const lastForbiddenReload = useRef(0)
  useEffect(() => { selection.current = { scope, storeUuid } }, [scope, storeUuid])

  useEffect(() => {
    client.setForbiddenHandler(() => {
      // A persistent 403 must not trap the workspace in an endless reload loop.
      const now = Date.now()
      if (now - lastForbiddenReload.current < 3000) return
      lastForbiddenReload.current = now
      setReloadNonce((value) => value + 1)
      setDataVersion((value) => value + 1)
    })
    return () => { client.setForbiddenHandler(() => {}) }
  }, [client])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError(null)
    void readWorkspace(client, bookId, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return
      setWorkspace(result)
      const boundStores = result.store_uuids
      const current = selection.current
      if (initialScope === 'store' && safeInitialStore && boundStores.includes(safeInitialStore)) {
        setStoreUuid(safeInitialStore)
      } else if (boundStores.length === 1 && (current.scope === null || (current.scope === 'store' && !current.storeUuid))) {
        // A book bound to exactly one store enters that store ledger directly; writes still send its UUID explicitly.
        setScope('store')
        setStoreUuid(boundStores[0]!)
      } else {
        setStoreUuid((store) => store && boundStores.includes(store) ? store : null)
      }
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      setLoadError(error)
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => { controller.abort() }
  }, [bookId, client, initialScope, reloadNonce, safeInitialStore])

  const hasRead = Boolean(workspace?.capabilities.includes('read'))
  const stores = useStoreChoices(workspace)
  const currentStore = stores.find((entry) => entry.uuid === storeUuid) ?? null

  const navigate = useCallback((next: WorkspacePage, options: { purchaseEntryMode?: PurchaseEntryMode } = {}) => {
    setJournalId(null)
    setPurchaseEntryMode(next === 'purchase' ? options.purchaseEntryMode ?? null : null)
    setPage(next)
  }, [])

  const visiblePages = useMemo<WorkspacePage[]>(() => visibleWorkspacePages(workspace?.capabilities ?? [], scope, storeUuid), [scope, storeUuid, workspace?.capabilities])

  useEffect(() => {
    // Wait for the workspace and any deep-linked store to load before deciding that a
    // restored page is not authorised; otherwise a reload of ?page=purchase briefly
    // looks unauthorised and is sent back to Home.
    if (!workspace) return
    if (!visiblePages.includes(page)) {
      setPurchaseEntryMode(null)
      setPage('home')
    }
  }, [page, visiblePages, workspace])

  useEffect(() => {
    const url = new URL(window.location.href)
    url.search = ''
    url.searchParams.set('book', String(bookId))
    if (scope) url.searchParams.set('scope', scope)
    if (scope === 'store' && storeUuid) url.searchParams.set('store', storeUuid)
    if (scope && page !== 'home') url.searchParams.set('page', page)
    if (journalId) url.searchParams.set('journal', journalId)
    window.history.replaceState(null, '', url)
  }, [bookId, journalId, page, scope, storeUuid])

  const changeScope = (next: Scope) => {
    if (next === scope || writeLocked) return
    setScope(next)
    setPage('home')
    setJournalId(null)
    setPurchaseEntryMode(null)
    setStorePickerOpen(false)
    setStoreUuid(next === 'store' && stores.length === 1 ? stores[0]!.uuid : null)
    setDataVersion((value) => value + 1)
  }

  const chooseStore = (uuid: string) => {
    if (writeLocked) return
    setScope('store')
    setStoreUuid(uuid)
    setPage('home')
    setJournalId(null)
    setPurchaseEntryMode(null)
    setStorePickerOpen(false)
    setDataVersion((value) => value + 1)
  }

  const openJournal = (id: string) => {
    if (writeLocked) return
    setJournalId(id)
  }

  const closeJournal = () => {
    setJournalId(null)
    setDataVersion((value) => value + 1)
  }

  if (loading) {
    return <main className="finance-shell"><WorkspaceTopBar onLogout={onLogout} onSwitchBook={onSwitchBook} workspace={null} /><div className="boot-screen"><LoadingState label={t('loadingWorkspace')} /></div></main>
  }

  if (loadError || !workspace) {
    const status = loadError instanceof ApiError ? loadError.status : 0
    const forbidden = status === 403
    const missing = status === 404
    return <main className="finance-shell">
      <WorkspaceTopBar onLogout={onLogout} onSwitchBook={onSwitchBook} workspace={null} />
      <div className="boot-screen">
        {forbidden ? <EmptyState icon={<Landmark size={30} />} title={t('accessRestricted')} hint={t('accessRestrictedHint')} action={<Button variant="secondary" onClick={onSwitchBook}>{t('switchBook')}</Button>} />
          : missing ? <EmptyState icon={<Landmark size={30} />} title={t('bookNotFound')} hint={t('contactAdmin')} action={<Button variant="secondary" onClick={onSwitchBook}>{t('switchBook')}</Button>} />
            : <ErrorNotice error={loadError} onRetry={() => setReloadNonce((value) => value + 1)} />}
      </div>
    </main>
  }

  if (!workspace.book) {
    return <main className="finance-shell">
      <WorkspaceTopBar onLogout={onLogout} onSwitchBook={onSwitchBook} workspace={workspace} />
      <div className="boot-screen"><EmptyState icon={<Landmark size={30} />} title={t('workspaceNotInitialized')} action={<Button variant="secondary" onClick={onSwitchBook}>{t('switchBook')}</Button>} /></div>
    </main>
  }

  if (!hasRead) {
    return <main className="finance-shell">
      <WorkspaceTopBar onLogout={onLogout} onSwitchBook={onSwitchBook} workspace={workspace} />
      <div className="boot-screen"><EmptyState icon={<Landmark size={30} />} title={t('accessRestricted')} hint={t('accessRestrictedHint')} action={<Button variant="secondary" onClick={onSwitchBook}>{t('switchBook')}</Button>} /></div>
    </main>
  }

  const book = workspace.book
  const renderPage = () => {
    if (journalId) {
      return <JournalDetailPage client={client} bookId={bookId} workspace={workspace} scope={scope} storeUuid={storeUuid} journalId={journalId} onBack={closeJournal} />
    }
    if (!scope) {
      return <ScopeChooser hasStores={stores.length > 0} onChoose={(next) => changeScope(next)} />
    }
    if (scope === 'store' && !storeUuid) {
      return <StoreChooser stores={stores} storageHasNames={Boolean(workspace.stores)} onChoose={chooseStore} />
    }
    if (page === 'home') {
      return <HomePage client={client} bookId={bookId} workspace={workspace} scope={scope} storeUuid={storeUuid} store={currentStore} dataVersion={dataVersion} onOpenJournal={openJournal} onNavigate={navigate} onOpenStorePicker={() => setStorePickerOpen(true)} />
    }
    if (page === 'purchase') {
      return <PurchasePage client={client} profile={profile} bookId={bookId} workspace={workspace} storeUuid={storeUuid} initialEntryMode={purchaseEntryMode} onOpenJournal={openJournal} onOpenStorePicker={() => setStorePickerOpen(true)} />
    }
    if (page === 'reconcile') {
      return <ReconcilePage client={client} profile={profile} bookId={bookId} workspace={workspace} storeUuid={storeUuid} dataVersion={dataVersion} onOpenJournal={openJournal} onOpenStorePicker={() => setStorePickerOpen(true)} />
    }
    return <MinePage client={client} profile={profile} bookId={bookId} workspace={workspace} scope={scope} storeUuid={storeUuid} store={currentStore} onSwitchBook={onSwitchBook} onLogout={onLogout} onOpenStorePicker={() => setStorePickerOpen(true)} />
  }

  const guardedSwitchBook = () => { if (!writeLocked) onSwitchBook() }
  const guardedLogout = () => { if (!writeLocked) onLogout() }
  return <WriteLockContext.Provider value={lockValue}>
    <main className="finance-shell">
      <WorkspaceTopBar onLogout={guardedLogout} onSwitchBook={guardedSwitchBook} workspace={workspace} locked={writeLocked} />
      {!online && <div className="offline-strip" role="alert"><WifiOff size={16} aria-hidden="true" />{t('offline')}</div>}
      <div className="app-frame">
        <aside className="side-nav" aria-label={t('appName')}>
          <button type="button" className="side-book" disabled={writeLocked} onClick={guardedSwitchBook}>
            <span className="eyebrow">{t('bookPill')}</span>
            <strong>{book.entity}</strong>
            <small>{book.currency} · {book.timezone}</small>
          </button>
          <div className="side-scope segmented" role="tablist" aria-label={t('chooseScope')}>
            <button type="button" role="tab" aria-selected={scope === 'hq'} className={scope === 'hq' ? 'active' : ''} disabled={writeLocked} onClick={() => changeScope('hq')}>{t('headquartersLedger')}</button>
            <button type="button" role="tab" aria-selected={scope === 'store'} className={scope === 'store' ? 'active' : ''} disabled={writeLocked} onClick={() => changeScope('store')}>{t('storeLedger')}</button>
          </div>
          <nav className="side-links">
            {visiblePages.map((key) => {
              const Icon = pageMeta[key].icon
              return <button type="button" key={key} disabled={writeLocked} className={page === key && !journalId ? 'active' : ''} aria-current={page === key && !journalId ? 'page' : undefined} onClick={() => navigate(key)}>
                <Icon size={19} aria-hidden="true" /><span>{t(pageMeta[key].key)}</span>
              </button>
            })}
          </nav>
          <div className="side-foot">
            <button type="button" className="side-action" disabled={writeLocked} onClick={() => { navigate('mine'); openSettings() }}><WalletCards size={17} aria-hidden="true" /><span>{t('aiRecognition')}</span></button>
            <button type="button" className="side-action" disabled={writeLocked} onClick={guardedSwitchBook}><RefreshCw size={17} aria-hidden="true" /><span>{t('switchBook')}</span></button>
          </div>
        </aside>
        <div className="content-column">
          <ContextBar
            workspace={workspace}
            scope={scope}
            store={currentStore}
            hasStore={Boolean(storeUuid)}
            locked={writeLocked}
            onScope={changeScope}
            onOpenStorePicker={() => { if (!writeLocked) setStorePickerOpen(true) }}
            onSwitchBook={guardedSwitchBook}
          />
          <div className="page-body" key={`${bookId}:${scope ?? 'none'}:${storeUuid ?? 'none'}:${page}:${journalId ?? 'none'}`}>
            {renderPage()}
          </div>
        </div>
      </div>
      <nav className="bottom-nav" aria-label={t('appName')}>
        {visiblePages.map((key) => {
          const Icon = pageMeta[key].icon
          const active = page === key && !journalId
          return <button type="button" key={key} disabled={writeLocked} aria-current={active ? 'page' : undefined} className={active ? 'active' : ''} onClick={() => navigate(key)}>
            <span><Icon size={21} strokeWidth={active ? 2 : 1.6} aria-hidden="true" /></span><small>{t(pageMeta[key].key)}</small>
          </button>
        })}
      </nav>
      <Sheet open={storePickerOpen} onClose={() => setStorePickerOpen(false)} title={t('selectStore')}>
        <StoreChooser stores={stores} storageHasNames={Boolean(workspace.stores)} onChoose={chooseStore} embedded />
      </Sheet>
      <AiSettingsSheet />
    </main>
  </WriteLockContext.Provider>
}

function WorkspaceTopBar({ workspace, onSwitchBook, onLogout, locked = false }: { workspace: FinanceWorkspace | null; onSwitchBook: () => void; onLogout: () => void; locked?: boolean }) {
  const { t } = useI18n()
  return <header className="app-topbar">
    <div className="brand-line">
      <span className="brand-mark small" aria-hidden="true"><Landmark size={19} /></span>
      <div><strong>{t('appName')}</strong><small>{t('appShort')}</small></div>
    </div>
    {workspace?.book && <div className="top-book">
      <small>{t('bookPill')}</small>
      <strong>{workspace.book.entity}</strong>
      <span>{workspace.book.currency}</span>
    </div>}
    <div className="top-actions">
      <LanguageToggle />
      {workspace?.book && <Button variant="ghost" size="sm" className="top-switch-book" disabled={locked} onClick={onSwitchBook}>{t('switchBook')}</Button>}
      <IconButton label={t('logout')} disabled={locked} onClick={onLogout}><LogOut size={19} /></IconButton>
    </div>
  </header>
}

function ContextBar({ workspace, scope, store, hasStore, locked, onScope, onOpenStorePicker, onSwitchBook }: {
  workspace: FinanceWorkspace
  scope: Scope | null
  store: BoundStore | null
  hasStore: boolean
  locked: boolean
  onScope: (scope: Scope) => void
  onOpenStorePicker: () => void
  onSwitchBook: () => void
}) {
  const { t } = useI18n()
  const book = workspace.book!
  return <div className="context-bar">
    <div className="context-book">
      <button type="button" className="context-book-btn" disabled={locked} onClick={onSwitchBook} aria-label={t('switchBook')}>
        <strong>{book.entity}</strong><small>{book.currency} · {book.timezone}</small>
      </button>
    </div>
    <div className="segmented scope-segmented" role="tablist" aria-label={t('chooseScope')}>
      <button type="button" role="tab" aria-selected={scope === 'hq'} disabled={locked} className={scope === 'hq' ? 'active' : ''} onClick={() => onScope('hq')}>{t('headquartersLedger')}</button>
      <button type="button" role="tab" aria-selected={scope === 'store'} disabled={locked} className={scope === 'store' ? 'active' : ''} onClick={() => onScope('store')}>{t('storeLedger')}</button>
    </div>
    <div className="context-right">
      {scope === 'hq' && <span className="readonly-pill">{t('headquartersReadOnly')}</span>}
      {scope === 'store' && <button type="button" className="store-chip" disabled={locked} onClick={onOpenStorePicker}>
        <Store size={15} aria-hidden="true" />
        <span>{hasStore && store ? storeLabel(store) : t('selectStoreFirst')}</span>
        <small>{t('changeStore')}</small>
      </button>}
    </div>
  </div>
}

function ScopeChooser({ hasStores, onChoose }: { hasStores: boolean; onChoose: (scope: Scope) => void }) {
  const { t } = useI18n()
  return <div className="stack">
    <div className="page-heading">
      <p className="eyebrow">{t('chooseScope')}</p>
      <h1>{t('chooseScope')}</h1>
      <p>{t('chooseScopeHint')}</p>
    </div>
    <div className="scope-grid">
      <button type="button" className="scope-card card" onClick={() => onChoose('hq')}>
        <span className="scope-icon"><Landmark size={26} aria-hidden="true" /></span>
        <h2>{t('headquartersLedger')}</h2>
        <p>{t('hqScopeHint')}</p>
        <small>{t('headquartersReadOnly')}</small>
      </button>
      <button type="button" className="scope-card card" onClick={() => onChoose('store')}>
        <span className="scope-icon alt"><Store size={26} aria-hidden="true" /></span>
        <h2>{t('storeLedger')}</h2>
        <p>{t('storeScopeHint')}</p>
        <small>{hasStores ? t('explicitStoreNotice') : t('noBoundStores')}</small>
      </button>
    </div>
  </div>
}

export function StoreChooser({ stores, storageHasNames, onChoose, embedded = false }: { stores: BoundStore[]; storageHasNames: boolean; onChoose: (uuid: string) => void; embedded?: boolean }) {
  const { t } = useI18n()
  if (stores.length === 0) {
    return <EmptyState icon={<Store size={30} />} title={t('noBoundStores')} hint={t('noBoundStoresHint')} />
  }
  return <div className="stack">
    {!embedded && <div className="page-heading">
      <p className="eyebrow">{t('allStores')}</p>
      <h1>{t('selectStore')}</h1>
      <p>{t('allStoresHint')}</p>
    </div>}
    {!storageHasNames && <Notice tone="info">{t('storeUuidOnlyHint')}</Notice>}
    <div className="store-list">
      {stores.map((store) => <article className="store-card card" key={store.uuid}>
        <div className="store-card-icon" aria-hidden="true"><Store size={22} /></div>
        <div className="store-card-body">
          <h2>{store.name ?? t('uuidLabel')}</h2>
          {store.name ? <p>{store.code ? `${t('storeCode')} ${store.code}` : t('storeCode')}</p> : null}
          <code className="uuid-text">{store.uuid}</code>
          <div className="row-start"><CopyButton value={store.uuid} /></div>
        </div>
        <Button onClick={() => onChoose(store.uuid)}>{t('selectStore')}</Button>
      </article>)}
    </div>
  </div>
}
