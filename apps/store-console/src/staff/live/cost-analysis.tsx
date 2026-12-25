import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Button, Dialog } from 'antd-mobile'
import { ChevronRight, ClipboardCheck, Plus, ReceiptText, RefreshCw, Settings2, Target, Trash2, type LucideIcon } from 'lucide-react'
import { useI18n, type MessageKey } from '../../shared/i18n'
import { ApiError } from '../adapters/api-client'
import { can, type StoreAccess, type StoreApi } from '../adapters/live'
import {
  createStoreJournal, minorFromDecimal, money as formatMinor, newCommandId, postStoreJournal, readLedgerWorkspace,
  readStoreJournal, voidStoreJournal, type StoreJournalMetadata, type StoreLedgerJournalDetail,
  type StoreLedgerWorkspace,
} from '../adapters/store-ledger'
import { isHeadquartersPurchaseDetail, journalVoucherAmountMinor, loadHeadquartersPurchaseVouchers, summarizeMonthlyPurchaseCost, type HeadquartersPurchaseVoucher, type MonthlyPurchaseCost } from '../cost-ledger'
import {
  buildDailyCostLines, buildDailyCostMetadata, buildDailyCostSummary, checkDailyCostDate, dailyCostSnapshot,
  DAILY_COST_CATEGORY_IDS, DAILY_COST_EXPENSE_ACCOUNT_CODES, DEFAULT_DAILY_COST_CATEGORY,
  isDailyCostCalendarDate, loadDailyCostDay, loadDailyCostRange, metadataWithinLimit, normalizeDailyCostItems,
  resolveDailyCostAccounts, type DailyCostCategoryId, type DailyCostDay, type DailyCostItem, type DailyCostRange,
} from '../daily-costs'
import {
  addCalendarDays, appendFixedCostVersion, disableFixedCostVersion,
  fixedCostRangeAllocationMinor, fixedCostStorageKey, FIXED_COST_CATEGORIES, readFixedCostPlan, saveFixedCostPlan,
  summarizeFixedCostRules, type FixedCostCategory, type FixedCostFrequency, type FixedCostPlan,
  type FixedCostReadResult, type FixedCostStorage, type FixedCostVersion,
} from '../fixed-costs'
import { allDayDateRange, loadTradeReportingOrders, ordersForRefundReporting, summarizeReport } from '../reporting'
import { loadRefundSummary } from '../refund-summary'
import { errorKey, LiveSheet, Notice, PageHeading, StatusPill } from './ui'

type CostTab = 'analysis' | 'purchase' | 'entry' | 'fixed'
type RevenueState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; gross: number; refunds: number; refundFailures: number }
type CostAnalysisState =
  | { status: 'loading' }
  | { status: 'error'; error: MessageKey }
  | { status: 'ready'; workspace: StoreLedgerWorkspace; fixed: FixedCostReadResult; month: DailyCostRange; purchase: MonthlyPurchaseCost }

const expenseLabels: Record<FixedCostCategory, MessageKey> = {
  salary: 'costCategorySalary',
  rent: 'costCategoryRent',
  utility: 'costCategoryUtility',
  maintenance: 'costCategoryMaintenance',
  other_expense: 'costCategoryOther',
}

export function LiveCostAnalysis({ api, access }: { api: StoreApi; access: StoreAccess }) {
  const { t, locale } = useI18n()
  const [tab, setTab] = useState<CostTab>('analysis')
  const [revenue, setRevenue] = useState<RevenueState>({ status: 'loading' })
  const [costSnapshot, setCostSnapshot] = useState<CostAnalysisState>({ status: 'loading' })
  const [costSnapshotVersion, setCostSnapshotVersion] = useState(0)
  const today = useMemo(() => new Intl.DateTimeFormat('sv-SE', { timeZone: access.store.timezone || 'UTC' }).format(new Date()), [access.store.timezone])
  const monthStart = `${today.slice(0, 8)}01`
  const canReadOrders = can(access, 'counter_order', 'read')

  useEffect(() => {
    let active = true
    if (!canReadOrders) {
      setRevenue({ status: 'unavailable' })
      return () => { active = false }
    }
    setRevenue({ status: 'loading' })
    const now = new Date()
    const range = allDayDateRange(monthStart, today)
    void loadTradeReportingOrders(api).then(async (orders) => {
      const summary = summarizeReport(orders, 'custom', 1, now, access.store.timezone, range)
      const refunds = await loadRefundSummary(api, ordersForRefundReporting(orders, 'custom', 1, now, access.store.timezone, range))
      if (active) setRevenue({ status: 'ready', gross: summary.settledAmount, refunds: refunds.amount, refundFailures: refunds.failed })
    }).catch(() => {
      if (active) setRevenue({ status: 'unavailable' })
    })
    return () => { active = false }
  }, [access.store.timezone, api, canReadOrders, monthStart, today])

  useEffect(() => {
    let active = true
    setCostSnapshot({ status: 'loading' })
    void readLedgerWorkspace(api).then(async (workspace) => {
      const scope = {
        currency: workspace.book.currency,
        scale: workspace.book.scale,
        timezone: access.store.timezone || workspace.book.timezone,
      }
      const storage = browserFixedCostStorage()
      const fixed = readFixedCostPlan(storage, fixedCostStorageKey(access.profile.uuid, access.store.uuid, workspace.book.id), scope)
      const [month, purchases] = await Promise.all([
        loadDailyCostRange(api, monthStart, today, workspace.accounts),
        loadHeadquartersPurchaseVouchers(api),
      ])
      const monthlyPurchase = summarizeMonthlyPurchaseCost(purchases.vouchers, monthStart, today)
      const purchase: MonthlyPurchaseCost = {
        count: monthlyPurchase.count,
        complete: purchases.complete && monthlyPurchase.complete,
        amountMinor: purchases.complete && monthlyPurchase.complete ? monthlyPurchase.amountMinor : null,
      }
      if (active) setCostSnapshot({ status: 'ready', workspace, fixed, month, purchase })
    }).catch((cause) => {
      if (active) setCostSnapshot({ status: 'error', error: errorKey(cause) })
    })
    return () => { active = false }
  }, [access.profile.uuid, access.store.timezone, access.store.uuid, api, costSnapshotVersion, monthStart, today])

  const money = (cents: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)
  const completed = revenue.status === 'ready' ? Math.max(0, revenue.gross - revenue.refunds) : null
  const fixedMinor = costSnapshot.status === 'ready' && costSnapshot.fixed.status === 'ready'
    ? fixedCostRangeAllocationMinor(costSnapshot.fixed.plan, monthStart, today)
    : null
  const dayTotal = costSnapshot.status === 'ready' && costSnapshot.month.complete ? costSnapshot.month.totalNet : null
  const purchaseTotal = costSnapshot.status === 'ready' && costSnapshot.purchase.complete ? costSnapshot.purchase.amountMinor : null
  const costLineMinor = sumMinorAmounts(sumMinorAmounts(fixedMinor, dayTotal), purchaseTotal)
  const costLineText = costSnapshot.status === 'ready' && costLineMinor !== null
    ? formatMinor(costLineMinor, costSnapshot.workspace.book.scale)
    : '—'
  const selectTab = (next: CostTab) => {
    setTab(next)
    if (next === 'analysis') setCostSnapshotVersion(value => value + 1)
  }
  const tabs: { key: CostTab; icon: LucideIcon; label: MessageKey }[] = [
    { key: 'analysis', icon: Target, label: 'costTabAnalysis' },
    { key: 'purchase', icon: ClipboardCheck, label: 'costTabPurchase' },
    { key: 'entry', icon: ReceiptText, label: 'costTabEntry' },
    { key: 'fixed', icon: Settings2, label: 'costTabFixed' },
  ]

  return <>
    <PageHeading eyebrow="costEyebrow" title="costAnalysis" subtitle="costAnalysisHint" />
    <Notice>{t('costBackendNotice')}</Notice>
    <section className="cost-hero" aria-label={t('costMonthlyRevenue')}>
      <div><span>{t('costMonthlyRevenue')}</span><strong>{completed === null ? '—' : money(completed)}</strong><small>{monthStart} ~ {today}</small></div>
      <div><span>{t('refundAmount')}</span><strong>{revenue.status === 'ready' ? money(revenue.refunds) : '—'}</strong></div>
      <div><span>{t('costMonthlyTotalCost')}</span><strong>{costLineText}</strong></div>
    </section>
    {revenue.status === 'unavailable' && <p className="cost-footnote" role="status">{t('costRevenueUnavailable')}</p>}
    {revenue.status === 'ready' && revenue.refundFailures > 0 && <p className="cost-footnote" role="status">{t('costRefundPartial').replace('{count}', String(revenue.refundFailures))}</p>}
    <div className="cost-tabs" role="tablist" aria-label={t('costAnalysis')}>{tabs.map(({ key, icon: Icon, label }) => <button type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} key={key} onClick={() => selectTab(key)}><Icon size={17} />{t(label)}</button>)}</div>
    {tab === 'analysis' && <CostAnalysisPanel state={costSnapshot} from={monthStart} to={today} completed={completed} />}
    {tab === 'purchase' && <HeadquartersPurchasePanel api={api} access={access} />}
    {tab === 'entry' && <CostBookkeeping api={api} access={access} />}
    {tab === 'fixed' && <FixedCostPanel api={api} access={access} onPlanChanged={() => setCostSnapshotVersion(value => value + 1)} />}
  </>
}

const categoryLabelKeys: Record<DailyCostCategoryId, MessageKey> = {
  purchase: 'dailyCostCategoryPurchase',
  salary: 'dailyCostCategorySalary',
  rent: 'dailyCostCategoryRent',
  other_daily: 'dailyCostCategoryOther',
  repair: 'dailyCostCategoryRepair',
  utility: 'dailyCostCategoryUtility',
  consumables: 'dailyCostCategoryConsumables',
  temporary_transport: 'dailyCostCategoryTransport',
}
const entryStateKeys = {
  draft: 'dailyCostEntryDraft', posted: 'dailyCostEntryPosted', voided: 'dailyCostEntryVoided',
} as const

function todayInTimezone(timezone: string | null | undefined): string {
  const zone = timezone?.trim() || 'UTC'
  try { return new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) }
  catch { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) }
}

type UiFeedback = { key: MessageKey; tokens?: Record<string, string> }
type DailyCostIntent = {
  accountingDate: string
  summary: string
  categoryId: DailyCostCategoryId
  amountMinor: string
  lines: { account_code: string; side: 'debit' | 'credit'; amount: string }[]
  metadata: StoreJournalMetadata
  createCommand: string
  postCommand: string
  postAfter: boolean
}
type PostPending = { intent: DailyCostIntent; draft: StoreLedgerJournalDetail; reconcile: boolean }
type VoidPending = { id: string; revision: number; commandId: string; reason: string; reconcile: boolean }
type LastResult = { id: string; state: 'draft' | 'posted'; number: string | null }
type DayQuery =
  | { date: string; status: 'loading' }
  | { date: string; status: 'error'; error: MessageKey }
  | { date: string; status: 'ready'; day: DailyCostDay }

function feedbackText(t: (key: MessageKey) => string, feedback: UiFeedback): string {
  let text = t(feedback.key)
  for (const [key, value] of Object.entries(feedback.tokens ?? {})) text = text.replaceAll(`{${key}}`, value)
  return text
}

function serverErrorFeedback(error: unknown): UiFeedback {
  if (error instanceof ApiError) {
    if (error.serverMessage === 'command_key_conflict' || error.serverMessage === 'stale_draft') return { key: 'dailyCostConflictCheck' }
    if (error.serverMessage === 'opening_state_conflict') return { key: 'dailyCostOpeningPending' }
    if (error.serverMessage === 'period_not_open') return { key: 'dailyCostPeriodClosed' }
    if (error.serverMessage === 'invalid_accounting_date' || error.serverMessage === 'invalid_date') return { key: 'dailyCostDateInvalid' }
    if (error.serverMessage === 'account_not_postable' || error.serverMessage === 'account_not_found') return { key: 'dailyCostAccountUnavailable' }
    if (error.serverMessage === 'invalid_journal_metadata' || error.serverMessage === 'body_too_large') return { key: 'dailyCostMetadataTooLarge' }
    if (error.serverMessage === 'invalid_amount') return { key: 'dailyCostAmountInvalid' }
    if (error.serverMessage === 'invalid_text') return { key: 'dailyCostSummaryTooLong' }
  }
  return { key: errorKey(error) }
}

function isReconcileError(error: unknown): boolean {
  return error instanceof ApiError && ['command_key_conflict', 'stale_draft', 'stale_record'].includes(error.serverMessage ?? '')
}

function isExplicitValidationError(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && !isReconcileError(error)
}

function DailyCostFrame({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  return <section className="cost-panel">
    <header className="cost-panel-heading"><span><ReceiptText size={21} /></span><div><h2>{t('dailyCostTitle')}</h2><p>{t('dailyCostHint')}</p></div></header>
    <Notice subtle>{t('dailyCostScopeNotice')}</Notice>
    {children}
  </section>
}

function CostBookkeeping({ api, access }: { api: StoreApi; access: StoreAccess }) {
  const { t } = useI18n()
  if (!can(access, 'accounting', 'read')) return <DailyCostFrame><Notice>{t('costEntryPermissionRead')}</Notice></DailyCostFrame>
  return <DailyCostWorkspace key={`${access.store.uuid}:${access.profile.uuid}`} api={api} access={access} />
}

function DailyCostWorkspace({ api, access }: { api: StoreApi; access: StoreAccess }) {
  const { t } = useI18n()
  const [workspace, setWorkspace] = useState<StoreLedgerWorkspace | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const [loadVersion, setLoadVersion] = useState(0)
  async function refreshWorkspace() {
    setWorkspace(await readLedgerWorkspace(api))
  }
  useEffect(() => {
    let active = true
    setWorkspace(null); setError(null)
    void readLedgerWorkspace(api).then(result => {
      if (active) setWorkspace(result)
    }).catch(cause => {
      if (active) setError(errorKey(cause))
    })
    return () => { active = false }
  }, [api, loadVersion])

  if (error) return <DailyCostFrame><Notice>{t(error)}</Notice><Button block onClick={() => setLoadVersion(value => value + 1)}>{t('dailyCostRetryQuery')}</Button></DailyCostFrame>
  if (!workspace) return <DailyCostFrame><p role="status">{t('loadingRecords')}</p></DailyCostFrame>
  return <DailyCostFields key={`${access.store.uuid}:${access.profile.uuid}:${workspace.book.id}`} api={api} access={access} workspace={workspace} onRefreshWorkspace={refreshWorkspace} />
}

function DailyCostFields({ api, access, workspace, onRefreshWorkspace }: {
  api: StoreApi; access: StoreAccess; workspace: StoreLedgerWorkspace
  onRefreshWorkspace: () => Promise<void>
}) {
  const { t } = useI18n()
  const { book, accounts, periods } = workspace
  const canWrite = can(access, 'accounting', 'write')
  const canPost = can(access, 'accounting', 'post')
  const [category, setCategory] = useState<DailyCostCategoryId>(DEFAULT_DAILY_COST_CATEGORY)
  const [paymentAccountCode, setPaymentAccountCode] = useState<string | null>(null)
  const [date, setDate] = useState(() => todayInTimezone(access.store.timezone))
  const [amount, setAmount] = useState('')
  const [items, setItems] = useState<DailyCostItem[]>([{ name: '', quantity: '' }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<UiFeedback | null>(null)
  const [success, setSuccess] = useState<UiFeedback | null>(null)
  const [createPending, setCreatePending] = useState<DailyCostIntent | null>(null)
  const [postPending, setPostPending] = useState<PostPending | null>(null)
  const [voidPending, setVoidPending] = useState<VoidPending | null>(null)
  const [lastResult, setLastResult] = useState<LastResult | null>(null)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [workspaceRefreshing, setWorkspaceRefreshing] = useState(false)
  const [dayState, setDayState] = useState<DayQuery>({ date, status: 'loading' })
  const [voucherDetailId, setVoucherDetailId] = useState<string | null>(null)
  const mutex = useRef(false)
  const querySequence = useRef(0)

  const resolvedAccounts = useMemo(() => resolveDailyCostAccounts(accounts), [accounts])
  const expenseAccount = resolvedAccounts.categoryAccounts[category] ?? null
  const paymentAccounts = resolvedAccounts.categoryPaymentAccounts[category] ?? []
  const paymentAccount = paymentAccounts.find(account => account.code === paymentAccountCode)
    ?? resolvedAccounts.defaultPaymentAccounts[category]
    ?? null
  const accountFeedback: UiFeedback | null = !expenseAccount
    ? { key: 'dailyCostAutoAccountMissingExpense', tokens: { code: DAILY_COST_EXPENSE_ACCOUNT_CODES[category] } }
    : !paymentAccount || paymentAccounts.length === 0
      ? { key: 'dailyCostAutoAccountMissingPayment' }
      : null
  const openingPending = book.opening_state === 'pending'
  const storeToday = todayInTimezone(access.store.timezone)
  const bookToday = todayInTimezone(book.timezone)
  const dateProblem = checkDailyCostDate(date, book.opening_date, periods)
  const dateProblemFeedback: UiFeedback | null = dateProblem === 'invalid_date'
    ? { key: 'dailyCostDateInvalid' }
    : dateProblem === 'before_opening'
      ? { key: 'dailyCostBeforeOpening', tokens: { date: book.opening_date } }
      : dateProblem === 'period_closed'
        ? { key: 'dailyCostPeriodClosed' }
        : null
  const amountMinor = minorFromDecimal(amount, book.scale)
  const formLocked = busy || workspaceRefreshing || Boolean(createPending) || Boolean(postPending) || Boolean(voidPending)

  useEffect(() => {
    const sequence = ++querySequence.current
    if (!isDailyCostCalendarDate(date)) {
      setDayState({ date, status: 'error', error: 'dailyCostDateInvalid' })
      return () => { if (querySequence.current === sequence) querySequence.current += 1 }
    }
    setDayState({ date, status: 'loading' })
    void loadDailyCostDay(api, date, accounts).then(day => {
      if (querySequence.current === sequence) setDayState({ date, status: 'ready', day })
    }).catch(cause => {
      if (querySequence.current === sequence) setDayState({ date, status: 'error', error: errorKey(cause) })
    })
    return () => { if (querySequence.current === sequence) querySequence.current += 1 }
  }, [accounts, api, date, refreshVersion])

  function refreshDay() { setRefreshVersion(value => value + 1) }
  async function refreshFromBackend() {
    if (workspaceRefreshing) return
    setWorkspaceRefreshing(true); setError(null)
    try {
      await onRefreshWorkspace()
    } catch (cause) {
      const key = errorKey(cause)
      setDayState({ date, status: 'error', error: key })
      setError({ key })
    } finally {
      setWorkspaceRefreshing(false)
    }
  }
  function clearEntry() { setAmount(''); setItems([{ name: '', quantity: '' }]) }
  function updateItem(index: number, field: keyof DailyCostItem, value: string) {
    setItems(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, [field]: value } : item))
  }
  function removeItem(index: number) {
    setItems(current => current.length === 1 ? current : current.filter((_, itemIndex) => itemIndex !== index))
  }

  function submit() {
    if (!canWrite || mutex.current || formLocked) return
    setError(null); setSuccess(null)
    if (dateProblemFeedback) { setError(dateProblemFeedback); return }
    const normalizedItems = normalizeDailyCostItems(items)
    if (!normalizedItems) { setError({ key: 'dailyCostItemsInvalid' }); return }
    if (category === 'purchase' && normalizedItems.length === 0) { setError({ key: 'dailyCostItemsRequired' }); return }
    if (!amountMinor) { setError({ key: 'dailyCostAmountInvalid' }); return }
    if (accountFeedback) { setError(accountFeedback); return }
    if (!expenseAccount || !paymentAccount) return
    const summary = buildDailyCostSummary(t(categoryLabelKeys[category]), normalizedItems)
    const metadata = buildDailyCostMetadata({
      categoryId: category,
      categoryLabel: t(categoryLabelKeys[category]),
      expenseAccountCode: expenseAccount.code,
      items: normalizedItems,
      createdByUuid: access.profile.uuid,
      createdAt: new Date().toISOString(),
    })
    if (!metadataWithinLimit(metadata)) { setError({ key: 'dailyCostMetadataTooLarge' }); return }
    const intent: DailyCostIntent = {
      accountingDate: date,
      summary,
      categoryId: category,
      amountMinor,
      lines: buildDailyCostLines(amountMinor, expenseAccount.code, paymentAccount.code),
      metadata,
      createCommand: newCommandId(),
      postCommand: newCommandId(),
      postAfter: canPost && !openingPending,
    }
    setCreatePending(intent)
    void runCreate(intent)
  }

  async function performPost(pending: PostPending) {
    try {
      const posted = await postStoreJournal(api, pending.draft.id, {
        revision: pending.draft.revision, command_id: pending.intent.postCommand,
      })
      setPostPending(null)
      setLastResult({ id: posted.id, state: 'posted', number: posted.number })
      setSuccess({ key: 'dailyCostPosted', tokens: { number: posted.number ?? posted.id } })
      refreshDay()
    } catch (cause) {
      if (cause instanceof ApiError && cause.serverMessage === 'opening_state_conflict') {
        setPostPending(null)
        setSuccess({ key: 'dailyCostSavedDraftOpeningPending', tokens: { id: pending.draft.id } })
        refreshDay()
        return
      }
      setPostPending({ ...pending, reconcile: isReconcileError(cause) })
      setError(serverErrorFeedback(cause))
      refreshDay()
    }
  }

  async function runCreate(intent: DailyCostIntent) {
    if (mutex.current) return
    mutex.current = true; setBusy(true); setError(null); setSuccess(null)
    try {
      let draft: StoreLedgerJournalDetail
      try {
        draft = await createStoreJournal(api, {
          accounting_date: intent.accountingDate,
          summary: intent.summary,
          lines: intent.lines,
          metadata: intent.metadata,
          command_id: intent.createCommand,
        })
      } catch (cause) {
        if (isExplicitValidationError(cause)) setCreatePending(null)
        setError(serverErrorFeedback(cause))
        return
      }
      setCreatePending(null)
      setLastResult({ id: draft.id, state: 'draft', number: draft.number })
      clearEntry()
      refreshDay()
      if (!intent.postAfter) {
        setSuccess(canPost
          ? { key: 'dailyCostSavedDraftOpeningPending', tokens: { id: draft.id } }
          : { key: 'dailyCostSavedDraft', tokens: { id: draft.id } })
        return
      }
      const pending = { intent, draft, reconcile: false }
      setPostPending(pending)
      await performPost(pending)
    } finally {
      mutex.current = false; setBusy(false)
    }
  }

  async function runPost(pending: PostPending) {
    if (mutex.current) return
    mutex.current = true; setBusy(true); setError(null); setSuccess(null)
    try { await performPost(pending) }
    finally { mutex.current = false; setBusy(false) }
  }

  async function askVoid(entry: DailyCostDay['entries'][number]) {
    if (!canWrite || mutex.current || formLocked || entry.state !== 'draft' || entry.origin !== 'manual') return
    const confirmed = await Dialog.confirm({
      title: t('dailyCostVoidConfirmTitle'),
      content: t('dailyCostVoidConfirmHint'),
      confirmText: t('dailyCostVoidDraft'),
      cancelText: t('cancel'),
    })
    if (!confirmed) return
    const pending: VoidPending = {
      id: entry.id, revision: entry.revision, commandId: newCommandId(),
      reason: t('dailyCostVoidReason'), reconcile: false,
    }
    setVoidPending(pending); setError(null); setSuccess(null)
    void runVoid(pending)
  }

  async function runVoid(pending: VoidPending) {
    if (mutex.current) return
    mutex.current = true; setBusy(true); setError(null); setSuccess(null)
    try {
      await voidStoreJournal(api, pending.id, { revision: pending.revision, reason: pending.reason, command_id: pending.commandId })
      setVoidPending(null)
      setSuccess({ key: 'dailyCostVoidedSuccess' })
      refreshDay()
    } catch (cause) {
      setVoidPending({ ...pending, reconcile: isReconcileError(cause) })
      setError(serverErrorFeedback(cause))
      refreshDay()
    } finally {
      mutex.current = false; setBusy(false)
    }
  }

  function dismissPost(pending: PostPending) {
    setPostPending(null); setError(null)
    setSuccess({ key: 'dailyCostDraftRetained', tokens: { id: pending.draft.id } })
  }

  function dismissVoid() {
    setVoidPending(null); setError(null); refreshDay()
  }

  function categoryText(entry: DailyCostDay['entries'][number]) {
    if (entry.categoryLabel) return entry.categoryLabel
    if (entry.categoryId && DAILY_COST_CATEGORY_IDS.includes(entry.categoryId as DailyCostCategoryId)) {
      return t(categoryLabelKeys[entry.categoryId as DailyCostCategoryId])
    }
    return t('dailyCostUnknown')
  }

  const displayAmount = (minor: string | null) => minor === null ? '—' : formatMinor(minor, book.scale)
  const submitDisabled = !canWrite || formLocked || Boolean(dateProblemFeedback) || !amountMinor || Boolean(accountFeedback)
  const currentDay = dayState.date === date && dayState.status === 'ready' ? dayState.day : null
  const validEntries = currentDay ? currentDay.entries.filter(entry => entry.state !== 'voided') : []
  const queryLoading = dayState.date === date && dayState.status === 'loading'
  const queryError = dayState.date === date && dayState.status === 'error' ? dayState.error : null

  return <DailyCostFrame>
    {!canWrite && <Notice subtle>{t('costEntryPermissionWrite')}</Notice>}
    {canWrite && <form className="daily-cost-form" noValidate onSubmit={(event: FormEvent) => {
      event.preventDefault(); submit()
    }}>
      <fieldset className="cost-form" disabled={formLocked}>
        <label className="field">{t('dailyCostCategory')}<select value={category} onChange={event => {
          setCategory(event.target.value as DailyCostCategoryId)
          setPaymentAccountCode(null)
          setError(null); setSuccess(null)
        }}>
          {DAILY_COST_CATEGORY_IDS.map(id => <option key={id} value={id}>{t(categoryLabelKeys[id])}</option>)}
        </select></label>
        <div className="daily-cost-date-field">
          <label className="field">{category === 'purchase' ? t('dailyCostPurchaseDate') : t('dailyCostDate')}<input type="date" value={date} disabled={formLocked} onChange={event => {
            setDate(event.target.value); setError(null); setSuccess(null)
          }} /></label>
          <p className="daily-cost-date-context">{storeToday === bookToday && access.store.timezone === book.timezone
            ? feedbackText(t, { key: 'dailyCostStoreTimezone', tokens: { timezone: access.store.timezone || 'UTC', date: storeToday } })
            : feedbackText(t, { key: 'dailyCostBookTimezoneMismatch', tokens: {
              storeZone: access.store.timezone || 'UTC', storeDate: storeToday, bookZone: book.timezone || 'UTC', bookDate: bookToday,
            } })}</p>
          {dateProblemFeedback && <p className="daily-cost-warning" role="status">{feedbackText(t, dateProblemFeedback)}</p>}
        </div>
        <label className="field">{category === 'purchase' ? t('dailyCostPurchaseTotal') : t('dailyCostAmount')}<input required inputMode="decimal" value={amount} maxLength={22} onChange={event => setAmount(event.target.value)} placeholder={book.scale ? `0.${'0'.repeat(book.scale)}` : '0'} /></label>
        <p className="daily-cost-currency">{t('dailyCostCurrencyPrecision').replace('{scale}', String(book.scale))}</p>
        <div className="daily-cost-items">
          <div className="daily-cost-items-heading">
            <span>{category === 'purchase' ? t('dailyCostPurchaseItems') : t('dailyCostItems')}</span>
            <small>{t('dailyCostItemsHint')}</small>
          </div>
          <div className="daily-cost-item-list">
            {items.map((item, index) => <div className="daily-cost-item-row" key={index}>
              <input aria-label={`${t('dailyCostItemName')} ${index + 1}`} value={item.name} maxLength={160} placeholder={t('dailyCostItemNamePlaceholder')} onChange={event => updateItem(index, 'name', event.target.value)} />
              <input aria-label={`${t('dailyCostItemQuantity')} ${index + 1}`} value={item.quantity} maxLength={14} inputMode="decimal" placeholder={t('dailyCostItemQuantityPlaceholder')} onChange={event => updateItem(index, 'quantity', event.target.value)} />
              <button type="button" className="daily-cost-item-remove" disabled={items.length === 1 || formLocked} aria-label={t('dailyCostRemoveItem')} onClick={() => removeItem(index)}><Trash2 size={16} /></button>
            </div>)}
          </div>
          <button type="button" className="daily-cost-add-item" disabled={items.length >= 100 || formLocked} onClick={() => setItems(current => [...current, { name: '', quantity: '' }])}>
            <Plus size={15} />{t('dailyCostAddItem')}
          </button>
        </div>
        <div className="daily-cost-auto-accounts">
          <div className="daily-cost-auto-heading"><strong>{t('dailyCostAutoAccounts')}</strong><small>{t('dailyCostAutoAccountsHint')}</small></div>
          {accountFeedback
            ? <p className="daily-cost-auto-error" role="status">{feedbackText(t, accountFeedback)}</p>
            : <div className="daily-cost-auto-grid">
              <div><span>{t('dailyCostExpenseAccount')}</span><strong>{expenseAccount?.code} · {expenseAccount?.name}</strong></div>
              <div>
                <span>{t('dailyCostPaymentAccount')}</span>
                {paymentAccounts.length > 1
                  ? <select aria-label={t('dailyCostPaymentAccount')} value={paymentAccount?.code ?? ''} onChange={event => {
                    setPaymentAccountCode(event.target.value)
                    setError(null); setSuccess(null)
                  }}>
                    {paymentAccounts.map(account => <option key={account.code} value={account.code}>{account.code} · {account.name}</option>)}
                  </select>
                  : <strong>{paymentAccount?.code} · {paymentAccount?.name}</strong>}
              </div>
            </div>}
        </div>
        {openingPending && <p className="daily-cost-warning" role="status">{t('dailyCostOpeningPendingHint')}</p>}
        <Button type="submit" color="primary" block disabled={submitDisabled} loading={busy}>{t('dailyCostSave')}</Button>
      </fieldset>
      <p className="daily-cost-save-hint" role="status">{canPost && !openingPending ? t('dailyCostSaveHint') : canPost ? t('dailyCostSaveDraftOpeningHint') : t('costEntryDraftOnlyHint')}</p>
    </form>}

    {error && <p className="daily-cost-error" role="alert">{feedbackText(t, error)}</p>}
    {success && <Notice subtle>{feedbackText(t, success)}</Notice>}
    {lastResult && <p className="daily-cost-result-ref" role="status"><span>{t('dailyCostVoucher')}</span><code>{lastResult.number ? `${lastResult.number} / ` : ''}{lastResult.id}</code></p>}

    {createPending && !busy && <div className="daily-cost-pending">
      <Notice>{t('dailyCostCreateUnknown')}</Notice>
      <Button block color="primary" onClick={() => void runCreate(createPending)}>{t('dailyCostRetryCreate')}</Button>
    </div>}
    {postPending && !busy && <div className="daily-cost-pending">
      <Notice>{t('dailyCostPostUnknown')}</Notice>
      <p className="daily-cost-pending-ref"><span>{t('dailyCostVoucher')}</span><code>{postPending.draft.id}</code></p>
      <Button block color="primary" onClick={() => void runPost(postPending)}>{t('dailyCostRetryPost')}</Button>
      <Button block fill="none" onClick={() => dismissPost(postPending)}>{t('dailyCostPostLater')}</Button>
    </div>}
    {voidPending && !busy && <div className="daily-cost-pending">
      <Notice>{t('dailyCostVoidUnknown')}</Notice>
      <Button block color="primary" onClick={() => void runVoid(voidPending)}>{t('dailyCostRetryVoid')}</Button>
      <Button block fill="none" onClick={dismissVoid}>{t('dailyCostPostLater')}</Button>
    </div>}

    <section className="daily-cost-day" aria-busy={queryLoading}>
      <header className="daily-cost-day-heading">
        <div><h3>{t('dailyCostDayTitle')}</h3><p>{date}</p></div>
        <button type="button" className="daily-cost-refresh" disabled={queryLoading || workspaceRefreshing} onClick={() => void refreshFromBackend()}>
          <RefreshCw size={15} className={queryLoading || workspaceRefreshing ? 'is-spinning' : ''} />{t('dailyCostRefresh')}
        </button>
      </header>
      {queryLoading && <p className="daily-cost-loading" role="status">{t('dailyCostLoadingDay')}</p>}
      {queryError && <div className="daily-cost-query-error"><Notice subtle>{t(queryError)}</Notice><Button block onClick={() => void refreshFromBackend()}>{t('dailyCostRetryQuery')}</Button></div>}
      {currentDay && <>
        {!currentDay.complete && <Notice>{t('dailyCostIncomplete')}</Notice>}
        <div className="daily-cost-day-summary">
          <div><span>{t('dailyCostPostedNet')}</span><strong>{currentDay.complete ? displayAmount(currentDay.postedNet) : '—'}</strong></div>
          <div><span>{t('dailyCostDraftNet')}</span><strong>{currentDay.complete ? displayAmount(currentDay.draftNet) : '—'}</strong></div>
          <div className="is-total"><span>{t('dailyCostTotalNet')}</span><strong>{currentDay.complete ? displayAmount(currentDay.totalNet) : '—'}</strong></div>
        </div>
        {currentDay.complete && validEntries.length === 0 && <p className="daily-cost-empty">{t('dailyCostEmpty')}</p>}
        {validEntries.length > 0 && <ul className="daily-cost-list">{validEntries.map(entry => <li key={entry.id}>
          <div className="daily-cost-entry-heading">
            <button type="button" className="daily-cost-entry-open" onClick={() => setVoucherDetailId(entry.id)}>
              <strong>{entry.summary}</strong>
            </button>
            <span className={`daily-cost-state is-${entry.state}`}>{entry.origin === 'reversal' && `${t('dailyCostEntryReversal')} · `}{t(entryStateKeys[entry.state])}</span>
          </div>
          <dl className="daily-cost-entry-meta">
            <div><dt>{t('dailyCostCategory')}</dt><dd>{categoryText(entry)}</dd></div>
            <div><dt>{t('dailyCostAmount')}</dt><dd>{displayAmount(entry.amountMinor)}</dd></div>
            <div><dt>{t('dailyCostCreator')}</dt><dd>{entry.createdByUuid ?? t('dailyCostUnknown')}</dd></div>
            <div><dt>{t('dailyCostCreatedAt')}</dt><dd>{entry.createdAt ?? t('dailyCostUnknown')}</dd></div>
            <div><dt>{t('dailyCostVoucher')}</dt><dd><button type="button" className="daily-cost-voucher-link" aria-label={t('costVoucherViewDetail')} onClick={() => setVoucherDetailId(entry.id)}><code>{entry.number ? `${entry.number} / ` : ''}{entry.id}</code><ChevronRight size={13} aria-hidden="true" /></button></dd></div>
            {entry.reversalOf && <div><dt>{t('dailyCostReversalOf')}</dt><dd><code>{entry.reversalOf}</code></dd></div>}
          </dl>
          {entry.items.length > 0 && <div className="daily-cost-entry-items">
            <span>{t('dailyCostItems')}</span>
            <p>{entry.items.map(item => `${item.name} × ${item.quantity}`).join('、')}</p>
          </div>}
          {entry.incomplete && <p className="daily-cost-entry-incomplete">{t('dailyCostIncompleteEntry')}</p>}
          {canWrite && entry.state === 'draft' && entry.origin === 'manual' && !entry.incomplete && <button type="button" className="daily-cost-void-button" disabled={formLocked} onClick={() => void askVoid(entry)}>{t('dailyCostVoidDraft')}</button>}
        </li>)}</ul>}
      </>}
    </section>
    {voucherDetailId && <CostVoucherDetailSheet api={api} journalId={voucherDetailId} workspace={workspace} onClose={() => setVoucherDetailId(null)} />}
  </DailyCostFrame>
}

function browserFixedCostStorage(): FixedCostStorage | null {
  if (typeof window === 'undefined') return null
  try { return window.localStorage } catch { return null }
}

function fixedCostProblemKey(problem: Extract<FixedCostReadResult, { status: 'error' }>['problem']): MessageKey {
  if (problem === 'unavailable') return 'costFixedStorageUnavailable'
  if (problem === 'mismatch') return 'costFixedMismatch'
  return 'costFixedInvalid'
}

function sumMinorAmounts(left: string | null, right: string | null): string | null {
  if (left === null || right === null) return null
  return (BigInt(left) + BigInt(right)).toString()
}

/** Convert reporting cents (2 decimals) into the ledger book's minor-unit scale. */
function centsToBookMinor(cents: number, scale: number): string {
  const value = BigInt(Math.max(0, Math.trunc(cents)))
  if (scale >= 2) return (value * 10n ** BigInt(scale - 2)).toString()
  const divisor = 10n ** BigInt(2 - scale)
  return ((value * 2n + divisor) / (divisor * 2n)).toString()
}

function CostAnalysisPanel({ state, from, to, completed }: {
  state: CostAnalysisState
  from: string
  to: string
  completed: number | null
}) {
  const { t } = useI18n()

  return <section className="cost-panel">
    <header className="cost-panel-heading"><span><Target size={21} /></span><div><h2>{t('costBreakEvenTitle')}</h2><p>{t('costBreakEvenHint')}</p></div></header>
    {state.status === 'loading' && <p className="daily-cost-loading" role="status">{t('loadingRecords')}</p>}
    {state.status === 'error' && <Notice>{t(state.error)}</Notice>}
    {state.status === 'ready' && (() => {
      const fixedMinor = state.fixed.status === 'ready' ? fixedCostRangeAllocationMinor(state.fixed.plan, from, to) : null
      const dayTotal = state.month.complete ? state.month.totalNet : null
      const purchaseTotal = state.purchase.complete ? state.purchase.amountMinor : null
      const totalCostMinor = sumMinorAmounts(sumMinorAmounts(fixedMinor, dayTotal), purchaseTotal)
      const displayAmount = (minor: string | null) => minor === null
        ? '—'
        : formatMinor(minor, state.workspace.book.scale)
      const revenueMinor = completed === null ? null : centsToBookMinor(completed, state.workspace.book.scale)
      let statusText = '—'
      let profitMinor: string | null = null
      let gapMinor: string | null = null
      if (revenueMinor !== null && totalCostMinor !== null) {
        const difference = BigInt(revenueMinor) - BigInt(totalCostMinor)
        if (difference >= 0n) {
          statusText = t('costProfitable')
          profitMinor = difference.toString()
          gapMinor = '0'
        } else {
          statusText = t('costBelowBreakEven')
          profitMinor = '0'
          gapMinor = (-difference).toString()
        }
      }
      return <>
        {state.fixed.status === 'empty' && <Notice subtle>{t('costFixedNotConfigured')}</Notice>}
        {state.fixed.status === 'error' && <Notice subtle>{t(fixedCostProblemKey(state.fixed.problem))}</Notice>}
        {!state.month.complete && <Notice>{t('costMonthIncomplete')}</Notice>}
        {!state.purchase.complete && <Notice>{t('costMonthPurchaseIncomplete')}</Notice>}
        <div className="cost-break-grid">
          <div><span>{t('costMonthlyRevenue')}</span><strong>{displayAmount(revenueMinor)}</strong></div>
          <div><span>{t('costMonthlyFixed')}</span><strong>{displayAmount(fixedMinor)}</strong></div>
          <div><span>{t('costMonthlyDaily')}</span><strong>{displayAmount(dayTotal)}</strong></div>
          <div><span>{t('costMonthlyPurchase')}</span><strong>{displayAmount(purchaseTotal)}</strong></div>
          <div><span>{t('costMonthlyTotalCost')}</span><strong>{displayAmount(totalCostMinor)}</strong></div>
          <div><span>{t('costProfitStatus')}</span><strong>{statusText}</strong></div>
          <div><span>{t('costProfitAmount')}</span><strong>{displayAmount(profitMinor)}</strong></div>
          <div><span>{t('costBreakEvenGap')}</span><strong>{displayAmount(gapMinor)}</strong></div>
        </div>
        <p className="cost-formula">{t('costFormula')}</p>
        <div className="cost-issue-list">
          <strong>{t('costCalculationStatus')}</strong>
          <p>{t('costCalculationMonth').replace('{from}', from).replace('{to}', to)}</p>
          <p>{t('costFixedLocalNotice')}</p>
        </div>
      </>
    })()}
  </section>
}

type PurchaseState =
  | { status: 'loading' }
  | { status: 'error'; error: MessageKey }
  | { status: 'ready'; workspace: StoreLedgerWorkspace; vouchers: HeadquartersPurchaseVoucher[]; complete: boolean }

function HeadquartersPurchasePanel({ api, access }: { api: StoreApi; access: StoreAccess }) {
  const { t } = useI18n()
  const [state, setState] = useState<PurchaseState>({ status: 'loading' })
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [voucherDetailId, setVoucherDetailId] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setState({ status: 'loading' })
    void Promise.all([readLedgerWorkspace(api), loadHeadquartersPurchaseVouchers(api)]).then(([workspace, result]) => {
      if (active) setState({
        status: 'ready', workspace,
        vouchers: result.vouchers, complete: result.complete,
      })
    }).catch((cause) => {
      if (active) setState({ status: 'error', error: errorKey(cause) })
    })
    return () => { active = false }
  }, [api, access.profile.uuid, access.store.uuid, refreshVersion])

  const displayAmount = (minor: string | null) => state.status !== 'ready' || minor === null
    ? '—'
    : formatMinor(minor, state.workspace.book.scale)
  const validVouchers = state.status === 'ready' ? state.vouchers.filter(voucher => voucher.state !== 'voided') : []

  return <section className="cost-panel">
    <header className="cost-panel-heading"><span><ClipboardCheck size={21} /></span><div><h2>{t('costPurchaseTitle')}</h2><p>{t('costPurchaseHint')}</p></div></header>
    <Notice subtle>{t('costPurchaseScopeNotice')}</Notice>
    <section className="daily-cost-day">
      <header className="daily-cost-day-heading">
        <div><h3>{t('costPurchaseList')}</h3><p>{t('costPurchaseListHint')}</p></div>
        <button type="button" className="daily-cost-refresh" disabled={state.status === 'loading'} onClick={() => setRefreshVersion(value => value + 1)}>
          <RefreshCw size={15} className={state.status === 'loading' ? 'is-spinning' : ''} />{t('dailyCostRefresh')}
        </button>
      </header>
      {state.status === 'loading' && <p className="daily-cost-loading" role="status">{t('costPurchaseLoading')}</p>}
      {state.status === 'error' && <div className="daily-cost-query-error"><Notice>{t(state.error)}</Notice><Button block onClick={() => setRefreshVersion(value => value + 1)}>{t('dailyCostRetryQuery')}</Button></div>}
      {state.status === 'ready' && <>
        {!state.complete && <Notice>{t('costPurchaseIncomplete')}</Notice>}
        {state.complete && validVouchers.length === 0 && <p className="daily-cost-empty">{t('costPurchaseEmpty')}</p>}
        {validVouchers.length > 0 && <ul className="daily-cost-list">{validVouchers.map((voucher) => <li key={voucher.id}>
          <div className="daily-cost-entry-heading">
            <button type="button" className="daily-cost-entry-open" onClick={() => setVoucherDetailId(voucher.id)}>
              <strong>{voucher.summary}</strong>
            </button>
            <span className={`daily-cost-state is-${voucher.state}`}>{voucher.origin === 'reversal' && `${t('dailyCostEntryReversal')} · `}{t(entryStateKeys[voucher.state])}</span>
          </div>
          <dl className="daily-cost-entry-meta">
            <div><dt>{t('dailyCostDate')}</dt><dd>{voucher.accountingDate}</dd></div>
            <div><dt>{t('dailyCostAmount')}</dt><dd>{displayAmount(voucher.amountMinor)}</dd></div>
            <div><dt>{t('dailyCostVoucher')}</dt><dd><button type="button" className="daily-cost-voucher-link" aria-label={t('costVoucherViewDetail')} onClick={() => setVoucherDetailId(voucher.id)}><code>{voucher.number ? `${voucher.number} / ` : ''}{voucher.id}</code><ChevronRight size={13} aria-hidden="true" /></button></dd></div>
            {voucher.sourceNumber && <div><dt>{t('costPurchaseSourceNumber')}</dt><dd>{voucher.sourceNumber}</dd></div>}
            {voucher.deliveryDate && <div><dt>{t('costPurchaseDeliveryDate')}</dt><dd>{voucher.deliveryDate}</dd></div>}
            {voucher.supplierName && <div><dt>{t('costPurchaseSupplier')}</dt><dd>{voucher.supplierName}</dd></div>}
            {voucher.reversalOf && <div><dt>{t('dailyCostReversalOf')}</dt><dd><code>{voucher.reversalOf}</code></dd></div>}
          </dl>
          {voucher.itemNames.length > 0 && <div className="daily-cost-entry-items">
            <span>{t('dailyCostItems')}</span>
            <p>{voucher.itemNames.join('、')}</p>
          </div>}
          {voucher.incomplete && <p className="daily-cost-entry-incomplete">{t('dailyCostIncompleteEntry')}</p>}
        </li>)}</ul>}
      </>}
    </section>
    {voucherDetailId && state.status === 'ready' && <CostVoucherDetailSheet api={api} journalId={voucherDetailId} workspace={state.workspace} onClose={() => setVoucherDetailId(null)} />}
  </section>
}

type VoucherDetailState =
  | { status: 'loading' }
  | { status: 'error'; error: MessageKey }
  | { status: 'ready'; detail: StoreLedgerJournalDetail }

type VoucherBusinessItem = {
  name: string
  quantity: string
  unitPrice: string
  subtotal: string
  subtotalMinor: string | null
}

const decimalPattern = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/

const asRecordValue = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown>
  : null
const asTextValue = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const asDecimalText = (value: unknown): string | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  const text = asTextValue(value)
  return text && decimalPattern.test(text) ? text : null
}
const asMinorText = (value: unknown): string | null => {
  const text = typeof value === 'number' && Number.isInteger(value) ? String(value) : asTextValue(value)
  return text && /^-?\d+$/.test(text) ? text : null
}

function scaledDecimal(digits: bigint, scale: number): string {
  if (scale === 0) return digits.toString()
  const raw = digits.toString().padStart(scale + 1, '0')
  const whole = raw.slice(0, -scale)
  const fraction = raw.slice(-scale).replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole
}

function multiplyDecimals(left: string, right: string): string | null {
  if (!decimalPattern.test(left) || !decimalPattern.test(right)) return null
  const parse = (value: string) => {
    const negative = value.startsWith('-')
    const unsigned = negative ? value.slice(1) : value
    const fraction = unsigned.includes('.') ? unsigned.split('.')[1]!.length : 0
    const digits = BigInt(unsigned.replace('.', '') || '0')
    return { digits: negative ? -digits : digits, fraction }
  }
  const leftValue = parse(left)
  const rightValue = parse(right)
  return scaledDecimal(leftValue.digits * rightValue.digits, leftValue.fraction + rightValue.fraction)
}

function voucherBusinessItems(value: unknown, scale: number, t: (key: MessageKey) => string): VoucherBusinessItem[] {
  if (!Array.isArray(value)) return []
  const rows: VoucherBusinessItem[] = []
  for (const raw of value) {
    const item = asRecordValue(raw)
    if (!item) continue
    const name = asTextValue(item.name) ?? asTextValue(item.item) ?? asTextValue(item.productName) ?? asTextValue(item.title)
    if (!name) continue
    const quantityValue = asDecimalText(item.quantity ?? item.qty ?? item.count)
    const unit = asTextValue(item.unit)
    const unitText = !unit ? '' : unit === 'piece' ? t('accountingPiece') : unit === 'jin' ? t('costUnitJin') : unit
    const quantity = quantityValue ? `${quantityValue}${unitText ? ` ${unitText}` : ''}` : '—'

    const perPiece = asMinorText(item.storePriceMinorPerPiece ?? item.priceMinorPerPiece)
    const perJin = asMinorText(item.storePriceMinorPerJin ?? item.priceMinorPerJin)
    const perKg = asMinorText(item.storePriceMinorPerKg ?? item.priceMinorPerKg)
    const minorPrice = asMinorText(item.unitPriceMinor ?? item.priceMinor ?? item.unit_price_minor ?? item.purchasePriceMinor)
    const rawPrice = asDecimalText(item.unitPrice ?? item.unit_price ?? item.price ?? item.purchasePrice ?? item.purchase_price ?? item.storePrice)
    let unitPrice = '—'
    if (perPiece !== null) unitPrice = `${formatMinor(perPiece, scale)}/${t('accountingPiece')}`
    else if (perJin !== null) unitPrice = `${formatMinor(perJin, scale)}/${t('costUnitJin')}`
    else if (perKg !== null) unitPrice = `${formatMinor(perKg, scale)}/kg`
    else if (minorPrice !== null) unitPrice = formatMinor(minorPrice, scale)
    else if (rawPrice !== null) unitPrice = rawPrice

    const subtotalMinorRaw = asMinorText(item.lineMinor ?? item.lineAmountMinor ?? item.amountMinor ?? item.subtotalMinor)
    const rawSubtotal = asDecimalText(item.lineAmount ?? item.line_amount ?? item.lineTotal ?? item.line_total ?? item.subtotal ?? item.amount ?? item.total)
    let subtotal = '—'
    let subtotalMinor: string | null = null
    if (subtotalMinorRaw !== null) {
      subtotalMinor = subtotalMinorRaw
      subtotal = formatMinor(subtotalMinorRaw, scale)
    } else if (rawSubtotal !== null) {
      subtotal = rawSubtotal
    } else if (rawPrice !== null && quantityValue !== null) {
      const computed = multiplyDecimals(rawPrice, quantityValue)
      if (computed !== null) subtotal = computed
    }
    rows.push({ name, quantity, unitPrice, subtotal, subtotalMinor })
  }
  return rows
}

function voucherDebitTotalMinor(detail: StoreLedgerJournalDetail): string | null {
  const balanced = journalVoucherAmountMinor(detail)
  if (balanced) return balanced
  let total = 0n
  for (const line of detail.lines) {
    if (!/^\d+$/.test(line.amount)) return null
    if (line.side === 'debit') total += BigInt(line.amount)
    else if (line.side !== 'credit') return null
  }
  return total.toString()
}

function VoucherDetailBody({ detail, workspace }: { detail: StoreLedgerJournalDetail; workspace: StoreLedgerWorkspace }) {
  const { t } = useI18n()
  const { scale } = workspace.book
  const accountName = (code: string) => workspace.accounts.find(account => account.code === code)?.name ?? ''
  const lines = [...detail.lines].sort((left, right) => left.position - right.position)
  const totalMinor = voucherDebitTotalMinor(detail)
  const amountText = (minor: string | null) => minor === null ? '—' : formatMinor(minor, scale)
  const purchase = isHeadquartersPurchaseDetail(detail)
  const daily = dailyCostSnapshot(detail)
  const metadata = detail.metadata?.schema === 1 ? detail.metadata.data : null
  const templateLabel: MessageKey = purchase ? 'costVoucherTemplatePurchase' : daily ? 'costVoucherTemplateDailyCost' : 'costVoucherTemplateJournal'
  const purchaseSourceNumber = asTextValue(metadata?.deliveryNo) ?? asTextValue(metadata?.deliveryNumber) ?? asTextValue(metadata?.sourceNumber)
  const purchaseDeliveryDate = asTextValue(metadata?.deliveryDate)
  const purchaseSupplier = asTextValue(metadata?.supplierName) ?? asTextValue(metadata?.supplier)
  const rawFreightMinor = asMinorText(metadata?.freightMinor ?? metadata?.freight_minor ?? metadata?.shippingFeeMinor ?? metadata?.shipping_fee_minor)
  const rawFreightDecimal = asDecimalText(metadata?.freight ?? metadata?.shippingFee ?? metadata?.deliveryFee ?? metadata?.freightAmount)
  let freightMinor: string | null = rawFreightMinor
  if (freightMinor === null && rawFreightDecimal !== null) {
    freightMinor = /^0+(?:\.0+)?$/.test(rawFreightDecimal) ? '0' : minorFromDecimal(rawFreightDecimal, scale)
  }
  const freightText = freightMinor !== null ? amountText(freightMinor) : rawFreightDecimal
  const metadataTotalMinor = asMinorText(metadata?.totalMinor ?? metadata?.total_minor)
  const metadataItems = Array.isArray(metadata?.items) ? metadata.items : null
  const metadataPurchase = asRecordValue(metadata?.purchase)
  const rawItems = purchase
    ? (metadataItems ?? (metadataPurchase ? [metadataPurchase] : []))
    : daily
      ? (metadataItems ?? daily.items)
      : []
  const businessItems = purchase || daily ? voucherBusinessItems(rawItems, scale, t) : []
  const itemsTotalMinor = businessItems.length > 0 && businessItems.every(item => item.subtotalMinor !== null)
    ? businessItems.reduce((sum, item) => sum + BigInt(item.subtotalMinor!), 0n).toString()
    : null
  const itemsWithFreightMinor = itemsTotalMinor !== null
    ? freightMinor !== null ? (BigInt(itemsTotalMinor) + BigInt(freightMinor)).toString() : itemsTotalMinor
    : null
  const businessTotalMinor = metadataTotalMinor ?? itemsWithFreightMinor
  const businessTotalText = amountText(businessTotalMinor ?? totalMinor)
  const dailyCategory = daily
    ? daily.categoryLabel ?? (daily.categoryId && (DAILY_COST_CATEGORY_IDS as readonly string[]).includes(daily.categoryId)
      ? t(categoryLabelKeys[daily.categoryId as DailyCostCategoryId])
      : daily.categoryId)
    : null
  const hasFacts = purchase
    ? Boolean(purchaseSourceNumber || purchaseDeliveryDate || purchaseSupplier)
    : Boolean(daily && (dailyCategory || daily.createdAt || daily.createdByUuid))

  return <div className="cost-voucher-detail">
    <header className="cost-voucher-hero">
      <div className="cost-voucher-hero-main">
        <p className="cost-voucher-eyebrow">{t(templateLabel)} · {t('costVoucherLedger')}</p>
        <h2>{detail.summary}</h2>
        <div className="cost-voucher-meta">
          <span>{detail.accounting_date}</span>
          {detail.number && <span>{detail.number}</span>}
          <StatusPill muted={detail.state === 'draft'} tone={detail.state === 'posted' ? 'positive' : undefined}>
            {detail.origin === 'reversal' && `${t('dailyCostEntryReversal')} · `}{t(entryStateKeys[detail.state])}
          </StatusPill>
        </div>
      </div>
      <div className="cost-voucher-total">
        <small>{t('costVoucherAmount')}</small>
        <strong>{amountText(totalMinor)}</strong>
      </div>
    </header>

    {detail.state === 'voided' && <Notice subtle>{t('costVoucherVoidedNotice')}</Notice>}

    {(purchase || daily) && <section className="cost-voucher-card">
      <header className="cost-voucher-card-head">
        <h3>{t('costVoucherBusinessInfo')}</h3>
        <span>{t(templateLabel)}</span>
      </header>
      {hasFacts && <div className="cost-voucher-facts">
        {purchase ? <>
          {purchaseDeliveryDate && <div><small>{t('costPurchaseDeliveryDate')}</small><strong>{purchaseDeliveryDate}</strong></div>}
          {purchaseSourceNumber && <div><small>{t('costPurchaseSourceNumber')}</small><strong>{purchaseSourceNumber}</strong></div>}
          {purchaseSupplier && <div><small>{t('costPurchaseSupplier')}</small><strong>{purchaseSupplier}</strong></div>}
        </> : daily ? <>
          {dailyCategory && <div><small>{t('dailyCostCategory')}</small><strong>{dailyCategory}</strong></div>}
          {daily.createdAt && <div><small>{t('dailyCostCreatedAt')}</small><strong>{daily.createdAt}</strong></div>}
          {daily.createdByUuid && <div><small>{t('dailyCostCreator')}</small><strong>{daily.createdByUuid}</strong></div>}
        </> : null}
      </div>}
      {(businessItems.length > 0 || freightText !== null) && <div className="cost-voucher-items-wrap">
        <table className="cost-voucher-table cost-voucher-items-table">
          <thead><tr><th>{t('costVoucherItemName')}</th><th>{t('dailyCostItemQuantity')}</th><th className="num">{t('unitPrice')}</th><th className="num">{t('costVoucherItemSubtotal')}</th></tr></thead>
          <tbody>{businessItems.map((item, index) => <tr key={`${item.name}:${index}`}>
            <td>{item.name}</td>
            <td>{item.quantity}</td>
            <td className="num">{item.unitPrice}</td>
            <td className="num">{item.subtotal}</td>
          </tr>)}</tbody>
          <tfoot>
            {freightText !== null && <tr className="cost-voucher-freight-row"><td colSpan={3}>{t('costVoucherFreight')}</td><td className="num">{freightText}</td></tr>}
            <tr><td colSpan={3}>{t('costVoucherTotal')}</td><td className="num">{businessTotalText}</td></tr>
          </tfoot>
        </table>
      </div>}
    </section>}

    <section className="cost-voucher-card">
      <header className="cost-voucher-card-head">
        <h3>{t('costVoucherLines')}</h3>
        <span>{lines.length}</span>
      </header>
      {lines.length === 0 ? <p className="daily-cost-empty">{t('dailyCostEmpty')}</p> : <div className="cost-voucher-table-wrap">
        <table className="cost-voucher-table">
          <thead><tr><th>{t('costVoucherAccount')}</th><th>{t('costVoucherSide')}</th><th className="num">{t('dailyCostAmount')}</th></tr></thead>
          <tbody>{lines.map((line, index) => <tr key={`${line.position}:${line.account_code}:${index}`}>
            <td><strong>{line.account_code}</strong>{accountName(line.account_code) && <small>{accountName(line.account_code)}</small>}</td>
            <td>{t(line.side === 'debit' ? 'accountingDebit' : 'accountingCredit')}</td>
            <td className="num">{amountText(line.amount)}</td>
          </tr>)}</tbody>
          <tfoot><tr><td colSpan={2}>{t('costVoucherAmount')}</td><td className="num">{amountText(totalMinor)}</td></tr></tfoot>
        </table>
      </div>}
    </section>

    <details className="cost-voucher-card cost-voucher-technical">
      <summary>{t('costVoucherTechnical')}</summary>
      <dl className="cost-voucher-meta-grid">
        <div><dt>{t('recordId')}</dt><dd><code>{detail.id}</code></dd></div>
        <div><dt>{t('costVoucherRevision')}</dt><dd>{detail.revision}</dd></div>
        <div><dt>{t('costVoucherOrigin')}</dt><dd>{detail.origin}</dd></div>
        {detail.reversal_of && <div><dt>{t('costVoucherReversalOf')}</dt><dd><code>{detail.reversal_of}</code></dd></div>}
        {detail.reversed_by && <div><dt>{t('costVoucherReversedBy')}</dt><dd><code>{detail.reversed_by}</code></dd></div>}
      </dl>
      {detail.metadata && <details className="cost-voucher-raw">
        <summary>{t('costVoucherRawMetadata')}</summary>
        <pre>{JSON.stringify(detail.metadata, null, 2)}</pre>
      </details>}
    </details>
  </div>
}

function CostVoucherDetailSheet({ api, journalId, workspace, onClose }: {
  api: StoreApi; journalId: string; workspace: StoreLedgerWorkspace; onClose: () => void
}) {
  const { t } = useI18n()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<VoucherDetailState>({ status: 'loading' })

  useEffect(() => {
    let active = true
    setState({ status: 'loading' })
    void readStoreJournal(api, journalId).then((detail) => {
      if (active) setState({ status: 'ready', detail })
    }).catch((cause) => {
      if (active) setState({ status: 'error', error: errorKey(cause) })
    })
    return () => { active = false }
  }, [api, attempt, journalId])

  return <LiveSheet open title={t('costVoucherDetail')} className="cost-voucher-sheet" onClose={onClose}>
    {state.status === 'loading' && <p className="daily-cost-loading" role="status">{t('costVoucherLoading')}</p>}
    {state.status === 'error' && <div className="daily-cost-query-error">
      <Notice>{t(state.error)}</Notice>
      <Button block onClick={() => setAttempt(value => value + 1)}>{t('dailyCostRetryQuery')}</Button>
    </div>}
    {state.status === 'ready' && <VoucherDetailBody detail={state.detail} workspace={workspace} />}
  </LiveSheet>
}

type FixedCostFormState = {
  name: string
  category: FixedCostCategory
  amount: string
  frequency: FixedCostFrequency
  effectiveFrom: string
  endDate: string
  note: string
}

type FixedCostEditState = { ruleId: string; minDate: string }

type FixedCostWorkspaceState =
  | { status: 'loading' }
  | { status: 'error'; error: MessageKey }
  | {
    status: 'ready'; workspace: StoreLedgerWorkspace; storage: FixedCostStorage | null
    storageKey: string; read: FixedCostReadResult
  }

function FixedCostFrame({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  return <section className="cost-panel">
    <header className="cost-panel-heading"><span><Settings2 size={21} /></span><div><h2>{t('costFixedTitle')}</h2><p>{t('costFixedHint')}</p></div></header>
    <Notice subtle>{t('costFixedLocalNotice')}</Notice>
    {children}
  </section>
}

function FixedCostPanel({ api, access, onPlanChanged }: { api: StoreApi; access: StoreAccess; onPlanChanged: () => void }) {
  const { t } = useI18n()
  const [state, setState] = useState<FixedCostWorkspaceState>({ status: 'loading' })

  useEffect(() => {
    let active = true
    setState({ status: 'loading' })
    void readLedgerWorkspace(api).then((workspace) => {
      const storage = browserFixedCostStorage()
      const storageKey = fixedCostStorageKey(access.profile.uuid, access.store.uuid, workspace.book.id)
      const read = readFixedCostPlan(storage, storageKey, {
        currency: workspace.book.currency,
        scale: workspace.book.scale,
        timezone: access.store.timezone || workspace.book.timezone,
      })
      if (active) setState({ status: 'ready', workspace, storage, storageKey, read })
    }).catch((cause) => {
      if (active) setState({ status: 'error', error: errorKey(cause) })
    })
    return () => { active = false }
  }, [access.profile.uuid, access.store.timezone, access.store.uuid, api])

  if (!can(access, 'accounting', 'read')) return <FixedCostFrame><Notice>{t('costEntryPermissionRead')}</Notice></FixedCostFrame>
  if (state.status === 'loading') return <FixedCostFrame><p role="status">{t('loadingRecords')}</p></FixedCostFrame>
  if (state.status === 'error') return <FixedCostFrame><Notice>{t(state.error)}</Notice></FixedCostFrame>
  if (state.read.status === 'error') return <FixedCostFrame><Notice>{t(fixedCostProblemKey(state.read.problem))}</Notice></FixedCostFrame>
  return <FixedCostFields
    key={`${access.profile.uuid}:${access.store.uuid}:${state.workspace.book.id}`}
    access={access} workspace={state.workspace} storage={state.storage} storageKey={state.storageKey}
    initialPlan={state.read.plan} onPlanChanged={onPlanChanged}
  />
}

function FixedCostFields({ access, workspace, storage, storageKey, initialPlan, onPlanChanged }: {
  access: StoreAccess
  workspace: StoreLedgerWorkspace
  storage: FixedCostStorage | null
  storageKey: string
  initialPlan: FixedCostPlan
  onPlanChanged: () => void
}) {
  const { t } = useI18n()
  const { book } = workspace
  const today = todayInTimezone(access.store.timezone || book.timezone)
  const tomorrow = addCalendarDays(today, 1)
  const canWrite = ['owner', 'manager'].includes(access.membership.role) && can(access, 'accounting', 'write')
  const blankForm = (startDate = today): FixedCostFormState => ({
    name: '', category: 'rent', amount: '', frequency: 'monthly', effectiveFrom: startDate, endDate: '', note: '',
  })
  const [plan, setPlan] = useState(initialPlan)
  const [form, setForm] = useState<FixedCostFormState>(() => blankForm())
  const [editing, setEditing] = useState<FixedCostEditState | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const [success, setSuccess] = useState<MessageKey | null>(null)
  const summaries = useMemo(() => summarizeFixedCostRules(plan, today), [plan, today])

  function resetForm() {
    setForm(blankForm())
    setEditing(null)
  }

  function persist(next: FixedCostPlan): boolean {
    if (!saveFixedCostPlan(storage, storageKey, next)) {
      setError('costFixedStorageUnavailable')
      return false
    }
    setPlan(next)
    onPlanChanged()
    return true
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    setError(null); setSuccess(null)
    if (!canWrite) return
    const name = form.name.trim()
    if (!name || name.length > 160) { setError('costFixedInvalidName'); return }
    const amountMinor = minorFromDecimal(form.amount, book.scale)
    if (!amountMinor) { setError('costFixedInvalidAmount'); return }
    if (!isDailyCostCalendarDate(form.effectiveFrom)
      || (editing && form.effectiveFrom < editing.minDate)
      || (form.endDate && (!isDailyCostCalendarDate(form.endDate) || form.endDate < form.effectiveFrom))) {
      setError('costFixedInvalidDates'); return
    }
    if (form.note.length > 1000) { setError('costFixedInvalidNote'); return }
    const version: FixedCostVersion = {
      ruleId: editing?.ruleId ?? newCommandId(),
      versionId: newCommandId(),
      name,
      category: form.category,
      amountMinor,
      frequency: form.frequency,
      effectiveFrom: form.effectiveFrom,
      endDate: form.endDate || null,
      enabled: true,
      note: form.note.trim(),
      updatedAt: new Date().toISOString(),
    }
    if (!persist(appendFixedCostVersion(plan, version))) return
    setSuccess(editing ? 'costFixedVersionSaved' : 'costFixedSaved')
    resetForm()
  }

  function beginEdit(summary: ReturnType<typeof summarizeFixedCostRules>[number], version: FixedCostVersion, restoring: boolean) {
    const nextDate = summary.future[0]?.effectiveFrom ?? tomorrow
    const minDate = nextDate > tomorrow ? nextDate : tomorrow
    setEditing({ ruleId: summary.ruleId, minDate })
    setForm({
      name: version.name,
      category: version.category,
      amount: formatMinor(version.amountMinor, book.scale),
      frequency: version.frequency,
      effectiveFrom: restoring ? tomorrow : minDate,
      endDate: version.endDate && version.endDate >= (restoring ? tomorrow : minDate) ? version.endDate : '',
      note: version.note,
    })
    setError(null); setSuccess(null)
  }

  async function askDisable(summary: ReturnType<typeof summarizeFixedCostRules>[number], version: FixedCostVersion) {
    if (!canWrite) return
    const confirmed = await Dialog.confirm({
      title: t('costFixedDisableTitle'),
      content: t('costFixedDisableHint').replace('{date}', tomorrow).replace('{name}', version.name),
      confirmText: t('costFixedDisableConfirm'),
      cancelText: t('cancel'),
    })
    if (!confirmed) return
    const next = disableFixedCostVersion(plan, summary.ruleId, newCommandId(), tomorrow, new Date().toISOString())
    if (!next) { setError('costFixedInvalidDates'); return }
    if (!persist(next)) return
    setSuccess('costFixedDisabled')
    if (editing?.ruleId === summary.ruleId) resetForm()
  }

  function statusKey(summary: ReturnType<typeof summarizeFixedCostRules>[number]): MessageKey {
    if (!summary.current) return 'costFixedStatusScheduled'
    if (!summary.current.enabled) return 'costFixedStatusDisabled'
    if (summary.current.endDate && summary.current.endDate < today) return 'costFixedStatusExpired'
    return 'costFixedStatusActive'
  }

  function statusClass(key: MessageKey): string {
    if (key === 'costFixedStatusActive') return 'active'
    if (key === 'costFixedStatusScheduled') return 'scheduled'
    return 'disabled'
  }

  const activeVersion = (summary: ReturnType<typeof summarizeFixedCostRules>[number]) => summary.current
  const representativeVersion = (summary: ReturnType<typeof summarizeFixedCostRules>[number]) => summary.current ?? summary.future[0] ?? null

  return <FixedCostFrame>
    {!canWrite && <Notice subtle>{t('costFixedReadOnly')}</Notice>}
    {canWrite && <form className="daily-cost-form" noValidate onSubmit={submit}>
      <fieldset className="cost-form">
        <div className="fixed-cost-form-heading">
          <strong>{t(editing ? 'costFixedEditTitle' : 'costFixedAddTitle')}</strong>
          {editing && <button type="button" onClick={resetForm}>{t('cancel')}</button>}
        </div>
        {editing && <p className="daily-cost-warning" role="status">{t('costFixedFromDateHint').replace('{date}', editing.minDate)}</p>}
        <label className="field">{t('costFixedName')}<input value={form.name} maxLength={160} onChange={(event) => setForm(current => ({ ...current, name: event.target.value }))} /></label>
        <label className="field">{t('costFixedCategory')}<select value={form.category} onChange={(event) => setForm(current => ({ ...current, category: event.target.value as FixedCostCategory }))}>{FIXED_COST_CATEGORIES.map((value) => <option key={value} value={value}>{t(expenseLabels[value])}</option>)}</select></label>
        <label className="field">{t('costFixedAmount')}<input inputMode="decimal" value={form.amount} maxLength={22} onChange={(event) => setForm(current => ({ ...current, amount: event.target.value }))} placeholder={book.scale ? `0.${'0'.repeat(book.scale)}` : '0'} /></label>
        <p className="daily-cost-currency">{t('dailyCostCurrencyPrecision').replace('{scale}', String(book.scale))}</p>
        <label className="field">{t('costFixedPeriod')}<select value={form.frequency} onChange={(event) => setForm(current => ({ ...current, frequency: event.target.value as FixedCostFrequency }))}><option value="monthly">{t('costPeriodMonthly')}</option><option value="daily">{t('costPeriodDaily')}</option></select></label>
        <label className="field">{t('costStartDate')}<input type="date" value={form.effectiveFrom} min={editing?.minDate} onChange={(event) => setForm(current => ({ ...current, effectiveFrom: event.target.value }))} /></label>
        <label className="field">{t('costEndDate')}<input type="date" value={form.endDate} min={form.effectiveFrom || editing?.minDate} onChange={(event) => setForm(current => ({ ...current, endDate: event.target.value }))} /></label>
        <label className="field">{t('costFixedNote')}<textarea value={form.note} maxLength={1000} onChange={(event) => setForm(current => ({ ...current, note: event.target.value }))} /></label>
        <Button type="submit" color="primary" block>{t(editing ? 'costFixedSaveVersion' : 'costFixedSave')}</Button>
      </fieldset>
    </form>}
    {error && <p className="daily-cost-error" role="alert">{t(error)}</p>}
    {success && <Notice subtle>{t(success)}</Notice>}
    <section className="daily-cost-day">
      <header className="daily-cost-day-heading"><div><h3>{t('costFixedList')}</h3><p>{today}</p></div></header>
      {summaries.length === 0 && <p className="daily-cost-empty">{t('costFixedEmpty')}</p>}
      {summaries.length > 0 && <ul className="daily-cost-list">{summaries.map((summary) => {
        const representative = representativeVersion(summary)
        if (!representative) return null
        const status = statusKey(summary)
        const current = activeVersion(summary)
        const currentIsActive = Boolean(current?.enabled && (!current.endDate || current.endDate >= today))
        const editVersion = summary.future[0] ?? representative
        const restoring = !currentIsActive && Boolean(current)
        return <li key={summary.ruleId}>
          <div className="daily-cost-entry-heading">
            <strong>{representative.name}</strong>
            <span className={`daily-cost-state fixed-cost-state is-${statusClass(status)}`}>{t(status)}</span>
          </div>
          <dl className="daily-cost-entry-meta">
            <div><dt>{t('costFixedCategory')}</dt><dd>{t(expenseLabels[representative.category])}</dd></div>
            <div><dt>{t('costFixedAmount')}</dt><dd>{formatMinor(representative.amountMinor, book.scale)}</dd></div>
            <div><dt>{t('costFixedPeriod')}</dt><dd>{t(representative.frequency === 'monthly' ? 'costPeriodMonthly' : 'costPeriodDaily')}</dd></div>
            <div><dt>{t('costStartDate')}</dt><dd>{representative.effectiveFrom}</dd></div>
            {representative.endDate && <div><dt>{t('costEndDate')}</dt><dd>{representative.endDate}</dd></div>}
            {representative.note && <div><dt>{t('costFixedNote')}</dt><dd>{representative.note}</dd></div>}
          </dl>
          {summary.future.length > 0 && <p className="fixed-cost-future-note">{t('costFixedFuturePlan').replace('{count}', String(summary.future.length))}</p>}
          {canWrite && <div className="fixed-cost-actions">
            <button type="button" onClick={() => beginEdit(summary, editVersion, restoring)}>{t(restoring ? 'costFixedRestore' : currentIsActive ? 'costFixedEditFromTomorrow' : 'costFixedEdit')}</button>
            {currentIsActive && <button type="button" className="is-danger" onClick={() => void askDisable(summary, representative)}>{t('costFixedDisable')}</button>}
          </div>}
        </li>
      })}</ul>}
    </section>
  </FixedCostFrame>
}
