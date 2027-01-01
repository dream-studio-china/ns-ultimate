import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from 'antd-mobile'
import { ArrowRight, CalendarDays, Calculator, CheckCircle2, ChevronDown, ChevronRight, ChartNoAxesCombined, CircleHelp, CookingPot, Globe2, KeyRound, LayoutGrid, LockKeyhole, LogOut, MapPin, ReceiptText, ShieldCheck, Store, UserRound, WifiOff } from 'lucide-react'
import { ApiClient, ApiError } from '../adapters/api-client'
import { can, StoreApi, StoreConnectionError, storeChoicesSchema, type StoreAccess, type ConnectionStep } from '../adapters/live'
import { useI18n, type MessageKey } from '../../shared/i18n'
import { useOnline } from '../../shared/use-online'
import { ThemePicker } from '../../shared/theme-picker'
import { LiveCatalog } from './catalog'
import { LiveTables, LiveOrders } from './tables'
import { LiveReports } from './reports'
import { LiveDailyReport } from './daily-report'
import { LiveCostAnalysis } from './cost-analysis'
import { StandaloneDiningPage } from './dining'
import { readReportingDay, writeReportingDay, type ReportDateTimeRange } from '../reporting'
import { standaloneAddOrderRoute } from '../standalone-add-order'
import { errorKey, ListFeedback, MessageError, MutationForm, Notice, PageControls, PageHeading, StatusPill, usePage, LiveSheet, WorkspaceRefreshProvider } from './ui'
import { BrandArt } from './brand-art'
import { defaultWorkspacePage, workspacePages, type WorkspacePage } from './navigation'
import './workspace.css'

const navigation = [
  { key: 'tables', icon: LayoutGrid, title: 'cashierView' },
  { key: 'products', icon: CookingPot, title: 'kitchenView' },
  { key: 'orders', icon: ReceiptText, title: 'readOnlyOrders' },
  { key: 'reports', icon: ChartNoAxesCombined, title: 'reports' },
  { key: 'cost-analysis', icon: Calculator, title: 'costAnalysis' },
  { key: 'mine', icon: UserRound, title: 'mine' },
] as const

function loginErrorKey(error: unknown): MessageKey {
  if (!(error instanceof ApiError)) return 'loginFailed'
  if (error.status === 400) return 'loginInputRequired'
  if (error.status === 401) return 'loginCredentialsInvalid'
  if (error.status === 403) return 'loginForbidden'
  if (error.status === 429) return 'loginRateLimited'
  if (error.status >= 500) return 'loginServiceUnavailable'
  return errorKey(error)
}

export function LiveApp() {
  const { t, locale, setLocale } = useI18n()
  const online = useOnline()
  const [client] = useState(() => new ApiClient(fetch, () => { setSignedIn(false); setAccess(null); setError('sessionExpired') }))
  const [signedIn, setSignedIn] = useState(() => client.hasSession())
  const [access, setAccess] = useState<StoreAccess | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const [restoreStoreUuid, setRestoreStoreUuid] = useState<string | null>(() => client.hasSession() ? client.rememberedStoreUuid() : null)
  const [restoringSession, setRestoringSession] = useState(() => client.hasSession() && Boolean(client.rememberedStoreUuid()))
  const [autoConnectSingleStore, setAutoConnectSingleStore] = useState(true)
  const [page, setPage] = useState<WorkspacePage>('mine')
  const [ordersInitialRange, setOrdersInitialRange] = useState<ReportDateTimeRange | null>(null)
  const [reportsInitialDate, setReportsInitialDate] = useState<string | null>(null)
  const [cashierInitialDate, setCashierInitialDate] = useState<string | null>(null)
  const [cashierPendingOnly, setCashierPendingOnly] = useState(false)
  const addOrderRoute = standaloneAddOrderRoute(window.location.search)
  const visibleNavigation = access ? navigation.filter(({ key }) => workspacePages(access).includes(key)) : []
  const api = useRef<StoreApi | null>(null)
  useLayoutEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }) }, [signedIn, access?.store.uuid, page])
  const connectStore = useCallback((next: StoreAccess) => {
    client.rememberStore(next.store.uuid)
    api.current = new StoreApi(client, next.store.uuid)
    setAccess(next)
    setPage(defaultWorkspacePage(next, new URLSearchParams(window.location.search).get('view')))
  }, [client])
  useEffect(() => {
    if (!signedIn || access || !restoreStoreUuid) return
    let active = true
    setRestoringSession(true)
    setError(null)
    void StoreApi.access(client, restoreStoreUuid).then((next) => {
      if (!active) return
      if (next.membership.status !== 'active') { setError('noMembership'); return }
      connectStore(next)
    }).catch((cause: unknown) => {
      if (active) setError(errorKey(cause))
    }).finally(() => {
      if (!active) return
      setRestoringSession(false)
      setRestoreStoreUuid(null)
    })
    return () => { active = false }
  }, [access, client, connectStore, restoreStoreUuid, signedIn])
  useEffect(() => {
    if (!access) return
    const restorePage = () => setPage(defaultWorkspacePage(access, new URLSearchParams(window.location.search).get('view')))
    window.addEventListener('popstate', restorePage)
    return () => window.removeEventListener('popstate', restorePage)
  }, [access])
  const logout = async () => {
    setAccess(null); api.current = null; setRestoreStoreUuid(null); setRestoringSession(false); setAutoConnectSingleStore(true)
    try { await client.logout(); setError(null) } catch { setError('logoutFailed') }
  }
  const changeStore = () => { setAccess(null); api.current = null; setRestoreStoreUuid(null); setRestoringSession(false); setAutoConnectSingleStore(false) }
  const completeLogin = () => {
    const storeUuid = client.rememberedStoreUuid()
    setError(null); setSignedIn(true); setRestoreStoreUuid(storeUuid); setRestoringSession(Boolean(storeUuid)); setAutoConnectSingleStore(true)
  }
  const navigateToPage = (next: WorkspacePage) => {
    setOrdersInitialRange(null)
    setReportsInitialDate(null)
    setCashierInitialDate(null)
    setCashierPendingOnly(false)
    setPage(next)
    const url = new URL(window.location.href)
    url.searchParams.set('view', next)
    window.history.replaceState({ ...window.history.state, nsWorkspacePage: next }, '', url)
  }
  const openOrders = (range: ReportDateTimeRange) => {
    setOrdersInitialRange(range)
    setPage('orders')
    const url = new URL(window.location.href)
    url.searchParams.set('view', 'orders')
    window.history.pushState({ ...window.history.state, nsWorkspacePage: 'orders', nsOrdersFromReports: true }, '', url)
  }
  const openCashier = (date: string, pendingOnly = false) => {
    setOrdersInitialRange(null)
    setCashierInitialDate(date)
    setCashierPendingOnly(pendingOnly)
    setPage('tables')
    const url = new URL(window.location.href)
    url.searchParams.set('view', 'tables')
    window.history.pushState({ ...window.history.state, nsWorkspacePage: 'tables', nsCashierFromReports: true }, '', url)
  }
  const openDailyReport = () => {
    const url = new URL(window.location.href)
    url.searchParams.set('view', 'reports')
    window.history.replaceState({ ...window.history.state, nsWorkspacePage: 'reports' }, '', url)
    url.searchParams.set('view', 'daily-report')
    window.history.pushState({ ...window.history.state, nsWorkspacePage: 'daily-report', nsDailyReportFromReports: true }, '', url)
    setPage('daily-report')
  }
  const closeDailyReport = () => {
    setPage('reports')
    if (window.history.state?.nsDailyReportFromReports) {
      window.history.back()
      return
    }
    const url = new URL(window.location.href)
    url.searchParams.set('view', 'reports')
    window.history.replaceState({ ...window.history.state, nsWorkspacePage: 'reports' }, '', url)
  }
  const openReportsForDate = (date: string) => {
    setReportsInitialDate(date)
    setPage('reports')
    if (window.history.state?.nsDailyReportFromReports) {
      window.history.back()
      return
    }
    const url = new URL(window.location.href)
    url.searchParams.set('view', 'reports')
    window.history.replaceState({ ...window.history.state, nsWorkspacePage: 'reports' }, '', url)
  }
  const exitStandaloneAddOrder = () => {
    const url = new URL(window.location.href)
    url.search = ''
    url.hash = ''
    url.searchParams.set('view', 'tables')
    window.location.assign(url)
  }
  return <main className={`mobile-app live-app ${access ? 'is-connected' : 'is-onboarding'} ${addOrderRoute ? 'is-standalone-add-order' : ''}`}>
    <header className="workspace-header">
      <div className="workspace-logo" aria-hidden="true"><CookingPot size={23} strokeWidth={1.6} /></div>
      {access ? <button className="workspace-store-switch" aria-label={t('switchStore')} onClick={changeStore}><strong>{access.store.name}<ChevronDown size={14} /></strong><span><i />{access.store.code}</span></button> : <div className="workspace-wordmark"><strong>NS<span>STORE CONSOLE</span></strong><small>{t('staffWorkspace')}</small></div>}
      <button className="workspace-language" onClick={() => setLocale(locale === 'en' ? 'zh-CN' : 'en')}><Globe2 size={16} /><span>{locale === 'en' ? t('zh') : t('en')}</span></button>
      {signedIn && !access && <button className="workspace-icon" aria-label={t('logout')} onClick={() => void logout()}><LogOut size={18} /></button>}
    </header>
    {!online && <div role="alert" className="workspace-offline"><WifiOff size={16} /><span>{t('offline')}</span></div>}
    {access && !addOrderRoute && <nav className="workspace-nav" aria-label={t('app')}>{visibleNavigation.map(({ key, icon: Icon, title }) => <button aria-label={t(title)} aria-current={page === key ? 'page' : undefined} key={key} onClick={() => navigateToPage(key)}><span><Icon size={21} strokeWidth={page === key ? 1.9 : 1.6} /></span><small>{t(key === 'orders' ? 'orderReference' : title)}</small></button>)}</nav>}
    <div className="workspace-body">
      {error && <div className="workspace-error" role="alert"><CircleHelp size={19} /><p>{t(error)}</p></div>}
      {!signedIn ? <Login client={client} done={completeLogin} /> : restoringSession ? <SessionRestore /> : !access ? <StoreSelection client={client} connected={connectStore} autoConnectSingle={autoConnectSingleStore} /> : addOrderRoute ? <StandaloneDiningPage api={api.current!} access={access} counterUuid={addOrderRoute.counterUuid} onExit={exitStandaloneAddOrder} /> : <WorkspaceRefreshProvider>
        <div className="workspace-page" key={`${access.store.uuid}:${page}`}>
          {page === 'products' && <LiveCatalog api={api.current!} access={access} onStoreChange={(store) => setAccess((current) => current && current.store.uuid === store.uuid ? { ...current, store } : current)} />}
          {page === 'tables' && <LiveTables key={`${cashierInitialDate ?? 'default'}:${cashierPendingOnly ? 'pending' : 'all'}`} api={api.current!} access={access} initialDate={cashierInitialDate} initialPendingOnly={cashierPendingOnly} />}
          {page === 'orders' && <LiveOrders api={api.current!} access={access} initialRange={ordersInitialRange} />}
          {page === 'reports' && <LiveReports key={reportsInitialDate ?? 'default'} api={api.current!} access={access} initialDate={reportsInitialDate} openDailyReport={openDailyReport} openOrders={openOrders} openCashier={openCashier} />}
          {page === 'daily-report' && <LiveDailyReport api={api.current!} access={access} onBack={closeDailyReport} onSelectDate={openReportsForDate} />}
          {page === 'cost-analysis' && <LiveCostAnalysis api={api.current!} access={access} />}
           {page === 'mine' && <LiveAccount api={api.current!} access={access} logout={() => void logout()} />}
        </div>
        {page !== 'tables' && <details className="workspace-connection"><summary><ShieldCheck size={14} />{t('connectionDetails')}<ChevronDown size={14} /></summary><p>{t('operationalScopeHint')}</p></details>}
      </WorkspaceRefreshProvider>}
      {!access && <div className="workspace-demo-link"><span>{t('demoModeHint')}</span><a href="?mode=demo" aria-label={t('demoEntry')}>{t('demoModeLink')}<ArrowRight size={13} /></a></div>}
      {(!access || page !== 'tables') && <footer className="workspace-signature"><CookingPot size={14} strokeWidth={1.3} /><span>NS STORE CONSOLE</span><i />{t(access ? 'liveMode' : 'secureSession')}</footer>}
    </div>
  </main>
}

function SessionRestore() {
  const { t } = useI18n()
  return <section className="store-selection" role="status"><div className="selection-intro"><span className="selection-icon"><ShieldCheck size={28} strokeWidth={1.4} /></span><p className="workspace-eyebrow">{t('staffWorkspace')}</p><h1>{t('restoringSession')}</h1><p>{t('restoringSessionHint')}</p></div></section>
}

function Login({ client, done }: { client: ApiClient; done: () => void }) {
  const { t } = useI18n()
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ key: MessageKey; status?: number; detail?: string } | null>(null)
  const lock = useRef(false)
  return <div className="workspace-login">
    <section className="login-story"><span className="story-kicker"><i />{t('workspaceReady')}</span><p className="story-title">{t('workspaceTagline')}</p><p className="story-subtitle">{t('workspaceIntro')}</p><BrandArt /><div className="story-caption"><span>01 / NS</span><CookingPot size={17} /><span>THOUGHTFUL EVERY DAY</span></div></section>
    <form className="workspace-login-form" onSubmit={(event) => {
      event.preventDefault()
      if (lock.current || !navigator.onLine) return
      lock.current = true; setBusy(true); setError(null)
      const secret = password; setPassword('')
      void client.login(identifier.trim(), secret).then(done).catch((error: unknown) => setError({
        key: loginErrorKey(error),
        status: error instanceof ApiError ? error.status : undefined,
        detail: error instanceof ApiError && error.status >= 500
          ? [error.serverClass, error.serverMessage].filter(Boolean).join(': ')
          : undefined,
      })).finally(() => { lock.current = false; setBusy(false) })
    }}>
      <div className="login-form-heading"><span className="workspace-eyebrow">{t('welcomeBack')}</span><h1>{t('login')}</h1><p>{t('loginSubtitle')}</p></div>
      <label className="field">{t('identifier')}<div className="workspace-input-icon"><UserRound size={18} /><input required autoComplete="username" value={identifier} placeholder={t('identifier')} disabled={busy} onChange={(event) => setIdentifier(event.target.value)} /></div></label>
      <label className="field">{t('password')}<div className="workspace-input-icon"><LockKeyhole size={18} /><input required type="password" autoComplete="current-password" value={password} placeholder={t('password')} disabled={busy} onChange={(event) => setPassword(event.target.value)} /></div></label>
      {error && <div className="workspace-error" role="alert"><CircleHelp size={18} /><p>{t(error.key)}{error.status && error.status >= 500 ? ` (HTTP ${error.status}${error.detail ? ` · ${error.detail}` : ''})` : ''}</p></div>}
      <Button className="workspace-primary" color="primary" block type="submit" loading={busy}>{t('login')}<ArrowRight size={17} /></Button>
      <p className="login-security"><ShieldCheck size={15} />{t('loginHint')}</p>
    </form>
  </div>
}

function StoreSelection({ client, connected, autoConnectSingle }: { client: ApiClient; connected: (access: StoreAccess) => void; autoConnectSingle: boolean }) {
  const { t } = useI18n()
  const load = useCallback(async () => {
    const items = await client.data('/api/v1/app/me/stores', storeChoicesSchema)
    return { items, page: 1 as const, hasNext: false, total: items.length }
  }, [client])
  const list = usePage(load)
  const [connecting, setConnecting] = useState<string | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const [detail, setDetail] = useState<{ step: ConnectionStep; status: number } | null>(null)
  const lock = useRef(false)
  const connect = useCallback((storeUuid: string) => {
    if (lock.current) return
    if (!navigator.onLine) { setError('offline'); return }
    lock.current = true
    setConnecting(storeUuid)
    setError(null)
    setDetail(null)
    void StoreApi.access(client, storeUuid).then((access) => {
      if (access.membership.status !== 'active') { setError('noMembership'); return }
      connected(access)
    }).catch((cause: unknown) => {
      setError(errorKey(cause))
      if (cause instanceof StoreConnectionError) setDetail({ step: cause.step, status: cause.status })
    }).finally(() => {
      lock.current = false
      setConnecting(null)
    })
  }, [client, connected])
  useEffect(() => {
    if (!autoConnectSingle || list.loading || list.error || list.items.length !== 1) return
    connect(list.items[0].uuid)
  }, [autoConnectSingle, connect, list.error, list.items, list.loading])
  if (!error && !list.loading && !list.error && autoConnectSingle && list.items.length === 1) return <SessionRestore />
  return <section className="store-selection">
    <div className="selection-intro"><span className="selection-icon"><Store size={28} strokeWidth={1.4} /></span><p className="workspace-eyebrow">{t('staffWorkspace')}</p><h1>{t('selectStore')}</h1><p>{t('selectStoreSubtitle')}</p></div>
    <Notice icon={ShieldCheck} subtle>{t('storeDirectoryHint')}</Notice>
    <ListFeedback state={list} empty="emptyLive" hint="storeDirectoryHint" icon={Store} />
    <div className="store-choice-grid">{list.items.map((store, index) => <button className={`store-choice ${connecting === store.uuid ? 'is-selected' : ''}`} type="button" aria-label={`${store.name} ${store.code}`} aria-busy={connecting === store.uuid} key={store.uuid} disabled={connecting !== null} onClick={() => connect(store.uuid)}><span className={`store-choice-art art-${index % 3}`}><Store size={29} strokeWidth={1.3} /><i /></span><span className="store-choice-info"><strong>{store.name}</strong><small><MapPin size={12} />{store.code}</small></span><span className="store-choice-check"><ChevronRight size={18} /></span></button>)}</div>
    {error && <div role="alert" className="workspace-error"><CircleHelp size={19} /><div><p>{t(error)}</p>{detail && <small>{t(detail.step)}{detail.status > 0 && ` · HTTP ${detail.status}`}</small>}</div></div>}
  </section>
}

const roleLabels: Record<string, MessageKey> = { owner: 'membershipOwner', manager: 'membershipManager', clerk: 'membershipClerk', fulfillment: 'membershipFulfillment' }
const resourceLabels: Record<string, MessageKey> = { product: 'products', product_category: 'categoryManagement', specification: 'specifications', counter: 'tables', order: 'orderReference', catalog_image: 'coverUpload', operation: 'operationHistory', counter_session: 'serviceSessions', counter_order: 'sessionOrders' }
const actionLabels: Record<string, MessageKey> = { read: 'permissionRead', create: 'permissionCreate', update: 'permissionUpdate', delete: 'permissionDelete', availability: 'availabilityControl', accept: 'acceptOrder', reject: 'cancelOrder', fulfill: 'fulfillOrder', verify: 'verifyOrder', refund: 'refund', print: 'printOrder', place: 'placeDining', replace: 'replaceDining', end: 'endDining' }
function LiveAccount({ api, access, logout }: { api: StoreApi; access: StoreAccess; logout: () => void }) {
  const { t, locale, setLocale } = useI18n()
  const [history, setHistory] = useState(false)
  const [passwordSheet, setPasswordSheet] = useState(false)
  const [passwordChanged, setPasswordChanged] = useState(false)
  const [reportingDay, setReportingDay] = useState(() => readReportingDay(access.store.uuid))
  const [reportingDaySaved, setReportingDaySaved] = useState(true)
  const updateReportingDay = (value: number) => {
    setReportingDay(value)
    setReportingDaySaved(writeReportingDay(access.store.uuid, value))
  }
  const reportingPeriod = reportingDay === 1
    ? t('reportingDayNatural')
    : t('reportingDayCycle').replace('{start}', String(reportingDay)).replace('{end}', String(reportingDay - 1))
  return <>
    <PageHeading eyebrow="accountEyebrow" title="liveAccount" subtitle="accountSubtitle" />
    {workspacePages(access).length === 1 && <Notice>{t('noWorkspaceAccess')}</Notice>}
    <section className="workspace-profile"><div className="profile-monogram">{(access.profile.username ?? 'NS').slice(0, 1).toUpperCase()}<span><ShieldCheck size={13} /></span></div><div><h2>{access.profile.username ?? access.profile.uuid}</h2><p>{t(roleLabels[access.membership.role] ?? 'liveAccount')}</p></div><StatusPill>{t('liveMode')}</StatusPill></section>
    <section className="account-store-card"><span><Store size={25} strokeWidth={1.5} /></span><div><strong>{access.store.name}</strong><small>{access.store.code} · {access.store.currency}</small></div><MapPin size={17} /><p>{t('storeContextHint')}</p></section>
    <div className="account-section-title"><h2>{t('devicePreferences')}</h2><span>{t('preferences')}</span></div>
    <section className="workspace-panel"><div className="account-setting"><span className="setting-symbol"><Globe2 size={19} /></span><div><h3>{t('language')}</h3><small>{locale === 'en' ? t('en') : t('zh')}</small></div><button onClick={() => setLocale(locale === 'en' ? 'zh-CN' : 'en')}>{locale === 'en' ? t('zh') : t('en')}<ChevronRight size={16} /></button></div><div className="account-setting"><span className="setting-symbol"><KeyRound size={19} /></span><div><h3>{t('changePassword')}</h3><small>{t('changePasswordHint')}</small></div><button type="button" onClick={() => { setPasswordChanged(false); setPasswordSheet(true) }}>{t('changePassword')}<ChevronRight size={16} /></button></div><div className="account-setting account-reporting-setting"><span className="setting-symbol"><CalendarDays size={19} /></span><div><h3>{t('reportingDay')}</h3><small>{reportingPeriod}</small></div><label><span className="sr-only">{t('reportingDay')}</span><select aria-label={t('reportingDay')} value={reportingDay} onChange={(event) => updateReportingDay(Number(event.target.value))}>{Array.from({ length: 31 }, (_, index) => index + 1).map((day) => <option key={day} value={day}>{t('reportingDayOption').replace('{day}', String(day))}</option>)}</select></label></div>{!reportingDaySaved && <p className="workspace-report-storage-error" role="alert">{t('reportingDayStorageFailed')}</p>}<ThemePicker /></section>
    {passwordChanged && <p className="workspace-success" role="status"><CheckCircle2 size={16} />{t('passwordChangeSuccess')}</p>}
    <div className="account-section-title"><h2>{t('profileAndAccess')}</h2><span>{t('scopedAccess')}</span></div>
    <section className="workspace-panel account-permissions">{Object.entries(resourceLabels).map(([resource, label]) => <div key={resource}><strong>{t(label)}</strong><span>{Object.entries(actionLabels).filter(([action]) => can(access, resource, action)).map(([action, label]) => <small key={action}>{t(label)}</small>)}{!Object.keys(actionLabels).some((action) => can(access, resource, action)) && <small className="no-grant">{t('noGrantedActions')}</small>}</span></div>)}</section>
    {can(access, 'operation', 'read') && <Button block className="account-history-button" onClick={() => setHistory(true)}>{t('operationHistory')}</Button>}
    {history && <LiveSheet open title={t('operationHistory')} onClose={() => setHistory(false)}><OperationHistory api={api} /></LiveSheet>}
    {passwordSheet && <ChangePasswordSheet api={api} onClose={() => setPasswordSheet(false)} changed={() => { setPasswordSheet(false); setPasswordChanged(true) }} />}
    <section className="account-session"><h2>{t('sessionSettings')}</h2><p>{t('accountSessionHint')}</p><Button block className="logout-button" onClick={logout}><LogOut size={17} />{t('logout')}</Button><a href="?mode=demo">{t('demoModeLink')}<ArrowRight size={14} /></a></section>
  </>
}

function ChangePasswordSheet({ api, onClose, changed }: { api: StoreApi; onClose: () => void; changed: () => void }) {
  const { t } = useI18n()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  return <LiveSheet open title={t('changePassword')} onClose={onClose}>
    <Notice subtle icon={ShieldCheck}>{t('changePasswordHint')}</Notice>
    <MutationForm actions={false} submit={async () => {
      if (!currentPassword) throw new MessageError('currentPasswordRequired')
      if (newPassword.length < 6) throw new MessageError('newPasswordTooShort')
      if (newPassword !== confirmation) throw new MessageError('passwordMismatch')
      if (newPassword === currentPassword) throw new MessageError('passwordUnchanged')
      try {
        await api.changePassword(currentPassword, newPassword)
      } catch (error) {
        if (error instanceof ApiError && error.status === 400) {
          throw new MessageError(error.serverMessage?.includes('Current password') ? 'currentPasswordIncorrect' : 'passwordChangeRejected')
        }
        throw error
      }
    }} onDone={changed}>
      <label className="field">{t('currentPassword')}<input required aria-label={t('currentPassword')} type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
      <label className="field">{t('newPassword')}<input required aria-label={t('newPassword')} type="password" minLength={6} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /><small>{t('newPasswordHint')}</small></label>
      <label className="field">{t('confirmPassword')}<input required aria-label={t('confirmPassword')} type="password" minLength={6} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
      <Button block color="primary" type="submit" className="workspace-primary">{t('changePassword')}<CheckCircle2 size={16} /></Button>
    </MutationForm>
  </LiveSheet>
}

function OperationHistory({ api }: { api: StoreApi }) {
  const { t, locale } = useI18n()
  const load = useCallback((page: number) => api.history(page), [api])
  const list = usePage(load)
  return <><Notice subtle>{t('historyScopeHint')}</Notice><ListFeedback state={list} empty="emptyLive" hint="historyScopeHint" icon={ShieldCheck} /><ul className="operation-records">{list.items.map((operation) => <li key={operation.uuid}><strong>{operation.action}</strong><p>{new Date(operation.createdAt).toLocaleString(locale)}</p><small>{t('operationActor')} · {operation.actorUuid}</small></li>)}</ul><PageControls state={list} /></>
}
