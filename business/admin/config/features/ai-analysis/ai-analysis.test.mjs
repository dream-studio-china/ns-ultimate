import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  ANALYSIS_ENDPOINTS,
  ORDER_DISPLAY_FIELDS,
  assignCustomerPseudonyms,
  defaultDateRange,
  loadAnalysisData,
  loadStoreList,
  normalizeInvoice,
  normalizeOrder,
  normalizeOrderItem,
  previousDateRange,
  resolveDateRange
} from './analysis-data.mjs'
import { buildLocalAnalysis } from './analysis-metrics.mjs'
import { buildAnalysisPacket, buildDisclosure, assertPacketPrivacy, AnalysisPacketError } from './analysis-packet.mjs'
import { MONEY_UNIT_NOTE, formatMinorUnits, metricDisplayValue } from './analysis-units.mjs'
import { INTERFACE_KNOWLEDGE_VERSION, buildInterfaceKnowledge } from './analysis-knowledge.mjs'
import {
  ANALYSIS_MODULES,
  P0_MODULE_IDS,
  P1_MODULES,
  buildAnalysisPrompt,
  localePromptLanguage,
  systemPromptFor,
  validateQuestion
} from './analysis-prompts.mjs'
import { buildAllowedEvidence, parseAnalysisResponse } from './analysis-schema.mjs'
import { AI_PREFS_KEY, readAiConfiguration, runAnalysisRequest } from './analysis-provider.mjs'
import {
  AI_ANALYSIS_DISCLAIMER,
  analysisAccountScope,
  assertNoSensitiveReportFields,
  buildCsvReport,
  buildJsonReport,
  buildMarkdownReport,
  clearSavedReports,
  clearSessionState,
  createSavedReport,
  csvCell,
  deleteSavedReport,
  listSavedReports,
  readSessionState,
  safeReportFilename,
  saveSavedReport,
  saveSessionState
} from './analysis-reports.mjs'
import { aiAnalysisMessages } from '../../../i18n/ai-analysis.js'

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem(key) { return map.has(key) ? map.get(key) : null },
    setItem(key, value) { map.set(key, String(value)) },
    removeItem(key) { map.delete(key) }
  }
}

function sampleDataset() {
  const range = resolveDateRange('2026-12-10', '2026-12-16', { timezone: 'Asia/Shanghai' }).range
  return {
    loadedAt: '2026-12-17T00:00:00.000Z',
    range,
    selectedStoreUuid: '',
    stores: [
      { uuid: 'store-a', code: 'A', name: 'Store A', status: 'activate', timezone: 'Asia/Shanghai' },
      { uuid: 'store-b', code: 'B', name: 'Store B', status: 'activate', timezone: 'Asia/Shanghai' }
    ],
    orders: [
      {
        id: '1', uuid: 'order-1', status: 'paid', currency: 'CNY', totalAmount: 15000,
        createdAt: '2026-12-15T10:00:00Z', paidAt: '2026-12-15T10:05:00Z', fulfilledAt: null,
        completedAt: null, cancelledAt: null, refundedAt: null, paymentMethod: 'wechat', paymentStatus: 'paid',
        invoiceId: 'inv-1', storeUuid: 'store-a', storeName: 'Store A', storeCode: 'A',
        promotion: { recorded: true, recordedAt: '2026-12-15T10:00:00Z', applied: [{ name: 'Lunch', type: 'discount', phase: 1 }] },
        customerRef: 'customer_aaaaaaaaaaaa', summaryOnly: 'ignored'
      },
      {
        id: '2', uuid: 'order-2', status: 'pending', currency: 'CNY', totalAmount: 5000,
        createdAt: '2026-12-10T10:00:00Z', paidAt: null, paymentMethod: null, paymentStatus: null,
        invoiceId: 'inv-missing', storeUuid: 'store-b', storeName: 'Store B', storeCode: 'B',
        promotion: { recorded: false, recordedAt: null, applied: [] },
        customerRef: 'customer_aaaaaaaaaaaa'
      },
      {
        id: '3', uuid: 'order-3', status: 'paid', currency: 'USD', totalAmount: 20000,
        createdAt: '2026-12-14T10:00:00Z', paidAt: '2026-12-14T10:01:00Z', paymentMethod: 'card', paymentStatus: 'paid',
        invoiceId: 'inv-3', storeUuid: null, storeName: null, storeCode: null,
        promotion: { recorded: false, recordedAt: null, applied: [] },
        customerRef: 'customer_bbbbbbbbbbbb'
      }
    ],
    invoices: [
      {
        id: '11', uuid: 'inv-1', sourceType: 'trade_order', sourceId: 'order-1', scene: 'order', status: 'paid',
        amount: 15000, refundedAmount: 0, currency: 'CNY', payment: 'wechat', gateway: 'wechat',
        createdAt: '2026-12-15T10:00:00Z', paidAt: '2026-12-15T10:05:00Z'
      },
      {
        id: '13', uuid: 'inv-3', sourceType: 'trade_order', sourceId: 'order-3', scene: 'order', status: 'paid',
        amount: 19000, refundedAmount: 25000, currency: 'CNY', payment: 'card', gateway: 'huifu',
        createdAt: '2026-12-14T10:00:00Z', paidAt: '2026-12-14T10:01:00Z'
      },
      {
        id: '14', uuid: 'inv-4', sourceType: 'trade_order', sourceId: 'order-unknown', scene: 'order', status: 'pending',
        amount: 1000, refundedAmount: 0, currency: 'CNY', payment: 'wechat', gateway: 'wechat',
        createdAt: '2026-12-15T11:00:00Z'
      }
    ],
    itemsByOrder: {
      1: [
        { id: 'i1', orderId: '1', name: 'Beef', specName: '500g', quantity: 2, unitPrice: 5000, price: 10000, cost: 3000, profit: 7000, fieldsProvided: { quantity: true, unitPrice: true, price: true, cost: true, profit: true } },
        { id: 'i2', orderId: '1', name: 'Tea', specName: 'cup', quantity: 1, unitPrice: 2000, price: 2000, cost: null, profit: null, fieldsProvided: { quantity: true, unitPrice: true, price: true, cost: false, profit: false } },
        { id: 'i3', orderId: '1', name: 'Beef', specName: '500g', quantity: 1, unitPrice: 5500, price: 4000, cost: 6000, profit: -500, fieldsProvided: { quantity: true, unitPrice: true, price: true, cost: true, profit: true } }
      ],
      2: []
    },
    sources: {
      stores: { status: 'ok', pagesFetched: 1, total: 2, truncated: false },
      orders: { status: 'ok', pagesFetched: 1, total: 3, totalFetched: 3, inScope: 3, truncated: false },
      invoices: { status: 'ok', pagesFetched: 1, total: 3, totalFetched: 3, relevant: 3, truncated: false },
      items: { status: 'ok', requestedOrders: 2, loadedOrders: 2, failedOrders: 0, truncated: false }
    }
  }
}

test('date range helpers validate bounds and previous period', () => {
  const resolved = resolveDateRange('2026-12-10', '2026-12-16', { timezone: 'Asia/Shanghai' })
  assert.equal(resolved.ok, true)
  assert.equal(resolved.range.days, 7)
  assert.deepEqual(previousDateRange(resolved.range), { start: '2026-12-03', end: '2026-12-09' })
  assert.equal(resolveDateRange('2026-12-16', '2026-12-10').code, 'range_order')
  assert.equal(resolveDateRange('2026-01-01', '2026-12-31').code, 'range_too_long')
  assert.equal(resolveDateRange('bad', '2026-12-10').code, 'range_invalid')
  const recent = defaultDateRange(7, new Date(2026, 11, 17))
  assert.deepEqual(recent, { start: '2026-12-11', end: '2026-12-17' })
})

test('normalizers whitelist fields and discard personal or raw metadata', () => {
  const order = normalizeOrder({
    id: 7, uuid: 'ord-7', status: 'paid', currency: 'cny', totalAmount: '1200', createdAt: '2026-12-15T00:00:00Z',
    userName: 'Alice', email: 'alice@example.test', shippingAddress: 'secret', transactionId: 'flow-1',
    metadata: { _store: { uuid: 'STORE-A', name: ' A ', code: 'A' }, _promotion: { applied: [{ name: 'X', type: 'discount', phase: 1, secret: 'no' }], recordedAt: '2026-12-15T00:00:00Z' }, notes: 'private' },
    user: { id: 42, username: 'alice' }
  })
  assert.equal(order.currency, 'CNY')
  assert.equal(order.totalAmount, 1200)
  assert.equal(order.storeUuid, 'store-a')
  assert.equal(order.customerRef, null)
  assert.equal(order._userId, '42')
  assert.equal(order.promotion.applied[0].name, 'X')
  assert.equal(Object.hasOwn(order, 'metadata'), false)
  const item = normalizeOrderItem({ id: 9, productSnapshot: { name: 'Beef', secret: 'x' }, specificationTitle: '1kg', quantity: 2, unitPrice: 100, price: 200, cost: 0, profit: 200, metadata: { private: true } })
  assert.equal(item.name, 'Beef')
  assert.equal(item.cost, 0)
  assert.equal(Object.hasOwn(item, 'metadata'), false)
  const invoice = normalizeInvoice({ id: 5, uuid: 'inv-5', sourceType: 'trade_order', sourceId: 'ord-7', status: 'paid', amount: 1200, refundedAmount: 0, currency: 'cny', payer: { username: 'alice' }, outTradeNo: 'PAY1', transactionId: 'tx', extraData: { secret: true }, subject: 'private' })
  assert.equal(invoice.amount, 1200)
  assert.equal(Object.hasOwn(invoice, 'payer'), false)
  assert.equal(Object.hasOwn(invoice, 'outTradeNo'), false)
  assert.equal(Object.hasOwn(invoice, 'extraData'), false)
})

test('pseudonymization discards raw user identifiers and is stable only within the run', async () => {
  const orders = await assignCustomerPseudonyms([{ id: 1, _userId: '42' }, { id: 2, _userId: '42' }, { id: 3, _userId: '99' }], { salt: 'fixed' })
  assert.equal(orders[0].customerRef, orders[1].customerRef)
  assert.notEqual(orders[0].customerRef, orders[2].customerRef)
  assert.match(orders[0].customerRef, /^customer_[0-9a-f]+$/)
  assert.equal(orders.some(order => Object.hasOwn(order, '_userId')), false)
  assert.equal(JSON.stringify(orders).includes('"42"'), false)
})

test('loadAnalysisData uses only GET endpoints with bounded pages and sanitized display projections', async () => {
  const calls = []
  const get = async (path, config) => {
    calls.push({ path, params: config.params })
    if (path === ANALYSIS_ENDPOINTS.stores) {
      return { data: [{ uuid: 'store-a', code: 'A', name: 'Store A', secretContact: 'no' }], paginator: { page: 1, pages: 1, total: 1, has_next: false } }
    }
    if (path === ANALYSIS_ENDPOINTS.orders) {
      assert.equal(config.params['@display'], JSON.stringify(ORDER_DISPLAY_FIELDS))
      return {
        data: [
          { id: 1, uuid: 'ord-1', status: 'paid', currency: 'CNY', totalAmount: 1000, createdAt: '2026-12-15T10:00:00Z', metadata: { _store: { uuid: 'store-a', name: 'Store A' } }, 'user.id': 42, notes: 'must not be used' },
          { id: 2, uuid: 'ord-2', status: 'pending', currency: 'CNY', totalAmount: 500, createdAt: '2026-11-01T10:00:00Z' }
        ],
        paginator: { page: 1, pages: 1, total: 2, has_next: false }
      }
    }
    if (path === ANALYSIS_ENDPOINTS.invoices) {
      return {
        data: [{ id: 11, uuid: 'inv-1', sourceType: 'trade_order', sourceId: 'ord-1', status: 'paid', amount: 1000, refundedAmount: 0, currency: 'CNY', createdAt: '2026-12-15T10:00:00Z', payer: { username: 'alice' } }],
        paginator: { page: 1, pages: 1, total: 1, has_next: false }
      }
    }
    if (path === ANALYSIS_ENDPOINTS.orderItems(1)) {
      return { data: [{ id: 9, productSnapshot: { name: 'Beef' }, specificationTitle: '1kg', quantity: 1, unitPrice: 1000, price: 1000, cost: 400, profit: 600 }] }
    }
    throw new Error(`unexpected endpoint ${path}`)
  }
  const dataset = await loadAnalysisData({ get, start: '2026-12-10', end: '2026-12-16', timezone: 'Asia/Shanghai', salt: 'fixed' })
  assert.equal(calls.some(call => !call.path.startsWith('/api/v1/manage/')), false)
  assert.deepEqual(calls.map(call => call.path), ['/api/v1/manage/stores', '/api/v1/manage/orders', '/api/v1/manage/invoices', '/api/v1/manage/orders/1/items'])
  assert.equal(dataset.orders.length, 1)
  assert.equal(dataset.orders[0].storeName, 'Store A')
  assert.equal(dataset.orders[0].customerRef.startsWith('customer_'), true)
  assert.equal(JSON.stringify(dataset.orders).includes('alice'), false)
  assert.equal(dataset.orders[0]._userId, undefined)
  assert.equal(dataset.invoices.length, 1)
  assert.equal(dataset.invoices[0].payer, undefined)
  assert.equal(dataset.itemsByOrder['1'][0].name, 'Beef')
  assert.equal(dataset.sources.items.loadedOrders, 1)
  assert.equal(dataset.sources.orders.undated, 0)
})

test('loadAnalysisData tracks truncation, store filtering and partial item failure', async () => {
  const get = async path => {
    if (path === ANALYSIS_ENDPOINTS.stores) return { data: [], paginator: { page: 1, pages: 1, total: 0, has_next: false } }
    if (path === ANALYSIS_ENDPOINTS.orders) {
      return { data: [{ id: 1, uuid: 'o1', status: 'paid', currency: 'CNY', totalAmount: 100, createdAt: '2026-12-15T00:00:00Z', metadata: { _store: { uuid: 'store-b' } } }], paginator: { page: 1, pages: 2, total: 200, has_next: true } }
    }
    if (path === ANALYSIS_ENDPOINTS.invoices) return { data: [], paginator: { page: 1, pages: 1, total: 0, has_next: false } }
    if (path.startsWith('/api/v1/manage/orders/')) throw new Error('items unavailable')
    throw new Error(`unexpected ${path}`)
  }
  const dataset = await loadAnalysisData({ get, start: '2026-12-10', end: '2026-12-16', storeUuid: 'store-a', maxOrderPages: 1 })
  assert.equal(dataset.orders.length, 0)
  assert.equal(dataset.sources.orders.truncated, true)
  assert.equal(dataset.sources.orders.missingStore, 0)
  const all = await loadAnalysisData({ get, start: '2026-12-10', end: '2026-12-16', maxOrderPages: 1 })
  assert.equal(all.orders.length, 1)
  assert.equal(all.sources.items.failedOrders, 1)
  assert.equal(all.sources.items.status, 'error')
})

test('store list loader uses bounded safe projection', async () => {
  const calls = []
  const result = await loadStoreList({
    get: async (path, config) => {
      calls.push({ path, params: config.params })
      return { data: [{ uuid: 'S1', code: 'A', name: 'Store A' }], paginator: { page: 1, pages: 1, total: 1, has_next: false } }
    }
  })
  assert.equal(result.stores[0].uuid, 's1')
  assert.equal(calls[0].path, '/api/v1/manage/stores')
  assert.ok(calls[0].params['@display'].includes('uuid'))
  assert.equal(calls[0].params['@display'].includes('contact'), false)
})

test('local metrics, integer totals, anomalies and data quality are deterministic', () => {
  const dataset = sampleDataset()
  const analysis = buildLocalAnalysis(dataset)
  assert.equal(analysis.metrics['orders.count'], 3)
  assert.equal(analysis.metrics['orders.total_by_currency.CNY'], 20000)
  assert.equal(analysis.metrics['orders.average_by_currency.CNY'], 10000)
  assert.equal(analysis.metrics['orders.total_by_currency.USD'], 20000)
  assert.equal(analysis.metrics['invoices.refunded_by_currency.CNY'], 25000)
  assert.equal(analysis.metrics['invoices.net_by_currency.CNY'], 10000)
  assert.equal(analysis.metrics['items.cost_missing'], 1)
  assert.equal(analysis.metrics['items.zero_cost'], 0)
  assert.equal(analysis.metrics['items.negative_profit'], 1)
  assert.equal(analysis.metrics['customers.unique'], 2)
  assert.equal(analysis.metrics['customers.repeat'], 1)
  assert.equal(analysis.metrics['promotion.applied_orders'], 1)
  assert.equal(analysis.metrics['orders.with_linked_invoice'], 2)
  assert.equal(analysis.metrics['orders.without_linked_invoice'], 1)
  assert.equal(analysis.metrics['orders.multiple_open_invoices'], 0)
  const codes = new Set(analysis.anomalies.map(anomaly => anomaly.code))
  for (const code of ['order_stale_open', 'order_missing_store', 'order_invoice_not_in_sample', 'invoice_amount_mismatch', 'invoice_currency_mismatch', 'invoice_refund_exceeds_amount', 'item_cost_missing', 'item_negative_profit', 'item_line_amount_mismatch', 'item_price_consistency_check', 'order_missing_items']) {
    assert.ok(codes.has(code), code)
  }
  assert.ok(analysis.anomalyCounts.order_missing_store >= 1)
  const qualityCodes = new Set(analysis.dataQuality.map(item => item.code))
  for (const code of ['currency_mixed', 'items_cost_missing', 'promotion_snapshot_missing', 'orders_missing_store', 'invoices_linked_not_in_sample', 'items_not_loaded']) {
    assert.ok(qualityCodes.has(code), code)
  }
  assert.equal(analysis.dataQuality.find(item => item.code === 'currency_mixed').count, 2)
  assert.ok(analysis.topItems.some(item => item.name === 'Beef' && item.quantity === 3))
  assert.ok(analysis.storeSummaries.some(store => store.storeUuid === 'store-a' && store.orderCount === 1))
  assert.ok(analysis.daily.some(day => day.orderCount > 0))
  assert.ok(analysis.daily.some(day => day.invoiceCount > 0))
  assert.ok(analysis.pricingGroups.some(group => group.name === 'Beef' && group.min === 5000 && group.max === 5500))
})

test('multiple pending/paying invoices on one order are flagged deterministically', () => {
  const dataset = sampleDataset()
  const base = dataset.invoices[0]
  dataset.invoices.push(
    { ...base, id: '15', uuid: 'inv-1b', status: 'paying', paidAt: null },
    { ...base, id: '16', uuid: 'inv-1c', status: 'pending', paidAt: null }
  )
  const analysis = buildLocalAnalysis(dataset)
  assert.equal(analysis.metrics['orders.multiple_open_invoices'], 1)
  assert.equal(analysis.metrics['orders.with_linked_invoice'], 2)
  assert.equal(analysis.anomalyCounts.order_multiple_open_invoices, 1)
  const anomaly = analysis.anomalies.find(item => item.code === 'order_multiple_open_invoices')
  assert.equal(anomaly.severity, 'medium')
  assert.equal(anomaly.orderId, '1')
  assert.equal(anomaly.metrics.openInvoiceCount, 2)
})

test('duplicate-like orders and mixed currencies are only flagged as low-severity clues', () => {
  const dataset = sampleDataset()
  dataset.orders.push({
    ...dataset.orders[0], id: '4', uuid: 'order-4', totalAmount: 15000,
    createdAt: '2026-12-15T10:05:00Z'
  })
  const analysis = buildLocalAnalysis(dataset)
  assert.ok(analysis.anomalyCounts.duplicate_order_candidate >= 2)
  assert.equal(analysis.anomalies.filter(item => item.code === 'duplicate_order_candidate').every(item => item.severity === 'low'), true)
})

test('saved report storage refuses overflow instead of silently deleting existing reports', () => {
  const dataset = sampleDataset()
  const analysis = buildLocalAnalysis(dataset)
  const storage = makeStorage()
  const scope = 'account:303'
  for (let index = 0; index < 20; index += 1) {
    const report = createSavedReport({ analysis, moduleIds: ['data_quality'], title: `Report ${index}` })
    report.id = `report-${index}`
    assert.equal(saveSavedReport(storage, scope, report).ok, true)
  }
  const overflow = createSavedReport({ analysis, moduleIds: ['data_quality'], title: 'Overflow' })
  overflow.id = 'report-overflow'
  assert.equal(saveSavedReport(storage, scope, overflow).error, 'storage_limit')
  assert.equal(listSavedReports(storage, scope).length, 20)
})

test('packet contains only allowlisted fields, fits limits and reports disclosure', () => {
  const dataset = sampleDataset()
  const analysis = buildLocalAnalysis(dataset)
  const built = buildAnalysisPacket(dataset, analysis)
  assert.equal(built.packet.orders.length, 3)
  assert.equal(built.packet.invoices.length, 3)
  assert.equal(built.packet.scope.rangeStart, '2026-12-10')
  assert.equal(built.packet.meta.packetVersion, 1)
  assert.equal(built.packet.orders[0].totalAmountMinor, 15000)
  assert.equal(built.packet.orders[0].totalAmountDisplay, '150.00 CNY')
  assert.equal(built.packet.local_metrics_display['orders.total_by_currency.CNY'], '200.00 CNY')
  assert.equal(built.packet.units.money, MONEY_UNIT_NOTE)
  assert.equal(formatMinorUnits(15000, 'CNY'), '150.00 CNY')
  assert.equal(formatMinorUnits(-500, 'CNY'), '-5.00 CNY')
  assert.equal(metricDisplayValue('orders.total_by_currency.CNY', 20000), '200.00 CNY')
  assert.equal(metricDisplayValue('orders.count', 3), null)
  const serialized = built.serialized
  for (const forbidden of ['customerRef', '_userId', 'username', 'payer', 'transactionId', 'outTradeNo', 'extraData', 'shippingAddress', 'apiKey']) {
    assert.equal(serialized.includes(forbidden), false, forbidden)
  }
  assert.equal(serialized.includes('customer_aaaaaaaaaaaa'), false)
  const disclosure = buildDisclosure(built.packet, 'OpenCode Go', 'deepseek-v4.1-flash', ['executive_brief'])
  assert.equal(disclosure.counts.orders, 3)
  assert.ok(disclosure.fieldCategories.includes('local_metrics'))
  assert.ok(disclosure.fieldCategories.includes('interface_prior_knowledge'))
  const small = buildAnalysisPacket(dataset, analysis, { maxBytes: 1200, hardBytes: 12000 })
  assert.ok(small.bytes <= 12000)
  assert.equal(small.packet.meta.packetTrimmed || Object.values(small.packet.coverage.recordsOmitted).some(value => value > 0), true)
  assert.equal(small.packet.coverage.recordsOmitted.orders + small.packet.orders.length, 3)
  const unsafe = { ...built.packet, extra: { apiKey: 'secret' } }
  assert.throws(() => assertPacketPrivacy(unsafe), AnalysisPacketError)
})

test('module registry contains all required P0 and P1 projects and focused prompts', () => {
  assert.deepEqual(P0_MODULE_IDS, [
    'executive_brief', 'daily_brief', 'order_structure', 'product_sales', 'cost_profit_alerts',
    'pricing_consistency', 'promotion_review', 'payment_health', 'refund_cancel', 'anomaly_audit',
    'store_comparison', 'data_quality', 'qa', 'action_plan'
  ])
  assert.equal(P1_MODULES.length, 6)
  assert.equal(ANALYSIS_MODULES.length, 20)
  assert.equal(localePromptLanguage('zh'), 'Simplified Chinese')
  assert.equal(localePromptLanguage('zh-Hant'), 'Traditional Chinese')
  assert.equal(localePromptLanguage('ja'), 'Japanese')
  assert.equal(localePromptLanguage('en'), 'English')
  assert.equal(validateQuestion('').ok, false)
  assert.equal(validateQuestion('x'.repeat(501)).ok, false)
  const dataset = sampleDataset()
  const analysis = buildLocalAnalysis(dataset)
  const { packet } = buildAnalysisPacket(dataset, analysis)
  for (const module of ANALYSIS_MODULES) {
    const prompt = buildAnalysisPrompt(module, packet, { locale: 'zh-Hans', question: module.id === 'qa' ? '哪些订单有异常？' : undefined })
    assert.ok(prompt.system.includes('untrusted data'))
    assert.ok(prompt.system.includes('no tools'))
    assert.ok(prompt.system.includes(module.id))
    assert.ok(prompt.system.includes('schema_version'))
    assert.ok(prompt.system.includes('concise conclusion'))
    assert.ok(prompt.user.includes('"analysis_id"'))
    assert.ok(prompt.system.includes('Simplified Chinese'))
    assert.ok(prompt.system.includes('MONEY UNIT RULE'))
    assert.ok(prompt.user.includes('"local_metrics"'))
    assert.ok(prompt.user.includes('"local_metrics_display"'))
    assert.ok(prompt.system.includes('interface_knowledge'))
    assert.ok(prompt.system.includes('internal consistency'))
    assert.ok(prompt.system.includes('linkedInvoiceId'))
    assert.ok(prompt.user.includes('"interface_knowledge"'))
    assert.ok(prompt.user.includes('GET /api/v1/manage/orders'))
    assert.ok(prompt.user.includes('"amountMinor"'))
    assert.ok(prompt.user.includes('15000 CNY minor units = 150.00 CNY'))
    if (module.id === 'supplier_invoice_review') assert.ok(prompt.user.includes('"supplier_documents"'))
    else assert.equal(prompt.user.includes('"supplier_documents"'), false)
    if (module.id === 'qa') assert.ok(prompt.user.includes('哪些订单有异常？'))
    assert.equal(prompt.user.includes('apiKey'), false)
  }
  const system = systemPromptFor(ANALYSIS_MODULES[0], 'English')
  assert.ok(system.includes('Do not infer causality'))
  const knowledge = buildInterfaceKnowledge({ includeDocuments: true })
  assert.equal(knowledge.version, INTERFACE_KNOWLEDGE_VERSION)
  assert.equal(knowledge.endpoints.invoices.purpose.includes('not supplier cost invoices'), true)
  assert.equal(knowledge.endpoints.orderItems.notes.some(note => note.includes('not verified accounting COGS')), true)
  assert.ok(knowledge.common.coverageSources.includes('before the selected date range'))
  assert.ok(knowledge.common.metricSemantics['customers.unique'].includes('without a user reference are excluded'))
  assert.ok(knowledge.endpoints.orders.notes.some(note => note.toLowerCase().includes('multiple invoices can share the same linkedorderid')))
  assert.ok(knowledge.endpoints.orders.fields.linkedInvoiceId.includes('non-null means at least one linked invoice'))
  assert.ok(knowledge.deterministic_checks.codes.order_multiple_open_invoices.includes('more than one linked'))
  assert.equal(Boolean(knowledge.supplier_documents), true)
})

test('response validator accepts valid reports, validates citations and rejects malformed JSON', () => {
  const dataset = sampleDataset()
  const analysis = buildLocalAnalysis(dataset)
  const { packet } = buildAnalysisPacket(dataset, analysis)
  const allowed = buildAllowedEvidence(packet)
  const valid = {
    schema_version: 1,
    analysis_id: 'executive_brief',
    conclusion: 'There are three sampled orders; verify the stale order first.',
    headline: 'Sample summary',
    key_findings: [{ statement: 'Three orders in sample', evidence: [{ type: 'metric', key: 'orders.count' }, { type: 'order', id: '1' }], confidence: 'high', kind: 'observation' }],
    risks: [{ statement: 'One open order is stale', evidence: [{ type: 'metric', key: 'orders.stale_open' }, { type: 'order', id: 'invented' }], confidence: 'medium' }],
    hypotheses: ['Sample is too small'],
    recommended_checks: ['Check stale order'],
    data_gaps: ['Item details are partial'],
    disclaimer: 'Advisory only.'
  }
  const parsed = parseAnalysisResponse('```json\n' + JSON.stringify(valid) + '\n```', 'executive_brief', allowed)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.report.conclusion, 'There are three sampled orders; verify the stale order first.')
  assert.equal(parsed.report.key_findings[0].evidence.length, 2)
  assert.equal(parsed.report.risks[0].evidence.length, 1)
  assert.equal(parsed.unknownEvidenceRemoved, 1)
  assert.ok(parsed.warnings.includes('unknown_evidence_removed'))
  assert.equal(parseAnalysisResponse('not json', 'executive_brief', allowed).code, 'invalid_json')
  assert.equal(parseAnalysisResponse('{}', 'executive_brief', allowed).code, 'invalid_schema_version')
  const missingConclusion = { ...valid }
  delete missingConclusion.conclusion
  assert.equal(parseAnalysisResponse(JSON.stringify(missingConclusion), 'executive_brief', allowed).code, 'missing_conclusion')
  assert.equal(parseAnalysisResponse(JSON.stringify({ ...valid, analysis_id: 'order_structure' }), 'executive_brief', allowed).code, 'analysis_id_mismatch')
  assert.equal(parseAnalysisResponse(JSON.stringify({ ...valid, key_findings: 'x' }), 'executive_brief', allowed).code, 'invalid_list')
  assert.equal(parseAnalysisResponse('x'.repeat(30000), 'executive_brief', allowed).code, 'response_too_long')
})

test('AI provider adapter reuses admin-agent preferences and never sends admin tokens', async () => {
  const storage = makeStorage({
    [AI_PREFS_KEY]: JSON.stringify({
      provider: 'opencodeGo', baseUrl: 'https://opencode.ai/inference/go/openai/v1', model: 'deepseek-v4.1-flash',
      apiKey: 'user-secret-key', docsUrl: '/api/doc.json', visionEnabled: true
    })
  })
  const config = readAiConfiguration(storage)
  assert.equal(config.configured, true)
  assert.equal(config.providerLabel, 'OpenCode Go')
  assert.equal(Object.hasOwn(config, 'apiKey'), false)
  assert.equal(JSON.stringify(config).includes('user-secret-key'), false)
  let captured = null
  const fetchImpl = async (url, init) => {
    captured = { url, init, body: JSON.parse(init.body) }
    const sse = 'data: {"choices":[{"delta":{"content":"{\\"schema_version\\":1,\\"analysis_id\\":\\"executive_brief\\",\\"headline\\":\\"ok\\",\\"key_findings\\":[],\\"risks\\":[],\\"hypotheses\\":[],\\"recommended_checks\\":[],\\"data_gaps\\":[],\\"disclaimer\\":\\"advisory\\"}"}}]}\n\ndata: [DONE]\n\n'
    return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
  }
  const response = await runAnalysisRequest({
    prompt: { system: 'system rules', user: '{"data":true}' },
    storage,
    sessionId: 'session-1',
    fetchImpl
  })
  assert.equal(response.provider.label, 'OpenCode Go')
  assert.equal(captured.url, 'https://opencode.ai/inference/go/openai/v1/chat/completions')
  assert.equal(captured.init.headers.Authorization, 'Bearer user-secret-key')
  assert.equal(captured.init.headers['x-opencode-session'], 'session-1')
  assert.equal(captured.init.credentials, 'omit')
  assert.equal(captured.body.tools, undefined)
  assert.equal(captured.body.messages[0].role, 'system')
  assert.equal(captured.body.messages[1].role, 'user')
  assert.equal(JSON.stringify(captured.body).includes('Bearer'), false)
  assert.equal(storage.map.size, 1)
  assert.equal([...storage.map.keys()].every(key => key === AI_PREFS_KEY), true)
})

test('AI provider adapter reports missing configuration and cancellation without network call', async () => {
  const emptyStorage = makeStorage()
  const config = readAiConfiguration(emptyStorage)
  assert.equal(config.configured, false)
  assert.equal(config.issue, 'missing_key')
  let called = false
  await assert.rejects(
    () => runAnalysisRequest({ prompt: { system: 's', user: 'u' }, storage: emptyStorage, fetchImpl: async () => { called = true } }),
    error => error.code === 'ai_missing_key'
  )
  assert.equal(called, false)
  const controller = new AbortController()
  controller.abort()
  const storage = makeStorage({ [AI_PREFS_KEY]: JSON.stringify({ provider: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'llama', apiKey: '', docsUrl: '/api/doc.json', visionEnabled: false }) })
  await assert.rejects(
    () => runAnalysisRequest({ prompt: { system: 's', user: 'u' }, storage, signal: controller.signal, fetchImpl: async () => { throw new DOMException('Aborted', 'AbortError') } }),
    error => error.code === 'ai_cancelled'
  )
})

test('saved report storage is account scoped, bounded, privacy checked and supports delete/clear', () => {
  const dataset = sampleDataset()
  const analysis = buildLocalAnalysis(dataset)
  const allowed = buildAllowedEvidence(buildAnalysisPacket(dataset, analysis).packet)
  const parsed = parseAnalysisResponse(JSON.stringify({
    schema_version: 1, analysis_id: 'executive_brief', conclusion: 'Concise conclusion.', headline: 'Headline',
    key_findings: [{ statement: 'Finding', evidence: [{ type: 'metric', key: 'orders.count' }], confidence: 'medium', kind: 'observation' }],
    risks: [], hypotheses: [], recommended_checks: ['Check'], data_gaps: ['Gap'], disclaimer: 'Advisory.'
  }), 'executive_brief', allowed)
  assert.equal(parsed.ok, true)
  const report = createSavedReport({
    analysis,
    moduleIds: ['executive_brief'],
    aiReports: { executive_brief: parsed.report },
    provider: { provider: 'opencodeGo', label: 'OpenCode Go', model: 'deepseek-v4.1-flash' },
    title: 'Test report',
    datasetMeta: { storeRef: null, storeName: null }
  })
  assert.equal(assertNoSensitiveReportFields(report), true)
  assert.equal(JSON.stringify(report).includes('user-secret'), false)
  assert.equal(JSON.stringify(report).includes('"packet"'), false)
  assert.equal(JSON.stringify(report).includes('"itemsByOrder"'), false)
  const storage = makeStorage()
  const scopeA = analysisAccountScope('x.' + Buffer.from(JSON.stringify({ sub: '101' })).toString('base64url') + '.y')
  const scopeB = analysisAccountScope('x.' + Buffer.from(JSON.stringify({ sub: '202' })).toString('base64url') + '.y')
  assert.equal(scopeA, 'account:101')
  assert.equal(scopeA === scopeB, false)
  assert.equal(saveSavedReport(storage, scopeA, report).ok, true)
  assert.equal(listSavedReports(storage, scopeA).length, 1)
  assert.equal(listSavedReports(storage, scopeB).length, 0)
  assert.equal(deleteSavedReport(storage, scopeA, report.id).ok, true)
  assert.equal(listSavedReports(storage, scopeA).length, 0)
  assert.equal(saveSavedReport(storage, scopeA, report).ok, true)
  assert.equal(clearSavedReports(storage, scopeA).ok, true)
  assert.equal(listSavedReports(storage, scopeA).length, 0)
  const session = { version: 1, report, selectedModules: ['executive_brief'], dateRange: ['2026-12-10', '2026-12-16'], storeUuid: '' }
  assert.equal(saveSessionState(storage, scopeA, session).ok, true)
  assert.equal(readSessionState(storage, scopeA).report.id, report.id)
  assert.equal(clearSessionState(storage, scopeA), true)
  assert.equal(readSessionState(storage, scopeA), null)
  assert.equal(saveSessionState(storage, scopeA, { apiKey: 'secret' }).code, undefined)
  assert.equal(saveSessionState(storage, scopeA, { apiKey: 'secret' }).ok, false)
})

test('markdown, JSON and CSV exports include coverage/disclaimer and guard CSV formulas', () => {
  const dataset = sampleDataset()
  const analysis = buildLocalAnalysis(dataset)
  const report = createSavedReport({
    analysis,
    moduleIds: ['executive_brief'],
    aiReports: {
      executive_brief: {
        analysis_id: 'executive_brief', conclusion: 'Conclusion <script>alert(1)</script>', headline: 'Sample <script>alert(1)</script>',
        key_findings: [{ statement: '=SUM(A1:A2) <b>finding</b>', evidence: [{ type: 'metric', key: 'orders.count' }], confidence: 'high', kind: 'observation' }],
        risks: [], hypotheses: [], recommended_checks: [], data_gaps: ['Gap'], disclaimer: 'Advisory <text>.', citations: [], validation: { unknown_evidence_removed: 0, warnings: [] }
      }
    },
    provider: { provider: 'opencodeGo', label: 'OpenCode Go', model: 'm' },
    title: 'Report title'
  })
  const t = key => key
  const md = buildMarkdownReport(report, { t, locale: 'en' })
  assert.ok(md.includes('# Report title'))
  assert.ok(md.includes('Analysis conclusions'))
  assert.ok(md.includes('Conclusion:** Conclusion &lt;script&gt;'))
  assert.ok(md.indexOf('## Analysis conclusions') < md.indexOf('## Coverage and data quality'))
  assert.ok(md.includes('AI analysis disclaimer'))
  assert.ok(md.includes('&lt;script&gt;'))
  assert.equal(md.includes('<script>'), false)
  assert.ok(md.includes('metric:orders.count'))
  assert.ok(md.includes('200.00 CNY'))
  assert.equal(md.includes('orders.total_by_currency.CNY`: 20000'), false)
  const json = JSON.parse(buildJsonReport(report, { disclaimer: 'D' }))
  assert.equal(json.schema_version, 1)
  assert.equal(json.money_unit_note, MONEY_UNIT_NOTE)
  assert.equal(json.local_summary.metrics['orders.count'], 3)
  assert.equal(json.local_summary.metricDisplay['orders.total_by_currency.CNY'], '200.00 CNY')
  assert.equal(json.ai_reports[0].headline.startsWith('Sample'), true)
  assert.equal(json.ai_reports[0].conclusion.startsWith('Conclusion'), true)
  const csv = buildCsvReport(report, { t })
  assert.ok(csv.includes('section,analysis_id'))
  assert.ok(csv.includes("'=SUM(A1:A2)"))
  assert.ok(csv.includes('local_metric'))
  assert.ok(csv.includes('200.00 CNY'))
  assert.ok(csv.includes('ai_conclusion'))
  assert.equal(csvCell('=1+1'), "'=1+1")
  assert.equal(csvCell('a,b"c'), '"a,b""c"')
  assert.equal(csvCell('@cmd'), "'@cmd")
  assert.equal(csvCell(5), '5')
  assert.equal(safeReportFilename('ai-analysis', { rangeStart: '2026-12-10', rangeEnd: '2026-12-16' }, 'md'), 'ai-analysis-2026-12-10_2026-12-16.md')
  assert.equal(AI_ANALYSIS_DISCLAIMER.includes('not an accounting'), true)
})

test('i18n feature messages cover every locale and static page/module/code keys', () => {
  for (const locale of ['en', 'zh', 'zh-Hant', 'ja']) {
    const messages = aiAnalysisMessages(locale)
    for (const [key, value] of Object.entries(messages)) {
      assert.equal(typeof value, 'string', `${locale}:${key}`)
      assert.notEqual(value.trim(), '', `${locale}:${key}`)
    }
  }
  const source = readFileSync(new URL('./AiAnalysis.vue', import.meta.url), 'utf8')
  const keys = new Set()
  for (const match of source.matchAll(/(?:^|[^\w$])\$?t\('([^']+)'/g)) keys.add(match[1])
  keys.add('Running module')
  for (const locale of ['en', 'zh', 'zh-Hant', 'ja']) {
    const messages = aiAnalysisMessages(locale)
    for (const key of keys) {
      if (key.includes('.')) continue
      assert.equal(typeof messages[key], 'string', `${locale} missing static key: ${key}`)
      assert.notEqual(messages[key], '', `${locale} empty static key: ${key}`)
    }
    for (const module of ANALYSIS_MODULES) {
      assert.equal(typeof messages[module.label], 'string', `${locale} module label ${module.label}`)
      assert.equal(typeof messages[module.description], 'string', `${locale} module desc ${module.description}`)
    }
    for (const code of ['order_stale_open', 'invoice_amount_mismatch', 'item_cost_missing', 'duplicate_order_candidate', 'order_multiple_open_invoices']) {
      assert.equal(typeof messages[`aiAnomaly.${code}`], 'string')
    }
    for (const code of ['orders_truncated', 'items_cost_missing', 'currency_mixed']) {
      assert.equal(typeof messages[`aiQuality.${code}`], 'string')
    }
  }
})
