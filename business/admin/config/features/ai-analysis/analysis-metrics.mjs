// Deterministic local metrics and explainable checks over the bounded read-only sample.
// All monetary sums use integer minor units and are separated by currency.

import { MONEY_UNIT_NOTE, metricDisplayValue } from './analysis-units.mjs'

const SEVERITY_RANK = { high: 0, medium: 1, low: 2 }
const PAID_ORDER_STATUSES = new Set(['paid', 'fulfilled', 'completed', 'refunded'])
const OPEN_ORDER_STATUSES = new Set(['draft', 'pending', 'confirmed'])
const STALE_PAYMENT_STATUSES = new Set(['pending', 'paying'])
const STALE_MS = 24 * 60 * 60 * 1000
const MAX_ANOMALIES = 120
const MAX_TOP_ITEMS = 12
const MAX_PRICING_GROUPS = 12

function add(map, key, amount) {
  map.set(key, (map.get(key) || 0) + amount)
}

function inc(map, key, count = 1) {
  map.set(key, (map.get(key) || 0) + count)
}

function orderCurrency(order) {
  return order.currency || 'UNKNOWN'
}

function invoiceCurrency(invoice) {
  return invoice.currency || 'UNKNOWN'
}

function asTimestamp(value) {
  if (!value) return NaN
  return Date.parse(value)
}

function dateKeyInZone(value, timeZone) {
  if (!value) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || undefined, year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date(ms))
    const map = Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]))
    return map.year && map.month && map.day ? `${map.year}-${map.month}-${map.day}` : null
  } catch {
    return new Date(ms).toISOString().slice(0, 10)
  }
}

function rangeDateKeys(range) {
  if (!range?.start || !range?.end) return []
  const parse = value => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : NaN
  }
  const start = parse(range.start)
  const end = parse(range.end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return []
  const keys = []
  for (let cursor = start; cursor <= end && keys.length < 100; cursor += 86_400_000) {
    keys.push(new Date(cursor).toISOString().slice(0, 10))
  }
  return keys
}

export function buildLocalAnalysis(dataset, options = {}) {
  const orders = Array.isArray(dataset?.orders) ? dataset.orders : []
  const invoices = Array.isArray(dataset?.invoices) ? dataset.invoices : []
  const itemsByOrder = dataset?.itemsByOrder && typeof dataset.itemsByOrder === 'object' ? dataset.itemsByOrder : {}
  const stores = Array.isArray(dataset?.stores) ? dataset.stores : []
  const sources = dataset?.sources && typeof dataset.sources === 'object' ? dataset.sources : {}
  const loadedAt = dataset?.loadedAt || new Date().toISOString()
  const loadedAtMs = Date.parse(loadedAt)
  const range = dataset?.range || null
  const metricMap = {}
  const anomalies = []
  let anomalySequence = 0
  const anomalyCounts = new Map()

  function setMetric(key, value) {
    metricMap[key] = value
  }

  const severityTotals = { high: 0, medium: 0, low: 0 }

  function pushAnomaly(code, severity, refs = {}, extra = {}) {
    inc(anomalyCounts, code)
    severityTotals[severity] = (severityTotals[severity] || 0) + 1
    if (anomalies.length >= MAX_ANOMALIES) {
      anomalySequence += 1
      return
    }
    anomalies.push({
      id: `A-${String(anomalies.length + 1).padStart(3, '0')}`,
      code,
      severity,
      ...(refs.orderId ? { orderId: String(refs.orderId) } : {}),
      ...(refs.invoiceId ? { invoiceId: String(refs.invoiceId) } : {}),
      ...(refs.itemId ? { itemRef: String(refs.itemId) } : {}),
      ...(extra.subject ? { label: extra.subject } : {}),
      ...(extra.metrics ? { metrics: extra.metrics } : {})
    })
  }

  const orderStatusCounts = new Map()
  const invoiceStatusCounts = new Map()
  const paymentMethodCounts = new Map()
  const perCurrency = new Map()
  const storeMap = new Map()
  const itemStats = new Map()
  const pricingMap = new Map()
  const customerCounts = new Map()
  const dailyMap = new Map(rangeDateKeys(range).map(date => [date, { date, orderCount: 0, invoiceCount: 0 }]))
  const timeZone = range?.timezone || null

  function ensureCurrency(currency) {
    if (!perCurrency.has(currency)) {
      perCurrency.set(currency, {
        currency,
        orderCount: 0,
        orderTotalMinor: 0,
        invoiceCount: 0,
        invoiceAmountMinor: 0,
        invoiceRefundedMinor: 0,
        itemsPriceMinor: 0,
        itemsKnownCostMinor: 0,
        itemsKnownProfitMinor: 0,
        costMissingItems: 0
      })
    }
    return perCurrency.get(currency)
  }

  let invalidOrderAmounts = 0
  let zeroOrderAmounts = 0
  let negativeOrderAmounts = 0
  let missingStoreOrders = 0
  let incompleteOrders = 0
  let staleOpenOrders = 0
  let promotionAppliedOrders = 0
  let promotionRecordedEmptyOrders = 0
  let promotionMissingSnapshotOrders = 0
  let linkedInvoicesMissing = 0
  let paidWithoutInvoice = 0
  let stalePendingInvoices = 0
  let stalePayingInvoices = 0
  let ordersWithLinkedInvoice = 0
  let ordersWithoutLinkedInvoice = 0
  let multipleOpenInvoicesOrders = 0
  let invalidInvoiceAmounts = 0
  let overRefundedInvoices = 0
  let costMissingItems = 0
  let zeroCostItems = 0
  let negativeProfitItems = 0
  let priceMissingItems = 0
  let quantityInvalidItems = 0
  let lineMismatchItems = 0
  let itemRecordCount = 0
  let loadedItemOrders = 0
  let missingItemOrders = 0
  let emptyItemOrders = 0

  const invoiceByUuid = new Map()
  const invoicesByOrderUuid = new Map()
  const orderUuids = new Set(orders.map(order => order.uuid).filter(Boolean))
  for (const invoice of invoices) {
    if (invoice.uuid) invoiceByUuid.set(invoice.uuid, invoice)
    if (invoice.sourceType === 'trade_order' && invoice.sourceId && orderUuids.has(invoice.sourceId)) {
      if (!invoicesByOrderUuid.has(invoice.sourceId)) invoicesByOrderUuid.set(invoice.sourceId, [])
      invoicesByOrderUuid.get(invoice.sourceId).push(invoice)
    }
  }

  // Orders and invoice linkage.
  for (const order of orders) {
    const currency = orderCurrency(order)
    const aggregate = ensureCurrency(currency)
    aggregate.orderCount += 1
    const orderDay = dateKeyInZone(order.createdAt, timeZone)
    if (orderDay) {
      if (!dailyMap.has(orderDay)) dailyMap.set(orderDay, { date: orderDay, orderCount: 0, invoiceCount: 0 })
      dailyMap.get(orderDay).orderCount += 1
    }
    inc(orderStatusCounts, order.status || 'unknown')
    if (order.paymentMethod) inc(paymentMethodCounts, order.paymentMethod)
    if (order.totalAmount !== null && order.totalAmount !== undefined) {
      if (order.totalAmount < 0) {
        negativeOrderAmounts += 1
        pushAnomaly('order_amount_negative', 'high', { orderId: order.id || order.uuid })
      } else if (order.totalAmount === 0) {
        zeroOrderAmounts += 1
        pushAnomaly('order_amount_zero', 'low', { orderId: order.id || order.uuid })
      }
      aggregate.orderTotalMinor += order.totalAmount
    } else {
      invalidOrderAmounts += 1
      pushAnomaly('order_amount_invalid', 'medium', { orderId: order.id || order.uuid })
    }
    if (!order.storeUuid) {
      missingStoreOrders += 1
      pushAnomaly('order_missing_store', 'medium', { orderId: order.id || order.uuid })
    }
    const storeKey = order.storeUuid || 'missing'
    if (!storeMap.has(storeKey)) {
      storeMap.set(storeKey, {
        storeUuid: order.storeUuid || null,
        storeName: order.storeName || null,
        storeCode: order.storeCode || null,
        orderCount: 0,
        currencies: new Map(),
        statusCounts: {},
        missingStore: !order.storeUuid
      })
    }
    const storeSummary = storeMap.get(storeKey)
    storeSummary.orderCount += 1
    add(storeSummary.currencies, currency, order.totalAmount || 0)
    storeSummary.statusCounts[order.status || 'unknown'] = (storeSummary.statusCounts[order.status || 'unknown'] || 0) + 1

    const createdMs = asTimestamp(order.createdAt)
    if (OPEN_ORDER_STATUSES.has(order.status) && Number.isFinite(createdMs) && Number.isFinite(loadedAtMs) && loadedAtMs - createdMs > STALE_MS) {
      staleOpenOrders += 1
      pushAnomaly('order_stale_open', 'medium', { orderId: order.id || order.uuid })
    }

    if (order.promotion?.recorded) {
      if (order.promotion.applied?.length > 0) promotionAppliedOrders += 1
      else promotionRecordedEmptyOrders += 1
    } else {
      promotionMissingSnapshotOrders += 1
    }

    const linkedInvoices = []
    const seenLinkedInvoiceIds = new Set()
    const addLinkedInvoice = invoice => {
      if (!invoice) return
      const key = invoice.uuid || invoice.id
      if (key && seenLinkedInvoiceIds.has(key)) return
      if (key) seenLinkedInvoiceIds.add(key)
      linkedInvoices.push(invoice)
    }
    if (order.invoiceId) addLinkedInvoice(invoiceByUuid.get(order.invoiceId))
    if (order.uuid) {
      for (const invoice of invoicesByOrderUuid.get(order.uuid) || []) addLinkedInvoice(invoice)
    }
    const linkedInvoice = linkedInvoices[0] || null
    if (linkedInvoices.length > 0) ordersWithLinkedInvoice += 1
    else ordersWithoutLinkedInvoice += 1
    const openLinkedInvoices = linkedInvoices.filter(invoice => STALE_PAYMENT_STATUSES.has(invoice.status))
    if (openLinkedInvoices.length > 1) {
      multipleOpenInvoicesOrders += 1
      pushAnomaly('order_multiple_open_invoices', 'medium', { orderId: order.id || order.uuid }, {
        metrics: { openInvoiceCount: openLinkedInvoices.length }
      })
    }
    const shouldHaveInvoice = Boolean(order.invoiceId) || Boolean(order.paidAt) || PAID_ORDER_STATUSES.has(order.status)
    if (order.invoiceId && !linkedInvoice) {
      linkedInvoicesMissing += 1
      pushAnomaly('order_invoice_not_in_sample', 'low', { orderId: order.id || order.uuid }, { metrics: { orderInvoiceId: order.invoiceId } })
    } else if (!linkedInvoice && shouldHaveInvoice && !order.invoiceId) {
      // Older data may carry payment only on the order; keep this as a data-quality caveat.
      paidWithoutInvoice += 1
    }
    if (linkedInvoice) {
      if (linkedInvoice.amount !== null && order.totalAmount !== null && linkedInvoice.amount !== order.totalAmount) {
        pushAnomaly('invoice_amount_mismatch', 'high', { orderId: order.id || order.uuid, invoiceId: linkedInvoice.id || linkedInvoice.uuid }, {
          subject: order.storeName || undefined,
          metrics: { orderTotalMinor: order.totalAmount, orderCurrency: order.currency, invoiceAmountMinor: linkedInvoice.amount, invoiceCurrency: linkedInvoice.currency }
        })
      }
      if (linkedInvoice.currency && order.currency && linkedInvoice.currency !== order.currency) {
        pushAnomaly('invoice_currency_mismatch', 'high', { orderId: order.id || order.uuid, invoiceId: linkedInvoice.id || linkedInvoice.uuid })
      }
      if (PAID_ORDER_STATUSES.has(order.status) && STALE_PAYMENT_STATUSES.has(linkedInvoice.status)) {
        pushAnomaly('order_status_invoice_mismatch', 'medium', { orderId: order.id || order.uuid, invoiceId: linkedInvoice.id || linkedInvoice.uuid })
      }
      if (order.status === 'refunded' && (linkedInvoice.refundedAmount === 0 || linkedInvoice.refundedAmount === null)) {
        pushAnomaly('refund_state_mismatch', 'low', { orderId: order.id || order.uuid, invoiceId: linkedInvoice.id || linkedInvoice.uuid })
      }
    }
    if (order.status === 'refunded' && !linkedInvoice) {
      pushAnomaly('refund_state_without_invoice', 'low', { orderId: order.id || order.uuid })
    }

    if (order.customerRef) {
      ensureCurrency(currency)
      inc(customerCounts, order.customerRef)
    }
  }

  // Invoices.
  for (const invoice of invoices) {
    const currency = invoiceCurrency(invoice)
    const aggregate = ensureCurrency(currency)
    aggregate.invoiceCount += 1
    const invoiceDay = dateKeyInZone(invoice.paidAt || invoice.createdAt, timeZone)
    if (invoiceDay) {
      if (!dailyMap.has(invoiceDay)) dailyMap.set(invoiceDay, { date: invoiceDay, orderCount: 0, invoiceCount: 0 })
      dailyMap.get(invoiceDay).invoiceCount += 1
    }
    inc(invoiceStatusCounts, invoice.status || 'unknown')
    if (invoice.payment) inc(paymentMethodCounts, invoice.payment)
    if (invoice.amount === null || invoice.amount === undefined) {
      invalidInvoiceAmounts += 1
      pushAnomaly('invoice_amount_invalid', 'medium', { invoiceId: invoice.id || invoice.uuid })
    } else {
      aggregate.invoiceAmountMinor += invoice.amount
      if (invoice.amount <= 0) pushAnomaly('invoice_amount_nonpositive', 'medium', { invoiceId: invoice.id || invoice.uuid })
    }
    const refunded = invoice.refundedAmount !== null && invoice.refundedAmount !== undefined ? invoice.refundedAmount : 0
    aggregate.invoiceRefundedMinor += refunded
    if (invoice.refundedAmount !== null && invoice.refundedAmount !== undefined && invoice.refundedAmount < 0) {
      pushAnomaly('invoice_refund_negative', 'high', { invoiceId: invoice.id || invoice.uuid })
    }
    if (invoice.amount !== null && invoice.amount !== undefined && refunded > invoice.amount) {
      overRefundedInvoices += 1
      pushAnomaly('invoice_refund_exceeds_amount', 'high', { invoiceId: invoice.id || invoice.uuid }, {
        metrics: { invoiceAmountMinor: invoice.amount, refundedAmountMinor: refunded, currency: invoice.currency }
      })
    }
    const createdMs = asTimestamp(invoice.createdAt)
    if (Number.isFinite(createdMs) && Number.isFinite(loadedAtMs) && loadedAtMs - createdMs > STALE_MS) {
      if (invoice.status === 'pending') {
        stalePendingInvoices += 1
        pushAnomaly('invoice_stale_pending', 'medium', { invoiceId: invoice.id || invoice.uuid })
      } else if (invoice.status === 'paying') {
        stalePayingInvoices += 1
        pushAnomaly('invoice_stale_paying', 'medium', { invoiceId: invoice.id || invoice.uuid })
      }
    }
  }

  // Order item details (only for the bounded detail sample).
  const loadedOrderIds = Object.keys(itemsByOrder)
  loadedItemOrders = loadedOrderIds.length
  for (const order of orders) {
    const key = String(order.id ?? order.uuid ?? '')
    if (!Object.hasOwn(itemsByOrder, key)) {
      missingItemOrders += 1
      continue
    }
    const items = Array.isArray(itemsByOrder[key]) ? itemsByOrder[key] : []
    const currency = orderCurrency(order)
    const aggregate = ensureCurrency(currency)
    if (items.length === 0) {
      emptyItemOrders += 1
      pushAnomaly('order_missing_items', 'low', { orderId: order.id || order.uuid })
    }
    for (const item of items) {
      itemRecordCount += 1
      const displayName = item.name || item.specificationTitle || item.specName || 'unknown item'
      const itemRef = `${key}:${item.id || item.uuid || itemRecordCount}`
      const fields = item.fieldsProvided || {}
      if (item.quantity !== null && item.quantity !== undefined && item.quantity <= 0) {
        quantityInvalidItems += 1
        pushAnomaly('item_quantity_invalid', 'medium', { orderId: order.id || order.uuid, itemId: itemRef }, { subject: displayName })
      } else if (item.quantity === null || item.quantity === undefined) {
        quantityInvalidItems += 1
        pushAnomaly('item_quantity_missing', 'low', { orderId: order.id || order.uuid, itemId: itemRef }, { subject: displayName })
      }
      if (item.price !== null && item.price !== undefined) aggregate.itemsPriceMinor += item.price
      else {
        priceMissingItems += 1
        pushAnomaly('item_price_missing', 'low', { orderId: order.id || order.uuid, itemId: itemRef }, { subject: displayName })
      }
      if (item.cost === null || item.cost === undefined) {
        costMissingItems += 1
        aggregate.costMissingItems += 1
        pushAnomaly('item_cost_missing', 'low', { orderId: order.id || order.uuid, itemId: itemRef }, { subject: displayName })
      } else {
        aggregate.itemsKnownCostMinor += item.cost
        if (item.cost === 0) {
          zeroCostItems += 1
          pushAnomaly('item_zero_cost', 'low', { orderId: order.id || order.uuid, itemId: itemRef }, { subject: displayName })
        }
      }
      if (item.profit === null || item.profit === undefined) {
        if (fields.profit) {
          pushAnomaly('item_profit_missing', 'low', { orderId: order.id || order.uuid, itemId: itemRef }, { subject: displayName })
        }
      } else {
        aggregate.itemsKnownProfitMinor += item.profit
        if (item.profit < 0) {
          negativeProfitItems += 1
          pushAnomaly('item_negative_profit', 'medium', { orderId: order.id || order.uuid, itemId: itemRef }, {
            subject: displayName,
            metrics: { profitMinor: item.profit, priceMinor: item.price, costMinor: item.cost, currency }
          })
        }
      }
      if (item.unitPrice !== null && item.unitPrice !== undefined && item.quantity !== null && item.quantity !== undefined
        && item.price !== null && item.price !== undefined && item.unitPrice >= 0 && item.quantity > 0
        && Number.isSafeInteger(item.unitPrice * item.quantity) && item.unitPrice * item.quantity !== item.price) {
        lineMismatchItems += 1
        pushAnomaly('item_line_amount_mismatch', 'low', { orderId: order.id || order.uuid, itemId: itemRef }, { subject: displayName })
      }

      if (displayName && displayName !== 'unknown item') {
        const statKey = `${displayName}||${item.specName || item.specificationTitle || ''}||${currency}`
        if (!itemStats.has(statKey)) {
          itemStats.set(statKey, {
            name: displayName,
            spec: item.specName || item.specificationTitle || null,
            currency,
            quantity: 0,
            priceMinor: 0,
            costMinor: 0,
            profitMinor: 0,
            orders: new Set(),
            costMissing: 0,
            zeroCost: 0,
            negativeProfit: 0,
            unitPrices: new Set()
          })
        }
        const stat = itemStats.get(statKey)
        if (Number.isSafeInteger(item.quantity)) stat.quantity += item.quantity
        if (Number.isSafeInteger(item.price)) stat.priceMinor += item.price
        if (Number.isSafeInteger(item.cost)) {
          stat.costMinor += item.cost
          if (item.cost === 0) stat.zeroCost += 1
        } else stat.costMissing += 1
        if (Number.isSafeInteger(item.profit)) {
          stat.profitMinor += item.profit
          if (item.profit < 0) stat.negativeProfit += 1
        }
        if (item.unitPrice !== null && item.unitPrice !== undefined) stat.unitPrices.add(item.unitPrice)
        if (item.orderId || order.id) stat.orders.add(String(item.orderId || order.id))

        if (item.specName || item.specificationTitle) {
          const priceKey = `${displayName}||${item.specName || item.specificationTitle}||${currency}`
          if (!pricingMap.has(priceKey)) {
            pricingMap.set(priceKey, {
              name: displayName,
              spec: item.specName || item.specificationTitle,
              currency,
              prices: new Set(),
              min: null,
              max: null,
              samples: 0
            })
          }
          const group = pricingMap.get(priceKey)
          group.samples += 1
          if (item.unitPrice !== null && item.unitPrice !== undefined) {
            group.prices.add(item.unitPrice)
            group.min = group.min === null ? item.unitPrice : Math.min(group.min, item.unitPrice)
            group.max = group.max === null ? item.unitPrice : Math.max(group.max, item.unitPrice)
          }
        }
      }
    }
  }

  // Pricing consistency hints (low severity; could be legitimate store/package differences).
  const pricingGroups = [...pricingMap.values()]
    .filter(group => group.min !== null && group.max !== null && group.min !== group.max)
    .map(group => ({
      name: group.name,
      spec: group.spec,
      currency: group.currency,
      min: group.min,
      max: group.max,
      variation: group.max - group.min,
      samples: group.samples,
      distinctPrices: group.prices.size
    }))
    .sort((a, b) => b.variation - a.variation || b.samples - a.samples)
    .slice(0, MAX_PRICING_GROUPS)
  for (const group of pricingGroups) {
    pushAnomaly('item_price_consistency_check', 'low', {}, {
      subject: `${group.name}${group.spec ? ` · ${group.spec}` : ''}`,
      metrics: { minUnitPriceMinor: group.min, maxUnitPriceMinor: group.max, currency: group.currency }
    })
    if (group.currency && Number.isFinite(group.min) && Number.isFinite(group.max)) {
      setMetric(`pricing.max_variation_by_currency.${group.currency}`, Math.max(metricMap[`pricing.max_variation_by_currency.${group.currency}`] ?? 0, group.variation))
    }
  }

  // Duplicate-like order candidates inside the fetched sample (low severity, never proof).
  const duplicateGroups = new Map()
  for (const order of orders) {
    const createdMs = asTimestamp(order.createdAt)
    if (!Number.isFinite(createdMs) || order.totalAmount === null || order.totalAmount === undefined) continue
    const bucket = Math.floor(createdMs / 600_000)
    const key = `${order.storeUuid || 'missing'}|${order.currency}|${order.totalAmount}|${bucket}`
    if (!duplicateGroups.has(key)) duplicateGroups.set(key, [])
    duplicateGroups.get(key).push(order)
  }
  for (const group of duplicateGroups.values()) {
    if (group.length < 2) continue
    for (const order of group.slice(0, 4)) {
      pushAnomaly('duplicate_order_candidate', 'low', { orderId: order.id || order.uuid })
    }
  }

  // Currency aggregates and metric keys.
  const currencies = []
  for (const aggregate of perCurrency.values()) {
    const currency = aggregate.currency
    const average = aggregate.orderCount > 0 ? Math.round(aggregate.orderTotalMinor / aggregate.orderCount) : 0
    const net = aggregate.invoiceAmountMinor - aggregate.invoiceRefundedMinor
    currencies.push({
      ...aggregate,
      averageOrderMinor: average,
      invoiceNetMinor: net
    })
    setMetric(`orders.count_by_currency.${currency}`, aggregate.orderCount)
    setMetric(`orders.total_by_currency.${currency}`, aggregate.orderTotalMinor)
    setMetric(`orders.average_by_currency.${currency}`, average)
    setMetric(`invoices.count_by_currency.${currency}`, aggregate.invoiceCount)
    setMetric(`invoices.amount_by_currency.${currency}`, aggregate.invoiceAmountMinor)
    setMetric(`invoices.refunded_by_currency.${currency}`, aggregate.invoiceRefundedMinor)
    setMetric(`invoices.net_by_currency.${currency}`, net)
    setMetric(`items.price_by_currency.${currency}`, aggregate.itemsPriceMinor)
    setMetric(`items.known_cost_by_currency.${currency}`, aggregate.itemsKnownCostMinor)
    setMetric(`items.known_profit_by_currency.${currency}`, aggregate.itemsKnownProfitMinor)
  }
  currencies.sort((a, b) => a.currency.localeCompare(b.currency))

  setMetric('orders.count', orders.length)
  setMetric('orders.with_linked_invoice', ordersWithLinkedInvoice)
  setMetric('orders.without_linked_invoice', ordersWithoutLinkedInvoice)
  setMetric('orders.multiple_open_invoices', multipleOpenInvoicesOrders)
  setMetric('orders.truncated', sources.orders?.truncated ? 1 : 0)
  setMetric('orders.missing_store', missingStoreOrders)
  setMetric('orders.stale_open', staleOpenOrders)
  setMetric('invoices.count', invoices.length)
  setMetric('invoices.truncated', sources.invoices?.truncated ? 1 : 0)
  setMetric('invoices.stale_pending', stalePendingInvoices)
  setMetric('invoices.stale_paying', stalePayingInvoices)
  setMetric('items.loaded', itemRecordCount)
  setMetric('items.loaded_orders', loadedItemOrders)
  setMetric('items.requested_orders', sources.items?.requestedOrders ?? 0)
  setMetric('items.failed_orders', sources.items?.failedOrders ?? 0)
  setMetric('items.truncated', sources.items?.truncated ? 1 : 0)
  setMetric('items.cost_missing', costMissingItems)
  setMetric('items.zero_cost', zeroCostItems)
  setMetric('items.negative_profit', negativeProfitItems)
  setMetric('stores.count', stores.length)
  setMetric('promotion.applied_orders', promotionAppliedOrders)
  setMetric('promotion.recorded_empty_orders', promotionRecordedEmptyOrders)
  setMetric('promotion.missing_snapshot_orders', promotionMissingSnapshotOrders)
  setMetric('customers.unique', customerCounts.size)
  const repeatCustomers = [...customerCounts.values()].filter(count => count > 1)
  setMetric('customers.repeat', repeatCustomers.length)
  setMetric('customers.repeat_orders', repeatCustomers.reduce((sum, count) => sum + count, 0))

  const severityCounts = { high: severityTotals.high || 0, medium: severityTotals.medium || 0, low: severityTotals.low || 0 }
  let totalAnomalies = 0
  for (const count of anomalyCounts.values()) totalAnomalies += count
  setMetric('anomalies.total', totalAnomalies)
  setMetric('anomalies.high', severityCounts.high)
  setMetric('anomalies.medium', severityCounts.medium)
  setMetric('anomalies.low', severityCounts.low)

  const sortedAnomalies = [...anomalies].sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9))
  const metricList = Object.keys(metricMap).sort().map(key => {
    const display = metricDisplayValue(key, metricMap[key])
    return display === null ? { key, value: metricMap[key] } : { key, value: metricMap[key], display }
  })

  const dataQuality = []
  function addQuality(code, count, severity = 'warn') {
    if (count > 0) dataQuality.push({ code, count, severity })
  }
  if (sources.orders?.status === 'error') addQuality('source_orders_failed', 1, 'error')
  if (sources.invoices?.status === 'error') addQuality('source_invoices_failed', 1, 'error')
  if (sources.stores?.status === 'error') addQuality('source_stores_failed', 1, 'warn')
  if (sources.items?.failedOrders > 0) addQuality('source_items_partial_failure', sources.items.failedOrders, 'warn')
  if (sources.orders?.truncated) addQuality('orders_truncated', sources.orders?.total ?? orders.length, 'warn')
  if (sources.invoices?.truncated) addQuality('invoices_truncated', sources.invoices?.total ?? invoices.length, 'warn')
  if (sources.items?.truncated) addQuality('items_truncated', orders.length - (sources.items?.requestedOrders ?? 0), 'warn')
  addQuality('orders_missing_store', missingStoreOrders)
  addQuality('orders_missing_date', sources.orders?.undated ?? 0)
  addQuality('currency_mixed', perCurrency.size > 1 ? perCurrency.size : 0, 'info')
  addQuality('unknown_currency', (perCurrency.has('UNKNOWN') ? 1 : 0), 'warn')
  addQuality('items_not_loaded', missingItemOrders)
  addQuality('items_cost_missing', costMissingItems)
  addQuality('items_zero_cost', zeroCostItems)
  addQuality('items_price_missing', priceMissingItems)
  addQuality('invoices_linked_not_in_sample', linkedInvoicesMissing)
  addQuality('promotion_snapshot_missing', promotionMissingSnapshotOrders, 'info')
  if (paidWithoutInvoice > 0) addQuality('paid_orders_without_invoice_reference', paidWithoutInvoice, 'warn')
  if (invalidOrderAmounts > 0) addQuality('order_amount_invalid', invalidOrderAmounts)
  if (invalidInvoiceAmounts > 0) addQuality('invoice_amount_invalid', invalidInvoiceAmounts)
  if (missingItemOrders > 0) addQuality('items_coverage_limited', missingItemOrders, 'info')

  const topItems = [...itemStats.values()]
    .map(item => ({
      name: item.name,
      spec: item.spec,
      currency: item.currency,
      quantity: item.quantity,
      priceMinor: item.priceMinor,
      costMinor: item.costMinor,
      profitMinor: item.profitMinor,
      orders: item.orders.size,
      costMissing: item.costMissing,
      zeroCost: item.zeroCost,
      negativeProfit: item.negativeProfit,
      unitPrices: [...item.unitPrices].sort((a, b) => a - b).slice(0, 12)
    }))
    .sort((a, b) => b.quantity - a.quantity || b.priceMinor - a.priceMinor || a.name.localeCompare(b.name))
    .slice(0, MAX_TOP_ITEMS)

  const storeSummaries = [...storeMap.values()]
    .map(store => ({
      ...store,
      currencies: [...store.currencies.entries()].map(([currency, totalMinor]) => ({ currency, totalMinor })).sort((a, b) => a.currency.localeCompare(b.currency))
    }))
    .sort((a, b) => b.orderCount - a.orderCount || String(a.storeName || a.storeUuid || '').localeCompare(String(b.storeName || b.storeUuid || '')))

  const customerDistribution = { one: 0, two: 0, threePlus: 0 }
  for (const count of customerCounts.values()) {
    if (count >= 3) customerDistribution.threePlus += 1
    else if (count === 2) customerDistribution.two += 1
    else customerDistribution.one += 1
  }

  return {
    generatedAt: new Date().toISOString(),
    loadedAt,
    timezone: range?.timezone || dataset?.timezone || null,
    range: range ? { start: range.start, end: range.end, days: range.days, timezone: range.timezone } : null,
    coverage: {
      sources: {
        stores: compactSource(sources.stores),
        orders: compactSource(sources.orders),
        invoices: compactSource(sources.invoices),
        items: compactSource(sources.items)
      },
      orders: {
        loaded: orders.length,
        truncated: Boolean(sources.orders?.truncated),
        error: sources.orders?.status === 'error' ? sources.orders?.errorCode || 'error' : null
      },
      invoices: {
        loaded: invoices.length,
        truncated: Boolean(sources.invoices?.truncated),
        error: sources.invoices?.status === 'error' ? sources.invoices?.errorCode || 'error' : null
      },
      items: {
        loadedOrders: loadedItemOrders,
        requestedOrders: sources.items?.requestedOrders ?? 0,
        failedOrders: sources.items?.failedOrders ?? 0,
        truncated: Boolean(sources.items?.truncated)
      },
      stores: {
        loaded: stores.length,
        error: sources.stores?.status === 'error' ? sources.stores?.errorCode || 'error' : null
      }
    },
    metrics: metricMap,
    metricList,
    metricDisplay: Object.fromEntries(metricList.filter(row => row.display).map(row => [row.key, row.display])),
    moneyUnitNote: MONEY_UNIT_NOTE,
    currencies,
    orderStatusCounts: Object.fromEntries(orderStatusCounts),
    invoiceStatusCounts: Object.fromEntries(invoiceStatusCounts),
    paymentMethodCounts: Object.fromEntries(paymentMethodCounts),
    topItems,
    pricingGroups,
    storeSummaries,
    daily: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    promotion: {
      appliedOrders: promotionAppliedOrders,
      recordedEmptyOrders: promotionRecordedEmptyOrders,
      missingSnapshotOrders: promotionMissingSnapshotOrders
    },
    customerRepeat: {
      uniqueCustomers: customerCounts.size,
      repeatCustomers: repeatCustomers.length,
      repeatOrders: repeatCustomers.reduce((sum, count) => sum + count, 0),
      distribution: customerDistribution
    },
    anomalies: sortedAnomalies,
    anomalyCounts: Object.fromEntries(anomalyCounts),
    severityCounts,
    anomaliesTruncated: Math.max(0, totalAnomalies - anomalies.length),
    dataQuality
  }
}

function compactSource(source) {
  if (!source || typeof source !== 'object') return { status: 'missing', truncated: false }
  return {
    status: source.status || 'ok',
    errorCode: source.errorCode || null,
    pagesFetched: source.pagesFetched ?? 0,
    total: source.total ?? null,
    fetched: source.totalFetched ?? source.itemsInScope ?? source.requestedOrders ?? null,
    truncated: Boolean(source.truncated)
  }
}
