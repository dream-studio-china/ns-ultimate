export const HUIFU_PAYMENT_METHOD_DESCRIPTORS = Object.freeze([
  { value: 'jspay', labelKey: 'WeChat JSAPI payment' },
  { value: 'native', labelKey: 'WeChat QR payment' },
  { value: 'alipay', labelKey: 'Alipay QR payment' },
  { value: 'quickpay', labelKey: 'Quick payment' }
])

export const HUIFU_PAYMENT_METHOD_VALUES = Object.freeze(
  HUIFU_PAYMENT_METHOD_DESCRIPTORS.map(option => option.value)
)

export function normalizeHuifuPaymentMethods(value) {
  if (!Array.isArray(value)) return []

  const seen = new Set()
  const normalized = []
  for (const method of value) {
    if (typeof method !== 'string' || seen.has(method) || !HUIFU_PAYMENT_METHOD_VALUES.includes(method)) continue
    seen.add(method)
    normalized.push(method)
  }
  return normalized
}

export function huifuPaymentMethodOptions(available) {
  const allowed = available === undefined
    ? new Set(HUIFU_PAYMENT_METHOD_VALUES)
    : new Set(normalizeHuifuPaymentMethods(available))

  return HUIFU_PAYMENT_METHOD_DESCRIPTORS
    .filter(option => allowed.has(option.value))
    .map(option => ({ ...option }))
}

export function huifuAllowedMethodsForMerchant(current, capabilities, replace = false) {
  const supported = normalizeHuifuPaymentMethods(capabilities)
  if (replace) return supported.length ? supported : ['jspay']

  const normalized = normalizeHuifuPaymentMethods(current)
  if (!supported.length) return normalized.length ? normalized : ['jspay']

  const retained = normalized.filter(method => supported.includes(method))
  return retained.length ? retained : [...supported]
}

export function huifuDefaultMethod(current, allowed) {
  const methods = normalizeHuifuPaymentMethods(allowed)
  if (typeof current === 'string' && methods.includes(current)) return current
  return methods[0] ?? ''
}

export function sameHuifuPaymentMethods(left, right) {
  const normalizedLeft = normalizeHuifuPaymentMethods(left)
  const normalizedRight = normalizeHuifuPaymentMethods(right)
  return normalizedLeft.length === normalizedRight.length
    && normalizedLeft.every((method, index) => method === normalizedRight[index])
}
