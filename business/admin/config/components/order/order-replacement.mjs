const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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

/**
 * Resolve the replacement marker recorded by the Counter service.
 *
 * Counter replacements point to their immediate predecessor. Returning the
 * validity separately lets the admin distinguish an ordinary order from a
 * malformed replacement marker without guessing which order was replaced.
 */
export function replacementOrderFromMetadata(record) {
  const recordMetadata = objectValue(record?.metadata) ?? objectValue(record?.__metadata)
  const nestedMetadata = objectValue(recordMetadata?.metadata)
  const metadata = { ...objectValue(record), ...recordMetadata, ...nestedMetadata }
  const replacedOrderUuid = textValue(metadata.replacedOrderUuid)
  if (!replacedOrderUuid) return null

  return {
    replacedOrderUuid,
    valid: UUID_PATTERN.test(replacedOrderUuid)
  }
}

export function manageOrderPath(orderUuid) {
  if (typeof orderUuid !== 'string' || !UUID_PATTERN.test(orderUuid)) {
    throw new Error('A valid order UUID is required')
  }
  return `/api/v1/manage/orders/${encodeURIComponent(orderUuid)}`
}
