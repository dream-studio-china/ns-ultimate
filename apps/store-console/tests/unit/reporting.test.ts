import { describe, expect, it } from 'vitest'
import {
  calculatePaymentFee,
  dailyReportCalendarMarker,
  isValidReportDateTimeRange,
  mergeReportingOrders,
  ordersForRefundReporting,
  readReportTimePreference,
  readReportingDay,
  reportDateKey,
  reportDateTimeKey,
  reportMonthRange,
  reportTimeRangeStorageKey,
  reportWindow,
  reportingCycle,
  reportingDateRange,
  reportingDayStorageKey,
  reportingMonthRange,
  shiftReportDate,
  shiftReportMonth,
  summarizeDailyReport,
  summarizeReport,
  todayReportDateTimeRange,
  writeReportTimePreference,
  writeReportingDay,
  type ReportDateTimeRange,
  type ReportingOrder,
} from '../../src/staff/reporting'

const now = new Date('2026-12-04T10:00:00+08:00')
const timeZone = 'Asia/Shanghai'

function order(uuid: string, createdAt: string, status = 'paid', paymentStatus: string | null = 'paid'): ReportingOrder {
  return {
    uuid,
    status,
    paymentStatus,
    paidAt: status === 'paid' ? createdAt : null,
    totalAmount: 1000,
    currency: 'CNY',
    createdAt,
    orderSnapshot: { items: [{ productName: 'Test product', quantity: 1, amount: 1000 }] },
  }
}

function range(startDate: string, startTime: string, endDate: string, endTime: string): ReportDateTimeRange {
  return { startDate, startTime, endDate, endTime }
}

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

describe('reporting date-time ranges', () => {
  it('compares order timestamps in the store timezone to the second', () => {
    expect(reportDateTimeKey(new Date('2026-12-04T15:59:59Z'), timeZone)).toBe('2026-12-04T23:59:59')
    expect(reportDateTimeKey(new Date('2026-12-04T16:00:00Z'), timeZone)).toBe('2026-12-05T00:00:00')
  })

  it('assigns timestamps before 06:00 to the previous reporting day', () => {
    expect(reportDateKey(new Date('2026-12-04T05:59:59+08:00'), timeZone)).toBe('2026-12-03')
    expect(reportDateKey(new Date('2026-12-04T06:00:00+08:00'), timeZone)).toBe('2026-12-04')
    expect(reportDateKey(new Date('2026-12-05T02:00:00+08:00'), timeZone)).toBe('2026-12-04')
  })

  it('supports a same-day range and includes both exact boundaries', () => {
    const custom = range('2026-12-04', '00:00:00', '2026-12-04', '23:59:59')
    const result = summarizeReport([
      order('start', '2026-12-04T00:00:00+08:00'),
      order('middle', '2026-12-04T12:00:00+08:00'),
      order('end', '2026-12-04T23:59:59+08:00'),
      order('next-day', '2026-12-05T00:00:00+08:00'),
    ], 'custom', 1, now, timeZone, custom)

    expect(result.orders.map((item) => item.uuid)).toEqual(['start', 'middle', 'end'])
    expect(result.window).toEqual({ start: '2026-12-04', end: '2026-12-04', startTime: '00:00:00', endTime: '23:59:59' })
  })

  it('supports a multi-day span and excludes times outside it', () => {
    const custom = range('2026-12-01', '08:00:00', '2026-12-03', '18:00:00')
    const result = summarizeReport([
      order('before-start', '2026-12-01T07:59:59+08:00'),
      order('start', '2026-12-01T08:00:00+08:00'),
      order('middle', '2026-12-02T12:00:00+08:00'),
      order('end', '2026-12-03T18:00:00+08:00'),
      order('after-end', '2026-12-03T18:00:01+08:00'),
    ], 'custom', 1, now, timeZone, custom)

    expect(result.orders.map((item) => item.uuid)).toEqual(['start', 'middle', 'end'])
  })

  it('passes the custom range through refund reporting', () => {
    const custom = range('2026-12-01', '08:00:00', '2026-12-01', '18:00:00')
    const result = ordersForRefundReporting([
      order('refunded', '2026-12-01T12:00:00+08:00', 'refunded', 'refunded'),
      order('outside', '2026-12-01T18:00:01+08:00', 'refunded', 'refunded'),
    ], 'custom', 1, now, timeZone, custom)

    expect(result.map((item) => item.uuid)).toEqual(['refunded'])
  })

  it('summarizes gross order amount, discounts and the payment fee base before refunds', () => {
    const result = summarizeReport([
      { ...order('paid', '2026-12-04T10:00:00+08:00'), totalAmount: 1590, originalAmount: 1680, discountAmount: 90 },
      { ...order('pending', '2026-12-04T11:00:00+08:00', 'confirmed', 'pending'), totalAmount: 900, originalAmount: 1000, discountAmount: 100 },
    ], 'custom', 1, now, timeZone, range('2026-12-04', '00:00:00', '2026-12-04', '23:59:59'))

    expect(result.orderAmount).toBe(2680)
    expect(result.discountAmount).toBe(190)
    expect(result.settledBatchCount).toBe(1)
    expect(result.pendingTableCount).toBe(1)
    expect(result.settledAmount).toBe(1590)
    const feeBase = result.orderAmount - result.discountAmount
    expect(feeBase).toBe(2490)
    expect(calculatePaymentFee(feeBase)).toBe(9)
    expect(feeBase - 500 - calculatePaymentFee(feeBase)).toBe(1981)
  })

  it('keeps fully refunded orders in financial amounts without counting them as settled', () => {
    const result = summarizeReport([
      { ...order('refunded', '2026-12-04T10:00:00+08:00', 'refunded', 'refunded'), totalAmount: 1590, originalAmount: 1680, discountAmount: 90 },
    ], 'custom', 1, now, timeZone, range('2026-12-04', '00:00:00', '2026-12-04', '23:59:59'))

    expect(result.orderAmount).toBe(1680)
    expect(result.discountAmount).toBe(90)
    expect(result.settledBatchCount).toBe(0)
    expect(result.pendingTableCount).toBe(0)
    expect(calculatePaymentFee(result.orderAmount - result.discountAmount)).toBe(6)
  })

  it('rounds the default 0.38 percent payment fee to the nearest cent', () => {
    expect(calculatePaymentFee(100)).toBe(0)
    expect(calculatePaymentFee(1590)).toBe(6)
    expect(calculatePaymentFee(2500)).toBe(10)
    expect(calculatePaymentFee(0)).toBe(0)
  })

  it('counts settled orders by table and batch but unsettled orders by table', () => {
    const result = summarizeReport([
      { ...order('batch-a', '2026-12-04T10:00:00+08:00'), counterUuid: 'table-a' },
      { ...order('batch-a', '2026-12-04T10:00:00+08:00'), counterUuid: 'table-a' },
      { ...order('batch-b', '2026-12-04T11:00:00+08:00'), counterUuid: 'table-a' },
      { ...order('batch-c', '2026-12-04T12:00:00+08:00', 'confirmed', 'pending'), counterUuid: 'table-b' },
      { ...order('batch-d', '2026-12-04T12:30:00+08:00', 'confirmed', 'pending'), counterUuid: 'table-b' },
    ], 'custom', 1, now, timeZone, range('2026-12-04', '00:00:00', '2026-12-04', '23:59:59'))

    expect(result.settledBatchCount).toBe(2)
    expect(result.pendingTableCount).toBe(1)
  })

  it('combines Store history with live session orders without double-counting shared orders', () => {
    const history: ReportingOrder[] = [
      { ...order('history-only', '2026-12-04T09:00:00+08:00'), tradeOrderUuid: 'trade-history-only', totalAmount: 2000 },
      { ...order('shared-history', '2026-12-04T10:00:00+08:00'), tradeOrderUuid: 'trade-shared', totalAmount: 1590, paymentMethod: 'wechat' },
    ]
    const sessions: ReportingOrder[] = [
      { ...order('shared-session', '2026-12-04T10:00:00+08:00'), tradeOrderUuid: 'trade-shared', totalAmount: 1590 },
      { ...order('session-only', '2026-12-04T11:00:00+08:00', 'confirmed', 'pending'), tradeOrderUuid: 'trade-session-only', totalAmount: 1000 },
    ]

    const merged = mergeReportingOrders(history, sessions)
    const summary = summarizeReport(merged, 'custom', 1, now, timeZone, range('2026-12-04', '00:00:00', '2026-12-04', '23:59:59'))

    expect(merged).toHaveLength(3)
    expect(new Set(merged.map((item) => item.tradeOrderUuid))).toEqual(new Set(['trade-history-only', 'trade-shared', 'trade-session-only']))
    expect(summary.totalAmount).toBe(4590)
    expect(summary.settledAmount).toBe(3590)
    expect(summary.pendingAmount).toBe(1000)
    expect(merged.find((item) => item.tradeOrderUuid === 'trade-shared')?.paymentMethod).toBe('wechat')
  })

  it('uses the recorded session batch instead of the order UUID when the history API provides one', () => {
    const result = summarizeReport([
      { ...order('first-trade-order', '2026-12-04T10:00:00+08:00'), counterUuid: 'table-a', counterSessionUuid: 'session-a', batchNumber: '01' },
      { ...order('same-batch', '2026-12-04T10:01:00+08:00'), counterUuid: 'table-a', counterSessionUuid: 'session-a', batchNumber: '01' },
      { ...order('next-session', '2026-12-04T11:00:00+08:00'), counterUuid: 'table-a', counterSessionUuid: 'session-b', batchNumber: '01' },
    ], 'custom', 1, now, timeZone, range('2026-12-04', '00:00:00', '2026-12-04', '23:59:59'))

    expect(result.settledBatchCount).toBe(2)
  })

  it('rejects invalid dates and a start later than the end', () => {
    expect(isValidReportDateTimeRange(range('2026-02-30', '00:00:00', '2026-03-01', '23:59:59'))).toBe(false)
    expect(isValidReportDateTimeRange(range('2026-12-04', '12:00:01', '2026-12-04', '12:00:00'))).toBe(false)
    expect(isValidReportDateTimeRange(range('2026-12-04', '12:00:00', '2026-12-04', '12:00:00'))).toBe(true)
  })

  it('keeps day and month ranges as 06:00-to-next-06:00 reporting periods', () => {
    expect(reportWindow('day', 1, now, timeZone)).toEqual({ start: '2026-12-04', end: '2026-12-05', startTime: '06:00:00', endTime: '05:59:59' })
    expect(reportWindow('day', 1, new Date('2026-12-05T02:00:00+08:00'), timeZone)).toEqual({
      start: '2026-12-04', end: '2026-12-05', startTime: '06:00:00', endTime: '05:59:59',
    })
    expect(reportWindow('month', 1, now, timeZone)).toEqual({
      start: '2026-12-01', end: '2027-01-01', startTime: '06:00:00', endTime: '05:59:59',
    })
    expect(reportWindow('month', 10, now, timeZone, reportingMonthRange('2026-10', 10))).toEqual({
      start: '2026-10-10', end: '2026-11-10', startTime: '06:00:00', endTime: '05:59:59',
    })
  })

  it('builds reporting-month ranges and moves between months', () => {
    expect(reportMonthRange('2026-02')).toEqual(range('2026-02-01', '06:00:00', '2026-03-01', '05:59:59'))
    expect(reportMonthRange('2024-02')).toEqual(range('2024-02-01', '06:00:00', '2024-03-01', '05:59:59'))
    expect(shiftReportMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftReportMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftReportDate('2026-12-01', -1)).toBe('2026-11-30')
    expect(shiftReportDate('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('adapts reporting cycles and month ranges to the saved reporting day', () => {
    expect(reportingMonthRange('2026-10', 10)).toEqual(range('2026-10-10', '06:00:00', '2026-11-10', '05:59:59'))
    expect(reportingMonthRange('2026-10', 1)).toEqual(range('2026-10-01', '06:00:00', '2026-11-01', '05:59:59'))
    expect(reportingMonthRange('2026-02', 4)).toEqual(range('2026-02-04', '06:00:00', '2026-03-04', '05:59:59'))
    expect(reportingCycle('2026-10-22', 10)).toEqual({
      start: '2026-10-10', end: '2026-11-10', startTime: '06:00:00', endTime: '05:59:59',
    })
    expect(reportingCycle('2026-10-05', 10)).toEqual({
      start: '2026-09-10', end: '2026-10-10', startTime: '06:00:00', endTime: '05:59:59',
    })
    const storage = { value: null as string | null, getItem() { return this.value }, setItem(_key: string, value: string) { this.value = value } }
    expect(readReportingDay('store-a', storage)).toBe(1)
    expect(writeReportingDay('store-a', 10, storage)).toBe(true)
    expect(storage.value).toBe('10')
    expect(readReportingDay('store-a', storage)).toBe(10)
    expect(reportingDayStorageKey('store-a')).toBe('ns-store-console.reporting-day.v1:store-a')
  })

  it('groups all included orders by reporting day, including unpaid orders, and deducts confirmed refunds', () => {
    const result = summarizeDailyReport([
      { ...order('first-day', '2026-02-03T10:00:00+08:00'), totalAmount: 1000, originalAmount: 1200, discountAmount: 200 },
      { ...order('pending-first-day', '2026-02-03T11:00:00+08:00', 'confirmed', 'pending'), totalAmount: 900 },
      { ...order('second-day', '2026-02-04T12:00:00+08:00'), totalAmount: 2500, originalAmount: 3000, discountAmount: 500 },
      { ...order('early-boundary', '2026-02-05T05:59:59+08:00'), totalAmount: 400 },
      order('outside', '2026-03-01T06:00:00+08:00'),
    ], reportMonthRange('2026-02'), now, timeZone, new Map([['first-day', 300]]))

    expect(result.days).toHaveLength(28)
    expect(result.days[2]).toMatchObject({ date: '2026-02-03', grossAmount: 1900, refundAmount: 300, netAmount: 1600, orderCount: 2, settledOrderCount: 1 })
    expect(result.days[3]).toMatchObject({ date: '2026-02-04', grossAmount: 2900, refundAmount: 0, netAmount: 2900, orderCount: 2, settledOrderCount: 2 })
    expect(result.totalGrossAmount).toBe(4800)
    expect(result.totalRefundAmount).toBe(300)
    expect(result.totalDiscountAmount).toBe(700)
    expect(result.totalNetAmount).toBe(4500)
    expect(result.averageDayCount).toBe(2)
    expect(result.averageNetAmount).toBe(2250)
  })

  it('includes historical unpaid orders in report totals while excluding cancelled ones', () => {
    const result = summarizeReport([
      order('historical-unpaid', '2026-11-20T10:00:00+08:00', 'confirmed', 'pending'),
      order('historical-paid', '2026-11-20T11:00:00+08:00'),
      order('historical-cancelled', '2026-11-20T12:00:00+08:00', 'cancelled', null),
    ], 'custom', 1, now, timeZone, reportingDateRange('2026-11-20', '2026-11-20'))

    expect(result.orders.map((item) => item.uuid)).toEqual(['historical-unpaid', 'historical-paid'])
    expect(result.orderAmount).toBe(2000)
    expect(result.totalAmount).toBe(2000)
    expect(result.settledAmount).toBe(1000)
    expect(result.pendingAmount).toBe(1000)
  })

  it('marks statutory holidays and weekends without treating ordinary weekdays as holidays', () => {
    expect(dailyReportCalendarMarker('2026-01-01')).toEqual({ kind: 'holiday', name: 'newYear' })
    expect(dailyReportCalendarMarker('2026-02-17')).toEqual({ kind: 'holiday', name: 'springFestival' })
    expect(dailyReportCalendarMarker('2026-04-05')).toEqual({ kind: 'holiday', name: 'qingming' })
    expect(dailyReportCalendarMarker('2026-10-01')).toEqual({ kind: 'holiday', name: 'nationalDay' })
    expect(dailyReportCalendarMarker('2026-02-21')).toEqual({ kind: 'weekend', name: 'weekend' })
    expect(dailyReportCalendarMarker('2026-02-18')).toBeNull()
  })

  it('restores cached report times per store without caching dates', () => {
    const storeUuid = '00000000-0000-4000-8000-000000000001'
    const storage = memoryStorage({
      [reportTimeRangeStorageKey(storeUuid)]: JSON.stringify({ startTime: '08:00:00', endTime: '07:59:59' }),
    })

    expect(readReportTimePreference(storeUuid, storage)).toEqual({ startTime: '08:00:00', endTime: '07:59:59' })
    expect(readReportTimePreference('00000000-0000-4000-8000-000000000002', storage)).toEqual({ startTime: '06:00:00', endTime: '05:59:59' })
    expect(todayReportDateTimeRange(now, timeZone)).toEqual(range('2026-12-04', '06:00:00', '2026-12-05', '05:59:59'))
  })

  it('writes report times exactly and reads them back', () => {
    const storeUuid = '00000000-0000-4000-8000-000000000001'
    const storage = memoryStorage()

    expect(writeReportTimePreference(storeUuid, { startTime: '08:00:00', endTime: '07:59:59' }, storage)).toBe(true)
    expect(storage.getItem(reportTimeRangeStorageKey(storeUuid))).toBe('{"startTime":"08:00:00","endTime":"07:59:59"}')
    expect(readReportTimePreference(storeUuid, storage)).toEqual({ startTime: '08:00:00', endTime: '07:59:59' })
  })

  it('falls back to all-day times for malformed or invalid cached values', () => {
    const storeUuid = '00000000-0000-4000-8000-000000000001'
    const key = reportTimeRangeStorageKey(storeUuid)

    for (const value of ['not-json', '{}', JSON.stringify({ startTime: '24:00:00', endTime: '23:59:59' })]) {
      expect(readReportTimePreference(storeUuid, memoryStorage({ [key]: value }))).toEqual({ startTime: '06:00:00', endTime: '05:59:59' })
    }
  })

  it('falls back safely when browser storage is unavailable', () => {
    const storeUuid = '00000000-0000-4000-8000-000000000001'
    const unavailable = {
      getItem: () => { throw new Error('storage unavailable') },
      setItem: () => { throw new Error('storage unavailable') },
    }

    expect(readReportTimePreference(storeUuid, unavailable)).toEqual({ startTime: '06:00:00', endTime: '05:59:59' })
    expect(writeReportTimePreference(storeUuid, { startTime: '08:00:00', endTime: '18:00:00' }, unavailable)).toBe(false)
  })
})
