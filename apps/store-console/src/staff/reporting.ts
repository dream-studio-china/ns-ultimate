import type { TradeOrderRow } from './adapters/live'

export type ReportRange = 'day' | 'month' | 'custom'
export type ReportPaymentMethod = 'wechat' | 'alipay' | 'cash' | 'other' | 'unrecorded'

export interface ReportDateTimeRange {
  startDate: string
  startTime: string
  endDate: string
  endTime: string
}

export interface ReportingDateRange {
  startDate: string
  endDate: string
}

export interface ReportTimePreference {
  startTime: string
  endTime: string
}

export interface DailyReportDay {
  date: string
  grossAmount: number
  refundAmount: number
  netAmount: number
  orderCount: number
  settledOrderCount: number
}

export interface DailyReportSummary {
  days: DailyReportDay[]
  totalGrossAmount: number
  totalRefundAmount: number
  totalDiscountAmount: number
  totalNetAmount: number
  averageNetAmount: number
  averageDayCount: number
}

export const DEFAULT_PAYMENT_FEE_RATE = 0.0038

/** A reporting day runs from 06:00 to 05:59:59 on the next calendar day. */
export const REPORTING_DAY_START_TIME = '06:00:00'
export const REPORTING_DAY_END_TIME = '05:59:59'

export function calculatePaymentFee(paymentBaseAmount: number, rate = DEFAULT_PAYMENT_FEE_RATE): number {
  if (!Number.isFinite(paymentBaseAmount) || !Number.isFinite(rate) || paymentBaseAmount <= 0 || rate <= 0) return 0
  return Math.round(paymentBaseAmount * rate)
}

export type DailyReportCalendarMarkerName = 'newYear' | 'springFestival' | 'qingming' | 'laborDay' | 'dragonBoat' | 'midAutumn' | 'nationalDay' | 'weekend'

export interface DailyReportCalendarMarker {
  kind: 'holiday' | 'weekend'
  name: DailyReportCalendarMarkerName
}

export interface ReportingOrder {
  uuid: string
  tradeOrderUuid?: string
  counterUuid?: string
  counterCode?: string
  counterName?: string
  counterSessionUuid?: string | null
  batchNumber?: string | null
  status: string
  paymentStatus?: string | null
  paymentMethod?: string | null
  paidAt?: string | null
  totalAmount: number
  originalAmount?: number | null
  discountAmount?: number | null
  refundedAmount?: number | null
  currency: string
  createdAt: string
  orderSnapshot?: unknown
}

interface ReportingCounterOrder {
  uuid: string
  tradeOrderUuid?: string
  status: string
  paymentStatus?: string | null
  paymentMethod?: string | null
  paidAt?: string | null
  totalAmount: number
  originalAmount?: number | null
  discountAmount?: number | null
  currency: string
  createdAt: string
  items: readonly { productName: string; quantity: number; unitPrice?: number; amount?: number }[]
}

export interface ReportingCounterSession {
  ordersVisible: boolean
  counter?: { uuid: string; code?: string; name?: string }
  orders?: readonly ReportingCounterOrder[]
}

export interface ReportingOrderSource {
  allTradeOrders(filters?: { includeItems?: boolean }): Promise<{ items: readonly TradeOrderRow[]; total: number }>
}

export function reportingOrdersFromCounterSessions(tables: readonly ReportingCounterSession[]): ReportingOrder[] {
  const orders = new Map<string, ReportingOrder>()
  for (const table of tables) {
    if (!table.ordersVisible) continue
    for (const order of table.orders ?? []) {
      const counterUuid = table.counter?.uuid
      const key = `${counterUuid ?? ''}:${order.uuid}`
      if (orders.has(key)) continue
      const tradeOrderUuid = order.tradeOrderUuid ?? order.uuid
      orders.set(key, {
        uuid: order.uuid,
        tradeOrderUuid,
        ...(counterUuid ? { counterUuid } : {}),
        ...(table.counter?.code ? { counterCode: table.counter.code } : {}),
        ...(table.counter?.name ? { counterName: table.counter.name } : {}),
        status: order.status,
        paymentStatus: order.paymentStatus ?? null,
        paymentMethod: order.paymentMethod ?? null,
        paidAt: order.paidAt ?? null,
        totalAmount: order.totalAmount,
        ...(order.originalAmount !== null && order.originalAmount !== undefined ? { originalAmount: order.originalAmount } : {}),
        ...(order.discountAmount !== null && order.discountAmount !== undefined ? { discountAmount: order.discountAmount } : {}),
        currency: order.currency,
        createdAt: order.createdAt,
        orderSnapshot: { items: order.items.map((item) => ({ ...item })) },
      })
    }
  }
  return [...orders.values()]
}

/** A settled report row is one batch in one counter session, even when read twice. */
export function reportingBatchKey(order: Pick<ReportingOrder, 'counterUuid' | 'counterSessionUuid' | 'batchNumber' | 'tradeOrderUuid' | 'uuid'>): string {
  if (order.batchNumber) return `${order.counterUuid ?? ''}:${order.counterSessionUuid ?? ''}:${order.batchNumber}`
  return `${order.counterUuid ?? ''}:${order.tradeOrderUuid ?? order.uuid}`
}

/** Unsettled orders are summarized by table, regardless of how many open batches it has. */
export function reportingTableKey(order: Pick<ReportingOrder, 'counterUuid' | 'tradeOrderUuid' | 'uuid'>): string {
  return order.counterUuid ?? order.tradeOrderUuid ?? order.uuid
}

/** Store-wide Trade order history remains readable after a counter session is closed. */
export function reportingOrdersFromTradeOrders(rows: readonly TradeOrderRow[]): ReportingOrder[] {
  const orders = new Map<string, ReportingOrder>()
  for (const row of rows) {
    if (orders.has(row.tradeOrderUuid)) continue
    orders.set(row.tradeOrderUuid, {
      uuid: row.storeOrderUuid ?? row.tradeOrderUuid,
      tradeOrderUuid: row.tradeOrderUuid,
      ...(row.counter ? {
        counterUuid: row.counter.uuid,
        counterCode: row.counter.code,
        counterName: row.counter.name,
      } : {}),
      ...(row.counterSessionUuid ? { counterSessionUuid: row.counterSessionUuid } : {}),
      ...(row.batchNumber ? { batchNumber: row.batchNumber } : {}),
      status: row.status,
      paymentStatus: row.paymentStatus,
      paymentMethod: row.paymentMethod,
      paidAt: row.paidAt,
      totalAmount: row.totalAmount,
      originalAmount: row.originalAmount,
      discountAmount: row.discountAmount,
      refundedAmount: row.refundedAmount,
      currency: row.currency,
      createdAt: row.createdAt,
      ...(row.items ? {
        orderSnapshot: {
          items: row.items.map((item) => ({
            productName: item.productName,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            amount: item.amount,
          })),
        },
      } : {}),
    })
  }
  return [...orders.values()]
}

/** Combine daily Store history with live counter rows without double-counting shared orders. */
export function mergeReportingOrders(
  history: readonly ReportingOrder[],
  sessions: readonly ReportingOrder[],
): ReportingOrder[] {
  const orders = new Map<string, ReportingOrder>()
  for (const order of history) {
    const key = order.tradeOrderUuid ?? order.uuid
    if (!orders.has(key)) orders.set(key, order)
  }
  for (const order of sessions) {
    const key = order.tradeOrderUuid ?? order.uuid
    const existing = orders.get(key)
    if (!existing) {
      orders.set(key, order)
      continue
    }
    // Counter rows keep the live payment state while Store history retains
    // session/batch metadata that the counter list does not expose.
    orders.set(key, {
      ...existing,
      status: order.status,
      paymentStatus: order.paymentStatus ?? existing.paymentStatus,
      paymentMethod: order.paymentMethod ?? existing.paymentMethod,
      paidAt: order.paidAt ?? existing.paidAt,
      totalAmount: order.totalAmount,
      originalAmount: order.originalAmount ?? existing.originalAmount,
      discountAmount: order.discountAmount ?? existing.discountAmount,
      counterUuid: order.counterUuid ?? existing.counterUuid,
      counterCode: order.counterCode ?? existing.counterCode,
      counterName: order.counterName ?? existing.counterName,
      orderSnapshot: existing.orderSnapshot ?? order.orderSnapshot,
    })
  }
  return [...orders.values()]
}

export async function loadTradeReportingOrders(api: ReportingOrderSource, options: { includeItems?: boolean } = {}): Promise<ReportingOrder[]> {
  return reportingOrdersFromTradeOrders((await api.allTradeOrders(options.includeItems ? { includeItems: true } : undefined)).items)
}

export interface ReportingWindow {
  start: string
  end: string
  startTime: string
  endTime: string
}

export interface ReportProduct {
  name: string
  quantity: number
  amount: number
}

export interface ReportSummary {
  orders: ReportingOrder[]
  settledOrders: ReportingOrder[]
  pendingOrders: ReportingOrder[]
  orderAmount: number
  discountAmount: number
  settledBatchCount: number
  pendingTableCount: number
  totalAmount: number
  settledAmount: number
  pendingAmount: number
  averageOrder: number
  products: ReportProduct[]
  payments: { method: ReportPaymentMethod; amount: number }[]
  window: ReportingWindow
}

const excludedStatuses = new Set(['cancelled', 'rejected', 'refunded', 'merged'])
const paidStatuses = new Set(['paid', 'fulfilled', 'completed'])
const refundedStatuses = new Set(['refunded', 'partial_refunded', 'partially_refunded'])

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function paymentSnapshot(order: ReportingOrder) {
  const snapshot = record(order.orderSnapshot)
  const payment = record(snapshot.payment)
  return { snapshot, payment }
}

/** Trade order status and payment fields are authoritative for reporting. */
export function orderPaymentState(order: ReportingOrder): { settled: boolean; method: ReportPaymentMethod } {
  const { snapshot, payment } = paymentSnapshot(order)
  const status = order.status.toLowerCase()
  const paymentStatus = (order.paymentStatus ?? stringValue(snapshot.paymentStatus))?.toLowerCase() ?? null
  const snapshotStatus = stringValue(snapshot.status)?.toLowerCase() ?? null
  const settled = Boolean(order.paidAt ?? snapshot.paidAt)
    || (paymentStatus !== null && ['paid', 'partial_refunded', 'partially_refunded'].includes(paymentStatus))
    || paidStatuses.has(status)
    || (snapshotStatus !== null && paidStatuses.has(snapshotStatus))
  const rawMethod = (order.paymentMethod ?? stringValue(snapshot.paymentMethod) ?? stringValue(payment.method))?.toLowerCase() ?? ''
  const method: ReportPaymentMethod = rawMethod.includes('wechat') || rawMethod.includes('weixin')
    ? 'wechat'
    : rawMethod.includes('alipay')
      ? 'alipay'
      : ['cash', 'cod'].some((value) => rawMethod.includes(value))
        ? 'cash'
        : rawMethod
          ? 'other'
          : 'unrecorded'
  return { settled, method }
}

/** Maps a store-local timestamp to the reporting day that contains it. */
export function reportingDateOfDateTime(dateTime: string): string {
  const date = dateTime.slice(0, 10)
  const time = dateTime.slice(11, 19)
  return time < REPORTING_DAY_START_TIME ? addDays(date, -1) : date
}

export function reportDateKey(date: Date, timeZone: string): string {
  return reportingDateOfDateTime(reportDateTimeKey(date, timeZone))
}

export function reportDateTimeKey(date: Date, timeZone: string): string {
  let formatter: Intl.DateTimeFormat
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
  }
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]))
  return `${calendarKey(Number(parts.year), Number(parts.month), Number(parts.day))}T${parts.hour}:${parts.minute}:${parts.second}`
}

function calendarKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function calendarDate(key: string): Date {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1, day!))
}

function validDateKey(key: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false
  const date = calendarDate(key)
  return calendarKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()) === key
}

function validTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value)
}

export function isValidReportDateTimeRange(range: ReportDateTimeRange): boolean {
  if (!validDateKey(range.startDate) || !validDateKey(range.endDate) || !validTime(range.startTime) || !validTime(range.endTime)) return false
  return `${range.startDate}T${range.startTime}` <= `${range.endDate}T${range.endTime}`
}

export function todayReportDateTimeRange(now: Date, timeZone: string): ReportDateTimeRange {
  const today = reportDateKey(now, timeZone)
  return reportingDateRange(today, today)
}

/** Places a stored time pair inside the selected 06:00-to-06:00 reporting day. */
export function reportDateTimeRangeForBusinessDay(businessDate: string, preference: ReportTimePreference): ReportDateTimeRange {
  const dateForTime = (time: string) => time < REPORTING_DAY_START_TIME ? addDays(businessDate, 1) : businessDate
  const startDate = dateForTime(preference.startTime)
  let endDate = dateForTime(preference.endTime)
  if (endDate < startDate || (endDate === startDate && preference.endTime < preference.startTime)) {
    endDate = addDays(endDate, 1)
  }
  return { startDate, startTime: preference.startTime, endDate, endTime: preference.endTime }
}

export function reportMonthKey(now: Date, timeZone: string): string {
  return reportDateKey(now, timeZone).slice(0, 7)
}

export function reportMonthRange(month: string): ReportDateTimeRange {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    const [year, monthNumber] = month.split('-').map(Number)
    const safeYear = Number.isInteger(year) && year! >= 1 ? year! : 1970
    const safeMonth = Number.isInteger(monthNumber) && monthNumber! >= 1 && monthNumber! <= 12 ? monthNumber! : 1
    const days = lastDayOfMonth(safeYear, safeMonth)
    return reportingDateRange(calendarKey(safeYear, safeMonth, 1), calendarKey(safeYear, safeMonth, days))
  }
  const [year, monthNumber] = month.split('-').map(Number)
  return reportingDateRange(calendarKey(year!, monthNumber!, 1), calendarKey(year!, monthNumber!, lastDayOfMonth(year!, monthNumber!)))
}

export function shiftReportMonth(month: string, amount: number): string {
  const [yearValue, monthValue] = month.split('-').map(Number)
  const year = Number.isInteger(yearValue) ? yearValue! : 1970
  const monthNumber = Number.isInteger(monthValue) ? monthValue! : 1
  const shifted = new Date(Date.UTC(year, monthNumber - 1 + Math.trunc(amount), 1))
  return `${String(shifted.getUTCFullYear()).padStart(4, '0')}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`
}

export function allDayDateRange(startDate: string, endDate: string): ReportDateTimeRange {
  return { startDate, startTime: '00:00:00', endDate, endTime: '23:59:59' }
}

/** Physical range covering every 06:00-to-next-06:00 reporting day from startDate through endDate. */
export function reportingDateRange(startDate: string, endDate: string): ReportDateTimeRange {
  return { startDate, startTime: REPORTING_DAY_START_TIME, endDate: addDays(endDate, 1), endTime: REPORTING_DAY_END_TIME }
}

function reportingDateWindow(start: string, end: string): ReportingWindow {
  const range = reportingDateRange(start, end)
  return { start: range.startDate, end: range.endDate, startTime: range.startTime, endTime: range.endTime }
}

function addDays(key: string, amount: number): string {
  const date = calendarDate(key)
  date.setUTCDate(date.getUTCDate() + amount)
  return calendarKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

/** Move between reporting-day date keys without changing the day boundary rules. */
export function shiftReportDate(date: string, amount: number): string {
  return addDays(date, amount)
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function reportingCutoff(year: number, month: number, reportingDay: number): string {
  return calendarKey(year, month, Math.min(reportingDay, lastDayOfMonth(year, month)))
}

function reportingCycleDates(year: number, month: number, reportingDay: number): ReportingDateRange {
  const normalizedDay = Number.isFinite(reportingDay) ? Math.trunc(reportingDay) : 1
  const cutoff = Math.min(Math.max(1, normalizedDay), 31)
  const start = reportingCutoff(year, month, cutoff)
  let nextYear = year
  let nextMonth = month + 1
  if (nextMonth === 13) { nextMonth = 1; nextYear += 1 }
  const nextStart = reportingCutoff(nextYear, nextMonth, cutoff)
  return { startDate: start, endDate: addDays(nextStart, -1) }
}

function reportingCycleWindow(year: number, month: number, reportingDay: number): ReportingWindow {
  const dates = reportingCycleDates(year, month, reportingDay)
  return reportingDateWindow(dates.startDate, dates.endDate)
}

/** A reporting day of 1 is the natural month; other values form rollover monthly cycles. */
export function reportingCycle(today: string, reportingDay: number): ReportingWindow {
  const [year, month, day] = today.split('-').map(Number)
  const normalizedDay = Number.isFinite(reportingDay) ? Math.trunc(reportingDay) : 1
  const cutoff = Math.min(Math.max(1, normalizedDay), 31)
  const effectiveCutoff = Math.min(cutoff, lastDayOfMonth(year!, month!))
  const startsThisMonth = day! >= effectiveCutoff
  let startYear = year!
  let startMonth = month!
  if (!startsThisMonth) {
    startMonth -= 1
    if (startMonth === 0) { startMonth = 12; startYear -= 1 }
  }
  return reportingCycleWindow(startYear, startMonth, cutoff)
}

/** Business dates belonging to the reporting cycle whose start falls in the selected month. */
export function reportingMonthDates(month: string, reportingDay: number): ReportingDateRange {
  let year = 1970
  let monthNumber = 1
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (match) {
    year = Number(match[1])
    monthNumber = Number(match[2])
  } else {
    const [yearValue, monthValue] = month.split('-').map(Number)
    if (Number.isInteger(yearValue) && yearValue! >= 1) year = yearValue!
    if (Number.isInteger(monthValue) && monthValue! >= 1 && monthValue! <= 12) monthNumber = monthValue!
  }
  return reportingCycleDates(year, monthNumber, reportingDay)
}

/** Physical range from 06:00 on the cycle start date to the end of its last reporting day. */
export function reportingMonthRange(month: string, reportingDay: number): ReportDateTimeRange {
  const dates = reportingMonthDates(month, reportingDay)
  return reportingDateRange(dates.startDate, dates.endDate)
}

export function reportWindow(range: ReportRange, reportingDay: number, now: Date, timeZone: string, customRange?: ReportDateTimeRange): ReportingWindow {
  const today = reportDateKey(now, timeZone)
  if (customRange && isValidReportDateTimeRange(customRange)) {
    return {
      start: customRange.startDate,
      end: customRange.endDate,
      startTime: customRange.startTime,
      endTime: customRange.endTime,
    }
  }
  if (range === 'day' || range === 'custom') return reportingDateWindow(today, today)
  return reportingCycle(today, reportingDay)
}

export function reportingLoadWindow(reportingDay: number, now: Date, timeZone: string): ReportingWindow {
  const today = reportDateKey(now, timeZone)
  const month = reportWindow('month', reportingDay, now, timeZone)
  const start = [today, month.start].sort()[0]!
  const end = [
    today,
    reportingDateOfDateTime(`${month.end}T${month.endTime}`),
  ].sort().at(-1)!
  return reportingDateWindow(start, end)
}

export function isOrderInReportingWindow(order: ReportingOrder, window: ReportingWindow, _today: string, timeZone: string): boolean {
  const created = new Date(order.createdAt)
  if (Number.isNaN(created.getTime())) return false
  const orderDateTime = reportDateTimeKey(created, timeZone)
  if (orderDateTime < `${window.start}T${window.startTime}` || orderDateTime > `${window.end}T${window.endTime}`) return false
  if (excludedStatuses.has(order.status.toLowerCase()) || order.paymentStatus?.toLowerCase() === 'refunded') return false
  return true
}

/**
 * Refund reporting follows the original order date. A refunded order can be
 * excluded from the settled-income projection, so select it independently
 * when it carries payment or refund evidence and ask the payment projection for
 * the refunded amount.
 */
export function ordersForRefundReporting(orders: ReportingOrder[], range: ReportRange, reportingDay: number, now: Date, timeZone: string, customRange?: ReportDateTimeRange): ReportingOrder[] {
  const window = reportWindow(range, reportingDay, now, timeZone, customRange)
  return orders.filter((order) => {
    const created = new Date(order.createdAt)
    if (Number.isNaN(created.getTime())) return false
    const orderDateTime = reportDateTimeKey(created, timeZone)
    if (orderDateTime < `${window.start}T${window.startTime}` || orderDateTime > `${window.end}T${window.endTime}`) return false
    if (orderPaymentState(order).settled) return true
    const { snapshot } = paymentSnapshot(order)
    const status = order.status.toLowerCase()
    const paymentStatus = (order.paymentStatus ?? stringValue(snapshot.paymentStatus))?.toLowerCase() ?? ''
    const snapshotStatus = stringValue(snapshot.status)?.toLowerCase() ?? ''
    return refundedStatuses.has(status) || refundedStatuses.has(paymentStatus) || refundedStatuses.has(snapshotStatus)
  })
}

function snapshotProducts(order: ReportingOrder): { name: string; quantity: number; amount: number }[] {
  const snapshot = record(order.orderSnapshot)
  const items = Array.isArray(snapshot.items) ? snapshot.items : []
  return items.flatMap((item) => {
    const value = record(item)
    const product = record(value.productSnapshot)
    const name = stringValue(value.productName) ?? stringValue(product.name)
    const quantity = typeof value.quantity === 'number' && Number.isInteger(value.quantity) && value.quantity > 0 ? value.quantity : 0
    const amount = typeof value.amount === 'number' && Number.isFinite(value.amount) ? value.amount
      : typeof value.unitPrice === 'number' && Number.isFinite(value.unitPrice) ? value.unitPrice * quantity : 0
    return name && quantity ? [{ name, quantity, amount }] : []
  })
}

function reportingOrderAmount(order: ReportingOrder): number {
  const original = order.originalAmount
  if (original !== null && original !== undefined && Number.isFinite(original) && original >= 0) return original
  const recordedDiscount = order.discountAmount
  if (recordedDiscount !== null && recordedDiscount !== undefined && Number.isFinite(recordedDiscount) && recordedDiscount >= 0) return order.totalAmount + recordedDiscount
  return order.totalAmount
}

function reportingDiscountAmount(order: ReportingOrder): number {
  const recordedDiscount = order.discountAmount
  if (recordedDiscount !== null && recordedDiscount !== undefined && Number.isFinite(recordedDiscount) && recordedDiscount >= 0) return recordedDiscount
  const original = order.originalAmount
  return original !== null && original !== undefined && Number.isFinite(original) && original >= 0
    ? Math.max(0, original - order.totalAmount)
    : 0
}

function orderHasPaymentRecord(order: ReportingOrder): boolean {
  if (orderPaymentState(order).settled) return true
  const { snapshot } = paymentSnapshot(order)
  const states = [order.status, order.paymentStatus ?? '', stringValue(snapshot.status) ?? '', stringValue(snapshot.paymentStatus) ?? ''].map((value) => value.toLowerCase())
  return states.some((state) => paidStatuses.has(state) || refundedStatuses.has(state))
}

export function summarizeReport(orders: ReportingOrder[], range: ReportRange, reportingDay: number, now: Date, timeZone: string, customRange?: ReportDateTimeRange): ReportSummary {
  const today = reportDateKey(now, timeZone)
  const window = reportWindow(range, reportingDay, now, timeZone, customRange)
  const included = orders.filter((order) => {
    const created = new Date(order.createdAt)
    return !Number.isNaN(created.getTime()) && isOrderInReportingWindow(order, window, today, timeZone)
  })
  const settled = included.filter((order) => orderPaymentState(order).settled)
  const pending = included.filter((order) => !orderPaymentState(order).settled)
  // Refunded orders are loaded separately because their current status no longer
  // proves settlement. Include them in the gross/discount totals so the refund
  // row can be deducted without losing the original order amount.
  const financialOrders = [...new Map([...included, ...ordersForRefundReporting(orders, range, reportingDay, now, timeZone, customRange)].map((order) => [reportingBatchKey(order), order])).values()]
  const products = new Map<string, ReportProduct>()
  for (const order of included) for (const item of snapshotProducts(order)) {
    const previous = products.get(item.name)
    products.set(item.name, { name: item.name, quantity: (previous?.quantity ?? 0) + item.quantity, amount: (previous?.amount ?? 0) + item.amount })
  }
  const paymentTotals = new Map<ReportPaymentMethod, number>()
  for (const order of settled) {
    const method = orderPaymentState(order).method
    paymentTotals.set(method, (paymentTotals.get(method) ?? 0) + order.totalAmount)
  }
  const orderAmount = financialOrders.reduce((total, order) => total + reportingOrderAmount(order), 0)
  const discountAmount = financialOrders.reduce((total, order) => total + reportingDiscountAmount(order), 0)
  const financialPendingOrders = financialOrders.filter((order) => !orderHasPaymentRecord(order))
  const totalAmount = included.reduce((total, order) => total + order.totalAmount, 0)
  const settledAmount = settled.reduce((total, order) => total + order.totalAmount, 0)
  return {
    orders: included,
    settledOrders: settled,
    pendingOrders: pending,
    orderAmount,
    discountAmount,
    // Refunded orders stay in the financial amount rows, but they are no longer
    // counted as settled batches in the order summary.
    settledBatchCount: new Set(settled.map(reportingBatchKey)).size,
    pendingTableCount: new Set(financialPendingOrders.map(reportingTableKey)).size,
    totalAmount,
    settledAmount,
    pendingAmount: totalAmount - settledAmount,
    averageOrder: included.length ? Math.round(totalAmount / included.length) : 0,
    products: [...products.values()].sort((left, right) => right.quantity - left.quantity),
    payments: [...paymentTotals.entries()].sort((left, right) => right[1] - left[1]).map(([method, amount]) => ({ method, amount })),
    window,
  }
}

/**
 * Builds a daily series by attributing every included order (paid or unpaid)
 * and confirmed refund to its 06:00-to-06:00 reporting day. The series always
 * includes zero-value dates so calendar navigation remains visually stable.
 */
export function summarizeDailyReport(
  orders: ReportingOrder[],
  range: ReportDateTimeRange,
  now: Date,
  timeZone: string,
  refundsByOrder: ReadonlyMap<string, number> = new Map(),
): DailyReportSummary {
  if (!isValidReportDateTimeRange(range)) return { days: [], totalGrossAmount: 0, totalRefundAmount: 0, totalDiscountAmount: 0, totalNetAmount: 0, averageNetAmount: 0, averageDayCount: 0 }
  const startDate = reportingDateOfDateTime(`${range.startDate}T${range.startTime}`)
  const endDate = reportingDateOfDateTime(`${range.endDate}T${range.endTime}`)
  if (startDate > endDate) return { days: [], totalGrossAmount: 0, totalRefundAmount: 0, totalDiscountAmount: 0, totalNetAmount: 0, averageNetAmount: 0, averageDayCount: 0 }
  const report = summarizeReport(orders, 'custom', 1, now, timeZone, range)
  const days = new Map<string, DailyReportDay>()
  for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
    days.set(date, { date, grossAmount: 0, refundAmount: 0, netAmount: 0, orderCount: 0, settledOrderCount: 0 })
  }
  for (const order of report.orders) {
    const created = new Date(order.createdAt)
    if (Number.isNaN(created.getTime())) continue
    const date = reportingDateOfDateTime(reportDateTimeKey(created, timeZone))
    const day = days.get(date)
    if (!day) continue
    const refund = Math.max(0, refundsByOrder.get(order.tradeOrderUuid ?? order.uuid) ?? 0)
    day.grossAmount += order.totalAmount
    day.refundAmount += Math.min(order.totalAmount, refund)
    day.orderCount += 1
    if (orderPaymentState(order).settled) day.settledOrderCount += 1
  }
  const series = [...days.values()]
  for (const day of series) day.netAmount = Math.max(0, day.grossAmount - day.refundAmount)
  const totalGrossAmount = series.reduce((total, day) => total + day.grossAmount, 0)
  const totalRefundAmount = series.reduce((total, day) => total + day.refundAmount, 0)
  const totalDiscountAmount = report.orders.reduce((total, order) => total + reportingDiscountAmount(order), 0)
  const totalNetAmount = series.reduce((total, day) => total + day.netAmount, 0)
  const averageDayCount = series.filter((day) => day.orderCount > 0).length
  return {
    days: series,
    totalGrossAmount,
    totalRefundAmount,
    totalDiscountAmount,
    totalNetAmount,
    averageNetAmount: averageDayCount ? Math.round(totalNetAmount / averageDayCount) : 0,
    averageDayCount,
  }
}

const qingmingDates = new Set([
  '2024-04-04', '2025-04-04', '2026-04-05', '2027-04-05', '2028-04-04',
  '2029-04-04', '2030-04-05', '2031-04-05', '2032-04-04',
])

function chineseLunarMonthDay(date: string): { month: number; day: number } | null {
  const parsed = new Date(`${date}T12:00:00+08:00`)
  if (Number.isNaN(parsed.getTime())) return null
  try {
    const values = Object.fromEntries(new Intl.DateTimeFormat('en-u-ca-chinese', {
      month: 'numeric',
      day: 'numeric',
      timeZone: 'Asia/Shanghai',
    }).formatToParts(parsed).map((part) => [part.type, part.value]))
    const month = Number(values.month)
    const day = Number(values.day)
    return Number.isInteger(month) && Number.isInteger(day) ? { month, day } : null
  } catch {
    return null
  }
}

/** Marks statutory festival days and ordinary weekends for the daily chart. */
export function dailyReportCalendarMarker(date: string): DailyReportCalendarMarker | null {
  const monthDay = date.slice(5)
  if (monthDay === '01-01') return { kind: 'holiday', name: 'newYear' }
  if (qingmingDates.has(date)) return { kind: 'holiday', name: 'qingming' }
  if (monthDay === '05-01') return { kind: 'holiday', name: 'laborDay' }
  if (/^10-0[1-7]$/.test(monthDay)) return { kind: 'holiday', name: 'nationalDay' }
  const lunar = chineseLunarMonthDay(date)
  if (lunar?.month === 1 && lunar.day === 1) return { kind: 'holiday', name: 'springFestival' }
  if (lunar?.month === 5 && lunar.day === 5) return { kind: 'holiday', name: 'dragonBoat' }
  if (lunar?.month === 8 && lunar.day === 15) return { kind: 'holiday', name: 'midAutumn' }
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
  return weekday === 0 || weekday === 6 ? { kind: 'weekend', name: 'weekend' } : null
}

export const REPORTING_DAY_CHANGE_EVENT = 'ns-store-console:reporting-day-change'

export function reportingDayStorageKey(storeUuid: string): string {
  return `ns-store-console.reporting-day.v1:${storeUuid}`
}

export function readReportingDay(storeUuid: string, storage?: Pick<Storage, 'getItem'>): number {
  try {
    const target = storage ?? window.localStorage
    const value = Number(target.getItem(reportingDayStorageKey(storeUuid)))
    return Number.isInteger(value) && value >= 1 && value <= 31 ? value : 1
  } catch {
    return 1
  }
}

export function writeReportingDay(storeUuid: string, day: number, storage?: Pick<Storage, 'setItem'>): boolean {
  if (!Number.isInteger(day) || day < 1 || day > 31) return false
  try {
    ;(storage ?? window.localStorage).setItem(reportingDayStorageKey(storeUuid), String(day))
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(REPORTING_DAY_CHANGE_EVENT))
    return true
  } catch {
    return false
  }
}

export function reportTimeRangeStorageKey(storeUuid: string): string {
  return `ns-store-console.report-time-range.v1:${storeUuid}`
}

export function readReportTimePreference(storeUuid: string, storage?: Pick<Storage, 'getItem'>): ReportTimePreference {
  const fallback = { startTime: REPORTING_DAY_START_TIME, endTime: REPORTING_DAY_END_TIME }
  try {
    const raw = (storage ?? window.localStorage).getItem(reportTimeRangeStorageKey(storeUuid))
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<ReportTimePreference> | null
    if (!parsed || !validTime(parsed.startTime ?? '') || !validTime(parsed.endTime ?? '')) return fallback
    return { startTime: parsed.startTime!, endTime: parsed.endTime! }
  } catch {
    return fallback
  }
}

export function writeReportTimePreference(storeUuid: string, preference: ReportTimePreference, storage?: Pick<Storage, 'setItem'>): boolean {
  if (!validTime(preference.startTime) || !validTime(preference.endTime)) return false
  try {
    ;(storage ?? window.localStorage).setItem(reportTimeRangeStorageKey(storeUuid), JSON.stringify({
      startTime: preference.startTime,
      endTime: preference.endTime,
    }))
    return true
  } catch {
    return false
  }
}
