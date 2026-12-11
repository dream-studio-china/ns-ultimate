import { describe, expect, it } from 'vitest'
import {
  dailyReportCalendarMarker,
  isValidReportDateTimeRange,
  ordersForRefundReporting,
  readReportTimePreference,
  reportDateTimeKey,
  reportMonthRange,
  reportTimeRangeStorageKey,
  reportWindow,
  shiftReportMonth,
  summarizeDailyReport,
  summarizeReport,
  todayReportDateTimeRange,
  writeReportTimePreference,
  type ReportDateTimeRange,
  type ReportingOrder,
} from '../../src/staff/reporting'

const now = new Date('2026-12-04T10:00:00+08:00')
const timeZone = 'Asia/Shanghai'

function order(uuid: string, createdAt: string, status = 'paid', paymentStatus = 'paid'): ReportingOrder {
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

  it('rejects invalid dates and a start later than the end', () => {
    expect(isValidReportDateTimeRange(range('2026-02-30', '00:00:00', '2026-03-01', '23:59:59'))).toBe(false)
    expect(isValidReportDateTimeRange(range('2026-12-04', '12:00:01', '2026-12-04', '12:00:00'))).toBe(false)
    expect(isValidReportDateTimeRange(range('2026-12-04', '12:00:00', '2026-12-04', '12:00:00'))).toBe(true)
  })

  it('keeps preset ranges as full calendar days', () => {
    expect(reportWindow('today', 1, now, timeZone)).toEqual({ start: '2026-12-04', end: '2026-12-04', startTime: '00:00:00', endTime: '23:59:59' })
  })

  it('builds calendar month ranges and moves between months', () => {
    expect(reportMonthRange('2026-02')).toEqual(range('2026-02-01', '00:00:00', '2026-02-28', '23:59:59'))
    expect(reportMonthRange('2024-02')).toEqual(range('2024-02-01', '00:00:00', '2024-02-29', '23:59:59'))
    expect(shiftReportMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftReportMonth('2026-12', 1)).toBe('2027-01')
  })

  it('groups settled amounts by day and deducts confirmed refunds', () => {
    const result = summarizeDailyReport([
      { ...order('first-day', '2026-02-03T10:00:00+08:00'), totalAmount: 1000, originalAmount: 1200, discountAmount: 200 },
      { ...order('pending-first-day', '2026-02-03T11:00:00+08:00', 'confirmed', 'pending'), totalAmount: 900 },
      { ...order('second-day', '2026-02-04T12:00:00+08:00'), totalAmount: 2500, originalAmount: 3000, discountAmount: 500 },
      order('outside', '2026-03-01T00:00:00+08:00'),
    ], reportMonthRange('2026-02'), now, timeZone, new Map([['first-day', 300]]))

    expect(result.days).toHaveLength(28)
    expect(result.days[2]).toMatchObject({ date: '2026-02-03', grossAmount: 1000, refundAmount: 300, netAmount: 700, settledOrderCount: 1 })
    expect(result.days[3]).toMatchObject({ date: '2026-02-04', grossAmount: 2500, refundAmount: 0, netAmount: 2500, settledOrderCount: 1 })
    expect(result.totalGrossAmount).toBe(3500)
    expect(result.totalRefundAmount).toBe(300)
    expect(result.totalDiscountAmount).toBe(700)
    expect(result.totalNetAmount).toBe(3200)
    expect(result.averageDayCount).toBe(2)
    expect(result.averageNetAmount).toBe(1600)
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
    expect(readReportTimePreference('00000000-0000-4000-8000-000000000002', storage)).toEqual({ startTime: '00:00:00', endTime: '23:59:59' })
    expect(todayReportDateTimeRange(now, timeZone)).toEqual(range('2026-12-04', '00:00:00', '2026-12-04', '23:59:59'))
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
      expect(readReportTimePreference(storeUuid, memoryStorage({ [key]: value }))).toEqual({ startTime: '00:00:00', endTime: '23:59:59' })
    }
  })

  it('falls back safely when browser storage is unavailable', () => {
    const storeUuid = '00000000-0000-4000-8000-000000000001'
    const unavailable = {
      getItem: () => { throw new Error('storage unavailable') },
      setItem: () => { throw new Error('storage unavailable') },
    }

    expect(readReportTimePreference(storeUuid, unavailable)).toEqual({ startTime: '00:00:00', endTime: '23:59:59' })
    expect(writeReportTimePreference(storeUuid, { startTime: '08:00:00', endTime: '18:00:00' }, unavailable)).toBe(false)
  })
})
