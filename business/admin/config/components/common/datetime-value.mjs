// Helpers for the business datetime picker.

const DATE_TIME_PARTS = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/
const pad = value => String(value).padStart(2, '0')

/**
 * Format a local Date using the picker's `YYYY-MM-DD HH:mm:ss` value format.
 */
export function formatLocalDateTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/**
 * Normalize a datetime value to `YYYY-MM-DD HH:mm:ss` for the picker.
 *
 * Backend dates are returned as ISO-8601 strings. The picker parses the model
 * value with its own `value-format`, and dayjs rejects or misparses formats
 * such as `yyyy-MM-dd`. Reading the calendar parts directly keeps the intended
 * wall-clock time (the same convention the API uses) and avoids shifting by
 * the browser timezone. Unknown values are returned unchanged.
 */
export function normalizeDateTimeValue(value) {
  if (value === null || value === undefined || value === '') return ''
  if (value instanceof Date) return formatLocalDateTime(value)
  if (typeof value !== 'string') return value

  const trimmed = value.trim()
  if (!trimmed) return ''
  const match = DATE_TIME_PARTS.exec(trimmed)
  if (!match) return trimmed

  const [, year, month, day, hour = '00', minute = '00', second = '00'] = match
  return `${year}-${month}-${day} ${hour}:${minute}:${second}`
}
