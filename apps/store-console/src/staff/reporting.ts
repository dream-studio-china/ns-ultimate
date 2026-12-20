import type { TradeOrderRow } from './adapters/live'

export type ReportRange = 'today' | 'week' | 'month' | 'custom'
export type ReportPaymentMethod = 'wechat' | 'alipay' | 'cash' | 'other' | 'unrecorded'

export interface ReportDateTimeRange {
  startDate: string
  startTime: string
  endDate: string
  endTime: string
}

export interface ReportTimePreference {
  startTime: string
  endTime: string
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
  allTradeOrders(): Promise<{ items: readonly TradeOrderRow[]; total: number }>
}

export function reportingOrdersFromCounterSessions(tables: readonly ReportingCounterSession[]): ReportingOrder[] {
  const orders = new Map<string, ReportingOrder>()
  for (const table of tables) {
    if (!table.ordersVisible) continue
    for (const order of table.orders ?? []) {
      if (orders.has(order.uuid)) continue
      const counterUuid = table.counter?.uuid
      orders.set(order.uuid, {
        uuid: order.uuid,
        tradeOrderUuid: order.tradeOrderUuid ?? order.uuid,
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
    })
  }
  return [...orders.values()]
}

/** Combine historical Trade rows with live counter rows without double-counting the same order. */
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

/** Reporting reads the Store-scoped Trade order history, independent of active counter sessions. */
export async function loadTradeReportingOrders(api: ReportingOrderSource): Promise<ReportingOrder[]> {
  return reportingOrdersFromTradeOrders((await api.allTradeOrders()).items)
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

function storeDateParts(date: Date, timeZone: string): { year: number; month: number; day: number; weekday: string } {
  let formatter: Intl.DateTimeFormat
  try {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
  }
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]))
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), weekday: parts.weekday ?? 'Mon' }
}

export function reportDateKey(date: Date, timeZone: string): string {
  const parts = storeDateParts(date, timeZone)
  return calendarKey(parts.year, parts.month, parts.day)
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
  return { startDate: today, startTime: '00:00:00', endDate: today, endTime: '23:59:59' }
}

function allDayWindow(start: string, end: string): ReportingWindow {
  return { start, end, startTime: '00:00:00', endTime: '23:59:59' }
}

function addDays(key: string, amount: number): string {
  const date = calendarDate(key)
  date.setUTCDate(date.getUTCDate() + amount)
  return calendarKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function reportingCutoff(year: number, month: number, reportingDay: number): string {
  return calendarKey(year, month, Math.min(reportingDay, lastDayOfMonth(year, month)))
}

/** A reporting day of 1 is the natural month; other values form rollover monthly cycles. */
export function reportingCycle(today: string, reportingDay: number): ReportingWindow {
  const [year, month, day] = today.split('-').map(Number)
  const cutoff = Math.min(Math.max(1, Math.trunc(reportingDay)), 31)
  const effectiveCutoff = Math.min(cutoff, lastDayOfMonth(year!, month!))
  const startsThisMonth = day! >= effectiveCutoff
  let startYear = year!
  let startMonth = month!
  if (!startsThisMonth) {
    startMonth -= 1
    if (startMonth === 0) { startMonth = 12; startYear -= 1 }
  }
  const start = reportingCutoff(startYear, startMonth, cutoff)
  let nextYear = startYear
  let nextMonth = startMonth + 1
  if (nextMonth === 13) { nextMonth = 1; nextYear += 1 }
  const nextStart = reportingCutoff(nextYear, nextMonth, cutoff)
  return allDayWindow(start, addDays(nextStart, -1))
}

export function reportWindow(range: ReportRange, reportingDay: number, now: Date, timeZone: string, customRange?: ReportDateTimeRange): ReportingWindow {
  const today = reportDateKey(now, timeZone)
  if (range === 'custom' && customRange && isValidReportDateTimeRange(customRange)) {
    return {
      start: customRange.startDate,
      end: customRange.endDate,
      startTime: customRange.startTime,
      endTime: customRange.endTime,
    }
  }
  if (range === 'today' || range === 'custom') return allDayWindow(today, today)
  if (range === 'month') return reportingCycle(today, reportingDay)
  const weekday = storeDateParts(now, timeZone).weekday
  const weekdayIndex = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekday)
  const daysSinceMonday = weekdayIndex <= 0 ? 6 : weekdayIndex - 1
  const start = addDays(today, -daysSinceMonday)
  return allDayWindow(start, addDays(start, 6))
}

export function reportingLoadWindow(reportingDay: number, now: Date, timeZone: string): ReportingWindow {
  const today = reportDateKey(now, timeZone)
  const week = reportWindow('week', reportingDay, now, timeZone)
  const month = reportWindow('month', reportingDay, now, timeZone)
  return allDayWindow([today, week.start, month.start].sort()[0]!, [today, week.end, month.end].sort().at(-1)!)
}

export function isOrderInReportingWindow(order: ReportingOrder, window: ReportingWindow, today: string, timeZone: string): boolean {
  const created = new Date(order.createdAt)
  if (Number.isNaN(created.getTime())) return false
  const orderDateTime = reportDateTimeKey(created, timeZone)
  if (orderDateTime < `${window.start}T${window.startTime}` || orderDateTime > `${window.end}T${window.endTime}`) return false
  const orderDate = orderDateTime.slice(0, 10)
  if (excludedStatuses.has(order.status.toLowerCase()) || order.paymentStatus?.toLowerCase() === 'refunded') return false
  return orderDate === today || orderPaymentState(order).settled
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

export function summarizeReport(orders: ReportingOrder[], range: ReportRange, reportingDay: number, now: Date, timeZone: string, customRange?: ReportDateTimeRange): ReportSummary {
  const today = reportDateKey(now, timeZone)
  const window = reportWindow(range, reportingDay, now, timeZone, customRange)
  const included = orders.filter((order) => {
    const created = new Date(order.createdAt)
    return !Number.isNaN(created.getTime()) && isOrderInReportingWindow(order, window, today, timeZone)
  })
  const settled = included.filter((order) => orderPaymentState(order).settled)
  const pending = included.filter((order) => !orderPaymentState(order).settled)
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
  const totalAmount = included.reduce((total, order) => total + order.totalAmount, 0)
  const settledAmount = settled.reduce((total, order) => total + order.totalAmount, 0)
  return {
    orders: included,
    settledOrders: settled,
    pendingOrders: pending,
    totalAmount,
    settledAmount,
    pendingAmount: totalAmount - settledAmount,
    averageOrder: included.length ? Math.round(totalAmount / included.length) : 0,
    products: [...products.values()].sort((left, right) => right.quantity - left.quantity),
    payments: [...paymentTotals.entries()].sort((left, right) => right[1] - left[1]).map(([method, amount]) => ({ method, amount })),
    window,
  }
}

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
    return true
  } catch {
    return false
  }
}

export function reportTimeRangeStorageKey(storeUuid: string): string {
  return `ns-store-console.report-time-range.v1:${storeUuid}`
}

export function readReportTimePreference(storeUuid: string, storage?: Pick<Storage, 'getItem'>): ReportTimePreference {
  const fallback = { startTime: '00:00:00', endTime: '23:59:59' }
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
