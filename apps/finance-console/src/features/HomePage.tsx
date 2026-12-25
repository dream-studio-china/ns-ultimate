import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronRight, Landmark, ReceiptText, Store, WalletCards } from 'lucide-react'
import type { ApiClient } from '../api/client'
import {
  LedgerDataIncompleteError,
  loadAllJournalDetails,
  loadBookDraftJournalDetails,
  type BookDraftJournalDetails,
} from '../api/finance'
import { trustedAttachmentOrigins } from '../api/media'
import {
  summarizeHeadquartersCost,
  type HeadquartersCostSummary,
} from '../domain/headquarters'
import { analyzeStorePeriod, metadataTemplate, type AnalyzedPeriod } from '../domain/reconciliation'
import { formatDisplayDate, formatMoney, isIsoDate, localToday, monthStart } from '../domain/money'
import type { BoundStore, FinanceWorkspace, JournalDetail, JournalListStateFilter, PurchaseEntryMode } from '../domain/ledger'
import { filterJournalList } from '../domain/ledger'
import { useI18n, type MessageKey } from '../i18n'
import { Button, EmptyState, ErrorNotice, LoadingState, Notice, SectionCard, Sheet, StateBadge } from '../ui'
import type { WorkspacePage, Scope } from './Workspace'

type RangeMode = 'today' | 'month' | 'custom'
type StateFilter = JournalListStateFilter

interface HomeProps {
  client: ApiClient
  bookId: number
  workspace: FinanceWorkspace
  scope: Scope
  storeUuid: string | null
  store: BoundStore | null
  dataVersion: number
  onOpenJournal: (id: string) => void
  onNavigate: (page: WorkspacePage, options?: { purchaseEntryMode?: PurchaseEntryMode }) => void
  onOpenStorePicker: () => void
}

const EMPTY_HQ_DETAILS: Awaited<ReturnType<typeof loadAllJournalDetails>> = { details: [], complete: false, unknownIds: [], tooMany: false }
const EMPTY_DRAFTS: BookDraftJournalDetails = { details: [], complete: false, failedIds: [], tooMany: false }

function guarded<T>(promise: Promise<T>, fallback: T): Promise<{ value: T; complete: boolean }> {
  return promise.then((value) => ({ value, complete: true })).catch((error: unknown) => {
    if (error instanceof LedgerDataIncompleteError) return { value: fallback, complete: false }
    throw error
  })
}

function formatLedgerAmount(value: string, currency: string, scale: number, locale: string): string {
  if (!/^[1-9]\d{0,18}$/.test(value)) return value
  try {
    return formatMoney(BigInt(value), currency, scale, locale)
  } catch {
    return value
  }
}

function rangeFor(mode: RangeMode, today: string, appliedCustom: { from: string; to: string }): { from: string; to: string } {
  if (mode === 'today') return { from: today, to: today }
  if (mode === 'month') return { from: monthStart(today), to: today }
  return appliedCustom
}

export function HomePage({ client, bookId, workspace, scope, storeUuid, store, dataVersion, onOpenJournal, onNavigate, onOpenStorePicker }: HomeProps) {
  const { t, locale } = useI18n()
  const book = workspace.book!
  const today = useMemo(() => localToday(book.timezone), [book.timezone])
  const [mode, setMode] = useState<RangeMode>('month')
  const [customFrom, setCustomFrom] = useState(monthStart(today))
  const [customTo, setCustomTo] = useState(today)
  const [appliedCustom, setAppliedCustom] = useState({ from: monthStart(today), to: today })
  const [customError, setCustomError] = useState(false)
  const [stateFilter, setStateFilter] = useState<StateFilter>('all')
  const [accountFilter, setAccountFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [hqDetails, setHqDetails] = useState<JournalDetail[]>([])
  const [hqIncomplete, setHqIncomplete] = useState(false)
  const [hqTooMany, setHqTooMany] = useState(false)
  const [headquartersCost, setHeadquartersCost] = useState<HeadquartersCostSummary | null>(null)
  const [storePurchaseCost, setStorePurchaseCost] = useState<HeadquartersCostSummary | null>(null)
  const [costSheetOpen, setCostSheetOpen] = useState(false)
  const [storeDetails, setStoreDetails] = useState<JournalDetail[]>([])
  const [storeComplete, setStoreComplete] = useState(true)
  const [storeTooMany, setStoreTooMany] = useState(false)
  const [analysis, setAnalysis] = useState<AnalyzedPeriod | null>(null)
  const requestSeq = useRef(0)
  const range = rangeFor(mode, today, appliedCustom)

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!isIsoDate(range.from) || !isIsoDate(range.to) || range.from > range.to) {
      setCustomError(true)
      return
    }
    setCustomError(false)
    setLoading(true)
    setError(null)
    const sequence = ++requestSeq.current
    try {
      const params = { from: range.from, to: range.to }
      if (scope === 'hq') {
        const options = { signal }
        // Headquarters revenue overview (management orders/invoices) is temporarily disabled.
        const [hqLoaded, draftsLoaded] = await Promise.all([
          guarded(loadAllJournalDetails(client, bookId, null, params, { ...options, concurrency: 4, maxRows: 2000 }), EMPTY_HQ_DETAILS),
          guarded(loadBookDraftJournalDetails(client, bookId, params, { ...options, concurrency: 4, maxRows: 2000 }), EMPTY_DRAFTS),
        ])
        if (signal?.aborted || sequence !== requestSeq.current) return
        const hqResult = hqLoaded.value
        const hqComplete = hqLoaded.complete && hqResult.complete && !hqResult.tooMany
        const hqDetailsLoaded = hqResult.tooMany ? [] : hqResult.details
        setHqDetails(hqDetailsLoaded)
        setHqTooMany(hqResult.tooMany)
        setHqIncomplete(!hqComplete)

        const cost = summarizeHeadquartersCost({
          details: hqDetailsLoaded,
          accounts: workspace.accounts,
          from: range.from,
          to: range.to,
        })
        setHeadquartersCost(hqComplete
          ? cost
          : {
              ...cost,
              complete: false,
              reason: cost.reason ?? (hqResult.tooMany ? 'too_many_rows' : 'journal_detail_unavailable'),
              totalCostMinor: null,
            })

        const drafts = draftsLoaded.value
        const storePurchaseDrafts = drafts.details.filter((detail) =>
          typeof detail.store_uuid === 'string' && metadataTemplate(detail.metadata) === 'delivery_cost')
        const storeCost = summarizeHeadquartersCost({
          details: storePurchaseDrafts,
          accounts: workspace.accounts,
          from: range.from,
          to: range.to,
        })
        setStorePurchaseCost(draftsLoaded.complete && !drafts.tooMany
          ? storeCost
          : {
              ...storeCost,
              complete: false,
              reason: drafts.tooMany ? 'too_many_rows' : storeCost.reason ?? 'journal_detail_unavailable',
              totalCostMinor: null,
            })
        setStoreDetails([])
        setAnalysis(null)
      } else if (storeUuid) {
        const result = await loadAllJournalDetails(client, bookId, storeUuid, params, { signal, concurrency: 4, maxRows: 2000 })
        if (signal?.aborted || sequence !== requestSeq.current) return
        setStoreDetails(result.tooMany ? [] : result.details)
        setStoreComplete(result.complete)
        setStoreTooMany(result.tooMany)
        setHqDetails([])
        setHqTooMany(false)
        setHeadquartersCost(null)
        setStorePurchaseCost(null)
        setCostSheetOpen(false)
        setAnalysis(result.tooMany ? null : analyzeStorePeriod(result.details, {
          from: range.from,
          to: range.to,
          storeUuid,
          trustedOrigins: trustedAttachmentOrigins(),
          baseOrigin: typeof window === 'undefined' ? 'http://localhost' : window.location.origin,
        }))
      }
    } catch (cause) {
      if (signal?.aborted || sequence !== requestSeq.current) return
      setError(cause)
      setHqDetails([])
      setHqTooMany(false)
      setHeadquartersCost(null)
      setStorePurchaseCost(null)
      setStoreDetails([])
      setAnalysis(null)
    } finally {
      if (!signal?.aborted && sequence === requestSeq.current) setLoading(false)
    }
  }, [bookId, client, range.from, range.to, scope, storeUuid, workspace.accounts])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => { controller.abort() }
  }, [load, dataVersion, reloadNonce])

  useEffect(() => () => { requestSeq.current += 1 }, [])

  const canDraft = workspace.capabilities.includes('draft')
  const storeIncomplete = scope === 'store' && (!storeComplete || storeTooMany)
  const storeMetricsAvailable = scope === 'store' && !storeIncomplete
  const rows: JournalDetail[] = scope === 'hq' ? hqDetails : storeDetails
  const filteredRows = filterJournalList(rows, { state: stateFilter, accountCode: accountFilter })
  const purchaseNet = analysis?.netPurchasesMinor ?? null
  const purchaseCount = analysis?.purchases.length ?? 0
  const activeCount = storeDetails.filter((row) => row.state !== 'voided').length
  const stateLabels: Record<StateFilter, MessageKey> = { all: 'allStates', draft: 'stateDraft', posted: 'statePosted' }
  const accountOptions = useMemo(() => [...workspace.accounts].sort((left, right) => left.code.localeCompare(right.code)), [workspace.accounts])
  const costComplete = headquartersCost?.complete === true
  const storeCostComplete = storePurchaseCost?.complete === true
  const headquartersProfitMinor = costComplete && storeCostComplete
    && headquartersCost?.totalCostMinor !== null && headquartersCost?.totalCostMinor !== undefined
    && storePurchaseCost?.totalCostMinor !== null && storePurchaseCost?.totalCostMinor !== undefined
    ? storePurchaseCost.totalCostMinor - headquartersCost.totalCostMinor
    : null
  const headquartersProfitComplete = headquartersProfitMinor !== null
  const costDrafts = headquartersCost?.drafts ?? []
  const accountsByCode = useMemo(() => new Map(workspace.accounts.map((account) => [account.code, account])), [workspace.accounts])
  const storeNames = useMemo(() => new Map((workspace.stores ?? []).map((entry) => [entry.uuid, entry.name ? `${entry.name}${entry.code ? ` · ${entry.code}` : ''}` : entry.uuid])), [workspace.stores])

  function showMoney(value: bigint | null | undefined, complete: boolean): string {
    return complete && value !== null && value !== undefined ? formatMoney(value, book.currency, book.scale, locale) : '—'
  }

  function applyCustom() {
    if (!isIsoDate(customFrom) || !isIsoDate(customTo) || customFrom > customTo) { setCustomError(true); return }
    setAppliedCustom({ from: customFrom, to: customTo })
    setMode('custom')
    setCustomError(false)
  }

  return <div className="stack">
    <div className="page-heading home-heading">
      <div>
        <p className="eyebrow">{scope === 'hq' ? t('headquartersLedger') : t('storeLedger')}</p>
        <h1>{scope === 'hq' ? t('headquartersLedger') : store?.name ?? t('storeLedger')}</h1>
        <p>{scope === 'hq' ? t('hqReadOnlyHint') : store ? <code className="uuid-inline">{store.uuid}</code> : t('storeScopeHint')}</p>
      </div>
      {scope === 'store' && <Button variant="secondary" size="sm" onClick={onOpenStorePicker}><Store size={15} aria-hidden="true" />{t('changeStore')}</Button>}
    </div>

    <SectionCard className="range-card" title={<><CalendarDays size={17} aria-hidden="true" />{t('quickRange')}</>} extra={<span className="range-summary">{formatDisplayDate(range.from, locale)} – {formatDisplayDate(range.to, locale)}</span>}>
      <div className="chips" role="group" aria-label={t('quickRange')}>
        <button type="button" className={mode === 'today' ? 'active' : ''} aria-pressed={mode === 'today'} onClick={() => { setMode('today'); setCustomError(false) }}>{t('homeToday')}</button>
        <button type="button" className={mode === 'month' ? 'active' : ''} aria-pressed={mode === 'month'} onClick={() => { setMode('month'); setCustomError(false) }}>{t('homeMonth')}</button>
        <button type="button" className={mode === 'custom' ? 'active' : ''} aria-pressed={mode === 'custom'} onClick={() => setMode('custom')}>{t('customRange')}</button>
      </div>
      {mode === 'custom' && <div className="date-range-form">
        <label className="field"><span className="field-label">{t('fromDate')}</span><input type="date" value={customFrom} max={customTo || undefined} onChange={(event) => setCustomFrom(event.target.value)} /></label>
        <label className="field"><span className="field-label">{t('toDate')}</span><input type="date" value={customTo} min={customFrom || undefined} onChange={(event) => setCustomTo(event.target.value)} /></label>
        <Button variant="secondary" onClick={applyCustom}>{t('applyRange')}</Button>
      </div>}
      {customError && <Notice tone="warn">{t('dateRangeInvalid')}</Notice>}
    </SectionCard>

    {scope === 'store' && <div className="home-actions">
      {canDraft && <button type="button" className="action-card primary" onClick={() => onNavigate('purchase', { purchaseEntryMode: 'recognize' })}>
        <span><ReceiptText size={22} aria-hidden="true" /></span>
        <div><strong>{t('newPurchase')}</strong><small>{t('purchaseSubtitle')}</small></div>
        <ChevronRight size={18} aria-hidden="true" />
      </button>}
      {!canDraft && <Notice tone="info">{t('storeReadOnlyHint')}</Notice>}
    </div>}

    {loading && <LoadingState label={t('loadingRecords')} />}
    {!loading && Boolean(error) && <ErrorNotice error={error} onRetry={() => setReloadNonce((value) => value + 1)} />}
    {!loading && !error && <>
      {scope === 'hq' && hqIncomplete && <Notice tone="warn" title={t('incompleteAttribution')}>
        {hqTooMany ? t('tooManyRows') : t('incompleteAttributionHint')}
      </Notice>}
      {scope === 'store' && storeIncomplete && <Notice tone="warn" title={t('incompleteAttribution')}>
        {storeTooMany ? t('tooManyRows') : t('incompleteAttributionHint')}
      </Notice>}
      {/* Revenue metrics (gross revenue, discounts, refunds, net received) are temporarily hidden and the management order and payment invoice endpoints are not called
      {scope === 'hq' && headquartersRevenue && !headquartersRevenue.complete && <Notice tone="warn" title={t('revenueDataIncomplete')}>
        {t('revenueDataIncompleteHint')}
      </Notice>}
      */}
      {scope === 'hq' && headquartersCost && !headquartersCost.complete && <Notice tone="warn" title={t('costDataIncomplete')}>
        {t('costDataIncompleteHint')}
      </Notice>}
      {scope === 'hq' && storePurchaseCost && !storePurchaseCost.complete && <Notice tone="warn" title={t('storeCostDataIncomplete')}>
        {t('storeCostDataIncompleteHint')}
      </Notice>}
      {scope === 'hq' ? <>
        {/* Revenue metrics are temporarily hidden
        <div className="metric-grid">
          <div className="metric-card card">
            <span className="metric-label">{t('totalRevenue')}</span>
            <strong className="money-value">{showMoney(headquartersRevenue?.grossAmountMinor, revenueComplete)}</strong>
            <small>{t('paidOrderCount', { count: headquartersRevenue?.orderCount ?? 0 })}</small>
          </div>
          <div className="metric-card card">
            <span className="metric-label">{t('discountAmount')}</span>
            <strong className="money-value">{showMoney(headquartersRevenue?.discountAmountMinor, revenueComplete)}</strong>
            <small>{t('discountHint')}</small>
          </div>
          <div className="metric-card card">
            <span className="metric-label">{t('refundAmount')}</span>
            <strong className="money-value">{showMoney(headquartersRevenue?.refundAmountMinor, revenueComplete)}</strong>
            <small>{t('refundHint')}</small>
          </div>
          <div className="metric-card card highlight">
            <span className="metric-label">{t('netRevenue')}</span>
            <strong className="money-value">{showMoney(headquartersRevenue?.netAmountMinor, revenueComplete)}</strong>
            <small>{t('netRevenueHint')}</small>
          </div>
        </div>
        */}
        <div className="metric-grid">
          <button type="button" className="metric-card card metric-button" disabled={!headquartersCost} onClick={() => setCostSheetOpen(true)}>
            <span className="metric-label metric-action-label">{t('totalCost')}<ChevronRight size={16} aria-hidden="true" /></span>
            <strong className="money-value">{showMoney(headquartersCost?.totalCostMinor, costComplete)}</strong>
            <small>{costComplete ? t('draftCostHint', { count: headquartersCost?.draftCount ?? 0 }) : t('costDataIncomplete')}</small>
          </button>
          <div className="metric-card card">
            <span className="metric-label">{t('storePurchaseCost')}</span>
            <strong className="money-value">{showMoney(storePurchaseCost?.totalCostMinor, storeCostComplete)}</strong>
            <small>{storeCostComplete ? t('storePurchaseCostHint', { count: storePurchaseCost?.draftCount ?? 0 }) : t('storeCostDataIncomplete')}</small>
          </div>
        </div>
        <div className="metric-grid">
          <div className="metric-card card">
            <span className="metric-label">{t('headquartersPurchaseProfit')}</span>
            <strong className="money-value">{showMoney(headquartersProfitMinor, headquartersProfitComplete)}</strong>
            <small>{t('headquartersPurchaseProfitHint')}</small>
          </div>
        </div>
      </> : <div className="metric-grid">
        <div className="metric-card card">
          <span className="metric-label">{t('activeRecords')}</span>
          <strong>{storeMetricsAvailable ? activeCount : '—'}</strong>
          <small>{formatDisplayDate(range.from, locale)} – {formatDisplayDate(range.to, locale)}</small>
        </div>
        <div className="metric-card card highlight">
          <span className="metric-label">{t('postedPurchaseNet')}</span>
          <strong className="money-value">{storeMetricsAvailable && purchaseNet !== null ? formatMoney(purchaseNet, book.currency, book.scale, locale) : '—'}</strong>
          <small>{storeMetricsAvailable && analysis?.anomalies.length === 0 ? (purchaseCount > 0 ? t('purchaseDocCount', { count: purchaseCount }) : t('noPostedPurchaseYet')) : t('purchaseNetUnavailable')}</small>
        </div>
      </div>}

      <SectionCard title={<><WalletCards size={17} aria-hidden="true" />{t('recentRecords')}</>}>
        <div className="record-filters">
          <div className="chips compact" role="group" aria-label={t('allStates')}>
            {(['all', 'draft', 'posted'] as StateFilter[]).map((key) => <button type="button" key={key} className={stateFilter === key ? 'active' : ''} aria-pressed={stateFilter === key} onClick={() => setStateFilter(key)}>{t(stateLabels[key])}</button>)}
          </div>
          <label className="field record-account-filter">
            <span className="field-label">{t('account')}</span>
            <select value={accountFilter} onChange={(event) => setAccountFilter(event.target.value)} aria-label={t('account')}>
              <option value="">{t('allAccounts')}</option>
              {accountOptions.map((account) => <option key={account.code} value={account.code}>{account.code} · {account.name}</option>)}
            </select>
          </label>
        </div>
        {filteredRows.length === 0 ? <EmptyState icon={scope === 'hq' ? <Landmark size={30} /> : <ReceiptText size={30} />} title={scope === 'hq' ? t('hqEmptyTitle') : t('noRecords')} hint={scope === 'hq' ? t('hqEmptyHint') : t('storeEmptyHint')} /> : <div className="record-list">
          {filteredRows.slice(0, 200).map((row) => <button type="button" className="record-row" key={row.id} onClick={() => onOpenJournal(row.id)}>
            <span className="record-date">{formatDisplayDate(row.accounting_date, locale)}<small>{row.number ?? row.id.slice(0, 8)}</small></span>
            <span className="record-main"><strong>{row.summary}</strong><small>{t(row.origin === 'opening' ? 'technicalInfo' : 'journalDetailTitle')}{' '}{row.origin}</small></span>
            <StateBadge state={row.state} />
            <ChevronRight size={17} aria-hidden="true" />
          </button>)}
        </div>}
        {filteredRows.length > 200 && <p className="field-help">{t('recentLimitHint', { count: 200 })}</p>}
      </SectionCard>
    </>}

    <Sheet open={scope === 'hq' && costSheetOpen} onClose={() => setCostSheetOpen(false)} title={t('costDraftDetails')}>
      <div className="cost-sheet-summary">
        <div><span>{t('totalCost')}</span><strong>{showMoney(headquartersCost?.totalCostMinor, costComplete)}</strong></div>
        <small>{t('draftCostCount', { count: headquartersCost?.draftCount ?? 0 })} · {formatDisplayDate(range.from, locale)} – {formatDisplayDate(range.to, locale)}</small>
      </div>
      {headquartersCost && !headquartersCost.complete && <Notice tone="warn" title={t('costDataIncomplete')}>{t('costDataIncompleteHint')}</Notice>}
      {costDrafts.length === 0 ? <EmptyState title={t('noDraftCosts')} hint={t('draftCostHint', { count: 0 })} /> : <div className="cost-draft-list">
        {costDrafts.map(({ detail, costMinor }) => <article className="cost-draft-card" key={detail.id}>
          <div className="cost-draft-head">
            <div>
              <strong>{detail.summary}</strong>
              <small>{formatDisplayDate(detail.accounting_date, locale)} · {detail.number ?? detail.id.slice(0, 8)}</small>
              <small>{detail.store_uuid ? storeNames.get(detail.store_uuid) ?? detail.store_uuid : t('headquartersLedger')}</small>
            </div>
            <div className="cost-draft-amount">
              <StateBadge state="draft" />
              <small>{t('expenseAmount')}</small>
              <strong>{costMinor !== null ? formatMoney(costMinor, book.currency, book.scale, locale) : '—'}</strong>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table compact-table">
              <thead><tr><th>{t('account')}</th><th>{t('sideLabel')}</th><th className="num">{t('amount')}</th></tr></thead>
              <tbody>{detail.lines.map((line, index) => {
                const account = accountsByCode.get(line.account_code)
                return <tr key={`${detail.id}:${line.position ?? index}:${line.account_code}`}>
                  <td><strong>{line.account_code}</strong><small>{account?.name ?? t('unknown')}</small></td>
                  <td>{t(line.side === 'debit' ? 'debit' : 'credit')}</td>
                  <td className="num">{formatLedgerAmount(line.amount, book.currency, book.scale, locale)}</td>
                </tr>
              })}</tbody>
            </table>
          </div>
        </article>)}
      </div>}
    </Sheet>
  </div>
}
