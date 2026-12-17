// Read-only data loading and local normalization for admin AI analysis.
// Every request uses existing admin GET endpoints; no write endpoint is ever called.

export const ANALYSIS_ENDPOINTS = Object.freeze({
  orders: '/api/v1/manage/orders',
  orderItems: id => `/api/v1/manage/orders/${encodeURIComponent(String(id))}/items`,
  invoices: '/api/v1/manage/invoices',
  stores: '/api/v1/manage/stores'
})

export const PAGE_LIMIT = 100
export const MAX_ORDER_PAGES = 5
export const MAX_INVOICE_PAGES = 5
export const MAX_STORE_PAGES = 3
export const MAX_ORDER_ITEMS_ORDERS = 80
export const ITEMS_CONCURRENCY = 6
export const MAX_RANGE_DAYS = 90
export const MAX_ORDER_RECORDS = PAGE_LIMIT * MAX_ORDER_PAGES
export const MAX_INVOICE_RECORDS = PAGE_LIMIT * MAX_INVOICE_PAGES
export const MAX_STORE_RECORDS = PAGE_LIMIT * MAX_STORE_PAGES

export const ORDER_DISPLAY_FIELDS = Object.freeze([
  'id', 'uuid', 'status', 'currency', 'totalAmount', 'createdAt', 'paidAt', 'fulfilledAt',
  'completedAt', 'cancelledAt', 'refundedAt', 'paymentMethod', 'paymentStatus', 'invoiceId',
  'metadata', 'user.id'
])

export const INVOICE_DISPLAY_FIELDS = Object.freeze([
  'id', 'uuid', 'sourceType', 'sourceId', 'scene', 'status', 'amount', 'refundedAmount',
  'currency', 'payment', 'gateway', 'createdAt', 'paidAt', 'cancelledAt', 'refundedAt'
])

export const ITEM_DISPLAY_FIELDS = Object.freeze([
  'id', 'uuid', 'specificationUuid', 'specificationTitle', 'quantity', 'unitPrice', 'price',
  'cost', 'profit', 'specSnapshot.name', 'productSnapshot.name'
])

export const STORE_DISPLAY_FIELDS = Object.freeze(['uuid', 'code', 'name', 'status', 'timezone'])

export class AnalysisDataError extends Error {
  constructor(code, message) {
    super(message || code)
    this.name = 'AnalysisDataError'
    this.code = code
  }
}

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
const CURRENCY_PATTERN = /^[A-Z]{3}$/

export function asSafeText(value, max = 120) {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return String(value).replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

function asId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value).trim()
  if (!text || text.length > 80 || CONTROL_CHARS.test(text)) return null
  return text
}

function asInteger(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    const parsed = Number(value.trim())
    return Number.isSafeInteger(parsed) ? parsed : null
  }
  return null
}

function asNonEmptySafeText(value, max = 120) {
  return asSafeText(value, max) || null
}

function asDateString(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > 64) return null
  return Number.isFinite(Date.parse(text)) ? text : null
}

function asCurrency(value) {
  const text = asSafeText(value, 12).toUpperCase()
  return CURRENCY_PATTERN.test(text) ? text : 'UNKNOWN'
}

function pick(raw, path) {
  if (!raw || typeof raw !== 'object') return undefined
  if (Object.hasOwn(raw, path)) return raw[path]
  const prefixed = `entity.${path}`
  if (Object.hasOwn(raw, prefixed)) return raw[prefixed]
  let current = raw
  for (const part of path.split('.')) {
    if (current === null || current === undefined) return undefined
    if (typeof current !== 'object' || Array.isArray(current)) return undefined
    current = current[part]
  }
  return current
}

export function resolveDateRange(startValue, endValue, options = {}) {
  const timezone = options.timezone || localTimeZone()
  const maxDays = options.maxDays || MAX_RANGE_DAYS
  const start = parseLocalDate(startValue)
  const end = parseLocalDate(endValue)
  if (!start || !end) return { ok: false, code: 'range_invalid' }
  const startMs = start.getTime()
  const endExclusive = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1).getTime()
  const days = Math.round((endExclusive - startMs) / 86_400_000)
  if (endMs(end) < startMs) return { ok: false, code: 'range_order' }
  if (days < 1) return { ok: false, code: 'range_invalid' }
  if (days > maxDays) return { ok: false, code: 'range_too_long', maxDays }
  return {
    ok: true,
    range: {
      start: localDateString(start),
      end: localDateString(end),
      startMs,
      endMs: endExclusive,
      days,
      timezone
    }
  }
}

function endMs(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime() - 1
}

export function parseLocalDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date
}

export function localDateString(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function defaultDateRange(days = 7, now = new Date()) {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (days - 1))
  return { start: localDateString(start), end: localDateString(end) }
}

export function previousDateRange(range) {
  const start = parseLocalDate(range.start)
  const end = parseLocalDate(range.end)
  if (!start || !end) return null
  const prevEnd = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1)
  const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), prevEnd.getDate() - (range.days - 1))
  return { start: localDateString(prevStart), end: localDateString(prevEnd) }
}

export function localTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'
  } catch {
    return 'local'
  }
}

export function displayFieldsParam(fields) {
  return JSON.stringify(fields)
}

export function normalizeOrder(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = asId(pick(raw, 'id'))
  const uuid = asSafeText(pick(raw, 'uuid'), 64) || null
  if (!id && !uuid) return null
  const metadata = pick(raw, 'metadata')
  const meta = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : null
  const store = meta?._store && typeof meta._store === 'object' && !Array.isArray(meta._store) ? meta._store : {}
  const promotionRaw = meta?._promotion && typeof meta._promotion === 'object' && !Array.isArray(meta._promotion) ? meta._promotion : null
  const applied = promotionRaw && Array.isArray(promotionRaw.applied)
    ? promotionRaw.applied.slice(0, 12).map(entry => ({
      id: asNonEmptySafeText(entry?.id, 64),
      name: asNonEmptySafeText(entry?.name, 80),
      type: asNonEmptySafeText(entry?.type, 60),
      phase: Number.isInteger(entry?.phase) ? entry.phase : null
    })).filter(entry => entry.id || entry.name || entry.type)
    : []
  const rawUserId = idOf(pick(raw, 'user.id')) || idOf(raw.user && typeof raw.user === 'object' ? raw.user.id : null)
  return {
    id,
    uuid,
    status: asNonEmptySafeText(pick(raw, 'status'), 40) || 'unknown',
    currency: asCurrency(pick(raw, 'currency')),
    totalAmount: asInteger(pick(raw, 'totalAmount')),
    createdAt: asDateString(pick(raw, 'createdAt')),
    paidAt: asDateString(pick(raw, 'paidAt')),
    fulfilledAt: asDateString(pick(raw, 'fulfilledAt')),
    completedAt: asDateString(pick(raw, 'completedAt')),
    cancelledAt: asDateString(pick(raw, 'cancelledAt')),
    refundedAt: asDateString(pick(raw, 'refundedAt')),
    paymentMethod: asNonEmptySafeText(pick(raw, 'paymentMethod'), 40),
    paymentStatus: asNonEmptySafeText(pick(raw, 'paymentStatus'), 40),
    invoiceId: asSafeText(pick(raw, 'invoiceId'), 80) || null,
    storeUuid: asSafeText(store.uuid ?? pick(raw, 'storeUuid'), 80).toLowerCase() || null,
    storeName: asNonEmptySafeText(store.name ?? pick(raw, 'storeName'), 80),
    storeCode: asNonEmptySafeText(store.code ?? pick(raw, 'storeCode'), 40),
    promotion: promotionRaw
      ? { recorded: true, recordedAt: asDateString(promotionRaw.recordedAt), applied }
      : { recorded: false, recordedAt: null, applied: [] },
    customerRef: null,
    _userId: rawUserId
  }
}

function idOf(value) {
  return asId(value)
}

export function normalizeOrderItem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const productSnapshotName = pick(raw, 'productSnapshot.name') ?? raw.productSnapshot?.name
  const specSnapshotName = pick(raw, 'specSnapshot.name') ?? raw.specSnapshot?.name
  const productName = asNonEmptySafeText(productSnapshotName, 100)
  const specName = asNonEmptySafeText(specSnapshotName, 100)
  const specificationTitle = asNonEmptySafeText(pick(raw, 'specificationTitle'), 120)
  const name = productName || specificationTitle || specName || null
  const costRaw = pick(raw, 'cost')
  const profitRaw = pick(raw, 'profit')
  const priceRaw = pick(raw, 'price')
  const unitPriceRaw = pick(raw, 'unitPrice')
  const quantityRaw = pick(raw, 'quantity')
  const id = asId(pick(raw, 'id'))
  const uuid = asSafeText(pick(raw, 'uuid'), 64) || null
  if (!id && !uuid) return null
  return {
    id,
    uuid,
    specificationUuid: asSafeText(pick(raw, 'specificationUuid'), 80) || null,
    name,
    productName,
    specName,
    specificationTitle,
    quantity: asInteger(quantityRaw),
    unitPrice: asInteger(unitPriceRaw),
    price: asInteger(priceRaw),
    cost: asInteger(costRaw),
    profit: asInteger(profitRaw),
    fieldsProvided: {
      quantity: quantityRaw !== undefined && quantityRaw !== null,
      unitPrice: unitPriceRaw !== undefined && unitPriceRaw !== null,
      price: priceRaw !== undefined && priceRaw !== null,
      cost: costRaw !== undefined && costRaw !== null,
      profit: profitRaw !== undefined && profitRaw !== null
    }
  }
}

export function normalizeInvoice(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = asId(pick(raw, 'id'))
  const uuid = asSafeText(pick(raw, 'uuid'), 80) || null
  if (!id && !uuid) return null
  return {
    id,
    uuid,
    sourceType: asNonEmptySafeText(pick(raw, 'sourceType'), 60),
    sourceId: asSafeText(pick(raw, 'sourceId'), 80) || null,
    scene: asNonEmptySafeText(pick(raw, 'scene'), 60),
    status: asNonEmptySafeText(pick(raw, 'status'), 40) || 'unknown',
    amount: asInteger(pick(raw, 'amount')),
    refundedAmount: asInteger(pick(raw, 'refundedAmount')),
    currency: asCurrency(pick(raw, 'currency')),
    payment: asNonEmptySafeText(pick(raw, 'payment'), 40),
    gateway: asNonEmptySafeText(pick(raw, 'gateway'), 40),
    createdAt: asDateString(pick(raw, 'createdAt')),
    paidAt: asDateString(pick(raw, 'paidAt')),
    cancelledAt: asDateString(pick(raw, 'cancelledAt')),
    refundedAt: asDateString(pick(raw, 'refundedAt'))
  }
}

export function normalizeStore(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const uuid = asSafeText(pick(raw, 'uuid'), 80).toLowerCase()
  if (!uuid) return null
  return {
    uuid,
    code: asNonEmptySafeText(pick(raw, 'code'), 40),
    name: asNonEmptySafeText(pick(raw, 'name'), 80),
    status: asNonEmptySafeText(pick(raw, 'status'), 40),
    timezone: asNonEmptySafeText(pick(raw, 'timezone'), 80)
  }
}

export function normalizePageResponse(response) {
  if (!response || typeof response !== 'object') throw new AnalysisDataError('invalid_response')
  if (!Array.isArray(response.data)) throw new AnalysisDataError('invalid_response')
  const paginator = response.paginator && typeof response.paginator === 'object' ? response.paginator : {}
  const page = Number(paginator.page)
  const pages = Number(paginator.pages)
  const total = Number(paginator.total)
  return {
    items: response.data,
    page: Number.isInteger(page) && page > 0 ? page : null,
    pages: Number.isInteger(pages) && pages >= 0 ? pages : null,
    total: Number.isInteger(total) && total >= 0 ? total : null,
    hasNext: paginator.has_next === true
  }
}

function errorStatus(error) {
  return Number(error?.response?.status ?? error?.status ?? 0) || 0
}

function sourceErrorCode(error) {
  if (error instanceof AnalysisDataError) return error.code
  const status = errorStatus(error)
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (!error?.response) return 'network'
  return `http_${status || 'error'}`
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new AnalysisDataError('aborted')
}

async function readPages({ get, path, baseParams = {}, displayFields, maxPages, sourceKey, signal, onProgress }) {
  const records = []
  let pagesFetched = 0
  let total = null
  let hasNext = false
  let errorCode = null
  let page = 1
  try {
    for (; page <= maxPages; page += 1) {
      throwIfAborted(signal)
      const params = {
        ...baseParams,
        page,
        limit: PAGE_LIMIT,
        ...(displayFields ? { '@display': displayFieldsParam(displayFields) } : {})
      }
      const response = await get(path, { params, signal })
      throwIfAborted(signal)
      const normalized = normalizePageResponse(response)
      pagesFetched += 1
      records.push(...normalized.items)
      if (normalized.total !== null) total = normalized.total
      hasNext = normalized.hasNext || (normalized.pages !== null && page < normalized.pages)
      onProgress?.({ stage: sourceKey, loaded: records.length, total })
      if (!hasNext || normalized.items.length === 0) {
        hasNext = false
        break
      }
    }
  } catch (error) {
    if (error instanceof AnalysisDataError && error.code === 'aborted') throw error
    errorCode = sourceErrorCode(error)
    hasNext = true
  }
  const truncated = hasNext && (page > maxPages || errorCode === null && pagesFetched >= maxPages && page > maxPages)
  return {
    records,
    status: errorCode ? 'error' : 'ok',
    errorCode,
    pagesFetched,
    total,
    truncated: truncated || (errorCode !== null && hasNext),
    error: errorCode
  }
}

function withinRange(value, range) {
  if (!value) return false
  const ms = Date.parse(value)
  return Number.isFinite(ms) && ms >= range.startMs && ms < range.endMs
}

function orderMatchesStore(order, storeUuid) {
  if (!storeUuid) return true
  return Boolean(order.storeUuid) && order.storeUuid === storeUuid.toLowerCase()
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(Math.max(1, limit), Math.max(1, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

function randomSalt() {
  try {
    const bytes = new Uint8Array(16)
    globalThis.crypto?.getRandomValues?.(bytes)
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    return `salt-${Date.now()}-${Math.random().toString(36).slice(2)}`
  }
}

function fallbackHash(value) {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b) >>> 0
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

/** Replace raw user identifiers with local, per-run pseudonyms; raw identifiers are discarded. */
export async function assignCustomerPseudonyms(orders, options = {}) {
  const salt = options.salt || randomSalt()
  const subtle = options.subtle ?? globalThis.crypto?.subtle
  const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null
  const cache = new Map()
  async function pseudonym(rawId) {
    if (!rawId) return null
    if (cache.has(rawId)) return cache.get(rawId)
    let digest
    if (subtle && encoder) {
      const bytes = await subtle.digest('SHA-256', encoder.encode(`${salt}:${rawId}`))
      digest = Array.from(new Uint8Array(bytes).slice(0, 8), byte => byte.toString(16).padStart(2, '0')).join('')
    } else {
      digest = fallbackHash(`${salt}:${rawId}`)
    }
    const ref = `customer_${digest.slice(0, 12)}`
    cache.set(rawId, ref)
    return ref
  }
  const result = []
  for (const order of orders) {
    const ref = await pseudonym(order._userId || null)
    const { _userId, ...rest } = order
    result.push({ ...rest, customerRef: ref })
  }
  return result
}

export async function loadAnalysisData({
  get,
  start,
  end,
  storeUuid = '',
  now = new Date(),
  timezone,
  onProgress,
  signal,
  salt,
  maxOrderPages = MAX_ORDER_PAGES,
  maxInvoicePages = MAX_INVOICE_PAGES,
  maxStorePages = MAX_STORE_PAGES,
  maxItemOrders = MAX_ORDER_ITEMS_ORDERS,
  itemConcurrency = ITEMS_CONCURRENCY
} = {}) {
  if (typeof get !== 'function') throw new AnalysisDataError('missing_get')
  const resolved = resolveDateRange(start, end, { timezone })
  if (!resolved.ok) throw new AnalysisDataError(resolved.code)
  const range = resolved.range
  const selectedStoreUuid = asSafeText(storeUuid, 80).toLowerCase() || ''
  const loadedAt = new Date(now).toISOString()
  throwIfAborted(signal)

  onProgress?.({ stage: 'stores' })
  const storesResult = await readPages({
    get, path: ANALYSIS_ENDPOINTS.stores, baseParams: { '@order': 'entity.name|ASC' },
    displayFields: STORE_DISPLAY_FIELDS, maxPages: maxStorePages, sourceKey: 'stores', signal, onProgress
  })
  const stores = storesResult.records.map(normalizeStore).filter(Boolean)
  const storeMap = new Map(stores.map(store => [store.uuid, store]))

  onProgress?.({ stage: 'orders' })
  const rawOrdersResult = await readPages({
    get, path: ANALYSIS_ENDPOINTS.orders, baseParams: { '@order': 'entity.createdAt|DESC' },
    displayFields: ORDER_DISPLAY_FIELDS, maxPages: maxOrderPages, sourceKey: 'orders', signal, onProgress
  })
  const normalizedOrders = rawOrdersResult.records.map(normalizeOrder).filter(Boolean)
  const mappedOrders = normalizedOrders.map(order => {
    const store = order.storeUuid ? storeMap.get(order.storeUuid) : null
    return {
      ...order,
      storeName: order.storeName || store?.name || null,
      storeCode: order.storeCode || store?.code || null
    }
  })
  let undatedOrders = 0
  let missingStoreOrders = 0
  const rangedOrders = mappedOrders.filter(order => {
    if (!order.createdAt || !withinRange(order.createdAt, range)) {
      if (!order.createdAt) undatedOrders += 1
      return false
    }
    return true
  })
  const storeScopedOrders = rangedOrders.filter(order => {
    if (!order.storeUuid) {
      missingStoreOrders += 1
      return !selectedStoreUuid
    }
    return orderMatchesStore(order, selectedStoreUuid)
  })
  const orders = await assignCustomerPseudonyms(storeScopedOrders, { salt })

  onProgress?.({ stage: 'invoices' })
  const rawInvoicesResult = await readPages({
    get, path: ANALYSIS_ENDPOINTS.invoices, baseParams: { '@order': 'entity.createdAt|DESC' },
    displayFields: INVOICE_DISPLAY_FIELDS, maxPages: maxInvoicePages, sourceKey: 'invoices', signal, onProgress
  })
  const normalizedInvoices = rawInvoicesResult.records.map(normalizeInvoice).filter(Boolean)
  const orderUuids = new Set(orders.map(order => order.uuid).filter(Boolean))
  const orderInvoiceUuids = new Set(orders.map(order => order.invoiceId).filter(Boolean))
  const invoiceMap = new Map()
  for (const invoice of normalizedInvoices) {
    const linked = (invoice.uuid && orderInvoiceUuids.has(invoice.uuid))
      || (invoice.sourceType === 'trade_order' && invoice.sourceId && orderUuids.has(invoice.sourceId))
    const inRange = withinRange(invoice.createdAt, range)
      || withinRange(invoice.paidAt, range)
      || withinRange(invoice.refundedAt, range)
    if (linked || inRange) {
      const key = invoice.uuid || invoice.id
      if (key && !invoiceMap.has(key)) invoiceMap.set(key, invoice)
    }
  }
  const invoices = [...invoiceMap.values()]

  const itemOrders = orders.slice(0, Math.max(0, maxItemOrders))
  const itemsByOrder = {}
  let itemsFailedOrders = 0
  onProgress?.({ stage: 'items', loaded: 0, total: itemOrders.length })
  if (itemOrders.length > 0) {
    await mapWithConcurrency(itemOrders, itemConcurrency, async order => {
      throwIfAborted(signal)
      const orderKey = String(order.id ?? order.uuid ?? '')
      try {
        const response = await get(ANALYSIS_ENDPOINTS.orderItems(order.id || order.uuid), {
          params: { '@display': displayFieldsParam(ITEM_DISPLAY_FIELDS) },
          signal
        })
        throwIfAborted(signal)
        if (!response || !Array.isArray(response.data)) throw new AnalysisDataError('invalid_response')
        const items = response.data.map(normalizeOrderItem).filter(Boolean).map(item => ({ ...item, orderId: orderKey, orderUuid: order.uuid }))
        itemsByOrder[orderKey] = items
        onProgress?.({ stage: 'items', loaded: Object.keys(itemsByOrder).length, total: itemOrders.length })
      } catch (error) {
        if (error instanceof AnalysisDataError && error.code === 'aborted') throw error
        itemsFailedOrders += 1
      }
    })
  }

  return {
    loadedAt,
    range,
    selectedStoreUuid,
    orders,
    invoices,
    stores,
    itemsByOrder,
    itemOrderIds: itemOrders.map(order => String(order.id)),
    sources: {
      stores: { ...storesResult, key: 'stores', endpoint: ANALYSIS_ENDPOINTS.stores },
      orders: {
        ...rawOrdersResult,
        key: 'orders',
        endpoint: ANALYSIS_ENDPOINTS.orders,
        totalFetched: mappedOrders.length,
        undated: undatedOrders,
        missingStore: missingStoreOrders,
        inScope: orders.length
      },
      invoices: {
        ...rawInvoicesResult,
        key: 'invoices',
        endpoint: ANALYSIS_ENDPOINTS.invoices,
        totalFetched: normalizedInvoices.length,
        relevant: invoices.length
      },
      items: {
        key: 'items',
        endpoint: '/api/v1/manage/orders/{id}/items',
        status: itemsFailedOrders > 0 && itemOrders.length > 0 && itemsFailedOrders === itemOrders.length ? 'error' : 'ok',
        errorCode: itemsFailedOrders > 0 ? 'partial_failure' : null,
        requestedOrders: itemOrders.length,
        loadedOrders: Object.keys(itemsByOrder).length,
        failedOrders: itemsFailedOrders,
        truncated: orders.length > itemOrders.length,
        inScopeOrders: orders.length
      }
    },
    itemsTruncated: orders.length > itemOrders.length,
    selectedStorePresentInList: !selectedStoreUuid || storeMap.has(selectedStoreUuid)
  }
}

/** Load only the safe store label list for the page's store filter control. */
export async function loadStoreList({ get, signal, maxPages = MAX_STORE_PAGES } = {}) {
  if (typeof get !== 'function') throw new AnalysisDataError('missing_get')
  const result = await readPages({
    get, path: ANALYSIS_ENDPOINTS.stores, baseParams: { '@order': 'entity.name|ASC' },
    displayFields: STORE_DISPLAY_FIELDS, maxPages, sourceKey: 'stores', signal
  })
  return {
    stores: result.records.map(normalizeStore).filter(Boolean),
    status: result.status,
    errorCode: result.errorCode
  }
}
