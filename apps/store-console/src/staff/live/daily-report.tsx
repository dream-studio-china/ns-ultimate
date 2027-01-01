import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { useI18n, type MessageKey } from '../../shared/i18n'
import type { StoreAccess, StoreApi } from '../adapters/live'
import { loadRefundBreakdown } from '../refund-summary'
import {
  dailyReportCalendarMarker,
  isValidReportDateTimeRange,
  loadTradeReportingOrders,
  reportDateKey,
  reportingCycle,
  reportingDateRange,
  reportingMonthDates,
  shiftReportMonth,
  summarizeDailyReport,
  summarizeReport,
  type ReportDateTimeRange,
  type ReportingDateRange,
  type DailyReportCalendarMarkerName,
} from '../reporting'
import { PageHeading, usePage } from './ui'
import { useReportingDay } from './use-reporting-day'

type PeriodMode = 'month' | 'custom'

const calendarMarkerLabels: Record<DailyReportCalendarMarkerName, MessageKey> = {
  newYear: 'dailyReportHolidayNewYear',
  springFestival: 'dailyReportHolidaySpringFestival',
  qingming: 'dailyReportHolidayQingming',
  laborDay: 'dailyReportHolidayLaborDay',
  dragonBoat: 'dailyReportHolidayDragonBoat',
  midAutumn: 'dailyReportHolidayMidAutumn',
  nationalDay: 'dailyReportHolidayNationalDay',
  weekend: 'dailyReportWeekend',
}

function monthDate(month: string): Date {
  const [year, value] = month.split('-').map(Number)
  return new Date(Date.UTC(year ?? 1970, (value ?? 1) - 1, 1))
}

export function LiveDailyReport({ api, access, onBack, onSelectDate }: { api: StoreApi; access: StoreAccess; onBack: () => void; onSelectDate: (date: string) => void }) {
  const { t, locale } = useI18n()
  const reportingDay = useReportingDay(access.store.uuid)
  const currentMonth = useMemo(() => reportingCycle(reportDateKey(new Date(), access.store.timezone), reportingDay).start.slice(0, 7), [access.store.timezone, reportingDay])
  const initialDates = useMemo(() => reportingMonthDates(currentMonth, reportingDay), [currentMonth, reportingDay])
  const [mode, setMode] = useState<PeriodMode>('month')
  const [month, setMonth] = useState(currentMonth)
  const [customDraft, setCustomDraft] = useState<ReportingDateRange>(initialDates)
  const [customApplied, setCustomApplied] = useState<ReportingDateRange>(initialDates)
  useEffect(() => {
    setMonth(currentMonth)
    setCustomDraft(initialDates)
    setCustomApplied(initialDates)
    setMode('month')
  }, [currentMonth, initialDates, reportingDay])
  const load = useCallback(async () => ({
    items: await loadTradeReportingOrders(api),
    page: 1,
    hasNext: false,
  }), [api])
  const list = usePage(load)
  const periodDates = useMemo(() => mode === 'month' ? reportingMonthDates(month, reportingDay) : customApplied, [customApplied, mode, month, reportingDay])
  const range = useMemo<ReportDateTimeRange>(() => reportingDateRange(periodDates.startDate, periodDates.endDate), [periodDates])
  const customRange = useMemo(() => reportingDateRange(customDraft.startDate, customDraft.endDate), [customDraft])
  const customValid = isValidReportDateTimeRange(customRange)
  const settledOrders = useMemo(() => summarizeReport(list.items, 'custom', 1, new Date(), access.store.timezone, range).settledOrders, [access.store.timezone, list.items, range])
  const refundKey = settledOrders.map((order) => order.tradeOrderUuid ?? order.uuid).sort().join(',')
  const [refunds, setRefunds] = useState<{ loading: boolean; byOrder: ReadonlyMap<string, number>; failed: number }>({ loading: true, byOrder: new Map(), failed: 0 })
  useEffect(() => {
    let active = true
    if (!settledOrders.length) {
      setRefunds({ loading: false, byOrder: new Map(), failed: 0 })
      return () => { active = false }
    }
    setRefunds({ loading: true, byOrder: new Map(), failed: 0 })
    void loadRefundBreakdown(api, settledOrders).then((result) => {
      if (active) setRefunds({ loading: false, byOrder: result.byOrder, failed: result.failed })
    }).catch(() => {
      if (active) setRefunds({ loading: false, byOrder: new Map(), failed: settledOrders.length })
    })
    return () => { active = false }
  }, [api, refundKey, settledOrders])
  const report = useMemo(() => summarizeDailyReport(list.items, range, new Date(), access.store.timezone, refunds.byOrder), [access.store.timezone, list.items, range, refunds.byOrder])
  const maximum = Math.max(1, ...report.days.map((day) => day.netAmount))
  const money = (cents: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: access.store.currency }).format(cents / 100)
  const monthLabel = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(monthDate(month))
  const rangeLabel = periodDates.startDate === periodDates.endDate
    ? new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' }).format(new Date(`${periodDates.startDate}T12:00:00Z`))
    : `${periodDates.startDate} — ${periodDates.endDate}`
  const periodLabel = mode === 'month'
    ? reportingDay === 1 ? monthLabel : `${monthLabel} · ${rangeLabel}`
    : rangeLabel
  const dayLabel = (date: string) => new Intl.DateTimeFormat(locale, { month: '2-digit', day: '2-digit', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))
  const weekdayLabel = (date: string) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))
  const changeMonth = (amount: number) => {
    const next = shiftReportMonth(month, amount)
    setMonth(next)
    setCustomDraft(reportingMonthDates(next, reportingDay))
    setMode('month')
  }
  const ready = !list.loading && !refunds.loading
  return <>
    <PageHeading eyebrow="reportEyebrow" title="dailyReportTitle" subtitle="dailyReportSubtitle">
      <div className="daily-report-heading-actions">
        <button type="button" className="daily-report-icon-button" aria-label={t('dailyReportBack')} onClick={onBack}><ArrowLeft size={18} /></button>
        <button type="button" className="daily-report-icon-button" aria-label={t('refresh')} disabled={list.loading} onClick={list.reload}><RefreshCw size={17} className={list.loading ? 'is-spinning' : ''} /></button>
      </div>
    </PageHeading>

    <section className="daily-report-controls" aria-label={t('dailyReportPeriod')}>
      <div className="daily-report-month-nav">
        <button type="button" aria-label={t('dailyReportPreviousMonth')} onClick={() => changeMonth(-1)}><ChevronLeft size={17} /><span>{t('dailyReportPreviousMonth')}</span></button>
        <label><span>{t('dailyReportMonth')}</span><input type="month" aria-label={t('dailyReportMonth')} value={month} onChange={(event) => { if (event.target.value) { setMonth(event.target.value); setMode('month') } }} /></label>
        <button type="button" aria-label={t('dailyReportNextMonth')} onClick={() => changeMonth(1)}><span>{t('dailyReportNextMonth')}</span><ChevronRight size={17} /></button>
      </div>
      <form className="daily-report-custom" onSubmit={(event) => {
        event.preventDefault()
        if (!customValid) return
        setCustomApplied(customDraft)
        setMode('custom')
      }}>
        <div className="daily-report-custom-heading"><CalendarDays size={16} /><strong>{t('dailyReportCustom')}</strong><span>{t('dailyReportCustomHint')}</span></div>
        <div className="daily-report-custom-fields">
          <label><span>{t('reportStartDate')}</span><input type="date" aria-label={t('reportStartDate')} value={customDraft.startDate} onChange={(event) => setCustomDraft((current) => ({ ...current, startDate: event.target.value }))} required /></label>
          <label><span>{t('reportEndDate')}</span><input type="date" aria-label={t('reportEndDate')} value={customDraft.endDate} onChange={(event) => setCustomDraft((current) => ({ ...current, endDate: event.target.value }))} required /></label>
          <button type="submit" disabled={!customValid}>{t('dailyReportApply')}</button>
        </div>
        {!customValid && <p className="report-date-range-error" role="alert">{t('reportInvalidRange')}</p>}
      </form>
      <p className="daily-report-period-label">{periodLabel}</p>
    </section>

    {list.error && <div className="workspace-error" role="alert"><AlertCircle size={20} /><p>{t(list.error)}</p></div>}
    {!list.error && <>
      <section className="daily-report-summary" aria-busy={!ready}>
        <div><span>{t('dailyReportNetAmount')}</span><strong>{ready ? money(report.totalNetAmount) : '…'}</strong><small>{rangeLabel}</small></div>
        <div><span>{t('dailyReportGrossAmount')}</span><strong>{ready ? money(report.totalGrossAmount) : '…'}</strong></div>
        <div><span>{t('dailyReportRefundAmount')}</span><strong>{ready ? money(report.totalRefundAmount) : '…'}</strong></div>
        <div><span>{t('dailyReportDailyAverage')}</span><strong>{ready ? money(report.averageNetAmount) : '…'}</strong><small>{ready ? t('dailyReportAverageHint').replace('{days}', String(report.averageDayCount)) : ''}</small></div>
        <div><span>{t('dailyReportDiscountAmount')}</span><strong>{ready ? money(report.totalDiscountAmount) : '…'}</strong></div>
      </section>
      {refunds.failed > 0 && ready && <p className="workspace-report-hint" role="status">{t('dailyReportRefundPartial').replace('{count}', String(refunds.failed))}</p>}
      <section className="surface-card daily-report-chart-card">
        <div className="daily-report-chart-heading"><div><p className="workspace-eyebrow">DAILY NET COLLECTION</p><h2>{t('dailyReportChartTitle')}</h2><span>{t('dailyReportChartHint')}</span><div className="daily-report-chart-legend"><span className="is-holiday">{t('dailyReportHoliday')}</span><span className="is-weekend">{t('dailyReportWeekend')}</span></div></div><strong>{ready ? money(report.totalNetAmount) : '…'}</strong></div>
        {list.loading || refunds.loading
          ? <div className="daily-report-chart-loading" role="status"><span /><span /><span /><p>{t('loadingRecords')}</p></div>
          : <div className="daily-report-bars">
            {report.days.map((day) => {
              const marker = dailyReportCalendarMarker(day.date)
              const markerLabel = marker ? t(calendarMarkerLabels[marker.name]) : weekdayLabel(day.date)
              const details = `${day.date} · ${money(day.netAmount)} · ${t('dailyReportOrderCount').replace('{count}', String(day.orderCount))}${marker ? ` · ${markerLabel}` : ''}`
              return <button type="button" className={`daily-report-bar-row ${marker ? `is-${marker.kind}` : ''}`} aria-label={details} title={`${details} · ${t('reportTitle')}`} onClick={() => onSelectDate(day.date)} key={day.date}>
                <div className="daily-report-bar-label">
                  <time dateTime={day.date}>{dayLabel(day.date)}</time>
                  <span className="daily-report-day-marker">{markerLabel}</span>
                </div>
                <div className="daily-report-bar-track" aria-hidden="true"><span style={{ width: day.netAmount ? `${Math.max(2, day.netAmount / maximum * 100)}%` : '0%' }} /></div>
                <strong className={`daily-report-bar-value ${day.netAmount ? '' : 'is-empty'}`}>{day.netAmount ? money(day.netAmount) : '—'}</strong>
              </button>
            })}
          </div>}
      </section>
      <p className="workspace-report-hint">{t('dailyReportScopeHint')}</p>
    </>}
  </>
}
