const TYPE_LABELS = {
  fixed_reduction: 'Fixed reduction',
  free_order: 'Free order',
  second_half_price: 'Second unit half price',
  product_quantity: 'Product quantity',
  category_voucher: 'Category voucher'
}

function objectValue(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  if (typeof value !== 'string') return null
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function textValue(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function integerValue(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

/** Resolve the server-recorded coupon snapshot from a Trade order record. */
export function orderCouponFromMetadata(record) {
  const recordMetadata = objectValue(record?.metadata) ?? objectValue(record?.__metadata)
  const nestedMetadata = objectValue(recordMetadata?.metadata)
  const metadata = { ...objectValue(record), ...recordMetadata, ...nestedMetadata }
  const snapshot = objectValue(metadata._coupon)
  if (!snapshot) return null
  const userCouponUuid = textValue(snapshot.userCouponUuid)
  const discountAmount = integerValue(snapshot.discountAmount)
  const currency = textValue(snapshot.currency)
  if (!userCouponUuid || discountAmount === null || !currency) return null
  return {
    userCouponUuid,
    couponName: textValue(snapshot.couponName) || '',
    type: textValue(snapshot.type),
    discountAmount,
    currency,
    recordedAt: textValue(snapshot.recordedAt)
  }
}

export function couponTypeLabel(type) {
  return TYPE_LABELS[type] || type || ''
}

export function formatCouponMoney(snapshot) {
  if (!snapshot) return ''
  return `${(snapshot.discountAmount / 100).toFixed(2)} ${snapshot.currency}`
}

export function formatCouponRecordedAt(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString()
}
