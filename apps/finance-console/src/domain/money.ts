export const MAX_INT64 = 9223372036854775807n

export type FailureReason = 'invalid' | 'scale' | 'range' | 'zero'
export type Result<T> = { ok: true; value: T } | { ok: false; reason: FailureReason }

export type QuantityUnit = 'kg' | 'g' | 'jin' | 'piece'

export interface ParsedQuantity {
  quantity: string
  grams?: bigint
  jinHundredths?: bigint
  pieces?: bigint
}

export function byteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

export function parseDecimalToMinor(raw: string, scale: number, options: { allowNegative?: boolean; allowZero?: boolean; max?: bigint } = {}): Result<bigint> {
  if (!Number.isInteger(scale) || scale < 0 || scale > 6) return { ok: false, reason: 'invalid' }
  const text = raw.trim()
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!match) return { ok: false, reason: 'invalid' }
  const negative = match[1] === '-'
  if (negative && !options.allowNegative) return { ok: false, reason: 'invalid' }
  const fraction = match[3] ?? ''
  if (fraction.length > scale) return { ok: false, reason: 'scale' }
  const digits = `${match[2]}${fraction.padEnd(scale, '0')}`.replace(/^0+/, '')
  if (!digits) {
    if (options.allowZero === false) return { ok: false, reason: 'zero' }
    return { ok: true, value: 0n }
  }
  if (digits.length > 19) return { ok: false, reason: 'range' }
  const value = BigInt(digits)
  const max = options.max ?? MAX_INT64
  if (value > max) return { ok: false, reason: 'range' }
  return { ok: true, value: negative ? -value : value }
}

export function minorToDecimal(value: bigint | string, scale: number): string {
  const minor = typeof value === 'bigint' ? value : BigInt(value)
  const negative = minor < 0n
  const digits = (negative ? -minor : minor).toString().padStart(scale + 1, '0')
  const text = scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits
  return `${negative ? '-' : ''}${text}`
}

function formatGroupedInteger(value: bigint, locale: string): string {
  const formatter = new Intl.NumberFormat(locale, { useGrouping: true, maximumFractionDigits: 0 })
  // Modern Intl supports BigInt directly without a floating-point conversion.
  return (formatter as unknown as { format(input: bigint): string }).format(value)
}

export function formatMoney(value: bigint | string, currency: string, scale: number, locale: string): string {
  const text = minorToDecimal(value, scale)
  const negative = text.startsWith('-')
  const unsigned = negative ? text.slice(1) : text
  const [whole, fraction = ''] = unsigned.split('.')
  const grouped = formatGroupedInteger(BigInt(whole), locale)
  const parts = new Intl.NumberFormat(locale).formatToParts(1.1)
  const decimal = parts.find((part) => part.type === 'decimal')?.value ?? '.'
  const decimalTail = scale > 0 ? `${decimal}${fraction.padEnd(scale, '0')}` : ''
  return `${currency} ${negative ? '-' : ''}${grouped}${decimalTail}`
}

export function formatQuantity(value: string, unit: QuantityUnit, locale: string): string {
  if (unit === 'piece') return `${formatGroupedInteger(BigInt(value), locale)} pcs`
  if (unit === 'jin') {
    const [whole, fraction = ''] = value.split('.')
    const decimal = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.'
    const normalizedFraction = fraction.replace(/0+$/, '')
    const amount = `${formatGroupedInteger(BigInt(whole), locale)}${normalizedFraction ? `${decimal}${normalizedFraction}` : ''}`
    return `${amount} ${locale === 'zh-CN' ? '斤' : 'jin'}`
  }
  const grams = BigInt(value)
  if (unit === 'g') return `${formatGroupedInteger(grams, locale)} g`
  const text = minorToDecimal(grams, 3).replace(/\.?0+$/, '')
  return `${text} kg`
}

export function parseQuantity(raw: string, unit: QuantityUnit): Result<ParsedQuantity> {
  const text = raw.trim()
  if (unit === 'kg') {
    const match = /^(0|[1-9]\d{0,8})(?:\.(\d{1,3}))?$/.exec(text)
    if (!match) return { ok: false, reason: 'invalid' }
    const fraction = (match[2] ?? '').replace(/0+$/, '')
    const grams = BigInt(match[1]) * 1000n + BigInt(fraction.padEnd(3, '0') || '0')
    if (grams <= 0n) return { ok: false, reason: 'zero' }
    return { ok: true, value: { quantity: fraction ? `${match[1]}.${fraction}` : match[1], grams } }
  }
  if (unit === 'g') {
    const match = /^(0|[1-9]\d{0,11})$/.exec(text)
    if (!match) return { ok: false, reason: 'invalid' }
    const grams = BigInt(match[1])
    if (grams <= 0n) return { ok: false, reason: 'zero' }
    return { ok: true, value: { quantity: grams.toString(), grams } }
  }
  if (unit === 'jin') {
    const match = /^(0|[1-9]\d{0,8})(?:\.(\d{1,2}))?$/.exec(text)
    if (!match) return { ok: false, reason: 'invalid' }
    const fraction = (match[2] ?? '').replace(/0+$/, '')
    const hundredths = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0')
    if (hundredths <= 0n) return { ok: false, reason: 'zero' }
    return { ok: true, value: { quantity: fraction ? `${match[1]}.${fraction}` : match[1], grams: hundredths * 5n, jinHundredths: hundredths } }
  }
  const match = /^(0|[1-9]\d{0,8})$/.exec(text)
  if (!match) return { ok: false, reason: 'invalid' }
  const pieces = BigInt(match[1])
  if (pieces <= 0n) return { ok: false, reason: 'zero' }
  return { ok: true, value: { quantity: pieces.toString(), pieces } }
}

export function lineAmountMinor(priceMinor: bigint, parsed: Pick<ParsedQuantity, 'grams' | 'jinHundredths' | 'pieces'>): bigint {
  if (parsed.jinHundredths !== undefined) return (priceMinor * parsed.jinHundredths + 50n) / 100n
  if (parsed.grams !== undefined) return (priceMinor * parsed.grams + 500n) / 1000n
  if (parsed.pieces !== undefined) return priceMinor * parsed.pieces
  return 0n
}

export function addChecked(left: bigint, right: bigint): bigint | null {
  const value = left + right
  if (value > MAX_INT64 || value < -MAX_INT64) return null
  return value
}

export function isIsoDate(value: string): boolean {
  const match = /^([1-9]\d{3})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function localToday(timezone: string, now = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
    return `${get('year')}-${get('month')}-${get('day')}`
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

export function monthStart(today: string): string {
  return `${today.slice(0, 8)}01`
}

export function formatDisplayDate(value: string, locale: string): string {
  if (!isIsoDate(value)) return value
  const [year, month, day] = value.split('-').map(Number)
  try {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)))
  } catch {
    return value
  }
}

export function formatInteger(value: bigint | number, locale: string): string {
  return formatGroupedInteger(typeof value === 'bigint' ? value : BigInt(value), locale)
}

export function parseUnsignedInteger(value: string): bigint | null {
  const parsed = parseDecimalToMinor(value, 0)
  return parsed.ok ? parsed.value : null
}
