const FIELD_LABEL_KEYS = {
  _store: 'metadata._store',
  _promotion: 'metadata._promotion',
  counterUuid: 'metadata.counterUuid',
  counterUuids: 'metadata.counterUuids',
  counterSessionUuid: 'metadata.counterSessionUuid',
  counterSettlement: 'metadata.counterSettlement',
  diningMode: 'metadata.diningMode',
  diningModeUuid: 'metadata.diningModeUuid',
  dining_mode_uuid: 'metadata.diningModeUuid',
  diningModeName: 'metadata.diningModeName',
  dining_mode_name: 'metadata.diningModeName',
  mergedIntoOrderUuid: 'metadata.mergedIntoOrderUuid',
  replacedOrderUuid: 'metadata.replacedOrderUuid',
  storeRefundRequests: 'metadata.storeRefundRequests',
  source: 'metadata.source',
  customerNote: 'metadata.customerNote',
  staffName: 'metadata.staffName',
  paymentUrl: 'metadata.paymentUrl',
  requireInventory: 'metadata.requireInventory',
  requireAcceptance: 'metadata.requireAcceptance',
  requireVerification: 'metadata.requireVerification',
  guests: 'metadata.guests',
  currency: 'metadata.currency',
  uuid: 'metadata.uuid',
  code: 'metadata.code',
  name: 'metadata.name',
  type: 'metadata.type',
  status: 'metadata.status',
  phase: 'metadata.phase',
  applied: 'metadata.applied',
  promotionId: 'metadata.promotionId',
  promotionName: 'metadata.promotionName',
  template: 'metadata.template',
  templateName: 'metadata.templateName',
  subtitle: 'metadata.subtitle',
  cover: 'metadata.cover',
  version: 'metadata.version',
  item: 'metadata.item',
  quantity: 'metadata.quantity',
  unit: 'metadata.unit',
  reference: 'metadata.reference',
  delivery: 'metadata.delivery',
  extra: 'metadata.extra',
  reversalReason: 'metadata.reversalReason',
  invoiceUuid: 'metadata.invoiceUuid',
  sessionUuid: 'metadata.sessionUuid',
  orderUuid: 'metadata.orderUuid',
  tradeOrderUuid: 'metadata.tradeOrderUuid',
  storeUuid: 'metadata.storeUuid',
  storeName: 'metadata.storeName',
  storeCode: 'metadata.storeCode',
  platform: 'metadata.platform',
  channel: 'metadata.channel',
  scene: 'metadata.scene',
  tableNo: 'metadata.tableNo',
  participantCount: 'metadata.participantCount',
  paymentMethod: 'metadata.paymentMethod',
  createdAt: 'metadata.createdAt',
  updatedAt: 'metadata.updatedAt',
  recordedAt: 'metadata.recordedAt',
  discountAmount: 'metadata.discountAmount',
  originalAmount: 'metadata.originalAmount',
  hash: 'metadata.hash',
  amount: 'metadata.amount',
  reason: 'metadata.reason'
}

const VALUE_LABEL_KEYS = {
  active: 'metadata.value.active',
  inactive: 'metadata.value.inactive',
  enabled: 'metadata.value.enabled',
  disabled: 'metadata.value.disabled',
  pending: 'metadata.value.pending',
  confirmed: 'metadata.value.confirmed',
  paid: 'metadata.value.paid',
  fulfilled: 'metadata.value.fulfilled',
  completed: 'metadata.value.completed',
  cancelled: 'metadata.value.cancelled',
  refunded: 'metadata.value.refunded',
  processing: 'metadata.value.processing',
  succeeded: 'metadata.value.succeeded',
  failed: 'metadata.value.failed',
  unknown: 'metadata.value.unknown',
  customer: 'metadata.value.customer',
  staff: 'metadata.value.staff',
  admin: 'metadata.value.admin',
  system: 'metadata.value.system',
  manual: 'metadata.value.manual',
  cash: 'metadata.value.cash',
  wechat: 'metadata.value.wechat',
  wechat_pay: 'metadata.value.wechat',
  alipay: 'metadata.value.alipay',
  huifu: 'metadata.value.huifu',
  huifu_pos: 'metadata.value.huifu',
  api: 'metadata.value.api',
  inner: 'Inner promotion phase',
  outer: 'Outer promotion phase',
  best_price: 'Best available promotion'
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

function jsonContainerValue(value) {
  if (value && typeof value === 'object') return value
  if (typeof value !== 'string') return null

  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** Resolve only the server-stored Order metadata, excluding unrelated record fields. */
export function orderMetadataFromRecord(record) {
  const recordMetadata = objectValue(record?.metadata) ?? objectValue(record?.__metadata)
  const nestedMetadata = objectValue(recordMetadata?.metadata)
  return nestedMetadata ?? recordMetadata ?? null
}

function flattenValue(value, segments, entries) {
  const parsed = jsonContainerValue(value)
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      entries.push({ segments, value: [] })
    } else if (parsed.every(item => item === null || typeof item !== 'object')) {
      entries.push({ segments, value: parsed })
    } else {
      parsed.forEach((item, index) => flattenValue(item, [...segments, String(index)], entries))
    }
    return
  }

  if (parsed) {
    const keys = Object.keys(parsed)
    if (keys.length === 0) entries.push({ segments, value: {} })
    else keys.forEach(key => flattenValue(parsed[key], [...segments, key], entries))
    return
  }

  entries.push({ segments, value })
}

/** Flatten every metadata value, including nested objects and arrays, into display rows. */
export function flattenOrderMetadata(metadata) {
  const source = objectValue(metadata)
  if (!source) return []

  const entries = []
  Object.keys(source).forEach(key => flattenValue(source[key], [key], entries))
  return entries
}

export function metadataEntriesFromRecord(record) {
  return flattenOrderMetadata(orderMetadataFromRecord(record))
}

export function metadataFieldLabel(key) {
  return FIELD_LABEL_KEYS[key] || key
}

export function metadataValueTranslation(value, key = '') {
  if (typeof value === 'boolean') return value ? 'metadata.value.yes' : 'metadata.value.no'
  if (typeof value !== 'string') return null

  const normalized = value.trim().toLowerCase()
  if (!normalized) return null
  if (key === 'phase' && normalized === 'inner') return 'Inner promotion phase'
  return VALUE_LABEL_KEYS[normalized] || null
}

export function rawMetadataPath(segments) {
  return segments.map(segment => /^\d+$/.test(segment) ? `[${segment}]` : segment)
    .join('.')
    .replace(/\.\[/g, '[')
}
