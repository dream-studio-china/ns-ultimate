import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChartNoAxesCombined, ChevronLeft, ChevronRight, ReceiptText } from 'lucide-react'
import { useI18n, type MessageKey } from '../../shared/i18n'
import { can, type StoreAccess, type StoreApi, type TradeOrderDetail } from '../adapters/live'
import {
  calculatePaymentFee,
  isValidReportDateTimeRange,
  loadTradeReportingOrders,
  ordersForRefundReporting,
  readReportTimePreference,
  reportDateKey,
  reportDateTimeRangeForBusinessDay,
  reportingCycle,
  reportingDateRange,
  reportingMonthRange,
  shiftReportDate,
  shiftReportMonth,
  summarizeReport,
  writeReportTimePreference,
  type ReportDateTimeRange,
  type ReportPaymentMethod,
  type ReportRange,
} from '../reporting'
import { loadRefundSummary } from '../refund-summary'
import { ListFeedback, PageHeading, usePage } from './ui'
import { useReportingDay } from './use-reporting-day'

function formatDateKey(key: string, locale: string): string {
  const date = new Date(`${key}T12:00:00Z`)
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: '2-digit', day: '2-digit' }).format(date)
}

function formatReportDay(key: string, locale: string): string {
  const date = new Date(`${key}T12:00:00Z`)
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' }).format(date)
}

function formatReportMonth(key: string, locale: string): string {
  const date = new Date(`${key}-01T12:00:00Z`)
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', year: 'numeric', month: 'long' }).format(date)
}

function openNativePicker(event: { currentTarget: HTMLInputElement }): void {
  const input = event.currentTarget
  if (!input.showPicker) return
  try {
    input.showPicker()
  } catch {
    input.focus()
  }
}

const paymentOrder: ReportPaymentMethod[] = ['wechat', 'alipay', 'cash', 'other', 'unrecorded']
const reportRanges: { value: ReportRange; label: MessageKey }[] = [
  { value: 'day', label: 'reportRangeDay' },
  { value: 'month', label: 'reportRangeMonth' },
  { value: 'custom', label: 'custom' },
]
const reportRangeLabels: Record<ReportRange, MessageKey> = {
  day: 'reportRangeDay',
  month: 'reportRangeMonth',
  custom: 'custom',
}

function initialReportDateTimeRange(access: StoreAccess): ReportDateTimeRange {
  const businessDate = reportDateKey(new Date(), access.store.timezone)
  return reportDateTimeRangeForBusinessDay(businessDate, readReportTimePreference(access.store.uuid))
}

export function LiveReports({ api, access, initialDate = null, openDailyReport, openOrders, openCashier }: { api: StoreApi; access: StoreAccess; initialDate?: string | null; openDailyReport: () => void; openOrders: (range: ReportDateTimeRange) => void; openCashier: (date: string, pendingOnly?: boolean) => void }) {
  const { t, locale } = useI18n()
  const reportingDay = useReportingDay(access.store.uuid)
  const todayBusinessDate = useMemo(() => reportDateKey(new Date(), access.store.timezone), [access.store.timezone])
  const initialDay = initialDate ?? todayBusinessDate
  const initialCustomRange = () => initialDate ? reportingDateRange(initialDate, initialDate) : initialReportDateTimeRange(access)
  const [range, setRange] = useState<ReportRange>('day')
  const [selectedDay, setSelectedDay] = useState(initialDay)
  const [selectedMonth, setSelectedMonth] = useState(() => reportingCycle(initialDay, reportingDay).start.slice(0, 7))
  const [customDraft, setCustomDraft] = useState<ReportDateTimeRange>(() => initialCustomRange())
  const [customApplied, setCustomApplied] = useState<ReportDateTimeRange>(() => initialCustomRange())
  const load = useCallback(async () => ({
    items: await loadTradeReportingOrders(api, { includeItems: true }),
    page: 1,
    hasNext: false,
  }), [api])
  const list = usePage(load)
  const selectedDayRange = useMemo(() => reportingDateRange(selectedDay, selectedDay), [selectedDay])
  const selectedMonthRange = useMemo(() => reportingMonthRange(selectedMonth, reportingDay), [selectedMonth, reportingDay])
  const activeRange = range === 'day' ? selectedDayRange : range === 'month' ? selectedMonthRange : customApplied
  const baseSummary = useMemo(() => summarizeReport(list.items, range, reportingDay, new Date(), access.store.timezone, activeRange), [access.store.timezone, activeRange, list.items, range, reportingDay])
  const [orderItems, setOrderItems] = useState<ReadonlyMap<string, TradeOrderDetail['items']>>(() => new Map())
  const missingDetailIds = useMemo(() => [...new Set(baseSummary.orders
    .filter((order) => !order.orderSnapshot)
    .map((order) => order.tradeOrderUuid ?? order.uuid)
    .filter((tradeOrderUuid) => !orderItems.has(tradeOrderUuid)))].sort(), [baseSummary.orders, orderItems])
  const missingDetailKey = missingDetailIds.join(',')
  const [detailState, setDetailState] = useState({ loading: false, failed: false })
  useEffect(() => {
    const tradeOrderUuids = missingDetailKey ? missingDetailKey.split(',') : []
    if (!tradeOrderUuids.length) {
      setDetailState({ loading: false, failed: false })
      return
    }
    let active = true
    const next = new Map(orderItems)
    let cursor = 0
    let failed = false
    setDetailState({ loading: true, failed: false })
    async function worker() {
      while (cursor < tradeOrderUuids.length) {
        const tradeOrderUuid = tradeOrderUuids[cursor++]!
        try {
          const detail = await api.tradeOrderDetail(tradeOrderUuid)
          if (active) next.set(tradeOrderUuid, detail.items)
        } catch {
          failed = true
        }
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, tradeOrderUuids.length) }, () => worker())).then(() => {
      if (!active) return
      setOrderItems(next)
      setDetailState({ loading: false, failed })
    })
    return () => { active = false }
  }, [api, missingDetailKey])
  const ordersWithItems = useMemo(() => list.items.map((order) => {
    const items = orderItems.get(order.tradeOrderUuid ?? order.uuid)
    return items ? { ...order, orderSnapshot: { items: items.map((item) => ({ ...item })) } } : order
  }), [list.items, orderItems])
  const summary = useMemo(() => summarizeReport(ordersWithItems, range, reportingDay, new Date(), access.store.timezone, activeRange), [access.store.timezone, activeRange, ordersWithItems, range, reportingDay])
  const rankingPending = detailState.loading || (missingDetailIds.length > 0 && !detailState.failed)
  const refundOrders = useMemo(() => ordersForRefundReporting(list.items, range, reportingDay, new Date(), access.store.timezone, activeRange), [access.store.timezone, activeRange, list.items, range, reportingDay])
  const customRangeValid = isValidReportDateTimeRange(customDraft)
  const [refunds, setRefunds] = useState<{ loading: boolean; amount: number; failed: number }>({ loading: true, amount: 0, failed: 0 })
  const refundKey = refundOrders.map((order) => order.tradeOrderUuid ?? order.uuid).sort().join(',')
  useEffect(() => {
    let active = true
    if (!refundOrders.length) {
      setRefunds({ loading: false, amount: 0, failed: 0 })
      return () => { active = false }
    }
    setRefunds({ loading: true, amount: 0, failed: 0 })
    void loadRefundSummary(api, refundOrders).then((result) => {
      if (active) setRefunds({ loading: false, amount: result.amount, failed: result.failed })
    }).catch(() => {
      if (active) setRefunds({ loading: false, amount: 0, failed: refundOrders.length })
    })
    return () => { active = false }
  }, [api, refundKey])
  const money = (cents: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: access.store.currency }).format(cents / 100)
  const percentage = (value: number, total: number) => total > 0
    ? new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value / total)
    : '0%'
  const paymentAmount = Math.max(0, summary.orderAmount - summary.discountAmount)
  const paymentFee = calculatePaymentFee(paymentAmount)
  const netAmount = summary.orderAmount - summary.discountAmount - refunds.amount - paymentFee
  const reportingReady = !refunds.loading
  const orderRange = { startDate: summary.window.start, startTime: summary.window.startTime, endDate: summary.window.end, endTime: summary.window.endTime }
  const canOpenOrders = can(access, 'counter_order', 'read')
  const canOpenCashier = can(access, 'counter_session', 'read')
  const collectedAmount = reportingReady ? Math.max(0, netAmount - summary.pendingAmount) : null
  const amountRows = [
    { key: 'reportRevenue', value: summary.orderAmount, percent: null },
    { key: 'reportPendingAmount', value: summary.pendingAmount, percent: percentage(summary.pendingAmount, summary.orderAmount) },
    { key: 'reportDiscountAmount', value: summary.discountAmount, percent: percentage(summary.discountAmount, summary.orderAmount) },
    { key: 'refundAmount', value: reportingReady ? refunds.amount : null, percent: reportingReady ? percentage(refunds.amount, summary.orderAmount) : null },
    { key: 'reportPaymentFee', value: paymentFee, percent: percentage(paymentFee, paymentAmount) },
    { key: 'reportNetAmount', value: reportingReady ? netAmount : null, percent: reportingReady ? percentage(netAmount, summary.orderAmount) : null },
    ...(summary.pendingAmount > 0 ? [{
      key: 'reportCollectedAmount' as const,
      value: collectedAmount,
      percent: collectedAmount === null ? null : percentage(collectedAmount, summary.orderAmount),
    }] : []),
  ] as const
  const payments = paymentOrder.flatMap((method) => {
    const row = summary.payments.find((payment) => payment.method === method)
    return row ? [row] : []
  })
  const rangeLabel = summary.window.start === summary.window.end
    ? `${formatDateKey(summary.window.start, locale)} ${summary.window.startTime.slice(0, 5)} - ${summary.window.endTime.slice(0, 5)}`
    : `${formatDateKey(summary.window.start, locale)} ${summary.window.startTime.slice(0, 5)} - ${formatDateKey(summary.window.end, locale)} ${summary.window.endTime.slice(0, 5)}`
  return <>
    <PageHeading eyebrow="reportEyebrow" title="reportTitle" subtitle="reportLiveSubtitle">
      <button type="button" className="report-daily-link" onClick={openDailyReport}><ChartNoAxesCombined size={16} /><span>{t('dailyReportButton')}</span><ChevronRight size={15} /></button>
    </PageHeading>
    <div className="segmented report-range-tabs" role="group" aria-label={t('reportRangeTabs')}>{reportRanges.map(({ value, label }) => <button key={value} type="button" className={range === value ? 'active' : ''} aria-pressed={range === value} onClick={() => setRange(value)}>{t(label)}</button>)}</div>
    {range === 'day' && <div className="report-period-nav" role="group" aria-label={t('reportPeriodNavigation')}>
      <button type="button" aria-label={t('reportPreviousDay')} onClick={() => setSelectedDay((current) => shiftReportDate(current, -1))}><ChevronLeft size={18} /></button>
      <label className="report-period-value">
        <span>{formatReportDay(selectedDay, locale)}</span>
        <input className="report-period-picker" type="date" aria-label={t('reportSelectDate')} value={selectedDay} onChange={(event) => { if (event.target.value) setSelectedDay(event.target.value) }} onClick={(event) => openNativePicker(event)} />
      </label>
      <button type="button" aria-label={t('reportNextDay')} onClick={() => setSelectedDay((current) => shiftReportDate(current, 1))}><ChevronRight size={18} /></button>
    </div>}
    {range === 'month' && <div className="report-period-nav" role="group" aria-label={t('reportPeriodNavigation')}>
      <button type="button" aria-label={t('reportPreviousMonth')} onClick={() => setSelectedMonth((current) => shiftReportMonth(current, -1))}><ChevronLeft size={18} /></button>
      <label className="report-period-value">
        <span>{formatReportMonth(selectedMonth, locale)}</span>
        <input className="report-period-picker" type="month" aria-label={t('reportSelectMonth')} value={selectedMonth} onChange={(event) => { if (event.target.value) setSelectedMonth(event.target.value) }} onClick={(event) => openNativePicker(event)} />
      </label>
      <button type="button" aria-label={t('reportNextMonth')} onClick={() => setSelectedMonth((current) => shiftReportMonth(current, 1))}><ChevronRight size={18} /></button>
    </div>}
    {range === 'custom' && <form className="report-date-range" onSubmit={(event) => {
      event.preventDefault()
      if (customRangeValid) {
        setCustomApplied({ ...customDraft })
        writeReportTimePreference(access.store.uuid, { startTime: customDraft.startTime, endTime: customDraft.endTime })
      }
    }}>
      <div className="report-date-range-heading"><strong>{t('reportCustomRange')}</strong><span>{t('reportCustomRangeHint')}</span></div>
      <div className="report-date-range-grid">
        <label><span>{t('reportStartDate')}</span><input type="date" aria-label={t('reportStartDate')} value={customDraft.startDate} onChange={(event) => setCustomDraft((current) => ({ ...current, startDate: event.target.value }))} required /></label>
        <label><span>{t('reportStartTime')}</span><input type="time" step="1" aria-label={t('reportStartTime')} value={customDraft.startTime} onChange={(event) => setCustomDraft((current) => ({ ...current, startTime: event.target.value }))} required /></label>
        <label><span>{t('reportEndDate')}</span><input type="date" aria-label={t('reportEndDate')} value={customDraft.endDate} onChange={(event) => setCustomDraft((current) => ({ ...current, endDate: event.target.value }))} required /></label>
        <label><span>{t('reportEndTime')}</span><input type="time" step="1" aria-label={t('reportEndTime')} value={customDraft.endTime} onChange={(event) => setCustomDraft((current) => ({ ...current, endTime: event.target.value }))} required /></label>
      </div>
      {!customRangeValid && <p className="report-date-range-error" role="alert">{t('reportInvalidRange')}</p>}
      <button type="submit" className="report-date-range-submit" disabled={!customRangeValid}>{t('reportQuery')}</button>
    </form>}
    <ListFeedback state={{ ...list, items: summary.orders }} empty="noReportOrders" hint="noReportOrdersHint" icon={ChartNoAxesCombined} />
    {!list.loading && !list.error && <>
      <section className="report-hero report-financials" aria-label={t('reportRevenue')}>
        <div className="report-financial-heading"><p>{t('reportRevenue')}</p><span className="report-window-label">{t(reportRangeLabels[range])} · {rangeLabel}</span></div>
        <div className="report-amount-list">
          {amountRows.map(({ key, value, percent }, index) => <div className={`report-amount-row ${key === 'reportNetAmount' ? 'is-net' : ''}`} key={key}>
            <span>{t(key)}</span>
            <strong>{value === null ? '…' : money(value)}</strong>
            {index > 0 && <small>{percent ?? '…'}</small>}
          </div>)}
        </div>
        <p className="report-fee-hint">{t('reportFeeHint')}</p>
        <div className="report-order-counts">
          <button type="button" disabled={!canOpenOrders} title={canOpenOrders ? undefined : t('reportOrderAccessRequired')} onClick={() => openOrders(orderRange)}><ReceiptText size={17} /><span>{t('settledOrders')}</span><strong>{summary.settledBatchCount}</strong><ChevronRight size={15} /></button>
          <button type="button" disabled={!canOpenCashier} title={canOpenCashier ? undefined : t('cashierAccessHint')} onClick={() => openCashier(summary.window.start, true)}><ChartNoAxesCombined size={17} /><span>{t('pendingOrders')}</span><strong>{summary.pendingTableCount}</strong><ChevronRight size={15} /></button>
        </div>
      </section>
      {refunds.failed > 0 && !refunds.loading && <p className="workspace-report-hint" role="status">{t('reportRefundPartial').replace('{count}', String(refunds.failed))}</p>}
      <p className="workspace-report-hint">{t('reportScopeHint')}</p>
      <section className="surface-card workspace-report-card"><div className="section-heading"><h2>{t('salesRanking')}</h2><span className="section-mark">TOP PRODUCTS</span></div>
        {rankingPending ? <p className="workspace-report-empty" role="status">{t('loadingRecords')}</p>
          : summary.products.length ? <>
            {detailState.failed && <p className="workspace-report-hint" role="status">{t('requestFailed')}</p>}
            <div className="sales-ranking">{summary.products.map((item, index) => <div key={item.name}><span className="rank-number">{String(index + 1).padStart(2, '0')}</span><div><h3>{item.name}</h3><div className="rank-track"><span style={{ width: `${item.quantity / summary.products[0]!.quantity * 100}%` }} /></div></div><strong>{item.quantity}<small>{t('portion')}</small></strong></div>)}</div>
          </>
          : <p className="workspace-report-empty">{detailState.failed ? t('requestFailed') : t('noSales')}</p>}
      </section>
      <section className="surface-card workspace-report-card"><div className="section-heading"><h2>{t('paymentMix')}</h2><span className="section-mark">{t('settledOrders')}</span></div>
        {payments.length ? <div className="payment-mix">{payments.map(({ method, amount }) => <div key={method}><span className={`method-dot ${method === 'unrecorded' || method === 'other' ? 'unknown' : method}`} />{t(method)}<strong>{money(amount)}</strong></div>)}</div> : <p className="workspace-report-empty">{t('noRecordedPayments')}</p>}
      </section>
      <p className="workspace-report-hint">{t('reportDataHint')}</p>
    </>}
  </>
}
