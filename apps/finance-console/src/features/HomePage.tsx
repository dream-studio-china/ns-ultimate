import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronRight, Landmark, ReceiptText, Scale, Store, WalletCards } from 'lucide-react'
import type { ApiClient } from '../api/client'
import { loadAllJournalDetails, loadScopedJournals, type ScopedRows } from '../api/finance'
import { trustedAttachmentOrigins } from '../api/media'
import { analyzeStorePeriod, type AnalyzedPeriod } from '../domain/reconciliation'
import { formatDisplayDate, formatMoney, isIsoDate, localToday, monthStart } from '../domain/money'
import type { BoundStore, FinanceWorkspace, JournalDetail, JournalRow } from '../domain/ledger'
import { useI18n, type MessageKey } from '../i18n'
import { Button, EmptyState, ErrorNotice, LoadingState, Notice, SectionCard, StateBadge } from '../ui'
import type { WorkspacePage, Scope } from './Workspace'

type RangeMode = 'today' | 'month' | 'custom'
type StateFilter = 'all' | 'draft' | 'posted' | 'voided'

interface HomeProps {
  client: ApiClient
  bookId: number
  workspace: FinanceWorkspace
  scope: Scope
  storeUuid: string | null
  store: BoundStore | null
  dataVersion: number
  onOpenJournal: (id: string) => void
  onNavigate: (page: WorkspacePage) => void
  onOpenStorePicker: () => void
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
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [hqRows, setHqRows] = useState<JournalRow[]>([])
  const [hqIncomplete, setHqIncomplete] = useState(false)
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
        const result: ScopedRows<JournalRow> = await loadScopedJournals(client, bookId, null, params, { signal })
        if (signal?.aborted || sequence !== requestSeq.current) return
        setHqRows(result.rows)
        setHqIncomplete(!result.complete)
        setStoreDetails([])
        setAnalysis(null)
      } else if (storeUuid) {
        const result = await loadAllJournalDetails(client, bookId, storeUuid, params, { signal, concurrency: 4, maxRows: 2000 })
        if (signal?.aborted || sequence !== requestSeq.current) return
        setStoreDetails(result.tooMany ? [] : result.details)
        setStoreComplete(result.complete)
        setStoreTooMany(result.tooMany)
        setHqRows([])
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
      setHqRows([])
      setStoreDetails([])
      setAnalysis(null)
    } finally {
      if (!signal?.aborted && sequence === requestSeq.current) setLoading(false)
    }
  }, [bookId, client, range.from, range.to, scope, storeUuid])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => { controller.abort() }
  }, [load, dataVersion, reloadNonce])

  useEffect(() => () => { requestSeq.current += 1 }, [])

  const canDraft = workspace.capabilities.includes('draft')
  const canAudit = workspace.capabilities.includes('audit')
  const storeIncomplete = scope === 'store' && (!storeComplete || storeTooMany)
  const rows = scope === 'hq' ? hqRows : storeDetails
  const filteredRows = rows.filter((row) => stateFilter === 'all' ? true : row.state === stateFilter)
  const metricsAvailable = !(scope === 'hq' && hqIncomplete) && !storeIncomplete
  const draftCount = rows.filter((row) => row.state === 'draft').length
  const postedCount = rows.filter((row) => row.state === 'posted').length
  const purchaseNet = analysis?.netPurchasesMinor ?? null
  const postedPurchaseCount = analysis?.purchases.length ?? 0
  const stateLabels: Record<StateFilter, MessageKey> = { all: 'allStates', draft: 'stateDraft', posted: 'statePosted', voided: 'stateVoided' }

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
      {canDraft && <button type="button" className="action-card primary" onClick={() => onNavigate('purchase')}>
        <span><ReceiptText size={22} aria-hidden="true" /></span>
        <div><strong>{t('newPurchase')}</strong><small>{t('purchaseSubtitle')}</small></div>
        <ChevronRight size={18} aria-hidden="true" />
      </button>}
      {canAudit && <button type="button" className="action-card" onClick={() => onNavigate('reconcile')}>
        <span><Scale size={22} aria-hidden="true" /></span>
        <div><strong>{t('reconcileNow')}</strong><small>{t('reconciliationSubtitle')}</small></div>
        <ChevronRight size={18} aria-hidden="true" />
      </button>}
      {!canDraft && !canAudit && <Notice tone="info">{t('storeReadOnlyHint')}</Notice>}
    </div>}

    {loading && <LoadingState label={t('loadingRecords')} />}
    {!loading && Boolean(error) && <ErrorNotice error={error} onRetry={() => setReloadNonce((value) => value + 1)} />}
    {!loading && !error && <>
      {(scope === 'hq' && hqIncomplete) || storeIncomplete ? <Notice tone="warn" title={t('incompleteAttribution')}>
        {storeTooMany ? t('tooManyRows') : t('incompleteAttributionHint')}
      </Notice> : null}
      <div className="metric-grid">
        <div className="metric-card card">
          <span className="metric-label">{t('pendingDrafts')}</span>
          <strong>{metricsAvailable ? draftCount : '—'}</strong>
          <small>{formatDisplayDate(range.from, locale)} – {formatDisplayDate(range.to, locale)}</small>
        </div>
        {scope === 'hq' ? <div className="metric-card card">
          <span className="metric-label">{t('postedRecords')}</span>
          <strong>{metricsAvailable ? postedCount : '—'}</strong>
          <small>{t('headquartersReadOnly')}</small>
        </div> : <div className="metric-card card highlight">
          <span className="metric-label">{t('postedPurchaseNet')}</span>
          <strong className="money-value">{metricsAvailable && purchaseNet !== null ? formatMoney(purchaseNet, book.currency, book.scale, locale) : '—'}</strong>
          <small>{metricsAvailable && analysis?.anomalies.length === 0 ? (postedPurchaseCount > 0 ? t('purchaseDocCount', { count: postedPurchaseCount }) : t('noPostedPurchaseYet')) : t('purchaseNetUnavailable')}</small>
        </div>}
        <div className="metric-card card">
          <span className="metric-label">{t('recordsCount')}</span>
          <strong>{metricsAvailable ? rows.length : '—'}</strong>
          <small>{scope === 'hq' ? t('headquartersReadOnly') : t('storeLedger')}</small>
        </div>
      </div>

      <SectionCard title={<><WalletCards size={17} aria-hidden="true" />{t('recentRecords')}</>} extra={<div className="chips compact" role="group" aria-label={t('allStates')}>
        {(['all', 'draft', 'posted', 'voided'] as StateFilter[]).map((key) => <button type="button" key={key} className={stateFilter === key ? 'active' : ''} aria-pressed={stateFilter === key} onClick={() => setStateFilter(key)}>{t(stateLabels[key])}</button>)}
      </div>}>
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
  </div>
}
