import { describe, expect, it } from 'vitest'
import { DEFAULT_TRADE_ORDER_STATUSES, tradeOrderDate, tradeOrderQuery } from '../../src/staff/live/order-filters'

describe('trade order filters', () => {
  it('defaults to paid orders', () => {
    expect(DEFAULT_TRADE_ORDER_STATUSES).toEqual(['paid'])
  })

  it('uses the store date instead of the UTC date', () => {
    expect(tradeOrderDate('2026-11-07T15:30:00Z', 'Asia/Shanghai')).toBe('2026-11-07')
    expect(tradeOrderDate('2026-11-07T16:30:00Z', 'Asia/Shanghai')).toBe('2026-11-08')
    expect(tradeOrderDate(new Date('2026-11-07T16:30:00Z'), 'Asia/Shanghai')).toBe('2026-11-08')
  })

  it('fails closed for invalid dates and time zones', () => {
    expect(tradeOrderDate('not-a-date', 'Asia/Shanghai')).toBe('')
    expect(tradeOrderDate('2026-11-07T10:00:00Z', 'not/a/timezone')).toBe('')
  })

  it('maps the selected filters onto the Store trade order query', () => {
    expect(tradeOrderQuery({
      statuses: new Set(['paid', 'refunded']),
      tableCode: ' B02 ',
      startDate: '2026-11-07',
      endDate: '2026-11-08',
    })).toEqual({
      statuses: ['paid', 'refunded'],
      counterCode: 'B02',
      startDate: '2026-11-07',
      endDate: '2026-11-08',
    })
  })

  it('keeps open-ended date ranges and omits an unselected table', () => {
    expect(tradeOrderQuery({
      statuses: new Set(['paid']),
      tableCode: '',
      startDate: '2026-11-07',
      endDate: '',
    })).toEqual({
      statuses: ['paid'],
      counterCode: '',
      startDate: '2026-11-07',
      endDate: '',
    })
  })

  it('skips requests that can never match or are rejected as invalid', () => {
    expect(tradeOrderQuery({ statuses: new Set(), tableCode: '', startDate: '', endDate: '' })).toBeNull()
    expect(tradeOrderQuery({
      statuses: new Set(['paid']),
      tableCode: '',
      startDate: '2026-11-08',
      endDate: '2026-11-07',
    })).toBeNull()
  })
})
