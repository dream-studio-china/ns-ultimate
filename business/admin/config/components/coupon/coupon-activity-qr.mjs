export const DEFAULT_COUPON_CLAIM_BASE_URL = 'https://ns-ultimate.wscoffee.com.cn'

function normalizedBaseUrl(baseUrl) {
  const base = new URL(`${String(baseUrl || '').replace(/\/+$/, '')}/`)
  if (!['http:', 'https:'].includes(base.protocol)) throw new Error('Invalid coupon claim base URL')
  return base
}

function safeFileStem(value, fallback) {
  const cleaned = String(value || '')
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .slice(0, 80)

  if (!cleaned) return fallback
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned) ? `_${cleaned}` : cleaned
}

export function couponActivityIdentifier(activity) {
  if (!activity || typeof activity !== 'object') return ''
  const uuid = String(activity.uuid || '').trim()
  if (uuid) return uuid
  const id = activity.id
  return id === null || id === undefined ? '' : String(id).trim()
}

export function couponClaimUrl(activity, baseUrl = DEFAULT_COUPON_CLAIM_BASE_URL) {
  const identifier = couponActivityIdentifier(activity)
  if (!identifier) throw new Error('Coupon activity identifier is required')

  const url = new URL('h5/coupon/index.html', normalizedBaseUrl(baseUrl))
  url.searchParams.set('activity', identifier)
  return url.toString()
}

export function couponActivityQrFileName(activity, prefix = 'coupon-qr') {
  const identifier = couponActivityIdentifier(activity)
  const activityName = safeFileStem(activity?.name || identifier, 'coupon-activity')
  const filePrefix = safeFileStem(prefix, 'coupon-qr')
  return `${filePrefix}-${activityName}.png`
}
