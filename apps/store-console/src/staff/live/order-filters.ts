export const DEFAULT_TRADE_ORDER_STATUSES = ['paid'] as const

export interface TradeOrderFilters {
  statuses: ReadonlySet<string>
  tableCode: string
  startDate: string
  endDate: string
}

export interface TradeOrderQuery {
  statuses: string[]
  counterCode: string
  startDate: string
  endDate: string
}

export function tradeOrderDate(value: string | Date, timeZone: string): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date)
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
    const year = part('year')
    const month = part('month')
    const day = part('day')
    return year && month && day ? `${year}-${month}-${day}` : ''
  } catch {
    return ''
  }
}

/**
 * The Store trade order API filters before counting and paging, so these filters are sent
 * with every page request. An empty status selection or a reversed inclusive date range
 * can never match; return null instead of issuing an invalid or unfiltered query.
 */
export function tradeOrderQuery(filters: TradeOrderFilters): TradeOrderQuery | null {
  if (filters.statuses.size === 0) return null
  if (filters.startDate && filters.endDate && filters.startDate > filters.endDate) return null
  return {
    statuses: [...filters.statuses],
    counterCode: filters.tableCode.trim(),
    startDate: filters.startDate,
    endDate: filters.endDate,
  }
}
