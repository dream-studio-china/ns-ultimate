// Shared money-unit helpers. Backend order and payment-invoice amounts are integer minor units
// (for 2-decimal currencies, 1 unit = 0.01 major currency unit). All prose/export display must
// convert to major units rather than printing raw minor units as currency amounts.

export const MONEY_UNIT_NOTE = 'Monetary values are integer minor units (for 2-decimal currencies, 1 = 0.01 major currency unit; e.g. 15000 CNY minor units = 150.00 CNY).'

export const MONEY_METRIC_PREFIXES = Object.freeze([
  'orders.total_by_currency.',
  'orders.average_by_currency.',
  'invoices.amount_by_currency.',
  'invoices.refunded_by_currency.',
  'invoices.net_by_currency.',
  'items.price_by_currency.',
  'items.known_cost_by_currency.',
  'items.known_profit_by_currency.',
  'pricing.max_variation_by_currency.'
])

export function isMonetaryMetricKey(key) {
  return MONEY_METRIC_PREFIXES.some(prefix => key.startsWith(prefix))
}

export function currencyFromMetricKey(key) {
  const index = key.lastIndexOf('.')
  return index >= 0 ? key.slice(index + 1) : ''
}

export function formatMinorUnits(minor, currency = '') {
  if (!Number.isSafeInteger(minor)) return minor === null || minor === undefined ? '—' : String(minor)
  const sign = minor < 0 ? '-' : ''
  const absolute = Math.abs(minor)
  const whole = Math.floor(absolute / 100)
  const fraction = String(absolute % 100).padStart(2, '0')
  const amount = `${sign}${whole}.${fraction}`
  return currency ? `${amount} ${currency}` : amount
}

export function metricDisplayValue(key, value) {
  if (typeof value !== 'number' || !isMonetaryMetricKey(key)) return null
  return formatMinorUnits(value, currencyFromMetricKey(key))
}
