import { expect, test, type Page, type Route } from '@playwright/test'

const storeId = '00000000-0000-4000-8000-000000000001'
const productId = '00000000-0000-4000-8000-000000000002'
const categoryId = '00000000-0000-4000-8000-000000000003'
const orderId = '00000000-0000-4000-8000-000000000004'
const specId = '00000000-0000-4000-8000-000000000005'
const counterId = '00000000-0000-4000-8000-000000000006'
const tradeOrderId = '00000000-0000-4000-8000-000000000007'
const diningModeId = '00000000-0000-4000-8000-000000000021'
const store = { uuid: storeId, name: 'Contract store', code: 'S1', currency: 'CNY', timezone: 'Asia/Shanghai' }
const secondStore = { uuid: '00000000-0000-4000-8000-000000000008', name: 'Second contract store', code: 'S2', role: 'manager' }

// Fixture time stays inside the current 06:00-to-06:00 store reporting day.
const reportingCreatedAt = (() => {
  const storeBusinessDate = new Date(Date.now() - 6 * 60 * 60 * 1000)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: store.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(storeBusinessDate)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}T10:00:00+08:00`
})()
const version = 'a'.repeat(64)
const operationalProduct = (item: Record<string, unknown>) => ({ version, isSoldout: false, description: null, sortOrder: 0, recommendationLevel: 0, extensionEditable: true, settings: { kitchenPrinterEnable: false, kitchenTicketDisabled: false, startSaleTime: '', endSaleTime: '' }, ...item })
const operationalOrder = (item: Record<string, unknown>) => ({ version, allowedActions: [], verificationRequired: false, rejectionReason: null, ...item })
const configuredDiningMode = {
  uuid: diningModeId,
  name: 'Hotpot',
  enabled: true,
  priority: 20,
  immediateSettlement: true,
  switchButtonLabel: '火锅',
  availability: { allDay: true, daysOfWeek: [1, 2, 3, 4, 5, 6, 7], timeWindows: [] },
  catalog: { categoryUuids: [categoryId], productUuids: [] },
  rules: [],
  checkoutRules: [],
}
function operationalList(route: Route, records: Record<string, unknown>[], hasNext = false) {
  const url = new URL(route.request().url())
  const q = (url.searchParams.get('q') ?? '').toLowerCase()
  const status = url.searchParams.get('status') ?? 'all'
  const items = records.filter((item) => (!q || [item.name, item.uuid, item.slug, item.code, item.tradeOrderUuid].some((value) => String(value ?? '').toLowerCase().includes(q))) &&
    (status === 'all' || (status === 'soldout' ? item.isSoldout : ['enabled', 'disabled'].includes(status) ? item.enabled === (status === 'enabled') : (item.status ?? item.operationalStatus) === status)))
    .map((item) => url.pathname.endsWith('/products') ? operationalProduct(item) : url.pathname.endsWith('/orders') ? operationalOrder(item) : item)
  return route.fulfill({ json: { code: 0, data: { items, total: items.length, page: Number(url.searchParams.get('page') ?? 1), hasNext } } })
}

async function mockApi(page: Page, options: { partialRefund?: boolean; readOnly?: boolean; membership?: string; malformed?: boolean; denyWrite?: boolean; orderOperations?: boolean; refundAccess?: boolean; cancelAccess?: boolean; confirmedOrder?: boolean; confirmedInvoiceOrder?: boolean; freshCancelVersion?: boolean; auditor?: boolean; accounting?: boolean; admin?: boolean; grants?: string[]; kitchenPrint?: boolean; kitchenTicketDisabled?: boolean; kitchenTicketDisabledSupported?: boolean; productCount?: number; soldOut?: boolean; productCover?: string; extensionEditable?: boolean; specifications?: { uuid: string; name: string; price: number; status: string; sort: number }[]; storeChoices?: { uuid: string; name: string; code: string; role?: string }[]; storeSettings?: Record<string, unknown>; diningModes?: unknown; extraHistoricalOrders?: { uuid: string; totalAmount: number; createdAt?: string; status?: string; paymentStatus?: string | null }[] } = {}) {
  const requests: { path: string; search: string; method: string; body: Record<string, unknown> | null; rawBody: string }[] = []
  const initialSettings: Record<string, unknown> = { ...(options.storeSettings ?? {}) }
  if (options.diningModes !== undefined) initialSettings.diningModes = options.diningModes
  let storeRecord: typeof store & { settings?: Record<string, unknown> } = {
    ...store,
    ...(Object.keys(initialSettings).length ? { settings: initialSettings } : {}),
  }
  let products: { uuid: string; name: string; category: { uuid: string } | null; status: string; [key: string]: unknown }[] = Array.from({ length: options.productCount ?? 1 }, (_, index) => ({
    uuid: index === 0 ? productId : `00000000-0000-4000-8000-${String(index + 2).padStart(12, '0')}`,
    name: index === 0 ? 'API product' : `API product ${index + 1}`,
    category: { uuid: categoryId },
    status: 'active',
    isSoldout: Boolean(options.soldOut),
    extensionEditable: options.extensionEditable ?? true,
    settings: { kitchenPrinterEnable: Boolean(options.kitchenPrint), ...(options.kitchenTicketDisabledSupported === false ? {} : { kitchenTicketDisabled: Boolean(options.kitchenTicketDisabled) }), startSaleTime: '', endSaleTime: '', soldOutSpecificationUuids: [] },
    metadata: options.productCover ? { subtitle: null, cover: options.productCover } : undefined,
  }))
  let categories = [{ uuid: categoryId, name: 'API category', slug: 'api-category', sortOrder: 0, enabled: true }]
  let specifications: { uuid: string; name: string; price: number; status: string; sort: number }[] = options.specifications?.map((item) => ({ ...item })) ?? []
  let counters: { uuid: string; name: string; code: string; capacity: number | null; sort: number; enabled: boolean }[] = [{ uuid: counterId, name: 'Real A01', code: 'A01', capacity: 4, sort: 0, enabled: true }]
  let order = { uuid: orderId, tradeOrderUuid: orderId, operationalStatus: 'pending_validation', totalAmount: 1590, currency: 'CNY', createdAt: '2026-10-30T10:00:00+08:00', orderSnapshot: { items: [{ productName: 'API product', quantity: 1 }] }, allowedActions: options.orderOperations ? ['accept', 'reject'] : [], verificationRequired: true }
  let reportingOrder = { uuid: orderId, tradeOrderUuid: tradeOrderId, status: options.confirmedOrder || options.confirmedInvoiceOrder ? 'confirmed' : 'paid', paymentStatus: options.confirmedInvoiceOrder ? 'pending' : options.confirmedOrder ? null : options.partialRefund ? 'partial_refunded' : 'paid', hasInvoice: Boolean(options.confirmedInvoiceOrder || (!options.confirmedOrder && options.partialRefund)), ...(options.confirmedInvoiceOrder ? { invoiceUuid: specId, cancelBlockedReason: 'payment_started' } : {}), totalAmount: 1590, originalAmount: 1680, discountAmount: 90, discounts: [{ name: '会员优惠', type: 'member_discount', amount: 90 }], currency: 'CNY', notes: null, createdAt: reportingCreatedAt, items: [{ specificationUuid: specId, productName: 'API product', specificationName: 'Regular', quantity: 1, unitPrice: 1590, amount: 1590 }], canReplace: Boolean(options.confirmedOrder || options.confirmedInvoiceOrder), canCancel: Boolean(options.confirmedOrder || options.confirmedInvoiceOrder) }
  let tradeOrder = {
    tradeOrderUuid: tradeOrderId, storeOrderUuid: null, status: reportingOrder.status, paymentStatus: reportingOrder.paymentStatus,
    paymentMethod: reportingOrder.paymentStatus ? 'wechat' : null, operationalStatus: null, currency: 'CNY',
    totalAmount: 1590, originalAmount: 1680, discountAmount: 90, discounts: reportingOrder.discounts,
    refundedAmount: options.partialRefund ? 500 : 0, hasInvoice: reportingOrder.hasInvoice,
    invoiceUuid: reportingOrder.hasInvoice ? specId : null,
    invoiceStatus: reportingOrder.hasInvoice ? (options.partialRefund ? 'partial_refunded' : 'paid') : null,
    createdAt: reportingCreatedAt, paidAt: reportingOrder.paymentStatus ? reportingCreatedAt : null,
    completedAt: null, cancelledAt: null, refundedAt: null,
    counter: { uuid: counterId, code: 'A01', name: 'Real A01' }, counterSessionUuid: storeId, batchNumber: '01',
    diningModeUuid: null, diningModeName: null, mergedIntoOrderUuid: null, mergedSourceOrderUuids: [],
    canCancel: reportingOrder.canCancel, cancelBlockedReason: options.confirmedInvoiceOrder ? 'payment_started' : null,
  }
  const accountingDate = new Intl.DateTimeFormat('en-CA', { timeZone: store.timezone }).format(new Date())
  const hqPurchaseId = '00000000-0000-4000-8000-000000000010'
  const dailyCostId = '00000000-0000-4000-8000-000000000011'
  const voidedPurchaseId = '00000000-0000-4000-8000-000000000031'
  const voidedDailyCostId = '00000000-0000-4000-8000-000000000032'
  const accountingRows = [
    { id: hqPurchaseId, summary: '牛顺总部送货', accounting_date: accountingDate, number: 'J-001', state: 'posted', revision: 2, origin: 'manual', reversal_of: null, store_uuid: storeId },
    { id: dailyCostId, summary: '日常采购', accounting_date: accountingDate, number: 'J-002', state: 'posted', revision: 2, origin: 'manual', reversal_of: null, store_uuid: storeId },
    { id: voidedPurchaseId, summary: '作废采购', accounting_date: accountingDate, number: 'J-003', state: 'voided', revision: 2, origin: 'manual', reversal_of: null, store_uuid: storeId },
    { id: voidedDailyCostId, summary: '作废日常采购', accounting_date: accountingDate, number: 'J-004', state: 'voided', revision: 2, origin: 'manual', reversal_of: null, store_uuid: storeId },
  ]
  const accountingDetails = new Map(accountingRows.map((entry) => {
    const dailyCost = entry.id === dailyCostId || entry.id === voidedDailyCostId
    return [entry.id, {
      ...entry,
      reversed_by: null,
      lines: [
        { position: 1, account_code: 'PURCHASE_COST', side: 'debit', amount: dailyCost ? '2300' : '12345' },
        { position: 2, account_code: 'STAFF_ADVANCE_PAYABLE', side: 'credit', amount: dailyCost ? '2300' : '12345' },
      ],
      metadata: dailyCost
        ? { schema: 1, data: { template: 'daily_cost', category: { id: 'purchase', label: '物料采购', account_code: 'PURCHASE_COST' }, items: [{ name: '牛肉', quantity: '2' }] } }
        : { schema: 1, data: { template: 'hq_delivery_purchase', sourceNumber: 'DEL-001', supplierName: '牛顺总部', freightMinor: '345', items: [{ name: '牛肉', quantity: '20', unit: 'kg', storePriceMinorPerKg: '600', lineMinor: '12000' }] } },
    }]
  }))
  const counterVersion = options.freshCancelVersion ? 'b'.repeat(64) : version
  const counterView = () => ({ counter: { uuid: counterId, name: 'Real A01', code: 'A01', capacity: 4, enabled: true }, session: null, ordersVisible: true, orders: [reportingOrder], openAmount: 0, orderedAmount: 1590, openOrderCount: 0, currency: 'CNY', canEnd: true, version: counterVersion, paymentHold: false })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const actualPath = url.pathname
    const path = actualPath.replace('/operations/', '/')
    const method = request.method()
    const body = request.headers()['content-type']?.startsWith('multipart/') ? null : request.postDataJSON() as Record<string, unknown> | null
    requests.push({ path: actualPath, search: url.search, method, body, rawBody: request.postData() ?? '' })
    const respond = (data: unknown, paged = false) => {
      if (actualPath.includes('/operations/')) {
        if (paged) return operationalList(route, data as Record<string, unknown>[])
        if (actualPath.includes('/products/') || actualPath.endsWith('/products')) data = operationalProduct(data as Record<string, unknown>)
        if (actualPath.includes('/orders/')) data = operationalOrder(data as Record<string, unknown>)
      }
      return route.fulfill({ json: { code: 0, data, ...(paged ? { paginator: { page: Number(url.searchParams.get('page') ?? 1), has_next: false } } : {}) } })
    }
    if (path === '/api/auth/login') return route.fulfill({ json: { access_token: 'test-staff-access', refresh_token: 'test-staff-refresh', expires_in: 60 } })
    if (path === '/api/auth/logout') return route.fulfill({ status: 204 })
    expect(request.headers().authorization).toBe('Bearer test-staff-access')
    if (path === '/api/v1/app/me/stores') return respond(options.storeChoices ?? [store], true)
    if (path === `/api/v1/app/stores/${storeId}`) return respond(storeRecord)
    if (path.endsWith('/membership')) return respond({ status: options.membership ?? 'active', role: 'manager' })
    if (path === '/api/v1/app/users/me') return respond({ uuid: storeId, username: 'contract-staff', roles: [options.admin ? 'ROLE_ADMIN' : 'ROLE_USER'] })
    if (path === '/api/v1/app/users/change-password' && method === 'POST') return respond(null)
    if (path === '/api/v1/app/authorization/me') {
      if (options.grants) return respond({ permissions: options.grants, storeScopes: Object.fromEntries(options.grants.map((code) => [code, [storeId]])) })
      const scopes: Record<string, string[]> = {}
      for (const resource of ['product', 'product_category', 'specification', 'counter', 'counter_session', 'counter_order', 'order']) {
        const actions = options.readOnly || ['order', 'counter_session', 'counter_order'].includes(resource) ? ['read'] : ['read', 'create', 'update', 'delete']
        for (const action of actions) scopes[`store:${resource}:${action}`] = [storeId]
      }
      if (!options.readOnly) { scopes['store:product:availability'] = [storeId]; scopes['store:catalog_image:create'] = [storeId] }
      if (options.orderOperations && !options.readOnly) for (const action of ['accept', 'reject', 'fulfill', 'verify']) scopes[`store:order:${action}`] = [storeId]
      if (options.refundAccess) scopes['store:order:refund'] = [storeId]
      if (options.cancelAccess) scopes['store:counter_order:cancel'] = [storeId]
      if (options.confirmedInvoiceOrder) scopes['store:order:payment_close'] = [storeId]
      if (options.auditor) scopes['store:operation:read'] = [storeId]
      if (options.accounting) { scopes['store:accounting:read'] = [storeId]; scopes['store:accounting:write'] = [storeId] }
      return respond({ permissions: Object.keys(scopes), storeScopes: scopes })
    }
    if (options.denyWrite && method !== 'GET') return route.fulfill({ status: 403, json: { code: 403, message: 'denied' } })
    if (path === `/api/v1/manage/stores/${storeId}` && method === 'PUT') {
      if (!options.admin) return route.fulfill({ status: 403, json: { code: 403, message: 'access_denied' } })
      const settings = body?.settings
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return route.fulfill({ status: 400, json: { code: 400, message: 'invalid_settings' } })
      storeRecord = { ...storeRecord, settings: settings as Record<string, unknown> }
      return respond(storeRecord)
    }
    if (actualPath.endsWith('/counter-operations/counters')) return respond({ items: [{ ...counterView(), version }], total: 1, page: 1, hasNext: false })
    if (actualPath === `/api/v1/store/${storeId}/accounting/workspace` && method === 'GET') {
      return respond({
        book: { id: 1, entity: 'S1', store_uuid: storeId, currency: 'CNY', scale: 2, opening_date: '2026-01-01', opening_state: 'confirmed', timezone: store.timezone },
        accounts: [
          { code: 'PURCHASE_COST', name: '物料采购', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
          { code: 'STAFF_ADVANCE_PAYABLE', name: '店长垫付报销款', classification: 'liability', normal_side: 'credit', active: 1, postable: 1 },
        ],
        periods: [{ month: accountingDate.slice(0, 7), state: 'open' }],
      })
    }
    if (actualPath === `/api/v1/store/${storeId}/accounting/journals` && method === 'GET') {
      const pageNumber = Number(url.searchParams.get('page') ?? 1)
      return route.fulfill({ json: { code: 0, data: accountingRows, paginator: { page: pageNumber, has_next: false } } })
    }
    const accountingDetail = actualPath.match(new RegExp(`^/api/v1/store/${storeId}/accounting/journals/([0-9a-f-]{36})$`))
    if (accountingDetail && method === 'GET') {
      const found = accountingDetails.get(accountingDetail[1]!)
      return found ? respond(found) : route.fulfill({ status: 404, json: { code: 404 } })
    }
    if (actualPath === `/api/v1/store/${storeId}/trade-orders` && method === 'GET') {
      const statuses = (url.searchParams.get('status') ?? '').split(',').filter(Boolean)
      const paymentStatuses = (url.searchParams.get('paymentStatus') ?? '').split(',').filter(Boolean)
      const counterCode = url.searchParams.get('counterCode') ?? ''
      const startDate = url.searchParams.get('startDate') ?? ''
      const endDate = url.searchParams.get('endDate') ?? ''
      const historyRows = [
        tradeOrder,
        ...(options.extraHistoricalOrders ?? []).map((entry) => {
          const status = entry.status ?? 'paid'
          const paymentStatus = entry.paymentStatus === undefined ? 'paid' : entry.paymentStatus
          const createdAt = entry.createdAt ?? reportingCreatedAt
          return {
            ...tradeOrder,
            tradeOrderUuid: entry.uuid,
            storeOrderUuid: null,
            status,
            paymentStatus,
            paymentMethod: paymentStatus ? 'wechat' : null,
            totalAmount: entry.totalAmount,
            originalAmount: entry.totalAmount,
            discountAmount: 0,
            discounts: [],
            refundedAmount: 0,
            hasInvoice: false,
            invoiceUuid: null,
            invoiceStatus: null,
            createdAt,
            paidAt: paymentStatus ? createdAt : null,
            counterSessionUuid: null,
            batchNumber: null,
          }
        }),
      ]
      const items = historyRows.filter((entry) => {
        const orderDate = new Intl.DateTimeFormat('en-CA', { timeZone: store.timezone }).format(new Date(String(entry.createdAt)))
        return (!statuses.length || statuses.includes(String(entry.status)))
          && (!paymentStatuses.length || paymentStatuses.includes(String(entry.paymentStatus)))
          && (!counterCode || entry.counter.code === counterCode)
          && (!startDate || orderDate >= startDate)
          && (!endDate || orderDate <= endDate)
      }).map((entry) => url.searchParams.get('includeItems') === '1' ? {
        ...entry,
        items: [{ specificationUuid: specId, productName: 'API product', specificationName: 'Regular', quantity: 1, unitPrice: 1590, amount: 1590 }],
      } : entry)
      return respond({ items, page: Number(url.searchParams.get('page') ?? 1), limit: Number(url.searchParams.get('limit') ?? 30), total: items.length, hasNext: false })
    }
    if (actualPath === `/api/v1/store/${storeId}/trade-orders/${tradeOrderId}` && method === 'GET') {
      return respond({
        ...tradeOrder, notes: null, metadata: null,
        items: [{ specificationUuid: specId, productName: 'API product', specificationName: 'Regular', quantity: 1, unitPrice: 1590, amount: 1590 }],
        invoice: tradeOrder.hasInvoice ? { uuid: specId, status: tradeOrder.invoiceStatus, amount: 1590, currency: 'CNY', payment: 'wechat', refundedAmount: tradeOrder.refundedAmount, paidAt: reportingCreatedAt, refundedAt: null } : null,
      })
    }
    if (actualPath === `/api/v1/store/${storeId}/counter-operations/counters/${counterId}` && method === 'GET') return respond(counterView())
    if (actualPath === `/api/v1/store/${storeId}/counter-operations/counters/${counterId}/orders/cancel` && method === 'POST') {
      expect(body).toMatchObject({ version: counterVersion, orderUuid: orderId, reason: expect.any(String), commandUuid: expect.any(String) })
      reportingOrder = { ...reportingOrder, status: 'cancelled', canCancel: false, canReplace: false }
      tradeOrder = { ...tradeOrder, status: 'cancelled', canCancel: false, cancelBlockedReason: null }
      return respond({ counterUuid: counterId, sessionUuid: storeId, orderUuid: orderId, status: 'cancelled' })
    }
    if (actualPath === `/api/v1/store/${storeId}/trade-orders/${tradeOrderId}/payment/close` && method === 'POST') {
      expect(body).toMatchObject({ invoiceUuid: specId, reason: 'Release linked invoice before cancelling order.', commandUuid: expect.any(String) })
      reportingOrder = { ...reportingOrder, paymentStatus: null, hasInvoice: false, cancelBlockedReason: undefined }
      tradeOrder = { ...tradeOrder, paymentStatus: null, hasInvoice: false, invoiceUuid: null, invoiceStatus: null, cancelBlockedReason: null }
      return respond({ status: 'closed', tradeOrderUuid: tradeOrderId, invoiceUuid: specId, invoiceStatus: 'cancelled', released: true })
    }
    const publicPayment = actualPath.match(/^\/api\/v1\/public\/orders\/([0-9a-f-]{36})\/payment$/)
    if (publicPayment && [tradeOrderId, orderId].includes(publicPayment[1]!)) return respond({ orderUuid: publicPayment[1], amount: 1590, currency: 'CNY', invoice: { uuid: specId, status: options.partialRefund ? 'partial_refunded' : 'paid', amount: 1590, refundedAmount: options.partialRefund ? 500 : 0, currency: 'CNY', payment: 'wechat' } })
    if (actualPath === `/api/v1/store/${storeId}/trade-orders/${tradeOrderId}/refunds`) return respond(options.partialRefund ? [{ uuid: counterId, tradeOrderUuid: tradeOrderId, invoiceUuid: specId, amount: 500, reason: 'Customer request', status: 'succeeded', actorUuid: storeId, createdAt: '2026-11-05T10:00:00+08:00', invoiceStatus: 'partial_refunded', refundedAmount: 500 }] : [])
    if (actualPath === `/api/v1/store/${storeId}/trade-orders/${tradeOrderId}/refund` && method === 'POST') return respond({ uuid: counterId, tradeOrderUuid: tradeOrderId, invoiceUuid: specId, amount: 500, reason: '顾客申请部分退款', status: 'processing', actorUuid: storeId, createdAt: '2026-11-05T10:00:00+08:00', invoiceStatus: 'paid', refundedAmount: 0 })
    if (path === `/api/v1/store/${storeId}/products/availability`) {
      const ids = (body!.items as { uuid: string }[]).map((item) => item.uuid)
      products = products.map((item) => ids.includes(item.uuid) ? { ...item, isSoldout: Boolean(body!.isSoldout) } : item)
      return route.fulfill({ json: { code: 0, data: { items: products } } })
    }
    if (path === `/api/v1/store/${storeId}/images`) return route.fulfill({ json: { code: 0, data: { uuid: counterId, url: '/uploads/test-image.png' } } })
    if (path === `/api/v1/store/${storeId}/products`) {
      if (method === 'POST') { products.push({ ...body, uuid: '00000000-0000-4000-8000-000000000007', name: String(body!.name), status: String(body!.status), category: body!.category ? { uuid: String(body!.category) } : null }); return respond(products.at(-1)) }
      return respond(options.malformed ? [{ uuid: 'not-a-uuid' }] : products, true)
    }
    const productRecord = path.match(new RegExp(`^/api/v1/store/${storeId}/products/([0-9a-f-]{36})$`))
    if (productRecord) {
      const index = products.findIndex((item) => item.uuid === productRecord[1])
      if (index < 0) return route.fulfill({ status: 404, json: { code: 404 } })
      if (method === 'PUT') {
        const existing = products[index]!
        const updated = { ...existing, ...body }
        if (Object.hasOwn(body!, 'category')) updated.category = body!.category ? { uuid: String(body!.category) } : null
        if (Object.hasOwn(body!, 'subtitle') || Object.hasOwn(body!, 'coverImageUuid')) {
          updated.metadata = { subtitle: body!.subtitle ?? null, cover: body!.coverImageUuid ? '/uploads/test-image.png' : null }
        }
        const settingUpdates = body!.settings && typeof body!.settings === 'object' && !Array.isArray(body!.settings) ? body!.settings as Record<string, unknown> : {}
        if (['kitchenPrinterEnable', 'kitchenTicketDisabled', 'startSaleTime', 'endSaleTime', 'soldOutSpecificationUuids'].some((key) => Object.hasOwn(body!, key) || Object.hasOwn(settingUpdates, key))) {
          updated.settings = { ...(existing.settings as Record<string, unknown>), ...settingUpdates, kitchenPrinterEnable: body!.kitchenPrinterEnable ?? settingUpdates.kitchenPrinterEnable ?? false, startSaleTime: body!.startSaleTime ?? settingUpdates.startSaleTime ?? '', endSaleTime: body!.endSaleTime ?? settingUpdates.endSaleTime ?? '' }
        }
        products[index] = updated
        return respond(updated)
      }
      if (method === 'DELETE') { products.splice(index, 1); return route.fulfill({ status: 204 }) }
    }
    if (path.endsWith('/specifications')) {
      if (method === 'POST') { specifications.push({ uuid: specId, name: String(body!.name), price: Number(body!.price), status: String(body!.status), sort: Number(body!.sort) }); return respond(specifications.at(-1)) }
      return respond(specifications, true)
    }
    const specificationRecord = path.match(new RegExp(`^/api/v1/store/${storeId}/products/[0-9a-f-]{36}/specifications/([0-9a-f-]{36})$`))
    if (specificationRecord) {
      const index = specifications.findIndex((item) => item.uuid === specificationRecord[1])
      if (index < 0) return route.fulfill({ status: 404, json: { code: 404 } })
      if (method === 'PUT') { specifications[index] = { ...specifications[index]!, ...body }; return respond(specifications[index]) }
    }
    if (path.endsWith('/product-categories')) {
      if (method === 'POST') { categories.push({ uuid: categoryId, name: String(body!.name), slug: String(body!.slug), sortOrder: Number(body!.sortOrder), enabled: Boolean(body!.enabled) }); return respond(categories.at(-1)) }
      return respond(categories, true)
    }
    if (path.endsWith(`/product-categories/${categoryId}`) && method === 'PUT') { categories = categories.map((item) => ({ ...item, ...body })); return respond(categories[0]) }
    if (path.endsWith('/counters')) {
      return respond(counters, true)
    }
    if (path.endsWith(`/counters/${counterId}`) && method === 'PUT') { counters = counters.map((item) => ({ ...item, ...body })); return respond(counters[0]) }
    if (path.endsWith('/orders')) return respond([order], true)
    if (path.endsWith('/history')) return respond([{ uuid: productId, actorUuid: storeId, commandUuid: counterId, action: 'product.update', createdAt: '2026-10-30T10:00:00+08:00' }], true)
    if (path.endsWith(`/orders/${orderId}`)) return respond(order)
    if (path.includes(`/orders/${orderId}/`) && method === 'POST') {
      const action = path.split('/').at(-1)!
      order = { ...order, operationalStatus: ({ accept: 'accepted', reject: 'rejected', fulfill: 'fulfilled', verify: 'verified' } as Record<string, string>)[action]!, allowedActions: action === 'accept' ? ['fulfill'] : action === 'fulfill' ? ['verify'] : [] }
      return respond(order)
    }
    return route.fulfill({ status: 404, json: { code: 404 } })
  })
  return requests
}
async function login(page: Page, entry = '/', workspace: 'kitchen' | 'tables' = 'kitchen') {
  await page.goto(entry)
  await page.getByLabel('账号', { exact: true }).fill('contract-staff')
  await page.getByLabel('密码', { exact: true }).fill('test-only-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  const nav = page.getByRole('navigation')
  await expect(nav.or(page.getByRole('alert')).first()).toBeVisible()
  if (!(await nav.isVisible())) return
  const kitchen = nav.getByRole('button', { name: '厨房', exact: true })
  if (workspace === 'kitchen' && await kitchen.count()) {
    await kitchen.click()
    await expect(kitchen).toHaveAttribute('aria-current', 'page')
  }
}

test('login enters the only authorized store directly through the current-user stores endpoint', async ({ page }) => {
  const requests = await mockApi(page, { storeChoices: [{ uuid: storeId, name: 'Contract store', code: 'S1', role: 'manager' }] })
  await login(page)
  await expect(page.getByRole('heading', { name: 'API product', exact: true })).toBeVisible()
  expect(requests.some((request) => request.path === '/api/v1/app/me/stores')).toBe(true)
  expect(requests.some((request) => request.path === '/api/v1/app/stores')).toBe(false)
})

test('login shows the store selection page when the account has multiple stores', async ({ page }) => {
  await mockApi(page, { storeChoices: [store, secondStore] })
  await page.goto('/')
  await page.getByLabel('账号', { exact: true }).fill('contract-staff')
  await page.getByLabel('密码', { exact: true }).fill('test-only-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '选择门店', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Contract store S1', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Second contract store S2', exact: true })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
})

test('live catalog, separate variants, categories, tables and read-only orders use employee APIs', async ({ page }) => {
  const requests = await mockApi(page)
  await login(page)
  await expect(page.getByRole('heading', { name: 'API product', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByLabel('商品名称', { exact: true }).fill('Renamed live product')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Renamed live product', exact: true })).toBeVisible()
  const update = requests.find((request) => request.method === 'PUT')!
  expect(update.path).toBe(`/api/v1/store/${storeId}/operations/products/${productId}`)
  expect(update.body).toMatchObject({ name: 'Renamed live product', status: 'active', category: categoryId, version, commandUuid: expect.any(String), isSoldout: false })
  await page.getByRole('button', { name: '管理规格' }).click()
  await page.getByRole('button', { name: '增加规格' }).click()
  await page.getByLabel('规格名称', { exact: true }).fill('Regular')
  await page.getByLabel('规格价格 (CNY)', { exact: true }).fill('19.90')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Regular', exact: true })).toBeVisible()
  expect(requests.find((request) => request.path.endsWith('/specifications') && request.method === 'POST')?.body?.price).toBe(1990)
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '分类管理', exact: true }).click()
  await page.getByRole('button', { name: '新增分类', exact: true }).click()
  await page.getByLabel('分类名称', { exact: true }).fill('New live category')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'New live category', exact: true })).toBeVisible()
  expect(requests.find((request) => request.method === 'POST' && request.path.endsWith('/product-categories'))?.body?.slug).toMatch(/^new-live-category-[a-f0-9]{32}$/)
  await page.getByRole('navigation').getByRole('button', { name: '收银', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Real A01', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '新增桌台', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '删除', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '桌台配置', exact: true }).click()
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByLabel('桌台名称', { exact: true }).fill('Real A02')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Real A02', exact: true })).toBeVisible()
  expect(requests.find((request) => request.method === 'PUT' && request.path.endsWith(`/counters/${counterId}`))?.body).toMatchObject({ name: 'Real A02', code: 'A01', capacity: 4 })
  expect(requests.filter((request) => /\/counters(?:\/|$)/.test(request.path) && ['POST', 'DELETE'].includes(request.method))).toHaveLength(0)
  await page.getByRole('navigation').getByRole('button', { name: '门店订单（只读）', exact: true }).click()
  await page.getByRole('button', { name: '查看', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('paid')
  await expect(page.getByRole('button', { name: '确认结账', exact: true })).toHaveCount(0)
  expect(requests.some((request) => request.path.includes('/manage/') || request.path.includes('/payment') || request.path.includes('/app/orders'))).toBe(false)
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  expect(storage).not.toContain('contract-staff')
  expect(storage).not.toContain('test-only-password')
  expect(storage).toContain('ns-store-console.auth.tokens')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('kitchen administrators can add and persist dining modes while preserving other store settings', async ({ page }) => {
  const requests = await mockApi(page, {
    admin: true,
    storeSettings: { paymentRate: 0.0038, order: { requireAcceptance: true } },
  })
  await login(page, '/?view=kitchen')
  await page.getByRole('button', { name: '点餐模式', exact: true }).click()
  await expect(page.getByRole('heading', { name: '点餐模式', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '新增模式', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: '新增点餐模式', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('模式名称', { exact: true }).fill('Late-night hotpot')
  await dialog.getByLabel('优先级', { exact: true }).fill('35')
  await dialog.getByLabel('切换按钮文字', { exact: true }).fill('夜宵火锅')
  const immediateSettlement = dialog.getByRole('switch', { name: '是否现结', exact: true })
  await expect(immediateSettlement).toHaveAttribute('aria-checked', 'false')
  await immediateSettlement.click()
  await expect(immediateSettlement).toHaveAttribute('aria-checked', 'true')
  await dialog.locator('.dining-check-picker').filter({ hasText: '按分类选择' }).locator('summary').click()
  await dialog.getByRole('checkbox', { name: /API category/ }).check()
  for (const name of ['添加固定商品', '添加按人数商品', '添加自选组合', '添加人数确认', '添加必点核对', '添加分类推荐']) {
    await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible()
  }
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 844 })

  const save = dialog.getByRole('button', { name: '保存', exact: true })
  await expect(save).toBeEnabled()
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('点餐模式已保存并立即生效。', { exact: true })).toBeVisible()
  await expect(page.locator('.dining-mode-card')).toContainText('Late-night hotpot')

  const update = requests.find((request) => request.path === `/api/v1/manage/stores/${storeId}` && request.method === 'PUT')
  expect(update?.body).toEqual({
    settings: {
      paymentRate: 0.0038,
      order: { requireAcceptance: true },
      diningModes: {
        version: 1,
        modes: [{
          uuid: expect.stringMatching(/^[0-9a-f-]{36}$/),
          name: 'Late-night hotpot',
          enabled: true,
          priority: 35,
          immediateSettlement: true,
          switchButtonLabel: '夜宵火锅',
          availability: { allDay: true, daysOfWeek: [1, 2, 3, 4, 5, 6, 7], timeWindows: [] },
          catalog: { categoryUuids: [categoryId], productUuids: [] },
          rules: [],
          checkoutRules: [],
        }],
      },
    },
  })
})

test('kitchen dining modes stay view-only for store staff without an administrator role', async ({ page }) => {
  const requests = await mockApi(page, { diningModes: { version: 1, modes: [configuredDiningMode] } })
  await login(page, '/?view=kitchen')
  await page.getByRole('button', { name: '点餐模式', exact: true }).click()

  await expect(page.getByText('当前账号仅可查看', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '新增模式', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '新增第一个点餐模式', exact: true })).toHaveCount(0)
  const card = page.locator('.dining-mode-card')
  await expect(card).toContainText('Hotpot')
  await card.getByRole('button', { name: '详情', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: '查看点餐模式', exact: true })
  await expect(dialog.getByLabel('模式名称', { exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toHaveCount(0)
  await dialog.locator('.sheet-footer').getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(requests.some((request) => request.path === `/api/v1/manage/stores/${storeId}`)).toBe(false)
})

test('table configuration downloads ordering QR codes with table names', async ({ page }) => {
  await mockApi(page)
  await login(page, '/', 'tables')
  await expect(page.getByRole('heading', { name: 'Real A01', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '桌台配置', exact: true }).click()
  await expect(page.locator(`canvas[data-table-qr="${counterId}"]`)).toHaveCount(0)
  await page.getByRole('button', { name: '查看二维码', exact: true }).click()
  await expect(page.locator(`canvas[data-table-qr="${counterId}"]`)).toBeVisible()
  await expect(page.getByText('https://ns-ultimate.wscoffee.com.cn/h5/order/index.html?counterId=00000000-0000-4000-8000-000000000006&storeUuid=00000000-0000-4000-8000-000000000001', { exact: true })).toBeVisible()

  const singleDownload = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: '下载二维码', exact: true }).click()
  expect((await singleDownload).suggestedFilename()).toBe('Real A01.png')

  const orderingUrl = 'https://ns-ultimate.wscoffee.com.cn/h5/order/index.html?counterId=00000000-0000-4000-8000-000000000006&storeUuid=00000000-0000-4000-8000-000000000001'
  await page.context().route('https://ns-ultimate.wscoffee.com.cn/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Customer ordering</title>' }))
  const popupPromise = page.waitForEvent('popup')
  await page.getByRole('dialog').getByRole('button', { name: '点餐', exact: true }).click()
  const popup = await popupPromise
  await expect(popup).toHaveURL(orderingUrl)
  await popup.close()
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()

  const batchDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载全部二维码', exact: true }).click()
  expect((await batchDownload).suggestedFilename()).toMatch(/^桌台点餐二维码-\d{4}-\d{2}-\d{2}\.zip$/)
})

test('read-only grants hide catalog editing while sold-out remains directly controllable', async ({ page }) => {
  await mockApi(page, { readOnly: true })
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
  await expect(page.getByRole('button', { name: '新增商品', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '编辑', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '删除', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '售罄', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '售罄', exact: true }).click()
  await expect(page.getByRole('button', { name: '恢复', exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'API product', exact: true })).toBeVisible()
})

test('kitchen defaults to the first category and restores sold-out products without product update permission', async ({ page }) => {
  const requests = await mockApi(page, { readOnly: true, soldOut: true })
  await login(page, '/?view=kitchen')
  await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'API product', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'API category', exact: true })).toHaveClass(/active/)
  await expect(page.getByRole('button', { name: '全部', exact: true })).not.toHaveClass(/active/)
  const restoreAll = page.getByRole('button', { name: '全部恢复', exact: true })
  await expect(restoreAll).toBeVisible()
  await expect(restoreAll).toBeEnabled()
  await restoreAll.click()
  await expect(page.getByText('在售', { exact: true })).toHaveClass(/is-positive/)
  expect(requests.filter((request) => request.method === 'PUT' && request.path.endsWith(`/operations/products/${productId}`))).toHaveLength(1)
  expect(requests.some((request) => request.path.endsWith('/operations/products/availability'))).toBe(false)
})

test('reports summarize Store trade order history without closing-session gaps', async ({ page }) => {
  const requests = await mockApi(page, { grants: ['store:counter:read', 'store:counter_session:read', 'store:counter_order:read', 'store:order:read'] })
  await login(page, '/', 'tables')
  const dailySummary = page.locator('.dining-daily-summary')
  await expect(dailySummary).toContainText('今日交易额')
  await expect(dailySummary.getByText('总营业额', { exact: true })).toHaveCount(1)
  await expect(dailySummary.getByText('已收金额', { exact: true })).toHaveCount(1)
  await expect(dailySummary.getByText('待收金额', { exact: true })).toHaveCount(1)
  await expect(dailySummary).toContainText('¥15.90')
  await expect(dailySummary).toContainText('¥0.00')
  const beforeReports = requests.length
  await page.getByRole('navigation').getByRole('button', { name: '经营数据', exact: true }).click()
  const reportDate = reportingCreatedAt.slice(0, 10)
  await expect(page.getByRole('button', { name: '按天', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const dayInput = page.getByLabel('选择日期', { exact: true })
  await expect(dayInput).toHaveValue(reportDate)
  const financials = page.locator('.report-financials')
  await expect(financials.locator('.report-amount-row').filter({ hasText: '订单金额' })).toContainText('¥16.80')
  await expect(financials.locator('.report-amount-row').filter({ hasText: '待支付金额' })).toContainText('¥0.00')
  await expect(financials.locator('.report-amount-row').filter({ hasText: '优惠金额' })).toContainText('¥0.90')
  await expect(financials.locator('.report-amount-row').filter({ hasText: '优惠金额' })).toContainText('5.36%')
  await expect(financials.locator('.report-amount-row').filter({ hasText: '退款金额' })).toContainText('¥0.00')
  await expect(financials.locator('.report-amount-row').filter({ hasText: '支付手续费' })).toContainText('¥0.06')
  await expect(financials.locator('.report-amount-row').filter({ hasText: '支付手续费' })).toContainText('0.38%')
  await expect(financials.locator('.report-amount-row').filter({ hasText: '实收金额' })).toContainText('¥15.84')
  await expect(financials.locator('.report-amount-row').filter({ hasText: '实收金额' })).toContainText('94.29%')
  await expect(financials.locator('.report-amount-row').filter({ hasText: '已收金额' })).toHaveCount(0)
  await expect(page.locator('.sales-ranking')).toContainText('API product')
  const reportRequests = requests.slice(beforeReports)
  expect(reportRequests.some((request) => request.path.endsWith('/trade-orders'))).toBe(true)
  expect(reportRequests.some((request) => {
    if (!request.path.endsWith('/trade-orders')) return false
    return new URLSearchParams(request.search).get('includeItems') === '1'
  })).toBe(true)
  expect(reportRequests.some((request) => /\/trade-orders\/[0-9a-f-]{36}$/.test(request.path))).toBe(false)
  expect(reportRequests.some((request) => request.path.endsWith('/counter-operations/counters'))).toBe(false)

  const previousDateValue = new Date(`${reportDate}T00:00:00Z`)
  previousDateValue.setUTCDate(previousDateValue.getUTCDate() - 1)
  const previousDate = previousDateValue.toISOString().slice(0, 10)
  await page.getByRole('button', { name: '上一天', exact: true }).click()
  await expect(dayInput).toHaveValue(previousDate)
  await page.getByRole('button', { name: '下一天', exact: true }).click()
  await expect(dayInput).toHaveValue(reportDate)
  await expect(financials.locator('.report-amount-row').filter({ hasText: '订单金额' })).toContainText('¥16.80')

  await page.getByRole('button', { name: '按月', exact: true }).click()
  const monthInput = page.getByLabel('选择月份', { exact: true })
  const reportMonth = reportDate.slice(0, 7)
  await expect(monthInput).toHaveValue(reportMonth)
  const [reportYear, reportMonthNumber] = reportMonth.split('-').map(Number)
  const previousMonthDate = new Date(Date.UTC(reportYear!, reportMonthNumber! - 2, 1))
  const previousMonth = `${previousMonthDate.getUTCFullYear()}-${String(previousMonthDate.getUTCMonth() + 1).padStart(2, '0')}`
  await page.getByRole('button', { name: '上个月', exact: true }).click()
  await expect(monthInput).toHaveValue(previousMonth)
  await page.getByRole('button', { name: '下个月', exact: true }).click()
  await expect(monthInput).toHaveValue(reportMonth)

  await page.getByRole('button', { name: '自定义', exact: true }).click()
  const customRange = page.locator('.report-date-range')
  const timeCacheKey = `ns-store-console.report-time-range.v1:${storeId}`
  await expect(customRange).toBeVisible()
  await expect(customRange.getByLabel('开始时间', { exact: true })).toHaveValue('06:00:00')
  await expect(customRange.getByLabel('结束时间', { exact: true })).toHaveValue('05:59:59')
  expect(await page.evaluate((key) => localStorage.getItem(key), timeCacheKey)).toBeNull()
  await customRange.getByLabel('开始日期', { exact: true }).fill(reportDate)
  await customRange.getByLabel('开始时间', { exact: true }).fill('09:00:00')
  await customRange.getByLabel('结束日期', { exact: true }).fill(reportDate)
  await customRange.getByLabel('结束时间', { exact: true }).fill('09:59:59')
  await customRange.getByRole('button', { name: '查询', exact: true }).click()
  await expect(page.getByRole('heading', { name: '当前周期暂无订单', exact: true })).toBeVisible()
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), timeCacheKey)).toEqual({ startTime: '09:00:00', endTime: '09:59:59' })
  await customRange.getByLabel('结束时间', { exact: true }).fill('10:00:00')
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), timeCacheKey)).toEqual({ startTime: '09:00:00', endTime: '09:59:59' })
  await customRange.getByRole('button', { name: '查询', exact: true }).click()
  await expect(page.locator('.report-financials')).toContainText('¥16.80')
  await expect(page.locator('.report-window-label')).toContainText('09:00 - 10:00')
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), timeCacheKey)).toEqual({ startTime: '09:00:00', endTime: '10:00:00' })
  await page.reload()
  await page.getByRole('navigation').getByRole('button', { name: '经营数据', exact: true }).click()
  await page.getByRole('button', { name: '自定义', exact: true }).click()
  await expect(page.locator('.report-date-range').getByLabel('开始时间', { exact: true })).toHaveValue('09:00:00')
  await expect(page.locator('.report-date-range').getByLabel('结束时间', { exact: true })).toHaveValue('10:00:00')
  await page.locator('.report-order-counts > button').first().click()
  await expect(page).toHaveURL(/view=orders/)
  await page.getByRole('button', { name: '交易订单筛选', exact: true }).click()
  const orderFilters = page.locator('.trade-order-filters')
  await expect(orderFilters.getByLabel('开始日期', { exact: true })).toHaveValue(reportDate)
  await expect(orderFilters.getByLabel('结束日期', { exact: true })).toHaveValue(reportDate)
  expect(requests.some((request) => request.path.endsWith('/trade-orders'))).toBe(true)
  expect(requests.some((request) => request.path.endsWith('/operations/reporting-orders'))).toBe(false)
})

test('cashier top totals combine today history with live session orders without double-counting', async ({ page }) => {
  const historicalOrderId = '00000000-0000-4000-8000-000000000009'
  const requests = await mockApi(page, {
    confirmedOrder: true,
    extraHistoricalOrders: [{ uuid: historicalOrderId, totalAmount: 2000 }],
  })
  await login(page, '/', 'tables')

  const dailySummary = page.locator('.dining-daily-summary')
  await expect(dailySummary.locator('article').filter({ hasText: '总营业额' })).toContainText('¥35.90')
  await expect(dailySummary.locator('article').filter({ hasText: '已收金额' })).toContainText('¥20.00')
  await expect(dailySummary.locator('article').filter({ hasText: '待收金额' })).toContainText('¥15.90')

  const orderDate = reportingCreatedAt.slice(0, 10)
  const nextOrderDate = new Date(`${orderDate}T12:00:00Z`)
  nextOrderDate.setUTCDate(nextOrderDate.getUTCDate() + 1)
  expect(requests.some((request) => {
    if (!request.path.endsWith('/trade-orders')) return false
    const query = new URLSearchParams(request.search)
    return query.get('startDate') === orderDate && query.get('endDate') === nextOrderDate.toISOString().slice(0, 10)
  })).toBe(true)
})

test('cashier summary date navigation filters orders and unsettled amounts by reporting day', async ({ page }) => {
  const businessToday = new Intl.DateTimeFormat('en-CA', { timeZone: store.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - 6 * 60 * 60 * 1000))
  const previous = new Date(`${businessToday}T12:00:00Z`)
  previous.setUTCDate(previous.getUTCDate() - 1)
  const previousDate = previous.toISOString().slice(0, 10)
  const pendingOrderId = '00000000-0000-4000-8000-000000000019'
  await mockApi(page, {
    extraHistoricalOrders: [{
      uuid: pendingOrderId,
      totalAmount: 2500,
      createdAt: `${previousDate}T10:00:00+08:00`,
      status: 'confirmed',
      paymentStatus: null,
    }],
  })
  await login(page, '/', 'tables')

  const dailySummary = page.locator('.dining-daily-summary')
  const dateInput = dailySummary.getByLabel('日期', { exact: true })
  await expect(dateInput).toHaveValue(businessToday)
  await expect(dailySummary.locator('article').filter({ hasText: '总营业额' })).toContainText('¥15.90')
  await expect(dailySummary.locator('article').filter({ hasText: '待收金额' })).toContainText('¥0.00')

  await dailySummary.getByRole('button', { name: '上一天', exact: true }).click()
  await expect(dateInput).toHaveValue(previousDate)
  await expect(dailySummary).toContainText('交易额')
  await expect(dailySummary.locator('article').filter({ hasText: '总营业额' })).toContainText('¥25.00')
  await expect(dailySummary.locator('article').filter({ hasText: '已收金额' })).toContainText('¥0.00')
  await expect(dailySummary.locator('article').filter({ hasText: '待收金额' })).toContainText('¥25.00')

  await dailySummary.getByRole('button', { name: '下一天', exact: true }).click()
  await expect(dateInput).toHaveValue(businessToday)
  await expect(dailySummary.locator('article').filter({ hasText: '总营业额' })).toContainText('¥15.90')

  await dateInput.fill(previousDate)
  await expect(dateInput).toHaveValue(previousDate)
  await expect(dailySummary.locator('article').filter({ hasText: '总营业额' })).toContainText('¥25.00')
  await expect(dailySummary.locator('article').filter({ hasText: '待收金额' })).toContainText('¥25.00')
})

test('trade orders and reports remain readable when no counter session is active', async ({ page }) => {
  const requests = await mockApi(page, { grants: ['store:counter_session:read', 'store:counter_order:read'] })
  await page.route('**/counter-operations/counters?**', (route) => route.fulfill({ json: { code: 0, data: { items: [], total: 0, page: 1, hasNext: false } } }))
  await login(page, '/', 'tables')
  const beforeReports = requests.length

  await page.getByRole('navigation').getByRole('button', { name: '经营数据', exact: true }).click()

  await expect(page.locator('.report-financials')).toContainText('¥15.84')
  await expect(page.locator('.sales-ranking')).toContainText('API product')
  expect(requests.slice(beforeReports).some((request) => request.path.endsWith('/trade-orders'))).toBe(true)
  expect(requests.slice(beforeReports).some((request) => request.path.endsWith('/counter-operations/counters'))).toBe(false)
})

test('unsettled report batches open the cashier board', async ({ page }) => {
  await mockApi(page, { confirmedOrder: true, grants: ['store:counter:read', 'store:counter_session:read', 'store:counter_order:read', 'store:order:read'] })
  await login(page, '/', 'tables')
  await page.getByRole('navigation').getByRole('button', { name: '经营数据', exact: true }).click()

  await expect(page.locator('.report-amount-row').filter({ hasText: '待支付金额' })).toContainText('¥15.90')
  await expect(page.locator('.report-amount-row').filter({ hasText: '已收金额' })).toContainText('¥0.00')
  const pending = page.locator('.report-order-counts > button').nth(1)
  await expect(pending).toContainText('未结账')
  await expect(pending).toContainText('1')
  await pending.click()

  await expect(page).toHaveURL(/view=tables/)
  await expect(page.getByRole('navigation').getByRole('button', { name: '收银', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.dining-daily-summary').getByRole('button', { name: /待收金额/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.dining-daily-summary').getByLabel('日期', { exact: true })).toHaveValue(reportingCreatedAt.slice(0, 10))
})

test('unsettled report navigation carries the selected report date to cashier', async ({ page }) => {
  await mockApi(page, { confirmedOrder: true, grants: ['store:counter:read', 'store:counter_session:read', 'store:counter_order:read', 'store:order:read'] })
  await login(page, '/', 'tables')
  await page.getByRole('navigation').getByRole('button', { name: '经营数据', exact: true }).click()
  const reportDate = reportingCreatedAt.slice(0, 10)
  const previousDateValue = new Date(`${reportDate}T00:00:00Z`)
  previousDateValue.setUTCDate(previousDateValue.getUTCDate() - 1)
  const previousDate = previousDateValue.toISOString().slice(0, 10)

  await page.getByRole('button', { name: '自定义', exact: true }).click()
  const range = page.locator('.report-date-range')
  await range.getByLabel('开始日期', { exact: true }).fill(previousDate)
  await range.getByLabel('结束日期', { exact: true }).fill(reportDate)
  await range.getByRole('button', { name: '查询', exact: true }).click()
  await page.locator('.report-order-counts > button').nth(1).click()

  await expect(page).toHaveURL(/view=tables/)
  await expect(page.locator('.dining-daily-summary').getByLabel('日期', { exact: true })).toHaveValue(previousDate)
  await expect(page.locator('.dining-daily-summary').getByRole('button', { name: /待收金额/ })).toHaveAttribute('aria-pressed', 'true')
})

test('pending amount metric toggles the dining board between occupied and all tables', async ({ page }) => {
  await mockApi(page, { grants: ['store:counter_session:read', 'store:counter_session:update', 'store:counter_order:read', 'store:order:read'] })
  const idleCounterId = '00000000-0000-4000-8000-000000000098'
  const diningOrder = {
    uuid: orderId, tradeOrderUuid: tradeOrderId, status: 'confirmed', paymentStatus: null, hasInvoice: false,
    currency: 'CNY', totalAmount: 1590, originalAmount: 1590, discountAmount: 0, discounts: [],
    notes: null, createdAt: reportingCreatedAt, items: [], canReplace: true, canCancel: true,
  }
  const tableView = (id: string, name: string, orders: Record<string, unknown>[]) => ({
    counter: { uuid: id, name, code: name, capacity: 4, enabled: true },
    session: orders.length ? { uuid: storeId, participantCount: 2, notes: null, startedAt: reportingCreatedAt, revision: 1 } : null,
    ordersVisible: true, orders,
    openAmount: orders.length ? 1590 : 0, orderedAmount: orders.length ? 1590 : 0, openOrderCount: 0, paymentHold: false,
    currency: 'CNY', canEnd: true, version,
  })
  await page.route('**/counter-operations/counters?**', (route) => route.fulfill({
    json: { code: 0, data: { items: [tableView(counterId, 'Dining A01', [diningOrder]), tableView(idleCounterId, 'Idle B02', [])], total: 2, page: 1, hasNext: false } },
  }))
  await login(page, '/', 'tables')
  const cards = page.locator('.dining-card')
  const pendingMetric = page.locator('.dining-daily-summary').getByRole('button', { name: /待收金额/ })
  await expect(cards).toHaveCount(2)
  await expect(pendingMetric).toHaveAttribute('aria-pressed', 'false')

  await pendingMetric.click()
  await expect(pendingMetric).toHaveAttribute('aria-pressed', 'true')
  await expect(cards).toHaveCount(1)
  await expect(cards.first().locator('.dining-card-title')).toHaveText('Dining A01')

  await pendingMetric.click()
  await expect(pendingMetric).toHaveAttribute('aria-pressed', 'false')
  await expect(cards).toHaveCount(2)
})

test('daily report shows net collection by day with month and custom date navigation', async ({ page }) => {
  await mockApi(page, { partialRefund: true, grants: ['store:counter:read', 'store:counter_session:read', 'store:counter_order:read', 'store:order:read'] })
  await login(page, '/', 'tables')
  await page.getByRole('navigation').getByRole('button', { name: '经营数据', exact: true }).click()
  await page.getByRole('button', { name: '日线报表', exact: true }).click()

  await expect(page).toHaveURL(/view=daily-report/)
  await expect(page.getByRole('heading', { name: '日线报表', exact: true })).toBeVisible()
  const summary = page.locator('.daily-report-summary')
  await expect(summary).toContainText('总实收金额')
  await expect(summary).toContainText('¥10.90')
  await expect(summary).toContainText('已退款')
  await expect(summary).toContainText('¥5.00')
  await expect(summary).toContainText('总折扣')
  await expect(summary).toContainText('¥0.90')
  const averageCard = summary.locator(':scope > div').filter({ hasText: '日均实收' })
  await expect(averageCard).toContainText('¥10.90')
  await expect(averageCard).toContainText('按 1 个有订单的营业日计算')
  await expect(page.locator('.daily-report-chart-legend')).toContainText('法定假日')

  const reportDate = reportingCreatedAt.slice(0, 10)
  const [year, month] = reportDate.slice(0, 7).split('-').map(Number)
  const daysInMonth = new Date(Date.UTC(year!, month!, 0)).getUTCDate()
  await expect(page.locator('.daily-report-bar-row')).toHaveCount(daysInMonth)
  await expect(page.locator(`.daily-report-bar-row:has(time[datetime="${reportDate}"])`)).toHaveAttribute('aria-label', new RegExp(`^${reportDate} · ¥10\\.90`))

  const monthInput = page.getByLabel('选择月份', { exact: true })
  const currentMonth = `${year}-${String(month).padStart(2, '0')}`
  const previous = new Date(Date.UTC(year!, month! - 2, 1))
  const previousMonth = `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, '0')}`
  await page.getByRole('button', { name: '上个月', exact: true }).click()
  await expect(monthInput).toHaveValue(previousMonth)
  await page.getByRole('button', { name: '下个月', exact: true }).click()
  await expect(monthInput).toHaveValue(currentMonth)

  const custom = page.locator('.daily-report-custom')
  await custom.getByLabel('开始日期', { exact: true }).fill(reportDate)
  await custom.getByLabel('结束日期', { exact: true }).fill(reportDate)
  await custom.getByRole('button', { name: '查看', exact: true }).click()
  await expect(page.locator('.daily-report-period-label')).toContainText(new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(`${reportDate}T12:00:00Z`)))
  await expect(page.locator('.daily-report-bar-row')).toHaveCount(1)
  await expect(summary).toContainText('¥10.90')

  await custom.getByLabel('开始日期', { exact: true }).fill('2026-10-01')
  await custom.getByLabel('结束日期', { exact: true }).fill('2026-10-01')
  await custom.getByRole('button', { name: '查看', exact: true }).click()
  const holidayBar = page.locator('.daily-report-bar-row').filter({ has: page.locator('time[datetime="2026-10-01"]') })
  await expect(holidayBar).toHaveClass(/is-holiday/)
  await expect(holidayBar.locator('.daily-report-day-marker')).toHaveText('国庆')
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }

  await page.getByRole('button', { name: '返回经营数据', exact: true }).click()
  await expect(page.getByRole('heading', { name: '经营数据', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/view=reports/)
})

test('daily report day opens business data for that date', async ({ page }) => {
  await mockApi(page, { partialRefund: true, grants: ['store:counter:read', 'store:counter_session:read', 'store:counter_order:read', 'store:order:read'] })
  await login(page, '/', 'tables')
  await page.getByRole('navigation').getByRole('button', { name: '经营数据', exact: true }).click()
  await page.getByRole('button', { name: '日线报表', exact: true }).click()

  const reportDate = reportingCreatedAt.slice(0, 10)
  await page.locator(`.daily-report-bar-row:has(time[datetime="${reportDate}"])`).click()

  await expect(page).toHaveURL(/view=reports/)
  await expect(page.getByRole('heading', { name: '经营数据', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '按天', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('选择日期', { exact: true })).toHaveValue(reportDate)
  await expect(page.locator('.report-date-range')).toHaveCount(0)
  await expect(page.locator('.report-financials').locator('.report-amount-row').filter({ hasText: '订单金额' })).toContainText('¥16.80')
})

test('saved reporting day adapts report month range and daily report cycle', async ({ page }) => {
  await mockApi(page)
  await login(page, '/', 'tables')
  await page.getByRole('navigation').getByRole('button', { name: '我的', exact: true }).click()
  const reportingDaySelect = page.getByLabel('统计日', { exact: true })
  await reportingDaySelect.selectOption('10')
  await expect(reportingDaySelect).toHaveValue('10')

  const storeBusinessDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - 6 * 60 * 60 * 1000))
  const [year, month, day] = storeBusinessDate.split('-').map(Number)
  const lastDay = (valueYear: number, valueMonth: number) => new Date(Date.UTC(valueYear, valueMonth, 0)).getUTCDate()
  const effectiveCutoff = Math.min(10, lastDay(year!, month!))
  let startYear = year!
  let startMonth = month!
  if (day! < effectiveCutoff) {
    startMonth -= 1
    if (startMonth === 0) { startMonth = 12; startYear -= 1 }
  }
  const startDate = `${startYear}-${String(startMonth).padStart(2, '0')}-${String(Math.min(10, lastDay(startYear, startMonth))).padStart(2, '0')}`
  const nextYear = startMonth === 12 ? startYear + 1 : startYear
  const nextMonth = startMonth === 12 ? 1 : startMonth + 1
  const nextStart = new Date(Date.UTC(nextYear, nextMonth - 1, Math.min(10, lastDay(nextYear, nextMonth))))
  const rangeEnd = nextStart.toISOString().slice(0, 10)
  nextStart.setUTCDate(nextStart.getUTCDate() - 1)
  const endDate = nextStart.toISOString().slice(0, 10)
  const shortDate = (key: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', month: '2-digit', day: '2-digit' }).format(new Date(`${key}T12:00:00Z`))

  await page.getByRole('navigation').getByRole('button', { name: '经营数据', exact: true }).click()
  await page.getByRole('button', { name: '按月', exact: true }).click()
  await expect(page.getByLabel('选择月份', { exact: true })).toHaveValue(startDate.slice(0, 7))
  await expect(page.locator('.report-window-label')).toContainText(`${shortDate(startDate)} 06:00 - ${shortDate(rangeEnd)} 05:59`)

  await page.getByRole('button', { name: '日线报表', exact: true }).click()
  await expect(page.getByLabel('选择月份', { exact: true })).toHaveValue(startDate.slice(0, 7))
  await expect(page.locator('.daily-report-period-label')).toContainText(`${startDate} — ${endDate}`)
})

test('kitchen-only staff toggle sold-out products with product edit permission', async ({ page }) => {
  const requests = await mockApi(page, { grants: ['store:product:read', 'store:product:update'] })
  await login(page, '/?view=cashier')
  const nav = page.getByRole('navigation')
  await expect(nav.getByRole('button')).toHaveText(['厨房', '我的'])
  await expect(nav.getByRole('button', { name: '厨房', exact: true })).toHaveAttribute('aria-current', 'page')
  for (const name of ['新增商品', '删除', '管理规格', '分类管理', '确认结账']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '编辑', exact: true })).toBeVisible()
  await expect(page.getByText('已上架', { exact: true })).toHaveCount(0)
  await expect(page.locator('.catalog-label-print-flag')).toHaveText('不打印标签')
  await expect(page.locator('.catalog-print-flag')).toHaveText('打印厨房联')
  await page.getByRole('button', { name: '售罄', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '恢复', exact: true })).toBeVisible()
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  expect(requests.some((request) => request.path.endsWith('/operations/products/availability'))).toBe(false)
  expect(requests.filter((request) => request.path.startsWith('/api/v1/store/')).every((request) => /\/operations\/products(?:[/?]|$)/.test(request.path))).toBe(true)
})

test('kitchen edit stays available for core products without extension fields', async ({ page }) => {
  await mockApi(page, { grants: ['store:product:read', 'store:product:update'], extensionEditable: false })
  await login(page, '/?view=kitchen')
  const edit = page.getByRole('button', { name: '编辑', exact: true })
  await expect(edit).toBeVisible()
  await edit.click()
  await expect(page.getByRole('dialog')).toContainText('API product')
  await expect(page.getByRole('button', { name: '售罄', exact: true })).toHaveCount(0)
})

test('catalog operators always see restore all beside add product', async ({ page }) => {
  await mockApi(page, { grants: ['store:product:read', 'store:product:create'] })
  await login(page, '/?view=kitchen')
  const restoreAll = page.getByRole('button', { name: /全部恢复/ })
  const addProduct = page.getByRole('button', { name: '新增商品', exact: true })
  await expect(restoreAll).toBeVisible()
  await expect(restoreAll).toBeDisabled()
  await expect(addProduct).toBeVisible()
  expect((await addProduct.boundingBox())!.x).toBeLessThan((await restoreAll.boundingBox())!.x)
})

test('kitchen product card toggles availability directly and shows every specification price', async ({ page }) => {
  const requests = await mockApi(page, { kitchenPrint: true, specifications: [
    { uuid: '00000000-0000-4000-8000-000000000008', name: '小份', price: 1290, status: 'active', sort: 1 },
    { uuid: '00000000-0000-4000-8000-000000000009', name: '大份', price: 1690, status: 'active', sort: 0 },
  ] })
  await login(page, '/?view=kitchen')
  await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
  const card = page.locator('.catalog-product-card')
  const addProduct = page.getByRole('button', { name: '新增商品', exact: true })
  const restoreAll = page.getByRole('button', { name: '全部恢复', exact: true })
  await expect(addProduct).toBeVisible()
  await expect(restoreAll).toBeVisible()
  expect((await addProduct.boundingBox())!.x).toBeLessThan((await restoreAll.boundingBox())!.x)
  await expect(restoreAll).toBeDisabled()
  await expect(card.getByRole('button', { name: '编辑', exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: '删除', exact: true })).toHaveCount(0)
  await expect(card.locator('.catalog-product-actions > button')).toHaveText(['编辑', '管理规格', '售罄'])
  await expect(card.getByText('已上架', { exact: true })).toHaveCount(0)
  await expect(card.locator('.catalog-label-print-flag')).toHaveText('打印标签')
  await expect(card.locator('.catalog-print-flag')).toHaveText('打印厨房联')
  await expect(card.locator('.catalog-product-price')).toHaveText([/大份\s*¥16\.90/, /小份\s*¥12\.90/])
  await expect(card.getByText('在售', { exact: true })).toHaveClass(/is-positive/)
  await card.getByRole('button', { name: '售罄', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(card.getByText('已售罄', { exact: true })).toHaveClass(/is-negative/)
  await expect(card.getByRole('button', { name: '恢复', exact: true })).toBeVisible()
  await expect(restoreAll).toBeEnabled()
  await restoreAll.click()
  await expect(card.getByText('在售', { exact: true })).toHaveClass(/is-positive/)
  expect(requests.filter((request) => request.method === 'PUT' && request.path.endsWith(`/operations/products/${productId}`)).map((request) => request.body)).toEqual([
    { commandUuid: expect.any(String), version, isSoldout: true },
    { commandUuid: expect.any(String), version, isSoldout: false },
  ])
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})

test('kitchen multi-spec products record sold-out specifications in product settings', async ({ page }) => {
  const smallSpecId = '00000000-0000-4000-8000-000000000008'
  const largeSpecId = '00000000-0000-4000-8000-000000000009'
  const requests = await mockApi(page, { specifications: [
    { uuid: largeSpecId, name: '大份', price: 1690, status: 'active', sort: 0 },
    { uuid: smallSpecId, name: '小份', price: 1290, status: 'active', sort: 1 },
  ] })
  await login(page, '/?view=kitchen')
  const card = page.locator('.catalog-product-card')
  const small = card.locator('.catalog-product-price').filter({ hasText: '小份' })
  const large = card.locator('.catalog-product-price').filter({ hasText: '大份' })
  const productUpdates = () => requests.filter((request) => request.method === 'PUT' && request.path.endsWith(`/operations/products/${productId}`)).map((request) => request.body!)

  await expect(small.getByRole('button', { name: '售罄 小份', exact: true })).toBeVisible()
  await expect(large.getByRole('button', { name: '售罄 大份', exact: true })).toBeVisible()
  await expect(small.getByRole('button', { name: '下架 小份', exact: true })).toHaveCount(0)
  await expect(large.getByRole('button', { name: '下架 大份', exact: true })).toHaveCount(0)
  await small.getByRole('button', { name: '售罄 小份', exact: true }).click()
  await expect(small).toHaveClass(/is-soldout/)
  await expect(small.getByText('已售罄', { exact: true })).toBeVisible()
  await expect(small.getByRole('button', { name: '取消售罄 小份', exact: true })).toBeVisible()
  await expect(large).not.toHaveClass(/is-soldout/)
  await expect.poll(productUpdates).toHaveLength(1)
  expect(productUpdates()[0]).toEqual({ commandUuid: expect.stringMatching(/^[0-9a-f-]{36}$/), version, settings: { soldOutSpecificationUuids: [smallSpecId] } })
  expect(productUpdates()[0]).not.toHaveProperty('isSoldout')
  expect(requests.some((request) => request.path.includes(`/specifications/${smallSpecId}`))).toBe(false)

  await small.getByRole('button', { name: '取消售罄 小份', exact: true }).click()
  await expect(small).not.toHaveClass(/is-soldout/)
  await expect(small.getByText('已售罄', { exact: true })).toHaveCount(0)
  await expect(small.getByRole('button', { name: '售罄 小份', exact: true })).toBeVisible()
  await expect.poll(productUpdates).toHaveLength(2)
  expect(productUpdates()[1]).toEqual({ commandUuid: expect.stringMatching(/^[0-9a-f-]{36}$/), version, settings: { soldOutSpecificationUuids: [] } })
  expect(requests.some((request) => request.path.includes(`/specifications/${largeSpecId}`))).toBe(false)
})

test('unlisted kitchen products show a top-right stamp, sort last, and filter from the toolbar', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/v1/store/**/products?**', (route) => operationalList(route, [
    { uuid: productId, name: 'Listed later', category: { uuid: categoryId }, status: 'active', sortOrder: 20 },
    { uuid: '00000000-0000-4000-8000-000000000012', name: 'Unlisted first by sort', category: { uuid: categoryId }, status: 'inactive', sortOrder: 0 },
    { uuid: '00000000-0000-4000-8000-000000000013', name: 'Listed first', category: { uuid: categoryId }, status: 'active', sortOrder: 10 },
  ]))
  await login(page, '/?view=kitchen')

  const cards = page.locator('.catalog-product-card')
  await expect(cards.locator('.catalog-product-info h2')).toHaveText(['Listed first', 'Listed later', 'Unlisted first by sort'])
  const unlisted = cards.filter({ hasText: 'Unlisted first by sort' })
  await expect(unlisted).toHaveClass(/is-unlisted/)
  const stamp = unlisted.locator('.catalog-unlisted-stamp')
  await expect(stamp).toHaveText('已下架')
  expect(await stamp.evaluate((element) => getComputedStyle(element).transform)).not.toBe('none')

  const cardBox = await unlisted.boundingBox()
  const stampBox = await stamp.boundingBox()
  expect(cardBox).not.toBeNull()
  expect(stampBox).not.toBeNull()
  expect(stampBox!.x).toBeGreaterThan(cardBox!.x + cardBox!.width / 2)
  expect(stampBox!.y).toBeLessThan(cardBox!.y + 40)

  const unlistedFilter = page.locator('.catalog-unlisted-filter')
  const restoreAll = page.getByRole('button', { name: '全部恢复', exact: true })
  await expect(unlistedFilter).toContainText('已下架')
  await expect(unlistedFilter.locator('.catalog-unlisted-count')).toHaveText('1')
  expect((await restoreAll.boundingBox())!.x).toBeLessThan((await unlistedFilter.boundingBox())!.x)
  await unlistedFilter.click()
  await expect(unlistedFilter).toHaveClass(/is-active/)
  await expect(cards).toHaveCount(1)
  await expect(cards.locator('.catalog-product-info h2')).toHaveText(['Unlisted first by sort'])
  await unlistedFilter.click()
  await expect(cards).toHaveCount(3)
})

test('kitchen sold-out count sits beside the unlisted filter and filters the list on click', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/v1/store/**/products?**', (route) => operationalList(route, [
    { uuid: productId, name: 'Available dish', category: null, status: 'active', isSoldout: false },
    { uuid: '00000000-0000-4000-8000-000000000012', name: 'Sold out dish', category: null, status: 'active', isSoldout: true },
    { uuid: '00000000-0000-4000-8000-000000000013', name: 'Unlisted dish', category: null, status: 'inactive', isSoldout: false },
  ]))
  await login(page, '/?view=kitchen')
  const cards = page.locator('.catalog-product-card')
  const unlistedFilter = page.locator('.catalog-unlisted-filter')
  const soldoutFilter = page.locator('.catalog-soldout-filter')
  await expect(cards).toHaveCount(3)
  await expect(soldoutFilter).toContainText('已售罄')
  await expect(soldoutFilter.locator('.catalog-soldout-count')).toHaveText('1')
  expect((await soldoutFilter.boundingBox())!.x).toBeLessThan((await unlistedFilter.boundingBox())!.x)
  await expect.poll(() => page.locator('.catalog-toolbar').evaluate((element) => getComputedStyle(element).flexWrap)).toBe('nowrap')

  await soldoutFilter.click()
  await expect(soldoutFilter).toHaveClass(/is-active/)
  await expect(cards).toHaveCount(1)
  await expect(cards.locator('.catalog-product-info h2')).toHaveText(['Sold out dish'])
  await expect(page.locator('.catalog-category-filters')).toHaveCount(0)

  await unlistedFilter.click()
  await expect(unlistedFilter).toHaveClass(/is-active/)
  await expect(soldoutFilter).not.toHaveClass(/is-active/)
  await expect(cards).toHaveCount(1)
  await expect(cards.locator('.catalog-product-info h2')).toHaveText(['Unlisted dish'])

  await soldoutFilter.click()
  await expect(unlistedFilter).not.toHaveClass(/is-active/)
  await expect(cards.locator('.catalog-product-info h2')).toHaveText(['Sold out dish'])

  await soldoutFilter.click()
  await expect(cards).toHaveCount(3)
})

test('cashier staff land on dining without product configuration, fulfillment or payment', async ({ page }) => {
  const requests = await mockApi(page, { grants: ['store:counter_session:read', 'store:counter_session:update', 'store:counter_session:end', 'store:counter_order:read', 'store:counter_order:create', 'store:counter_order:replace', 'store:order:read'] })
  await page.route('**/counter-operations/counters?**', (route) => route.fulfill({ json: { code: 0, data: { items: [], total: 0, page: 1, hasNext: false } } }))
  await page.route('**/trade-orders?**', (route) => route.fulfill({ json: { code: 0, data: { items: [], total: 0, page: 1, limit: 30, hasNext: false } } }))
  await login(page, '/?view=kitchen', 'tables')
  const nav = page.getByRole('navigation')
  await expect(nav.getByRole('button')).toHaveText(['收银', '交易订单', '经营数据', '我的'])
  await expect(nav.getByRole('button', { name: '收银', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: '安排好每一张桌台', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '桌台配置', exact: true })).toHaveCount(0)
  await nav.getByRole('button', { name: '门店订单（只读）', exact: true }).click()
  await expect(page.getByRole('heading', { name: '静候下一笔好生意', exact: true })).toBeVisible()
  for (const name of ['接单', '拒单', '完成履约', '核销', '确认结账']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
  expect(requests.some((request) => /products|specifications|payment|refund/.test(request.path))).toBe(false)
})

test('dual workspace grants land on dining and allow switching to the kitchen', async ({ page }) => {
  await mockApi(page, { grants: ['store:product:read', 'store:counter_session:read'] })
  await page.route('**/counter-operations/counters?**', (route) => route.fulfill({ json: { code: 0, data: { items: [], total: 0, page: 1, hasNext: false } } }))
  await login(page, '/?view=kitchen', 'tables')
  const nav = page.getByRole('navigation')
  await expect(nav.getByRole('button', { name: '收银', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: '安排好每一张桌台', exact: true })).toBeVisible()
  await nav.getByRole('button', { name: '厨房', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'API product', exact: true })).toBeVisible()
})

test('reconnecting a store discards the selected workspace and uses fresh grants', async ({ page }) => {
  const grants = ['store:product:read', 'store:counter:read']
  const requests = await mockApi(page, { grants })
  await login(page, '/?view=kitchen')
  await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
  await page.getByRole('button', { name: '切换门店', exact: true }).click()
  grants.splice(0, grants.length, 'store:counter_order:read')
  const before = requests.length
  await page.getByRole('button', { name: 'Contract store S1', exact: true }).click()
  await expect(page.getByRole('navigation')).toBeVisible()
  const nav = page.getByRole('navigation')
  await expect(nav.getByRole('button')).toHaveText(['交易订单', '经营数据', '我的'])
  await expect(nav.getByRole('button', { name: '门店订单（只读）', exact: true })).toHaveAttribute('aria-current', 'page')
  await nav.getByRole('button', { name: '经营数据', exact: true }).click()
  await expect(page.locator('.report-hero')).toBeVisible()
  expect(requests.slice(before).some((request) => /products/.test(request.path))).toBe(false)
})

test('another store scopes and job labels cannot unlock a workspace through its URL', async ({ page }) => {
  const requests = await mockApi(page)
  await page.route('**/api/v1/app/users/me', (route) => route.fulfill({ json: { code: 0, data: { uuid: storeId, username: 'contract-staff', roles: ['ROLE_USER', 'store_counter_session_operator', 'store_counter_order_editor'] } } }))
  await page.route('**/api/v1/app/authorization/me', (route) => route.fulfill({ json: { code: 0, data: { permissions: ['store:product:read', 'store:counter_session:read'], storeScopes: { 'store:product:read': [productId], 'store:counter_session:read': [productId] } } } }))
  await login(page, '/?view=cashier')
  await expect(page.getByRole('navigation').getByRole('button')).toHaveText(['我的'])
  await expect(page.getByText('当前门店未授权厨房、桌台或订单功能', { exact: false })).toBeVisible()
  expect(requests.some((request) => request.path.startsWith('/api/v1/store/'))).toBe(false)
})

test('the customer payment entry ignores staff view preferences and never calls staff APIs', async ({ page }) => {
  const requests = await mockApi(page)
  await page.goto('/payment.html?view=cashier')
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(page.getByLabel('账号', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '确认付款', exact: true })).toHaveCount(0)
  expect(requests).toEqual([])
})

test('catalog operating fields and raster image uploads save through one versioned staff command', async ({ page }) => {
  const requests = await mockApi(page)
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
  const listedRecommendation = page.locator('.catalog-product-card .recommendation-thumbs-control')
  await expect(listedRecommendation.locator('svg')).toHaveCount(5)
  await expect(listedRecommendation.locator('svg.is-active')).toHaveCount(0)
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByLabel('商品副标题', { exact: true }).fill('Lunch special')
  await expect(page.getByLabel('商品描述', { exact: true })).toHaveCount(0)
  await page.getByRole('dialog').getByRole('group', { name: '推荐度', exact: true }).getByRole('button', { name: '推荐度 2/5', exact: true }).click()
  await page.locator('.resource-editor input[type=file]').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64') })
  await page.getByRole('switch', { name: '打印小票', exact: true }).click()
  await page.getByRole('switch', { name: '不打印厨房联', exact: true }).click()
  await page.locator('.editor-advanced summary').click()
  await page.getByLabel('排序值', { exact: true }).fill('5')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const save = requests.find((request) => request.method === 'PUT')!
  expect(save.body).toMatchObject({ subtitle: 'Lunch special', sortOrder: 5, recommendationLevel: 2, kitchenPrinterEnable: true, settings: { kitchenTicketDisabled: true }, startSaleTime: '', endSaleTime: '', coverImageUuid: counterId, version, commandUuid: expect.any(String) })
  expect(save.body).not.toHaveProperty('kitchenTicketDisabled')
  expect(save.body).not.toHaveProperty('description')
  const imageUpload = requests.find((request) => request.path.endsWith('/operations/images'))
  expect(imageUpload).toBeDefined()
  expect(imageUpload?.rawBody).toContain('name="storage"\r\n\r\nqiniu')
  await expect(page.locator('.catalog-product-info')).toContainText('Lunch special')
  await expect(page.locator('.catalog-product-card .recommendation-thumbs-control button.is-active')).toHaveCount(2)
})

test('store staff can change their password from account settings', async ({ page }) => {
  const requests = await mockApi(page)
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '我的', exact: true }).click()
  await page.getByRole('button', { name: '修改密码', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('当前密码', { exact: true }).fill('test-only-password')
  await dialog.getByLabel('新密码', { exact: true }).fill('new-password')
  await dialog.getByLabel('再次输入新密码', { exact: true }).fill('different-password')
  await dialog.getByRole('button', { name: '修改密码', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('两次输入的新密码不一致')
  await dialog.getByLabel('再次输入新密码', { exact: true }).fill('new-password')
  await dialog.getByRole('button', { name: '修改密码', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '密码已修改' })).toBeVisible()
  expect(requests.find((request) => request.path === '/api/v1/app/users/change-password')?.body).toEqual({
    currentPassword: 'test-only-password',
    newPassword: 'new-password',
  })
})

test('password changes report an incorrect current password without closing the form', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/v1/app/users/change-password', (route) => route.fulfill({ status: 400, json: { code: 400, message: 'Current password is incorrect.' } }))
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '我的', exact: true }).click()
  await page.getByRole('button', { name: '修改密码', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('当前密码', { exact: true }).fill('wrong-password')
  await dialog.getByLabel('新密码', { exact: true }).fill('new-password')
  await dialog.getByLabel('再次输入新密码', { exact: true }).fill('new-password')
  await dialog.getByRole('button', { name: '修改密码', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('当前密码不正确')
  await expect(dialog).toBeVisible()
})

test('catalog recommendation thumbs update directly from the product list', async ({ page }) => {
  const requests = await mockApi(page)
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
  const recommendation = page.locator('.catalog-product-card .recommendation-thumbs-control')

  await recommendation.getByRole('button', { name: '推荐度 3/5', exact: true }).click()
  await expect.poll(() => requests.filter((request) => request.method === 'PUT').length).toBe(1)
  const setLevel = requests.filter((request) => request.method === 'PUT')[0]!
  expect(setLevel.body).toMatchObject({ recommendationLevel: 3, version, commandUuid: expect.any(String) })
  await expect(recommendation.locator('button.is-active')).toHaveCount(3)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await recommendation.getByRole('button', { name: '推荐度 3/5', exact: true }).click()
  await expect.poll(() => requests.filter((request) => request.method === 'PUT').length).toBe(2)
  const clearLevel = requests.filter((request) => request.method === 'PUT')[1]!
  expect(clearLevel.body).toMatchObject({ recommendationLevel: 0, version, commandUuid: expect.any(String) })
  await expect(recommendation.locator('button.is-active')).toHaveCount(0)
})

test('product editing remains compatible with a backend that omits the kitchen ticket setting', async ({ page }) => {
  const requests = await mockApi(page, { kitchenTicketDisabledSupported: false })
  await login(page)
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await expect(page.getByRole('switch', { name: '不打印厨房联', exact: true })).toHaveCount(0)
  await page.getByLabel('商品名称', { exact: true }).fill('Older backend edit')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Older backend edit', exact: true })).toBeVisible()
  const save = requests.find((request) => request.method === 'PUT')!
  expect(save.body).not.toHaveProperty('settings')
})

test('product editor previews the existing cover image', async ({ page }) => {
  await mockApi(page, { productCover: '/uploads/test-image.png' })
  await page.route('**/uploads/**', (route) => route.fulfill({
    status: 200,
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64'),
  }))
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  const preview = page.locator('.product-image-preview img')
  await expect(preview).toBeVisible()
  await expect(preview).toHaveAttribute('src', '/uploads/test-image.png')
})

test('restore all updates every sold-out product through the product edit endpoint', async ({ page }) => {
  const requests = await mockApi(page, { grants: ['store:product:read', 'store:product:update'], productCount: 31, soldOut: true })
  await login(page, '/?view=kitchen')
  await expect(page.locator('.catalog-product-card')).toHaveCount(31)
  const restoreAll = page.getByRole('button', { name: '全部恢复', exact: true })
  await expect(restoreAll).toBeEnabled()
  await restoreAll.click()
  await expect(page.getByText('已售罄', { exact: true })).toHaveCount(0)
  await expect(restoreAll).toBeDisabled()
  const updates = requests.filter((request) => request.method === 'PUT' && request.path.includes('/operations/products/')).map((request) => request.body!)
  expect(updates).toHaveLength(31)
  expect(updates.every((body) => body.isSoldout === false && body.version === version && typeof body.commandUuid === 'string')).toBe(true)
  expect(requests.some((request) => request.path.endsWith('/operations/products/availability'))).toBe(false)
})

test('availability conflicts remain visible without hiding the product form', async ({ page }) => {
  await mockApi(page)
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
  await page.route('**/operations/products/*', (route) => route.fulfill({ status: 409, json: { code: 409, message: 'stale_record' } }))
  await page.getByRole('button', { name: '售罄', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('记录已变化')
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByLabel('商品名称', { exact: true }).fill('Conflict input')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('记录已变化')
  await expect(page.getByLabel('商品名称', { exact: true })).toHaveValue('Conflict input')
})

test('order details expose operational state without fulfillment or payment commands', async ({ page }) => {
  const requests = await mockApi(page, { orderOperations: true })
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '门店订单（只读）', exact: true }).click()
  await page.getByRole('button', { name: '查看', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('API product')
  await expect(page.getByRole('dialog')).toContainText('paid')
  await expect(page.getByRole('dialog')).toContainText('下单时间')
  await expect(page.getByRole('dialog')).toContainText('支付时间')
  for (const name of ['接单', '拒单', '完成履约', '核销', '确认结账']) await expect(page.getByRole('dialog').getByRole('button', { name, exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '确认结账', exact: true })).toHaveCount(0)
  expect(requests.some((request) => /payment|refund|manage/.test(request.path))).toBe(false)
})

test('trade orders default to paid and filter by table and date range', async ({ page }) => {
  await mockApi(page, { orderOperations: true })
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '门店订单（只读）', exact: true }).click()

  const filters = page.locator('.trade-order-filters')
  const filterToggle = page.getByRole('button', { name: '交易订单筛选', exact: true })
  await expect(filters).toHaveCount(0)
  await expect(filterToggle).toHaveAttribute('aria-expanded', 'false')
  await filterToggle.click()
  await expect(filters).toBeVisible()
  await expect(filterToggle).toHaveAttribute('aria-expanded', 'true')
  const paid = filters.getByRole('button', { name: '已付款', exact: true })
  const refunded = filters.getByRole('button', { name: '已退款', exact: true })
  const confirmed = filters.getByRole('button', { name: '已确认', exact: true })
  await expect(paid).toHaveAttribute('aria-pressed', 'true')
  await expect(refunded).toHaveAttribute('aria-pressed', 'false')
  await expect(confirmed).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.workspace-order-list article')).toHaveCount(1)
  const card = page.locator('.workspace-order-list article')
  await expect(card.locator('.order-card-reference')).toContainText('订单号')
  await expect(card.locator('.order-card-reference')).toContainText(`#${orderId.slice(0, 8).toUpperCase()}-01`)
  await expect(card.locator('.order-card-reference')).toContainText('#00000000')
  await expect(card.locator('.order-card-table h2')).toHaveText('Real A01')
  await expect(card.locator('.order-card-table')).toContainText('下单时间')
  await expect(card.locator('.order-card-table')).toContainText('支付时间')

  const table = filters.getByLabel('台号', { exact: true })
  await expect(table.getByRole('option', { name: 'Real A01', exact: true })).toHaveCount(1)
  await table.selectOption('A01')
  await expect(page.locator('.workspace-order-list article')).toHaveCount(1)

  const reportDate = reportingCreatedAt.slice(0, 10)
  const startDate = filters.getByLabel('开始日期', { exact: true })
  const endDate = filters.getByLabel('结束日期', { exact: true })
  await expect(startDate).toHaveValue(reportDate)
  await expect(endDate).toHaveValue(reportDate)
  const previous = new Date(`${reportDate}T12:00:00Z`)
  previous.setUTCDate(previous.getUTCDate() - 1)
  await startDate.fill(previous.toISOString().slice(0, 10))
  await expect(page.locator('.workspace-order-list article')).toHaveCount(1)
  await endDate.fill('1999-12-31')
  await expect(page.getByRole('heading', { name: '没有匹配的记录', exact: true })).toBeVisible()
  await expect(page.locator('.workspace-order-list article')).toHaveCount(0)
  await startDate.fill(reportDate)
  await endDate.fill(reportDate)
  await expect(page.locator('.workspace-order-list article')).toHaveCount(1)

  await paid.click()
  await expect(paid).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.workspace-order-list article')).toHaveCount(0)
  await refunded.click()
  await expect(refunded).toHaveAttribute('aria-pressed', 'true')
  // The live-order fixture has no refunded order, so selecting it alone stays empty.
  await expect(page.locator('.workspace-order-list article')).toHaveCount(0)
  await filters.getByRole('button', { name: '重置筛选', exact: true }).click()
  await expect(paid).toHaveAttribute('aria-pressed', 'true')
  await expect(refunded).toHaveAttribute('aria-pressed', 'false')
  await expect(table).toHaveValue('')
  await expect(startDate).toHaveValue(reportDate)
  await expect(endDate).toHaveValue(reportDate)
  await expect(page.locator('.workspace-order-list article')).toHaveCount(1)
})

test('confirmed orders can be cancelled from the trade order list', async ({ page }) => {
  const requests = await mockApi(page, { confirmedOrder: true, cancelAccess: true, freshCancelVersion: true })
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '门店订单（只读）', exact: true }).click()
  await page.getByRole('button', { name: '交易订单筛选', exact: true }).click()
  await page.locator('.trade-order-filters').getByRole('button', { name: '已确认', exact: true }).click()

  const card = page.locator('.workspace-order-list article')
  await expect(card).toContainText('已确认')
  await card.getByRole('button', { name: '取消订单', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: '确认取消这笔订单？' })
  await expect(dialog.getByLabel('取消原因')).toHaveValue('收银端取消已确认订单')
  await dialog.getByRole('button', { name: '确认取消', exact: true }).click()

  await expect.poll(() => requests.filter((request) => request.path.endsWith('/orders/cancel')).length).toBe(1)
  expect(requests.find((request) => request.path.endsWith('/orders/cancel'))?.body).toEqual({
    version: 'b'.repeat(64),
    orderUuid: orderId,
    reason: '收银端取消已确认订单',
    commandUuid: expect.any(String),
  })
  await expect(card).toHaveCount(0)
})

test('trade order cancellation releases a linked invoice before cancelling', async ({ page }) => {
  const requests = await mockApi(page, { confirmedInvoiceOrder: true, cancelAccess: true })
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '门店订单（只读）', exact: true }).click()
  await page.getByRole('button', { name: '交易订单筛选', exact: true }).click()
  await page.locator('.trade-order-filters').getByRole('button', { name: '已确认', exact: true }).click()

  const card = page.locator('.workspace-order-list article')
  await card.getByRole('button', { name: '取消订单', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '确认取消这笔订单？' })
  await dialog.getByRole('button', { name: '确认取消', exact: true }).click()

  await expect.poll(() => requests.filter((request) => request.path.endsWith('/payment/close') || request.path.endsWith('/orders/cancel')).length).toBe(2)
  const writes = requests.filter((request) => request.path.endsWith('/payment/close') || request.path.endsWith('/orders/cancel'))
  expect(writes.map((request) => request.path)).toEqual([
    `/api/v1/store/${storeId}/trade-orders/${tradeOrderId}/payment/close`,
    `/api/v1/store/${storeId}/counter-operations/counters/${counterId}/orders/cancel`,
  ])
  expect(writes[0]!.body).toMatchObject({ invoiceUuid: specId, reason: 'Release linked invoice before cancelling order.' })
  expect(writes[1]!.body).toMatchObject({ orderUuid: orderId, reason: '收银端取消已确认订单' })
  await expect(card).toHaveCount(0)
})

test('trade order cancellation is disabled without the cancel grant', async ({ page }) => {
  await mockApi(page, { confirmedOrder: true })
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '门店订单（只读）', exact: true }).click()
  await page.getByRole('button', { name: '交易订单筛选', exact: true }).click()
  await page.locator('.trade-order-filters').getByRole('button', { name: '已确认', exact: true }).click()

  const card = page.locator('.workspace-order-list article')
  await expect(card).toContainText('已确认')
  const cancel = card.getByRole('button', { name: '当前账号缺少取消订单权限，请联系管理员开通。', exact: true })
  await expect(cancel).toBeVisible()
  await expect(cancel).toBeDisabled()
  await card.getByRole('button', { name: '查看', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '订单明细', exact: true }).getByRole('button', { name: '当前账号缺少取消订单权限，请联系管理员开通。', exact: true })).toBeDisabled()
})

test('partial refund visibility shows confirmed amounts and read-only history on the paid order', async ({ page }) => {
  const requests = await mockApi(page, { refundAccess: true, partialRefund: true })
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '门店订单（只读）', exact: true }).click()
  await expect(page.locator('.workspace-order-list article')).toContainText('部分退款')
  await page.getByRole('button', { name: '查看', exact: true }).click()
  const details = page.locator('.order-refund-visibility')
  await expect(details).toContainText('部分退款')
  await expect(details).toContainText('¥15.90')
  await expect(details).toContainText('¥5.00')
  await expect(details).toContainText('¥10.90')
  await expect(details).toContainText('Customer request')
  await expect(details).toContainText('退款完成')
  await details.getByRole('button', { name: '刷新退款详情', exact: true }).click()
  await expect(details).toContainText('Customer request')
  expect(requests.filter((request) => request.path.endsWith('/refunds')).length).toBeGreaterThanOrEqual(2)
  expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/refund'))).toBe(false)
})

test('paid orders support a partial store refund with an entered amount', async ({ page }) => {
  const requests = await mockApi(page, { refundAccess: true })
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '门店订单（只读）', exact: true }).click()
  await page.locator('.workspace-order-list article').getByRole('button', { name: '退款', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('可退金额')
  await expect(dialog).toContainText('¥15.90')
  await dialog.getByPlaceholder('请输入退款金额').fill('5.00')
  await dialog.getByPlaceholder('请输入退款原因').fill('顾客申请部分退款')
  const submit = dialog.getByRole('button', { name: '确认退款', exact: true })
  await submit.click()
  await expect(dialog).toContainText('确认退款 ¥5.00？')
  await dialog.getByRole('button', { name: '确认', exact: true }).click()
  await expect(dialog).toContainText('退款申请已提交')
  await dialog.getByRole('button', { name: '确认', exact: true }).click()
  expect(requests.filter((request) => request.path === `/api/v1/public/orders/${tradeOrderId}/payment`).length).toBeGreaterThanOrEqual(1)
  expect(requests.find((request) => request.path === `/api/v1/store/${storeId}/trade-orders/${tradeOrderId}/refund` && request.method === 'POST')?.body).toEqual({
    amount: 500,
    reason: '顾客申请部分退款',
    idempotencyKey: expect.any(String),
  })
})

test('auditors can inspect successful store operations without receiving financial actions', async ({ page }) => {
  await mockApi(page, { readOnly: true, auditor: true })
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '我的', exact: true }).click()
  await page.getByRole('button', { name: '操作记录', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('product.update')
  await expect(page.getByRole('dialog')).toContainText(storeId)
  await expect(page.getByRole('dialog')).toContainText('不是所有历史 CRUD 或财务流水')
})

test('an empty product response never substitutes demo products', async ({ page }) => {
  await mockApi(page)
  let productRequests = 0
  await page.route('**/api/v1/store/**/products?**', (route) => {
    productRequests++
    return operationalList(route, [])
  })
  await login(page)
  await expect(page.getByRole('heading', { name: '从第一件商品开始', exact: true })).toBeVisible()
  await expect(page.getByText('鲜切吊龙', { exact: true })).toHaveCount(0)
  expect(productRequests).toBeGreaterThan(0)
})

test('inactive membership cannot enter a store and never enrolls automatically', async ({ page }) => {
  const requests = await mockApi(page, { membership: 'suspended' })
  await login(page)
  await expect(page.getByRole('alert')).toContainText('需要有效门店成员身份')
  expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/membership'))).toBe(false)
  expect(requests.some((request) => request.path.startsWith('/api/v1/store/'))).toBe(false)
})

test('missing store membership reports its specific connection step and HTTP status', async ({ page }) => {
  const requests = await mockApi(page)
  await page.route('**/api/v1/app/stores/*/membership', (route) => route.fulfill({ status: 404, json: { code: 404, message: 'Membership not found.' } }))
  await login(page)
  await expect(page.getByRole('alert')).toContainText('需要有效门店成员身份')
  await expect(page.getByRole('alert')).toContainText('门店成员检查 · HTTP 404')
  await expect(page.getByRole('navigation')).toHaveCount(0)
  expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/membership'))).toBe(false)
})

test('empty PHP authorization scopes connect safely without granting employee permissions', async ({ page }) => {
  const requests = await mockApi(page)
  await page.route('**/api/v1/app/authorization/me', (route) => route.fulfill({ json: { code: 0, data: { permissions: [], storeScopes: [] } } }))
  await login(page)
  await expect(page.getByRole('navigation')).toBeVisible()
  await expect(page.getByRole('navigation').getByRole('button')).toHaveCount(1)
  await expect(page.getByText('当前门店未授权厨房、桌台或订单功能', { exact: false })).toBeVisible()
  expect(requests.some((request) => request.path.startsWith('/api/v1/store/'))).toBe(false)
})

test('server write denial keeps the form and does not display optimistic success', async ({ page }) => {
  await mockApi(page, { denyWrite: true })
  await login(page)
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByLabel('商品名称', { exact: true }).fill('Denied update')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('没有此项门店权限')
  await expect(page.getByLabel('商品名称', { exact: true })).toHaveValue('Denied update')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'API product', exact: true })).toBeVisible()
})

test('all seven themes change rendered surfaces, controls and portal editors and survive a reload', async ({ page }) => {
  await mockApi(page)
  await login(page)
  const samples: string[][] = []
  for (const [theme, label] of [['red', '红'], ['orange', '橙'], ['yellow', '黄'], ['green', '绿'], ['blue', '蓝'], ['indigo', '靛'], ['purple', '紫']]) {
    await page.getByRole('navigation').getByRole('button', { name: '我的', exact: true }).click()
    const option = page.getByRole('group', { name: '配色方案' }).getByRole('button', { name: label, exact: true })
    await option.click()
    await expect(option).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const soft = await page.locator('.account-store-card').evaluate((element) => getComputedStyle(element).backgroundColor)
    await expect(page.locator('.workspace-nav button[aria-current] > span')).toHaveCSS('background-color', soft)
    const colors = await page.evaluate(() => ['.account-store-card', '.profile-monogram', '.live-app', '.workspace-logo', '.workspace-nav button[aria-current] > span'].map((selector) => getComputedStyle(document.querySelector(selector)!).backgroundColor))
    if (theme === 'orange' || theme === 'blue') await page.screenshot({ path: `test-results/theme-${theme}-account.png` })
    await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
    await page.getByRole('button', { name: '编辑', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    colors.push(...await page.evaluate(() => ['.resource-editor', '.editor-preview', '.editor-toggle button', '.editor-footer .adm-button-primary', '.resource-editor input'].map((selector) => getComputedStyle(document.querySelector(selector)!).backgroundColor)))
    if (theme === 'orange' || theme === 'blue') await page.screenshot({ path: `test-results/theme-${theme}-editor.png` })
    samples.push(colors)
    await page.getByRole('button', { name: '取消', exact: true }).click()
  }
  // Each surface must actually change for every theme; checking --brand alone missed the regression.
  for (let index = 0; index < samples[0]!.length; index++) expect(new Set(samples.map((colors) => colors[index])).size, `Surface ${index}: ${JSON.stringify(samples.map((colors) => colors[index]))}`).toBe(7)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'purple')
  await expect(page.getByRole('navigation')).toBeVisible()
  await page.getByRole('navigation').getByRole('button', { name: '我的', exact: true }).click()
  await expect(page.getByRole('button', { name: '紫', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('shared editor validates collapsed advanced fields and traps and restores keyboard focus', async ({ page }) => {
  const requests = await mockApi(page)
  await login(page)
  const edit = page.getByRole('button', { name: '编辑', exact: true })
  await edit.click()
  const dialog = page.getByRole('dialog')
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  const close = dialog.getByRole('button', { name: '关闭', exact: true })
  await save.focus()
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(save).toBeFocused()
  const advanced = dialog.locator('.editor-advanced summary')
  await advanced.click()
  await page.getByLabel('所属分类 UUID', { exact: true }).fill('invalid-uuid')
  await advanced.click()
  await save.click()
  await expect(dialog.locator('.editor-advanced')).toHaveAttribute('open', '')
  await expect(page.getByLabel('所属分类 UUID', { exact: true })).toBeFocused()
  expect(requests.filter((request) => request.method === 'PUT')).toHaveLength(0)
  await page.getByLabel('所属分类 UUID', { exact: true }).fill(categoryId)
  await advanced.click()
  await dialog.getByRole('switch', { name: '不打印厨房联', exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(advanced).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(edit).toBeFocused()
})

test('pending saves lock fields, cancellation and repeated submission without discarding failed input', async ({ page }) => {
  await mockApi(page)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  let writes = 0
  await page.route(`**/api/v1/store/${storeId}/operations/products/${productId}`, async (route) => {
    writes++
    await gate
    await route.fulfill({ status: 403, json: { code: 403 } })
  })
  await login(page)
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByLabel('商品名称', { exact: true }).fill('Keep my changes')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByLabel('商品名称', { exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '取消', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '关闭', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.locator('.resource-editor form').evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit() })
  release()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('没有此项门店权限')
  expect(writes).toBe(1)
  await expect(page.getByLabel('商品名称', { exact: true })).toHaveValue('Keep my changes')
  await expect(page.getByRole('button', { name: '取消', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('category and specification edits preserve payloads and table seating controls support blank and bounded values', async ({ page }) => {
  const requests = await mockApi(page)
  await login(page)
  await page.getByRole('button', { name: '分类管理', exact: true }).click()
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByLabel('分类名称', { exact: true }).fill('Updated category')
  await page.getByRole('switch', { name: '启用', exact: true }).click()
  await page.locator('.editor-advanced summary').click()
  await page.getByLabel('排序值', { exact: true }).fill('7')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(requests.find((request) => request.method === 'PUT')?.body).toEqual({ name: 'Updated category', slug: 'api-category', sortOrder: 7, enabled: false })
  await page.locator('.workspace-tabs').getByRole('button', { name: '商品', exact: true }).click()
  await page.getByRole('button', { name: '管理规格', exact: true }).click()
  await page.getByRole('button', { name: '增加规格', exact: true }).click()
  await page.getByLabel('规格名称', { exact: true }).fill('Regular')
  await page.getByLabel('规格价格 (CNY)', { exact: true }).fill('9.90')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByLabel('规格价格 (CNY)', { exact: true }).fill('12.30')
  await page.getByRole('switch', { name: '上下架状态', exact: true }).click()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  expect(requests.find((request) => request.method === 'PUT' && request.path.endsWith(`/specifications/${specId}`))?.body).toEqual({ name: 'Regular', price: 1230, status: 'inactive', sort: 0 })
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('navigation').getByRole('button', { name: '收银', exact: true }).click()
  await page.getByRole('button', { name: '桌台配置', exact: true }).click()
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByLabel('桌台名称', { exact: true }).fill('Blank capacity')
  await page.getByLabel('桌台编号', { exact: true }).fill('B01')
  await page.getByLabel('座位数', { exact: true }).fill('')
  await expect(page.getByRole('button', { name: '减少座位', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '增加座位', exact: true }).click()
  await expect(page.getByLabel('座位数', { exact: true })).toHaveValue('1')
  await page.getByLabel('座位数', { exact: true }).fill('100')
  await expect(page.getByRole('button', { name: '增加座位', exact: true })).toBeDisabled()
  await page.getByLabel('座位数', { exact: true }).fill('')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(requests.find((request) => request.method === 'PUT' && request.path.endsWith(`/counters/${counterId}`))?.body).toEqual({ name: 'Blank capacity', code: 'B01', capacity: null, sort: 0, enabled: true })
  expect(requests.filter((request) => /\/counters(?:\/|$)/.test(request.path) && ['POST', 'DELETE'].includes(request.method))).toHaveLength(0)
})

test('every resource editor keeps fixed actions reachable on small phones and centered on desktop', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockApi(page)
  await login(page)
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 740 })
    const inspect = async (resource: string) => {
      const sheet = page.locator('.resource-editor')
      const save = sheet.getByRole('button', { name: '保存', exact: true })
      await expect(save).toBeInViewport()
      const bounds = await sheet.boundingBox()
      expect(bounds!.x).toBeGreaterThanOrEqual(0)
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width)
      if (width >= 700) expect(Math.abs(bounds!.y + bounds!.height / 2 - 370)).toBeLessThan(2)
      await page.screenshot({ path: `test-results/editor-${resource}-${width}.png` })
      await sheet.locator('.sheet-scroll').evaluate((element) => { element.scrollTop = element.scrollHeight })
      await expect(save).toBeInViewport()
      expect(await sheet.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
      await sheet.getByRole('button', { name: '取消', exact: true }).click()
    }
    await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
    await page.getByRole('button', { name: '新增商品', exact: true }).click()
    await inspect('product')
    await page.getByRole('button', { name: '管理规格', exact: true }).click()
    await page.getByRole('button', { name: '增加规格', exact: true }).click()
    await inspect('specification')
    await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
    await page.getByRole('button', { name: '分类管理', exact: true }).click()
    await page.getByRole('button', { name: '新增分类', exact: true }).click()
    await inspect('category')
    await page.getByRole('navigation').getByRole('button', { name: '收银', exact: true }).click()
    await page.getByRole('button', { name: '桌台配置', exact: true }).click()
    await page.getByRole('button', { name: '编辑', exact: true }).click()
    await inspect('table')
  }
})

test('malformed records show a contract error instead of demo products', async ({ page }) => {
  await mockApi(page, { malformed: true })
  await login(page)
  await expect(page.getByRole('alert')).toContainText('后端响应不符合预期')
  await expect(page.getByText('鲜切吊龙', { exact: true })).toHaveCount(0)
})

test('expired refresh returns to login and removes loaded store data', async ({ page }) => {
  await mockApi(page)
  await login(page)
  await expect(page.getByRole('heading', { name: 'API product', exact: true })).toBeVisible()
  await page.route('**/api/v1/store/**/products?**', (route) => route.fulfill({ status: 401, json: { code: 401 } }))
  await page.route('**/api/auth/token/refresh', (route) => route.fulfill({ status: 401, json: { code: 401 } }))
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'API product', exact: true })).toHaveCount(0)
})

test('demo entry stays independent and never sends staff API requests', async ({ page }) => {
  const requests = await mockApi(page)
  await page.goto('/?mode=demo')
  await expect(page.getByRole('heading', { name: '把每一份用心，做好。' })).toBeVisible()
  expect(requests).toEqual([])
})

test('live lists load every backend page and clear data on store switching and logout', async ({ page }) => {
  const requests = await mockApi(page)
  const productPages: number[] = []
  await page.route('**/api/v1/store/**/products?**', (route) => {
    const pageNumber = Number(new URL(route.request().url()).searchParams.get('page'))
    productPages.push(pageNumber)
    return operationalList(route, [{ uuid: productId, name: `Live page ${pageNumber}`, category: null, status: 'active' }], pageNumber === 1)
  })
  await login(page)
  await expect(page.getByRole('heading', { name: 'Live page 1', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Live page 2', exact: true })).toBeVisible()
  expect([...new Set(productPages)]).toEqual([1, 2])
  await page.getByRole('button', { name: '切换门店', exact: true }).click()
  await expect(page.getByRole('heading', { name: '选择门店', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Live page 1', exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Live page 2', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  await expect.poll(() => requests.filter((request) => request.path === '/api/auth/logout').length).toBe(1)
})

test('late responses from a discarded store view cannot repopulate it', async ({ page }) => {
  await mockApi(page)
  await login(page)
  await expect(page.getByRole('heading', { name: 'API product', exact: true })).toBeVisible()
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const requested = page.waitForRequest('**/api/v1/store/**/products?**')
  await page.route('**/api/v1/store/**/products?**', async (route) => {
    await gate
    await operationalList(route, [{ uuid: productId, name: 'Late old record', category: null, status: 'active' }])
  })
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await requested
  await page.getByRole('button', { name: '切换门店', exact: true }).click()
  const returned = page.waitForResponse('**/api/v1/store/**/products?**')
  release()
  await returned
  await expect(page.getByRole('heading', { name: '选择门店', exact: true })).toBeVisible()
  await expect(page.getByText('Late old record', { exact: true })).toHaveCount(0)
})

test('cost analysis opens first and integrates fixed costs with headquarters purchase vouchers', async ({ page }) => {
  await mockApi(page, { accounting: true })
  await login(page)
  await page.getByRole('navigation').getByRole('button', { name: '成本分析', exact: true }).click()

  const tabs = page.getByRole('tab')
  await expect(tabs).toHaveText(['成本分析', '牛顺采购', '日常成本', '固定成本'])
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.cost-panel-heading h2')).toHaveText('成本分析')

  await tabs.nth(3).click()
  await page.getByLabel('成本名称', { exact: true }).fill('每日设备租金')
  await page.getByLabel(/^金额/).fill('5.00')
  await page.getByRole('combobox', { name: '计算周期', exact: true }).selectOption('daily')
  await page.getByRole('button', { name: '保存固定成本', exact: true }).click()
  await expect(page.getByText('固定成本已保存。', { exact: true })).toBeVisible()
  await expect(page.locator('.daily-cost-list').getByText('每日设备租金', { exact: true })).toBeVisible()

  await page.reload()
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
  const costGrid = page.locator('.cost-break-grid')
  await expect(costGrid.locator('> div').filter({ hasText: '本月固定成本' })).toContainText('5.00')
  await expect(costGrid.locator('> div').filter({ hasText: '本月固定成本' })).not.toContainText('CNY')
  await expect(costGrid.locator('> div').filter({ hasText: '本月日常成本' })).toContainText('23.00')
  await expect(costGrid.locator('> div').filter({ hasText: '本月肉类采购成本' })).toContainText('123.45')
  await expect(costGrid.locator('> div').filter({ hasText: '本月总成本' })).toContainText('151.45')
  await expect(costGrid.locator('> div').filter({ hasText: '本月营业额' })).toContainText('15.90')
  await expect(costGrid.locator('> div').filter({ hasText: '当前状态' })).toContainText('未到保本线')
  await expect(costGrid.locator('> div').filter({ hasText: '盈利金额' })).toContainText('0.00')
  await expect(costGrid.locator('> div').filter({ hasText: '保本差额' })).toContainText('135.55')
  await expect(page.locator('.cost-hero')).not.toContainText('CNY')
  await expect(page.getByText('已过账净额', { exact: true })).toHaveCount(0)
  await expect(page.getByText('有效草稿', { exact: true })).toHaveCount(0)

  await tabs.nth(1).click()
  await expect(page.getByText('牛顺总部送货', { exact: true })).toBeVisible()
  await expect(page.getByText('DEL-001', { exact: true })).toBeVisible()
  await expect(page.getByText('日常采购', { exact: true })).toHaveCount(0)
  await expect(page.getByText('作废采购', { exact: true })).toHaveCount(0)
  const purchaseRow = page.locator('.daily-cost-list > li').filter({ hasText: '牛顺总部送货' })
  await purchaseRow.getByRole('button', { name: '查看凭证详情', exact: true }).click()
  const voucherDialog = page.getByRole('dialog', { name: '凭证详情', exact: true })
  await expect(voucherDialog.locator('.cost-voucher-hero')).toContainText('牛顺总部送货')
  await expect(voucherDialog.locator('.cost-voucher-hero')).toContainText('J-001')
  const voucherTable = voucherDialog.locator('.cost-voucher-table').filter({ hasText: 'PURCHASE_COST' })
  await expect(voucherTable).toContainText('PURCHASE_COST')
  await expect(voucherTable).toContainText('物料采购')
  await expect(voucherDialog.locator('.cost-voucher-facts')).toContainText('DEL-001')
  await expect(voucherDialog.locator('.cost-voucher-facts')).toContainText('牛顺总部')
  const purchaseItemsTable = voucherDialog.locator('.cost-voucher-items-table')
  await expect(purchaseItemsTable.locator('thead th')).toHaveText(['品名', '数量', '单价', '小计'])
  await expect(purchaseItemsTable.locator('tbody tr').first().locator('td')).toHaveText(['牛肉', '20 kg', '6.00/kg', '120.00'])
  await expect(purchaseItemsTable.locator('.cost-voucher-freight-row')).toContainText('运费')
  await expect(purchaseItemsTable.locator('.cost-voucher-freight-row')).toContainText('3.45')
  await expect(purchaseItemsTable.locator('tfoot tr').last()).toContainText('合计')
  await expect(purchaseItemsTable.locator('tfoot tr').last()).toContainText('123.45')
  await voucherDialog.getByRole('button', { name: '关闭', exact: true }).click()

  await tabs.nth(2).click()
  await expect(page.getByText('日常采购', { exact: true })).toBeVisible()
  await expect(page.getByText('作废日常采购', { exact: true })).toHaveCount(0)
  const dailyRow = page.locator('.daily-cost-list > li').filter({ hasText: '日常采购' })
  await dailyRow.getByRole('button', { name: '查看凭证详情', exact: true }).click()
  const dailyDialog = page.getByRole('dialog', { name: '凭证详情', exact: true })
  await expect(dailyDialog.locator('.cost-voucher-hero')).toContainText('日常采购')
  await expect(dailyDialog.locator('.cost-voucher-facts')).toContainText('物料采购')
  const dailyItemsTable = dailyDialog.locator('.cost-voucher-items-table')
  await expect(dailyItemsTable.locator('thead th')).toHaveText(['品名', '数量', '单价', '小计'])
  await expect(dailyItemsTable.locator('tbody tr').first().locator('td')).toHaveText(['牛肉', '2', '—', '—'])
  await expect(dailyItemsTable.locator('tfoot')).toContainText('合计')
  await expect(dailyItemsTable.locator('tfoot')).toContainText('23.00')
  await expect(dailyDialog.locator('.cost-voucher-table').filter({ hasText: 'PURCHASE_COST' })).toBeVisible()
  await dailyDialog.getByRole('button', { name: '关闭', exact: true }).click()
})

test('redesigned workspace remains usable across phone, tablet and desktop layouts', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await mockApi(page, { storeChoices: [store, secondStore] })
  await page.route('**/api/v1/store/**/products?**', (route) => operationalList(route, [
    { uuid: productId, name: 'Fresh-cut beef', category: null, status: 'active' },
    { uuid: '00000000-0000-4000-8000-000000000012', name: 'Garden vegetables', category: null, status: 'active' },
    { uuid: '00000000-0000-4000-8000-000000000013', name: 'House broth', category: null, status: 'inactive' },
  ]))
  await page.route(`**/api/v1/store/${storeId}/operations/counters?**`, (route) => operationalList(route, Array.from({ length: 4 }, (_, index) => ({ uuid: `00000000-0000-4000-8000-00000000002${index}`, name: `Table A0${index + 1}`, code: `LONG-TABLE-CONFIGURATION-CODE-${index + 1}`, capacity: 4, sort: index, enabled: index < 3 }))))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  await page.screenshot({ path: 'test-results/ui-login.png', fullPage: true })
  await page.getByLabel('账号', { exact: true }).fill('contract-staff')
  await page.getByLabel('密码', { exact: true }).fill('test-only-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  const choice = page.getByRole('button', { name: 'Contract store S1', exact: true })
  await expect(choice).toBeVisible()
  await page.screenshot({ path: 'test-results/ui-store-selection.png', fullPage: true })
  await choice.click()
  const nav = page.getByRole('navigation')
  await expect(nav).toBeVisible()
  await nav.getByRole('button', { name: '厨房', exact: true }).click()
  await expect(page.locator('.catalog-product-card')).toHaveCount(3)
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  await expect(page.locator('.record-identity dd').first()).not.toBeVisible()
  await expect(page.getByRole('heading', { name: 'House broth', exact: true })).toBeVisible()
  await page.screenshot({ path: 'test-results/ui-catalog.png', fullPage: true })
  await page.getByRole('button', { name: '编辑', exact: true }).first().click()
  await expect(page.getByRole('dialog').getByRole('combobox', { name: '所属分类', exact: true })).toHaveValue('')
  await page.screenshot({ path: 'test-results/ui-product-form.png', fullPage: true })
  await expect(page.getByRole('dialog')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    for (const name of ['厨房', '收银', '门店订单（只读）', '经营数据', '我的']) {
      const navButton = page.getByRole('navigation').getByRole('button', { name, exact: true })
      if (name === '我的') {
        const box = await navButton.boundingBox()
        await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
      } else {
        await navButton.click()
      }
      await expect(navButton).toHaveAttribute('aria-current', 'page')
      await expect(page.locator('.workspace-skeleton')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect((await navButton.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      if (width === 390) await page.screenshot({ path: `test-results/ui-${name === '收银' ? 'tables' : name === '我的' ? 'account' : name === '厨房' ? 'products' : name === '经营数据' ? 'reports' : 'orders'}.png`, fullPage: true })
    }
  }
  await page.getByRole('navigation').getByRole('button', { name: '厨房', exact: true }).click()
  await expect(page.locator('.catalog-product-card')).toHaveCount(3)
  await page.screenshot({ path: 'test-results/ui-desktop.png', fullPage: true })
  await page.getByRole('navigation').getByRole('button', { name: '门店订单（只读）', exact: true }).click()
  await page.getByRole('button', { name: '查看', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('API product')
  await expect(page.getByRole('dialog').locator('pre')).not.toBeVisible()
  expect(errors).toEqual([])
})
