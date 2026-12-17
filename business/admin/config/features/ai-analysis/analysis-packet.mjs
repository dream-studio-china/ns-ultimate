// Build a bounded, allowlisted and privacy-checked packet for model analysis.

import { asSafeText } from './analysis-data.mjs'
import { MONEY_UNIT_NOTE, formatMinorUnits, metricDisplayValue } from './analysis-units.mjs'

export const MAX_PACKET_BYTES = 128 * 1024
export const MAX_PACKET_HARD_BYTES = 256 * 1024
export const PACKET_COUNTS = Object.freeze({ orders: 60, invoices: 60, items: 240, anomalies: 60, stores: 40 })

export class AnalysisPacketError extends Error {
  constructor(code, message) {
    super(message || code)
    this.name = 'AnalysisPacketError'
    this.code = code
  }
}

const FORBIDDEN_KEYS = new Set([
  'username', 'email', 'phone', 'phonenumber', 'address', 'shippingaddress', 'billingaddress',
  'trackingnumber', 'payer', 'payerid', 'transactionid', 'outtradeno', 'extradata', 'notes',
  'refundreason', 'customerref', 'userid', '_userid', 'apikey', 'token', 'password', 'authorization',
  'cookie', 'subject', 'description', 'refundedby', 'postedby'
])

function compactPromotion(promotion) {
  if (!promotion?.recorded) return { recorded: false, applied: [] }
  return {
    recorded: true,
    recordedAt: promotion.recordedAt || null,
    applied: (promotion.applied || []).slice(0, 8).map(entry => ({
      name: entry.name ? asSafeText(entry.name, 80) : null,
      type: entry.type ? asSafeText(entry.type, 60) : null,
      phase: Number.isInteger(entry.phase) ? entry.phase : null
    }))
  }
}

export function compactOrder(order, linkedInvoiceId = null) {
  const itemsLoaded = Boolean(order && order.itemsLoaded)
  const totalAmountMinor = Number.isSafeInteger(order.totalAmount) ? order.totalAmount : null
  return {
    id: String(order.id ?? order.uuid ?? ''),
    status: order.status || 'unknown',
    currency: order.currency || 'UNKNOWN',
    totalAmountMinor,
    totalAmountDisplay: totalAmountMinor === null ? null : formatMinorUnits(totalAmountMinor, order.currency || 'UNKNOWN'),
    createdAt: order.createdAt || null,
    paidAt: order.paidAt || null,
    fulfilledAt: order.fulfilledAt || null,
    completedAt: order.completedAt || null,
    cancelledAt: order.cancelledAt || null,
    refundedAt: order.refundedAt || null,
    paymentMethod: order.paymentMethod ? asSafeText(order.paymentMethod, 40) : null,
    paymentStatus: order.paymentStatus ? asSafeText(order.paymentStatus, 40) : null,
    store: order.storeUuid || order.storeName || order.storeCode ? {
      ref: order.storeUuid ? asSafeText(order.storeUuid, 80) : null,
      name: order.storeName ? asSafeText(order.storeName, 80) : null,
      code: order.storeCode ? asSafeText(order.storeCode, 40) : null
    } : null,
    promotion: compactPromotion(order.promotion),
    linkedInvoiceId: linkedInvoiceId !== null && linkedInvoiceId !== undefined ? String(linkedInvoiceId) : null,
    itemsLoaded
  }
}

export function compactInvoice(invoice, linkedOrderId = null) {
  const amountMinor = Number.isSafeInteger(invoice.amount) ? invoice.amount : null
  const refundedAmountMinor = Number.isSafeInteger(invoice.refundedAmount) ? invoice.refundedAmount : null
  return {
    id: String(invoice.id ?? invoice.uuid ?? ''),
    status: invoice.status || 'unknown',
    scene: invoice.scene || null,
    amountMinor,
    amountDisplay: amountMinor === null ? null : formatMinorUnits(amountMinor, invoice.currency || 'UNKNOWN'),
    refundedAmountMinor,
    refundedAmountDisplay: refundedAmountMinor === null ? null : formatMinorUnits(refundedAmountMinor, invoice.currency || 'UNKNOWN'),
    currency: invoice.currency || 'UNKNOWN',
    payment: invoice.payment || null,
    gateway: invoice.gateway || null,
    createdAt: invoice.createdAt || null,
    paidAt: invoice.paidAt || null,
    cancelledAt: invoice.cancelledAt || null,
    refundedAt: invoice.refundedAt || null,
    linkedOrderId: linkedOrderId !== null && linkedOrderId !== undefined ? String(linkedOrderId) : null
  }
}

export function compactItem(item, currency = '') {
  const unitPriceMinor = Number.isSafeInteger(item.unitPrice) ? item.unitPrice : null
  const priceMinor = Number.isSafeInteger(item.price) ? item.price : null
  const costMinor = Number.isSafeInteger(item.cost) ? item.cost : null
  const profitMinor = Number.isSafeInteger(item.profit) ? item.profit : null
  return {
    orderId: String(item.orderId ?? item.orderUuid ?? ''),
    name: item.name ? asSafeText(item.name, 100) : null,
    spec: item.specName || item.specificationTitle ? asSafeText(item.specName || item.specificationTitle, 120) : null,
    quantity: Number.isSafeInteger(item.quantity) ? item.quantity : null,
    unitPriceMinor,
    unitPriceDisplay: unitPriceMinor === null ? null : formatMinorUnits(unitPriceMinor, currency),
    priceMinor,
    priceDisplay: priceMinor === null ? null : formatMinorUnits(priceMinor, currency),
    costMinor,
    costDisplay: costMinor === null ? null : formatMinorUnits(costMinor, currency),
    profitMinor,
    profitDisplay: profitMinor === null ? null : formatMinorUnits(profitMinor, currency)
  }
}

export function compactStore(store) {
  return {
    ref: store.uuid ? asSafeText(store.uuid, 80) : null,
    name: store.name ? asSafeText(store.name, 80) : null,
    code: store.code ? asSafeText(store.code, 40) : null
  }
}

function chooseById(records, limit, priorityIds = new Set()) {
  if (records.length <= limit) return records.slice()
  const prioritized = []
  const rest = []
  for (const record of records) {
    const id = String(record.id ?? '')
    if (priorityIds.has(id)) prioritized.push(record)
    else rest.push(record)
  }
  return [...prioritized, ...rest].slice(0, limit)
}

function buildMetricDisplay(metrics) {
  const result = {}
  for (const [key, value] of Object.entries(metrics || {})) {
    const display = metricDisplayValue(key, value)
    if (display !== null) result[key] = display
  }
  return result
}

function forbiddenKeysIn(value, path = '', found = []) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => forbiddenKeysIn(entry, `${path}[${index}]`, found))
    return found
  }
  if (!value || typeof value !== 'object') return found
  for (const [key, entry] of Object.entries(value)) {
    const normalized = key.toLowerCase()
    if (FORBIDDEN_KEYS.has(normalized)) found.push(path ? `${path}.${key}` : key)
    forbiddenKeysIn(entry, path ? `${path}.${key}` : key, found)
  }
  return found
}

export function assertPacketPrivacy(packet) {
  const found = forbiddenKeysIn(packet)
  if (found.length) throw new AnalysisPacketError('privacy_violation', `Forbidden fields in packet: ${found.slice(0, 5).join(', ')}`)
  return true
}

function assemblePacket(dataset, analysis, limits) {
  const orders = Array.isArray(dataset.orders) ? dataset.orders : []
  const invoices = Array.isArray(dataset.invoices) ? dataset.invoices : []
  const itemsByOrder = dataset.itemsByOrder && typeof dataset.itemsByOrder === 'object' ? dataset.itemsByOrder : {}
  const stores = Array.isArray(dataset.stores) ? dataset.stores : []
  const orderAnomalyIds = new Set()
  const invoiceAnomalyIds = new Set()
  for (const anomaly of analysis.anomalies || []) {
    if (anomaly.orderId) orderAnomalyIds.add(String(anomaly.orderId))
    if (anomaly.invoiceId) invoiceAnomalyIds.add(String(anomaly.invoiceId))
  }
  const orderByUuid = new Map(orders.map(order => [order.uuid, order]).filter(([uuid]) => Boolean(uuid)))
  const invoiceByUuid = new Map(invoices.map(invoice => [invoice.uuid, invoice]).filter(([uuid]) => Boolean(uuid)))
  const invoiceByOrderUuid = new Map(invoices
    .filter(invoice => invoice.sourceType === 'trade_order' && invoice.sourceId)
    .map(invoice => [invoice.sourceId, invoice]))
  const linkedInvoiceIdForOrder = order => {
    const linked = (order.invoiceId && invoiceByUuid.get(order.invoiceId))
      || (order.uuid && invoiceByOrderUuid.get(order.uuid))
      || null
    return linked ? (linked.id ?? linked.uuid ?? null) : null
  }
  const linkedOrderIdForInvoice = invoice => {
    if (invoice.sourceType !== 'trade_order' || !invoice.sourceId) return null
    const order = orderByUuid.get(invoice.sourceId)
    return order ? (order.id ?? order.uuid ?? null) : null
  }

  const selectedOrders = chooseById(orders, limits.orders, orderAnomalyIds)
  const selectedOrderIds = new Set(selectedOrders.map(order => String(order.id ?? order.uuid ?? '')))
  const compactOrders = selectedOrders.map(order => {
    const base = { ...order, itemsLoaded: Object.hasOwn(itemsByOrder, String(order.id ?? order.uuid ?? '')) }
    return compactOrder(base, linkedInvoiceIdForOrder(order))
  })
  const selectedInvoices = chooseById(invoices, limits.invoices, invoiceAnomalyIds)
  const compactInvoices = selectedInvoices.map(invoice => compactInvoice(invoice, linkedOrderIdForInvoice(invoice)))
  const compactStores = stores.slice(0, limits.stores).map(compactStore)

  const items = []
  let itemOmitted = 0
  for (const order of selectedOrders) {
    const key = String(order.id ?? order.uuid ?? '')
    const list = Array.isArray(itemsByOrder[key]) ? itemsByOrder[key] : []
    if (!list.length) continue
    const take = Math.min(list.length, 20)
    for (const item of list.slice(0, take)) items.push({ ...compactItem({ ...item, orderId: key }, order.currency || '') })
    if (list.length > take) itemOmitted += list.length - take
    if (items.length > limits.items) {
      itemOmitted += items.length - limits.items
      items.length = limits.items
      break
    }
  }
  const compactAnomalies = (analysis.anomalies || []).slice(0, limits.anomalies).map(anomaly => ({
    id: anomaly.id,
    code: anomaly.code,
    severity: anomaly.severity,
    ...(anomaly.orderId ? { orderId: anomaly.orderId } : {}),
    ...(anomaly.invoiceId ? { invoiceId: anomaly.invoiceId } : {}),
    ...(anomaly.itemRef ? { itemRef: anomaly.itemRef } : {}),
    ...(anomaly.label ? { label: asSafeText(anomaly.label, 120) } : {}),
    ...(anomaly.metrics ? { metrics: anomaly.metrics } : {})
  }))
  const storeName = dataset.selectedStoreUuid
    ? (stores.find(store => store.uuid === dataset.selectedStoreUuid)?.name || dataset.selectedStoreUuid)
    : null
  const sourceCoverage = analysis.coverage?.sources || {}
  const coverage = {
    loadedAt: dataset.loadedAt || analysis.loadedAt,
    timezone: dataset.range?.timezone || analysis.timezone,
    ordersInScope: orders.length,
    ordersIncluded: compactOrders.length,
    invoicesInScope: invoices.length,
    invoicesIncluded: compactInvoices.length,
    storesIncluded: compactStores.length,
    itemsIncluded: items.length,
    anomaliesIncluded: compactAnomalies.length,
    anomaliesTotal: analysis.metrics?.['anomalies.total'] ?? compactAnomalies.length,
    recordsOmitted: {
      orders: Math.max(0, orders.length - compactOrders.length),
      invoices: Math.max(0, invoices.length - compactInvoices.length),
      items: itemOmitted,
      anomalies: Math.max(0, (analysis.metrics?.['anomalies.total'] ?? 0) - compactAnomalies.length),
      stores: Math.max(0, stores.length - compactStores.length)
    },
    sources: sourceCoverage
  }
  return {
    packet: {
      scope: {
        rangeStart: dataset.range?.start || null,
        rangeEnd: dataset.range?.end || null,
        days: dataset.range?.days ?? null,
        timezone: dataset.range?.timezone || null,
        storeRef: dataset.selectedStoreUuid || null,
        storeName: storeName || null
      },
      coverage,
      metrics: { ...(analysis.metrics || {}) },
      local_metrics_display: buildMetricDisplay(analysis.metrics || {}),
      units: {
        money: MONEY_UNIT_NOTE,
        note: 'Fields ending in Minor or in local_metrics money keys are integer minor units; fields ending in Display and local_metrics_display are preformatted major-unit strings with currency.'
      },
      orders: compactOrders,
      invoices: compactInvoices,
      items,
      stores: compactStores,
      anomalies: compactAnomalies,
      data_quality: (analysis.dataQuality || []).slice(0, 40),
      meta: {
        packetVersion: 1,
        generatedAt: new Date().toISOString(),
        note: 'All values are from a bounded read-only sample; local metrics are deterministic program calculations, AI output is advisory interpretation.'
      }
    },
    truncated: Object.values(coverage.recordsOmitted).some(count => count > 0)
  }
}

export function buildAnalysisPacket(dataset, analysis, options = {}) {
  const maxBytes = options.maxBytes || MAX_PACKET_BYTES
  const hardBytes = options.hardBytes || MAX_PACKET_HARD_BYTES
  let limits = {
    orders: options.limits?.orders ?? Math.min(PACKET_COUNTS.orders, (dataset.orders || []).length),
    invoices: options.limits?.invoices ?? Math.min(PACKET_COUNTS.invoices, (dataset.invoices || []).length),
    items: options.limits?.items ?? PACKET_COUNTS.items,
    anomalies: options.limits?.anomalies ?? PACKET_COUNTS.anomalies,
    stores: options.limits?.stores ?? Math.min(PACKET_COUNTS.stores, (dataset.stores || []).length)
  }
  let result = assemblePacket(dataset, analysis, limits)
  let bytes = new TextEncoder().encode(JSON.stringify(result.packet)).byteLength
  let trimPasses = 0
  while (bytes > maxBytes && trimPasses < 32) {
    trimPasses += 1
    const next = {
      orders: limits.orders > 1 ? Math.max(1, Math.floor(limits.orders * 0.75)) : limits.orders,
      invoices: limits.invoices > 1 ? Math.max(1, Math.floor(limits.invoices * 0.75)) : limits.invoices,
      items: limits.items > 1 ? Math.max(0, Math.floor(limits.items * 0.75)) : limits.items,
      anomalies: limits.anomalies > 1 ? Math.max(1, Math.floor(limits.anomalies * 0.75)) : limits.anomalies,
      stores: limits.stores > 1 ? Math.max(1, Math.floor(limits.stores * 0.75)) : limits.stores
    }
    const unchanged = Object.keys(next).every(key => next[key] === limits[key])
    if (unchanged) {
      if (limits.anomalies > 0) next.anomalies = 0
      else if (limits.orders > 0) next.orders = 0
      else if (limits.invoices > 0) next.invoices = 0
      else if (limits.items > 0) next.items = 0
      else if (limits.stores > 0) next.stores = 0
      else break
    }
    limits = next
    result = assemblePacket(dataset, analysis, limits)
    bytes = new TextEncoder().encode(JSON.stringify(result.packet)).byteLength
  }
  if (bytes > hardBytes) throw new AnalysisPacketError('packet_too_large', 'The bounded analysis packet exceeded the hard size limit.')
  result.packet.meta.packetBytes = bytes
  result.packet.meta.packetTrimmed = trimPasses > 0
  assertPacketPrivacy(result.packet)
  return {
    packet: result.packet,
    serialized: JSON.stringify(result.packet),
    bytes,
    truncated: result.truncated || trimPasses > 0,
    limits
  }
}

export function buildDisclosure(packet, provider, model, moduleIds) {
  return {
    provider: provider || null,
    model: model || null,
    moduleIds: [...moduleIds],
    scope: packet.scope,
    coverage: packet.coverage,
    counts: {
      orders: packet.orders.length,
      invoices: packet.invoices.length,
      items: packet.items.length,
      stores: packet.stores.length,
      anomalies: packet.anomalies.length
    },
    fieldCategories: ['order_summary', 'order_items_sample', 'payment_invoice_summary', 'store_names', 'local_metrics', 'local_anomalies', 'data_quality', 'interface_prior_knowledge'],
    packetBytes: packet.meta?.packetBytes ?? null,
    truncated: Boolean(packet.meta?.packetTrimmed || Object.values(packet.coverage.recordsOmitted || {}).some(value => value > 0))
  }
}
