import { expect, test, type Page } from '@playwright/test'

const storeId = '10000000-0000-4000-8000-000000000001'
const counterId = '10000000-0000-4000-8000-000000000002'
const sessionId = '10000000-0000-4000-8000-000000000003'
const specId = '10000000-0000-4000-8000-000000000004'
const productId = '10000000-0000-4000-8000-000000000005'
const categoryId = '10000000-0000-4000-8000-000000000006'
const soldOutSpecId = '10000000-0000-4000-8000-000000000014'
const soldOutProductId = '10000000-0000-4000-8000-000000000015'
const drinksCategoryId = '10000000-0000-4000-8000-000000000016'
const teaProductId = '10000000-0000-4000-8000-000000000017'
const teaSpecId = '10000000-0000-4000-8000-000000000018'
const invoiceId = '10000000-0000-4000-8000-000000000007'
const excludedCategoryId = '10000000-0000-4000-8000-000000000008'
const orderId = '10000000-0000-4000-8000-000000000009'
const printRuleId = '10000000-0000-4000-8000-000000000010'
const labelPrintRuleId = '10000000-0000-4000-8000-000000000011'
const paidPrintRuleId = '10000000-0000-4000-8000-000000000012'
const confirmedPrintRuleId = '10000000-0000-4000-8000-000000000013'
const mergedOrderId = '20000000-0000-4000-8000-000000000001'
const paidOrderId = '30000000-0000-4000-8000-000000000001'
const store = { uuid: storeId, name: 'Dining contract', code: 'D1', currency: 'USD', timezone: 'UTC' }
const item = { specificationUuid: specId, productName: 'Soup', specificationName: 'Regular', quantity: 1, unitPrice: 1590, amount: 1590 }
const businessToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - 6 * 60 * 60 * 1000))
const stamp = `${businessToday}T10:00:00+00:00`

async function setup(page: Page, options: { readOnly?: boolean; sessionOnly?: boolean; conflict?: boolean; uncertain?: boolean; empty?: boolean; customerOrder?: boolean; pendingOrder?: boolean; payingOrder?: boolean; failedInvoice?: boolean; invoiceOrder?: boolean; mergedOrder?: boolean; paidOrder?: boolean; cancelFailure?: { status: number; message: string }; paymentClose?: 'success' | 'already-paid' | 'network'; paymentCloseAccess?: boolean; printAccess?: boolean; printOptions?: boolean; legacyPrintOptions?: boolean; recommended?: boolean; editOnly?: boolean; cancelOnly?: boolean; noReplace?: boolean; orderCount?: number; itemQuantity?: number; discountedOrder?: boolean; paymentHold?: boolean; restrictedDiningCatalog?: boolean; soldOutProduct?: boolean } = {}) {
  const requests: { path: string; method: string; body: Record<string, unknown> | null }[] = []
  const storeResponse = options.restrictedDiningCatalog ? {
    ...store,
    settings: {
      diningModes: {
        version: 1,
        modes: [
          {
            uuid: 'dining-mode-breakfast', name: '早餐', enabled: true,
            availability: { allDay: true, daysOfWeek: [1, 2, 3, 4, 5, 6, 7], timeWindows: [] },
            catalog: { categoryUuids: [excludedCategoryId], productUuids: [] },
            rules: [], checkoutRules: [],
          },
          {
            uuid: 'dining-mode-hotpot', name: '火锅', enabled: true,
            availability: { allDay: true, daysOfWeek: [1, 2, 3, 4, 5, 6, 7], timeWindows: [] },
            catalog: { categoryUuids: [excludedCategoryId], productUuids: [] },
            rules: [], checkoutRules: [],
          },
        ],
      },
    },
  } : store
  let revision = 0
  let session: { uuid: string; participantCount: number; notes: string; startedAt: string; revision: number } | null = options.empty ? null : { uuid: sessionId, participantCount: 3, notes: 'Birthday', startedAt: stamp, revision }
  const initialStatus = options.pendingOrder ? 'pending' : options.customerOrder ? 'confirmed' : 'completed'
  const initialQuantity = options.itemQuantity ?? 1
  const initialAmount = 1590 * initialQuantity
  let orders: { uuid: string; status: string; operationalStatus: string; paymentStatus: string | null; hasInvoice: boolean; cancelBlockedReason?: string | null; currency: string; totalAmount: number; originalAmount?: number; discountAmount?: number; discounts?: { name: string; type: string | null; amount: number }[]; notes: string; createdAt: string; items: typeof item[]; diningModeUuid: string | null; diningModeName: string | null; canReplace: boolean; canCancel: boolean }[] = options.empty ? [] : Array.from({ length: options.orderCount ?? 1 }, (_, index) => ({ uuid: `10000000-0000-4000-8000-${String(9 + index).padStart(12, '0')}`, status: initialStatus, operationalStatus: initialStatus === 'completed' ? 'fulfilled' : 'pending_validation', paymentStatus: options.payingOrder ? 'paying' : options.failedInvoice ? 'failed' : options.invoiceOrder ? 'pending' : null, hasInvoice: Boolean(options.failedInvoice || options.invoiceOrder), ...(options.failedInvoice || options.invoiceOrder ? { cancelBlockedReason: 'payment_started' } : {}), currency: 'USD', totalAmount: options.discountedOrder ? Math.max(0, initialAmount - 200) : initialAmount, ...(options.discountedOrder ? { originalAmount: initialAmount, discountAmount: 200, discounts: [{ name: '会员优惠', type: 'member_discount', amount: 200 }] } : {}), notes: '', createdAt: stamp, items: [{ ...item, quantity: initialQuantity, amount: initialAmount }], diningModeUuid: 'dining-mode-hotpot', diningModeName: '火锅', canReplace: initialStatus === 'confirmed', canCancel: initialStatus === 'pending' || initialStatus === 'confirmed' }))
  if (options.mergedOrder && orders[0]) orders.unshift({ ...orders[0], uuid: mergedOrderId, status: 'merged', operationalStatus: 'cancelled', paymentStatus: null, hasInvoice: false, canReplace: false, canCancel: false })
  if (options.paidOrder && orders[0]) orders.push({ ...orders[0], uuid: paidOrderId, status: 'confirmed', paymentStatus: 'paid', hasInvoice: true, canReplace: false, canCancel: false })
  const receipts = new Map<string, Record<string, unknown>>()
  const version = () => revision.toString(16).padStart(64, 'a')
  const newOrderUuid = () => `10000000-0000-4000-8000-${String(revision + 10).padStart(12, '0')}`
  const view = () => {
    const base = { counter: { uuid: counterId, code: 'A01', name: 'Window table', capacity: 4, enabled: true }, session,
      currency: 'USD', canEnd: session !== null && orders.every((order) => ['cancelled', 'completed'].includes(order.status)), version: version() }
    if (options.sessionOnly) return { ...base, ordersVisible: false }
    return { ...base, ordersVisible: true,
      orders, openAmount: orders.filter((order) => order.status === 'pending' || order.status === 'confirmed').reduce((sum, order) => sum + order.totalAmount, 0), orderedAmount: orders.filter((order) => order.status !== 'cancelled').reduce((sum, order) => sum + order.totalAmount, 0), openOrderCount: orders.filter((order) => order.status === 'pending' || order.status === 'confirmed').length,
      paymentHold: Boolean(options.paymentHold) }
  }
  let failed = false
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const method = request.method()
    const body = request.postDataJSON() as Record<string, unknown> | null
    requests.push({ path, method, body })
    const respond = (data: unknown) => route.fulfill({ json: { code: 0, data } })
    const list = (items: unknown[]) => respond({ items, page: Number(url.searchParams.get('page') ?? 1), total: items.length, hasNext: false })
    if (path === '/api/auth/login') return route.fulfill({ json: { access_token: 'counter-test-only', refresh_token: 'refresh-test-only', expires_in: 600 } })
    expect(request.headers().authorization).toBe('Bearer counter-test-only')
    if (path === '/api/v1/app/me/stores') return route.fulfill({ json: { code: 0, data: [{ uuid: storeId, name: storeResponse.name, code: storeResponse.code, role: 'manager' }] } })
    if (path === `/api/v1/app/stores/${storeId}`) return respond(storeResponse)
    if (path.endsWith('/membership')) return respond({ status: 'active', role: 'manager' })
    if (path.endsWith('/users/me')) return respond({ uuid: storeId, username: 'counter-staff', roles: ['ROLE_USER'] })
    if (path.endsWith('/authorization/me')) {
      const sessionActions = options.sessionOnly || options.readOnly ? ['read'] : ['read', 'update', 'end']
      const orderActions = options.sessionOnly ? [] : options.readOnly ? ['read'] : options.editOnly ? ['read', 'replace'] : options.cancelOnly ? ['read', 'cancel'] : options.noReplace ? ['read', 'create'] : ['read', 'create', 'replace', 'cancel']
      const storeScopes = {
        ...Object.fromEntries(sessionActions.map((action) => [`store:counter_session:${action}`, [storeId]])),
        ...Object.fromEntries(orderActions.map((action) => [`store:counter_order:${action}`, [storeId]])),
        ...((options.failedInvoice || options.invoiceOrder) && options.paymentCloseAccess !== false ? { 'store:order:payment_close': [storeId] } : {}),
        ...(options.printAccess !== false ? { 'store:order:print': [storeId] } : {}),
      }
      return respond({ permissions: Object.keys(storeScopes), storeScopes })
    }
    if (path.endsWith('/counter-operations/counters')) return list([view()])
    if (path.endsWith(`/counter-operations/counters/${counterId}`)) return respond(view())
    if (path.endsWith('/counter-operations/catalog')) return list([{ uuid: specId, productName: 'Soup', name: 'Regular', price: 1590, available: true, recommendationLevel: options.recommended ? 2 : 0 }])
    if (path === '/api/v1/app/products') {
      const products: Record<string, unknown>[] = [{ id: 1, uuid: productId, name: 'Soup', status: 'active', recommendationLevel: options.recommended ? 2 : 0, metadata: null, category: { id: 1, uuid: categoryId, name: 'Menu', enabled: true }, specifications: [{ id: 1, uuid: specId, name: 'Regular', price: 1590, status: 'active', sort: 0 }] }]
      if (options.soldOutProduct) products.push({ id: 2, uuid: soldOutProductId, name: 'Sold out Special', status: 'active', recommendationLevel: 0, isSoldout: true, metadata: null, category: { id: 1, uuid: categoryId, name: 'Menu', enabled: true }, specifications: [{ id: 2, uuid: soldOutSpecId, name: 'Regular', price: 1990, status: 'active', sort: 0 }] })
      if (options.restrictedDiningCatalog) products.push({ id: 3, uuid: teaProductId, name: 'Tea', status: 'active', recommendationLevel: 0, metadata: null, category: { id: 2, uuid: drinksCategoryId, name: 'Drinks', enabled: true }, specifications: [{ id: 3, uuid: teaSpecId, name: 'Hot', price: 990, status: 'active', sort: 0 }] })
      return route.fulfill({ json: { code: 0, data: products, paginator: { page: 1, has_next: false } } })
    }
    if (method === 'GET' && path === `/api/v1/public/orders/${orderId}/payment`) return respond({ orderUuid: orderId, invoice: { uuid: invoiceId, status: 'failed' } })
    if (method === 'GET' && path === `/api/v1/store/${storeId}/operations/print-options`) {
      const printOptions = [
        { ruleUuid: printRuleId, name: '手打结账小票', deviceName: '前台打印机', kind: 'receipt', copies: 1, ticketMode: 'single', events: ['manual'] },
        { ruleUuid: labelPrintRuleId, name: '手打商品标签', deviceName: '后厨标签机', kind: 'label', copies: 2, ticketMode: 'per_unit', events: ['manual'] },
        { ruleUuid: paidPrintRuleId, name: '付款成功小票', deviceName: '前台打印机', kind: 'receipt', copies: 1, ticketMode: 'single', events: ['paid', 'manual'] },
        { ruleUuid: confirmedPrintRuleId, name: '下单成功小票', deviceName: '前台打印机', kind: 'receipt', copies: 1, ticketMode: 'single', events: ['confirmed'] },
      ]
      if (options.printOptions === false) return respond({ items: [] })
      if (options.legacyPrintOptions) return respond({ items: printOptions.map(({ events: _events, ...option }) => option) })
      return respond({ items: printOptions })
    }
    const manualPrint = path.match(new RegExp(`^/api/v1/store/${storeId}/operations/trade-orders/([0-9a-f-]{36})/print$`))
    if (method === 'POST' && manualPrint) {
      const tradeOrderUuid = manualPrint[1]!
      expect([printRuleId, labelPrintRuleId, paidPrintRuleId, confirmedPrintRuleId]).toContain(body!.ruleUuid)
      expect(body).toMatchObject({ commandUuid: expect.stringMatching(/^[0-9a-f-]{36}$/) })
      expect(['收银台重打', '收银台打印结账小票']).toContain(body!.reason)
      return respond({ commandUuid: body!.commandUuid, tradeOrderUuid, status: 'queued', requestUuids: [invoiceId] })
    }
    if (path === '/api/v1/app/orders' && method === 'POST') {
      if (options.conflict) return route.fulfill({ status: 409, json: { code: 409, message: 'order_changed' } })
      if (options.uncertain && !failed) { failed = true; return route.abort('failed') }
      revision++
      const createdUuid = newOrderUuid()
      const quantities = new Map((body!.items as { specificationUuid: string; quantity: number }[]).map((entry) => [entry.specificationUuid, entry.quantity]))
      const metadata = body!.metadata && typeof body!.metadata === 'object' ? body!.metadata as Record<string, unknown> : {}
      const diningModeUuid = typeof metadata.diningModeUuid === 'string' ? metadata.diningModeUuid : null
      const diningModeName = typeof metadata.diningModeName === 'string' ? metadata.diningModeName : null
      orders.push({ uuid: createdUuid, status: 'pending', operationalStatus: 'pending_validation', paymentStatus: null, hasInvoice: false, currency: 'USD', totalAmount: 1590 * (quantities.get(specId) ?? 1), notes: String(body!.notes ?? ''), createdAt: stamp, items: [{ ...item, quantity: quantities.get(specId) ?? 1, amount: 1590 * (quantities.get(specId) ?? 1) }], diningModeUuid, diningModeName, canReplace: true, canCancel: true })
      return respond({ uuid: createdUuid })
    }
    const appOrderConfirm = path.match(new RegExp('^/api/v1/app/orders/([0-9a-f-]{36})/confirm$'))
    if (appOrderConfirm && method === 'POST') {
      const orderUuid = appOrderConfirm[1]!
      orders = orders.map((order) => order.uuid === orderUuid ? { ...order, status: 'confirmed' } : order)
      return respond({ uuid: orderUuid, status: 'confirmed' })
    }
    const paymentClose = path.match(new RegExp(`^/api/v1/store/${storeId}/trade-orders/([0-9a-f-]{36})/payment/close$`))
    if (paymentClose && method === 'POST') {
      const tradeOrderUuid = paymentClose[1]!
      expect(body).toMatchObject({ invoiceUuid: invoiceId, commandUuid: expect.any(String) })
      expect(['Payment failed; release invoice before retry or order changes.', 'Release linked invoice before cancelling order.']).toContain(body!.reason)
      if (options.paymentClose === 'network') return route.abort('failed')
      if (options.paymentClose === 'already-paid') {
        orders = orders.map((order) => order.uuid === tradeOrderUuid ? { ...order, paymentStatus: 'paid' } : order)
        return route.fulfill({ status: 409, json: { code: 409, message: 'payment_already_paid', data: { status: 'paid', tradeOrderUuid, invoiceUuid: invoiceId, released: false } } })
      }
      orders = orders.map((order) => order.uuid === tradeOrderUuid ? { ...order, paymentStatus: null, hasInvoice: false, cancelBlockedReason: null } : order)
      return respond({ status: 'closed', tradeOrderUuid, invoiceUuid: invoiceId, invoiceStatus: 'cancelled', released: true })
    }
    if (method === 'POST' && path.includes('/counter-operations/counters/')) {
      if (path.endsWith('/orders/quote')) {
        const quantity = (body!.items as { quantity: number }[])[0]!.quantity
        return respond({ items: [{ ...item, quantity, amount: quantity * 1590 }], totalAmount: quantity * 1590, currency: 'USD', quoteToken: 'f'.repeat(64) })
      }
      const key = String(body!.commandUuid)
      if (receipts.has(key)) return respond(receipts.get(key))
      if (options.conflict && path.endsWith('/orders/create')) return route.fulfill({ status: 409, json: { code: 409, message: 'staff_order_quote_changed' } })
      expect(body!.version).toBe(version())
      revision++
      expect(path.endsWith('/open')).toBe(false)
      if (path.endsWith('/session/update')) session = { ...session!, participantCount: Number(body!.participantCount), notes: String(body!.notes), revision }
      if (path.endsWith('/session/end')) { session = null; orders = [] }
      const result: Record<string, unknown> = { counterUuid: counterId, sessionUuid: sessionId }
      if (path.endsWith('/orders/cancel')) {
        expect(body!.reason).toBeTruthy()
        if (options.cancelFailure) return route.fulfill({ status: options.cancelFailure.status, json: { code: options.cancelFailure.status, message: options.cancelFailure.message } })
        const target = orders.find((order) => order.uuid === body!.orderUuid)!
        expect(['pending', 'confirmed']).toContain(target.status)
        orders = orders.map((order) => order.uuid === body!.orderUuid ? { ...order, status: 'cancelled', operationalStatus: 'cancelled', canReplace: false, canCancel: false } : order)
        result.orderUuid = body!.orderUuid
        result.status = 'cancelled'
      }
      if (path.endsWith('/orders/confirm')) {
        const target = orders.find((order) => order.uuid === body!.orderUuid)!
        expect(target.status).toBe('pending')
        orders = orders.map((order) => order.uuid === body!.orderUuid ? { ...order, status: 'confirmed', canReplace: true } : order)
        result.orderUuid = body!.orderUuid
        result.status = 'confirmed'
      }
      if (path.endsWith('/orders/create') || path.endsWith('/orders/replace')) {
        const uuid = newOrderUuid()
        const quantity = (body!.items as { quantity: number }[])[0]!.quantity
        if (path.endsWith('/orders/replace')) {
          expect(body!.reason).toBeTruthy()
          orders = orders.map((order) => order.uuid === body!.replaceOrderUuid ? { ...order, status: 'cancelled', operationalStatus: 'cancelled', canReplace: false, canCancel: false } : order)
          result.replacedOrderUuid = body!.replaceOrderUuid
        }
        orders.push({ uuid, status: 'confirmed', operationalStatus: 'pending_validation', paymentStatus: null, hasInvoice: false, currency: 'USD', totalAmount: 1590 * quantity, notes: String(body!.notes), createdAt: stamp, items: [{ ...item, quantity, amount: 1590 * quantity }], diningModeUuid: 'dining-mode-hotpot', diningModeName: '火锅', canReplace: true, canCancel: true })
        result.orderUuid = uuid
      }
      if (session) session.revision = revision
      receipts.set(key, result)
      if (options.uncertain && !failed && path.endsWith('/orders/create')) { failed = true; return route.abort('failed') }
      return respond(result)
    }
    return route.fulfill({ status: 404, json: { code: 404 } })
  })
  await page.goto('/')
  await page.getByLabel('账号', { exact: true }).fill('counter-staff')
  await page.getByLabel('密码', { exact: true }).fill('test-only-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.locator('.dining-card')).toBeVisible()
  return requests
}

async function viewTable(page: Page) {
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.getByRole('button', { name: '加单', exact: true })).toBeVisible()
}
for (const width of [320, 390, 768, 1280]) {
  test(`customer-opened dining details stay usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const requests = await setup(page, { customerOrder: true })
    const card = page.locator('.dining-card')
    await expect(card).toContainText('Window table')
    await expect(card).toContainText('用餐中')
    await expect(card).toContainText('点餐方式')
    await expect(card).toContainText('火锅')
    await expect(card.getByRole('button', { name: 'Window table', exact: true })).toBeVisible()
    expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await viewTable(page)
    await expect(page.locator('.dining-detail-hero')).toContainText('点餐方式')
    await expect(page.locator('.dining-detail-hero')).toContainText('火锅')
    await expect(page.locator('.dining-detail-hero')).toContainText('未结订单金额')
    await expect(page.locator('.dining-round')).toHaveCount(1)
    await expect(page.getByRole('button', { name: '人数与备注', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '结束桌次', exact: true })).toHaveCount(0)
    await expect(page.getByText('已有支付单，暂不能加菜或改动', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '加单', exact: true })).toBeEnabled()
    await expect(page.getByRole('button', { name: '修改批次', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '取消批次', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '开台', exact: true })).toHaveCount(0)
    expect(requests.some((request) => request.path.endsWith('/open'))).toBe(false)
    expect(requests.some((request) => request.path === '/api/v1/app/orders' && request.method === 'POST')).toBe(false)
    expect(requests.some((request) => request.path.endsWith('/orders/replace') || request.path.endsWith('/cancel'))).toBe(false)
    expect(requests.some((request) => request.path.includes('/payment'))).toBe(false)
    expect(requests.some((request) => request.path.startsWith('/api/v1/manage/orders/'))).toBe(false)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('add order inherits the table mode, shows sold-out state, then returns and refreshes tables', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, paymentHold: true, restrictedDiningCatalog: true, soldOutProduct: true })
  await viewTable(page)
  const addOrder = page.getByRole('button', { name: '加单', exact: true })

  await expect(addOrder).toBeEnabled()
  await expect(page.getByText('已有支付单，暂不能加菜或改动', { exact: true })).toHaveCount(0)
  await addOrder.click()

  await expect(page).toHaveURL((url) => url.searchParams.get('view') === 'add-order' && url.searchParams.get('counter') === counterId)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(requests.some((request) => request.method !== 'GET' && request.path.includes('/counter-operations/'))).toBe(false)

  await expect(page.getByRole('heading', { name: '加单', exact: true })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(page.locator('.standalone-order-editor')).toBeVisible()
  const modePicker = page.locator('.dining-mode-picker')
  await expect(modePicker).toContainText('火锅')
  await expect(modePicker).toContainText('已按本台未支付订单自动匹配')
  await expect(modePicker.locator('.dining-mode-switches')).toHaveCount(0)
  // The table mode only exposes an unrelated category, but an add-round still
  // has to offer the store's full sellable catalog.
  await expect(page.getByRole('button', { name: 'Drinks', exact: true })).toBeVisible()
  await expect(page.locator('.dining-menu li').filter({ hasText: 'Tea' })).toBeVisible()
  const soldOutRow = page.locator('.dining-menu li').filter({ hasText: 'Sold out Special' })
  await expect(soldOutRow).toHaveClass(/is-sold-out/)
  await expect(soldOutRow.getByText('已售罄', { exact: true })).toBeVisible()
  await expect(soldOutRow.getByRole('button', { name: '加菜 Sold out Special Regular', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '加菜 Soup Regular', exact: true }).click()
  await page.getByRole('button', { name: '确认下单', exact: true }).click()
  await expect(page.getByRole('button', { name: '创建订单', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '创建订单', exact: true }).click()
  await expect(page).toHaveURL((url) => url.searchParams.get('view') === 'tables' && !url.searchParams.has('counter'))
  await expect(page.locator('.dining-card')).toContainText('Window table')
  const postIndex = requests.findIndex((request) => request.path === '/api/v1/app/orders' && request.method === 'POST')
  expect(postIndex).toBeGreaterThanOrEqual(0)
  expect(requests.filter((request) => request.path === '/api/v1/app/orders' && request.method === 'POST')).toHaveLength(1)
  expect(requests[postIndex]!.body?.metadata).toEqual({ counterUuid: counterId, guests: 3, diningModeUuid: 'dining-mode-hotpot', diningModeName: '火锅' })
  expect(requests.slice(postIndex + 1).some((request) => request.method === 'GET' && request.path.includes('/counter-operations/counters'))).toBe(true)
})

test('new ordering requires a dining mode with multiple store modes and lists every category', async ({ page }) => {
  const requests = await setup(page, { empty: true, restrictedDiningCatalog: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '点餐', exact: true }).click()
  await expect(page.getByRole('heading', { name: '点餐', exact: true })).toBeVisible()
  const modePicker = page.locator('.dining-mode-picker')
  await expect(modePicker).toContainText('请选择点餐模式')
  await expect(modePicker.getByRole('button', { name: '早餐', exact: true })).toBeVisible()
  await expect(modePicker.getByRole('button', { name: '火锅', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Drinks', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible()
  await expect(page.locator('.dining-menu li').filter({ hasText: 'Tea' })).toBeVisible()
  await page.getByRole('button', { name: '加菜 Tea Hot', exact: true }).click()
  await page.getByRole('button', { name: '增加数量 Tea Hot', exact: true }).click()
  await expect(page.locator('.dining-menu li').filter({ hasText: 'Tea' }).locator('.dining-product-quantity strong')).toHaveText('×2')
  const confirm = page.getByRole('button', { name: '确认下单', exact: true })
  await expect(confirm).toBeDisabled()
  await modePicker.getByRole('button', { name: '早餐', exact: true }).click()
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(page.getByRole('button', { name: '创建订单', exact: true })).toBeVisible()
  await expect(page.locator('.dining-order-review')).toContainText('点餐方式 · 早餐')
  await page.getByRole('button', { name: '创建订单', exact: true }).click()
  await expect(page.locator('.dining-detail')).toContainText('Window table')
  const posted = requests.filter((request) => request.path === '/api/v1/app/orders' && request.method === 'POST')
  expect(posted).toHaveLength(1)
  expect(posted[0]!.body?.metadata).toEqual({ counterUuid: counterId, guests: 1, diningModeUuid: 'dining-mode-breakfast', diningModeName: '早餐' })
})

test('desktop table details can scroll the final order batch fully into view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await setup(page, { customerOrder: true, orderCount: 8 })
  await viewTable(page)

  const scroll = page.locator('.dining-detail-sheet .sheet-scroll')
  await expect(page.locator('.dining-round')).toHaveCount(8)
  const metrics = await scroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight
    const lastCard = element.querySelector('.dining-round:last-of-type')
    if (!lastCard) throw new Error('last order batch is missing')
    const viewport = element.getBoundingClientRect()
    const card = lastCard.getBoundingClientRect()
    return {
      canScroll: element.scrollHeight > element.clientHeight,
      lastCardTop: card.top,
      lastCardBottom: card.bottom,
      viewportTop: viewport.top,
      viewportBottom: viewport.bottom,
    }
  })

  expect(metrics.canScroll).toBe(true)
  expect(metrics.lastCardTop).toBeGreaterThanOrEqual(metrics.viewportTop - 1)
  expect(metrics.lastCardBottom).toBeLessThanOrEqual(metrics.viewportBottom + 1)
})

test('table details hide party and end-session actions', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Window table')
  const collectPayment = page.getByRole('button', { name: '收款', exact: true })
  await expect(collectPayment).toBeVisible()
  await expect(page.locator('.dining-round-actions')).toHaveCSS('justify-content', 'flex-end')
  await expect(collectPayment).toHaveClass(/dining-collect-payment/)
  expect(await collectPayment.evaluate((element) => getComputedStyle(element).color)).not.toBe('rgb(255, 255, 255)')
  await expect(page.getByRole('button', { name: '人数与备注', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '结束桌次', exact: true })).toHaveCount(0)
  expect(requests.some((request) => request.path.endsWith('/session/update'))).toBe(false)
  expect(requests.some((request) => request.path.endsWith('/session/end'))).toBe(false)
})

test('checkout receipt printing only targets the checkout receipt with a legacy options response', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, legacyPrintOptions: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '收款', exact: true }).click()
  const paymentDialog = page.getByRole('dialog', { name: '订单收款' })
  await expect(page.locator('.dining-payment-qr')).toBeVisible()
  const paymentUrl = 'https://ns-ultimate.wscoffee.com.cn/h5/payment/p.html?o=10000000-0000-4000-8000-000000000009'
  await expect(page.locator('.dining-payment-url')).toHaveText(paymentUrl)
  await expect(page.getByRole('link', { name: paymentUrl, exact: true })).toHaveAttribute('href', paymentUrl)
  await expect(page.getByRole('button', { name: '生成收款码', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '打开用户端收款页', exact: true })).toHaveCount(0)
  const printReceipt = page.getByRole('button', { name: '打印结账小票', exact: true })
  await expect(printReceipt).toBeVisible()
  await printReceipt.click()
  const printDialog = page.getByRole('dialog', { name: '结账小票打印', exact: true })
  await expect(printDialog).toContainText('手打结账小票')
  await expect(printDialog).toContainText('前台打印机')
  await expect(printDialog.getByRole('checkbox', { name: '手打商品标签', exact: true })).toHaveCount(0)
  await expect(printDialog.getByRole('checkbox', { name: '付款成功小票', exact: true })).toHaveCount(0)
  await expect(printDialog.getByRole('checkbox', { name: '下单成功小票', exact: true })).toHaveCount(0)
  await expect(printDialog.getByRole('checkbox', { name: '手打结账小票', exact: true })).toHaveAttribute('aria-checked', 'true')
  await printDialog.getByRole('button', { name: '打印结账小票（1）', exact: true }).click()
  await expect(printDialog).toContainText('结账小票打印任务已提交')
  expect(await paymentDialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await expect(page.getByRole('button', { name: '刷新支付状态', exact: true })).toBeVisible()
  expect(requests.some((request) => request.path.includes('huifu-payments') || request.path.includes('/app/orders'))).toBe(false)
  const print = requests.find((request) => request.method === 'POST' && request.path.endsWith(`/trade-orders/${orderId}/print`))
  expect(print?.body).toMatchObject({ ruleUuid: printRuleId, commandUuid: expect.any(String), reason: '收银台打印结账小票' })
})

test('table order reprint includes order confirmation and payment manual print rules', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '重打', exact: true }).click()

  const printDialog = page.getByRole('dialog', { name: '选择重打内容', exact: true })
  await expect(printDialog.getByRole('checkbox', { name: '下单成功小票', exact: true })).toBeVisible()
  await expect(printDialog.getByRole('checkbox', { name: '付款成功小票', exact: true })).toBeVisible()
  await expect(printDialog.getByRole('checkbox', { name: '手打结账小票', exact: true })).toHaveCount(0)
  await expect(printDialog.getByRole('checkbox', { name: '手打商品标签', exact: true })).toHaveCount(0)
  await expect(printDialog).toContainText('下单成功小票')
  await expect(printDialog).toContainText('付款成功小票')

  await printDialog.getByRole('checkbox', { name: '下单成功小票', exact: true }).click()
  await printDialog.getByRole('checkbox', { name: '付款成功小票', exact: true }).click()
  await expect(printDialog).toContainText('已选 2 条')
  await printDialog.getByRole('button', { name: '确认重打（2）', exact: true }).click()
  await expect(printDialog).toContainText('重打任务已入队')

  await expect.poll(() => requests.filter((request) => request.method === 'POST' && request.path.endsWith(`/trade-orders/${orderId}/print`)).length).toBe(2)
  const prints = requests.filter((request) => request.method === 'POST' && request.path.endsWith(`/trade-orders/${orderId}/print`))
  expect(new Set(prints.map((request) => request.body?.ruleUuid))).toEqual(new Set([paidPrintRuleId, confirmedPrintRuleId]))
  expect(new Set(prints.map((request) => request.body?.commandUuid)).size).toBe(2)
  prints.forEach((request) => expect(request.body).toMatchObject({ commandUuid: expect.stringMatching(/^[0-9a-f-]{36}$/), reason: '收银台重打' }))
})

test('table order checkout receipt action prints only the checkout receipt', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  const checkoutPrint = page.getByRole('button', { name: '打印结账小票', exact: true })
  const reprint = page.getByRole('button', { name: '重打', exact: true })
  await expect(checkoutPrint).toBeVisible()
  await expect(reprint).toBeVisible()
  const checkoutBox = await checkoutPrint.boundingBox()
  const reprintBox = await reprint.boundingBox()
  expect(checkoutBox!.x).toBeLessThan(reprintBox!.x)

  await checkoutPrint.click()
  const printDialog = page.getByRole('dialog', { name: '结账小票打印', exact: true })
  await expect(printDialog.getByRole('checkbox', { name: '手打结账小票', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect(printDialog.getByRole('checkbox', { name: '付款成功小票', exact: true })).toHaveCount(0)
  await expect(printDialog.getByRole('checkbox', { name: '下单成功小票', exact: true })).toHaveCount(0)
  await printDialog.getByRole('button', { name: '打印结账小票（1）', exact: true }).click()
  await expect(printDialog).toContainText('结账小票打印任务已提交')

  await expect.poll(() => requests.filter((request) => request.method === 'POST' && request.path.endsWith(`/trade-orders/${orderId}/print`)).length).toBe(1)
  const print = requests.find((request) => request.method === 'POST' && request.path.endsWith(`/trade-orders/${orderId}/print`))
  expect(print?.body).toMatchObject({ ruleUuid: printRuleId, commandUuid: expect.any(String), reason: '收银台打印结账小票' })
})

test('confirmed table order can only reduce item quantities from the order action', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, itemQuantity: 2 })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()

  const reduce = page.getByRole('button', { name: '减产品', exact: true })
  const reprint = page.getByRole('button', { name: '重打', exact: true })
  await expect(reduce).toBeVisible()
  await expect(reprint).toBeVisible()
  const reduceBox = await reduce.boundingBox()
  const reprintBox = await reprint.boundingBox()
  expect(reduceBox!.x).toBeLessThan(reprintBox!.x)

  await reduce.click()
  const dialog = page.getByRole('dialog', { name: '减少产品数量', exact: true })
  await expect(dialog).toContainText('Soup')
  await expect(dialog).toContainText('2 → 2')
  await expect(dialog.getByRole('button', { name: /增加数量/ })).toHaveCount(0)
  await dialog.getByRole('button', { name: '减少数量 Soup Regular', exact: true }).click()
  await expect(dialog).toContainText('2 → 1')
  await expect(dialog.getByText('减少 1 份', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '确认减产品', exact: true }).click()

  await expect(dialog).toHaveCount(0)
  await expect.poll(() => requests.filter((request) => request.path.endsWith('/orders/quote')).length).toBe(1)
  const replacement = requests.find((request) => request.path.endsWith('/orders/replace'))
  expect(replacement?.body).toMatchObject({
    items: [{ specificationUuid: specId, quantity: 1 }],
    reason: '收银端减少订单商品',
    replaceOrderUuid: orderId,
    commandUuid: expect.stringMatching(/^[0-9a-f-]{36}$/),
    quoteToken: 'f'.repeat(64),
  })
  await expect(page.locator('.dining-round')).toHaveCount(1)
  await expect(page.locator('.dining-round')).toContainText('×1')
})

test('reducing the last quantity of a multi-quantity item to zero cancels the order', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, itemQuantity: 2 })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '减产品', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: '减少产品数量', exact: true })
  const decrease = dialog.getByRole('button', { name: '减少数量 Soup Regular', exact: true })
  await decrease.click()
  await expect(dialog).toContainText('2 → 1')
  await expect(dialog.getByRole('button', { name: '确认减产品', exact: true })).toBeEnabled()
  await decrease.click()
  await expect(dialog).toContainText('2 → 0')
  await expect(dialog).toContainText('商品数量已减到 0，确认后将直接取消该订单。')
  const confirmCancel = dialog.getByRole('button', { name: '确认取消订单', exact: true })
  await expect(confirmCancel).toBeEnabled()
  await confirmCancel.click()

  await expect(page.getByRole('dialog', { name: '减少产品数量', exact: true })).toHaveCount(0)
  await expect.poll(() => requests.filter((request) => request.path.endsWith('/orders/cancel')).length).toBe(1)
  const cancellation = requests.find((request) => request.path.endsWith('/orders/cancel'))!
  expect(cancellation.body).toMatchObject({
    orderUuid: orderId,
    reason: '收银端取消已确认订单',
    commandUuid: expect.stringMatching(/^[0-9a-f-]{36}$/),
  })
  expect(requests.some((request) => request.path.endsWith('/orders/quote') || request.path.endsWith('/orders/replace'))).toBe(false)
})

test('reducing the last quantity to zero requires cancel permission', async ({ page }) => {
  await setup(page, { customerOrder: true, itemQuantity: 2, editOnly: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '减产品', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: '减少产品数量', exact: true })
  const decrease = dialog.getByRole('button', { name: '减少数量 Soup Regular', exact: true })
  await decrease.click()
  await decrease.click()
  await expect(dialog).toContainText('商品数量已减到 0，确认后将直接取消该订单。')
  await expect(dialog).toContainText('当前账号缺少取消订单权限，请联系管理员开通。')
  await expect(dialog.getByRole('button', { name: '确认取消订单', exact: true })).toBeDisabled()
})

test('a single-item order asks to cancel directly and uses the cancel endpoint after confirmation', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()

  const reduce = page.getByRole('button', { name: '减产品', exact: true })
  await reduce.click()
  const confirmDialog = page.getByRole('dialog', { name: '订单只有一个产品，是否直接取消？', exact: true })
  await expect(confirmDialog).toBeVisible()
  await expect(confirmDialog.getByRole('button', { name: '确认取消', exact: true })).toBeEnabled()
  await expect(page.getByRole('dialog', { name: '减少产品数量', exact: true })).toHaveCount(0)

  await confirmDialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(confirmDialog).toHaveCount(0)
  expect(requests.some((request) => request.method === 'POST' && /\/orders\/(?:cancel|quote|replace)$/.test(request.path))).toBe(false)

  await reduce.click()
  const confirmed = page.getByRole('dialog', { name: '订单只有一个产品，是否直接取消？', exact: true })
  await confirmed.getByRole('button', { name: '确认取消', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await expect.poll(() => requests.filter((request) => request.path.endsWith('/orders/cancel')).length).toBe(1)
  const cancellation = requests.find((request) => request.path.endsWith('/orders/cancel'))!
  expect(cancellation.body).toMatchObject({
    orderUuid: orderId,
    reason: '收银端取消已确认订单',
    commandUuid: expect.stringMatching(/^[0-9a-f-]{36}$/),
    version: expect.stringMatching(/^[0-9a-f]{64}$/),
  })
  expect(requests.some((request) => request.path.endsWith('/orders/quote') || request.path.endsWith('/orders/replace'))).toBe(false)
})

test('direct cancellation of a single-item paid-invoice order releases payment first', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, invoiceOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '减产品', exact: true }).click()
  await page.getByRole('dialog', { name: '订单只有一个产品，是否直接取消？', exact: true }).getByRole('button', { name: '确认取消', exact: true }).click()

  await expect.poll(() => requests.filter((request) => request.path.endsWith('/payment/close') || request.path.endsWith('/orders/cancel')).length).toBe(2)
  const writes = requests.filter((request) => request.path.endsWith('/payment/close') || request.path.endsWith('/orders/cancel'))
  expect(writes.map((request) => request.path)).toEqual([
    `/api/v1/store/${storeId}/trade-orders/${orderId}/payment/close`,
    `/api/v1/store/${storeId}/counter-operations/counters/${counterId}/orders/cancel`,
  ])
  expect(writes[0]!.body).toMatchObject({ invoiceUuid: invoiceId, reason: 'Release linked invoice before cancelling order.' })
  expect(writes[1]!.body).toMatchObject({ orderUuid: orderId, reason: '收银端取消已确认订单' })
})

test('single-item direct cancellation requires the cancel grant', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, editOnly: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '减产品', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: '订单只有一个产品，是否直接取消？', exact: true })
  await expect(dialog).toContainText('当前账号缺少取消订单权限，请联系管理员开通。')
  await expect(dialog.getByRole('button', { name: '确认取消', exact: true })).toBeDisabled()
  expect(requests.some((request) => request.method === 'POST' && /\/orders\/(?:cancel|quote|replace)$/.test(request.path))).toBe(false)
})

test('table and payment views show original price, discount method, discount amount and actual price', async ({ page }) => {
  await setup(page, { customerOrder: true, discountedOrder: true })
  await viewTable(page)

  let summary = page.locator('.dining-round .dining-amount-summary')
  await expect(summary).toContainText('原价')
  await expect(summary).toContainText('US$15.90')
  await expect(summary).toContainText('优惠方式 · 会员优惠')
  await expect(summary).toContainText('-US$2.00')
  await expect(summary).toContainText('实收价')
  await expect(summary).toContainText('US$13.90')

  await page.getByRole('button', { name: '收款', exact: true }).click()
  summary = page.getByRole('dialog', { name: '订单收款' }).locator('.dining-amount-summary')
  await expect(summary).toContainText('原价')
  await expect(summary).toContainText('优惠方式 · 会员优惠')
  await expect(summary).toContainText('-US$2.00')
  await expect(summary).toContainText('实收价')
  await expect(summary).toContainText('US$13.90')
})

test('manual print controls are hidden without the order print grant', async ({ page }) => {
  await setup(page, { customerOrder: true, printAccess: false })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.getByRole('button', { name: '重打', exact: true })).toHaveCount(0)
})

test('manual print explains when no print rule is available', async ({ page }) => {
  await setup(page, { customerOrder: true, printOptions: false })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '重打', exact: true }).click()
  const printDialog = page.getByRole('dialog', { name: '选择重打内容', exact: true })
  await expect(printDialog).toContainText('门店未配置可重打的订单规则')
  await expect(printDialog.getByRole('button', { name: '确认重打', exact: true })).toBeDisabled()
})

test('opening a table releases a failed payment invoice before offering collection', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, failedInvoice: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()

  await expect(page.getByText('支付失败的支付单已释放，现在可以重新支付或修改订单。', { exact: true })).toBeVisible()
  await expect.poll(() => requests.filter((request) => request.path.endsWith(`/trade-orders/${orderId}/payment/close`)).length).toBe(1)
  const close = requests.find((request) => request.path.endsWith(`/trade-orders/${orderId}/payment/close`))!
  expect(close.body).toMatchObject({ invoiceUuid: invoiceId, commandUuid: expect.stringMatching(/^[0-9a-f-]{36}$/), reason: 'Payment failed; release invoice before retry or order changes.' })
  await expect(page.locator('.dining-round')).toContainText('未发起支付记录')
  await expect(page.locator('.dining-round')).not.toContainText('已关联支付单')
  await expect(page.getByRole('button', { name: '收款', exact: true })).toBeVisible()
})

test('failed invoice release requires the independent payment-close grant', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, failedInvoice: true, paymentCloseAccess: false })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.locator('.dining-round')).toContainText('已关联支付单')
  await page.waitForTimeout(300)
  expect(requests.some((request) => request.path.endsWith('/payment/close') || request.path === `/api/v1/public/orders/${orderId}/payment`)).toBe(false)
  await expect(page.getByRole('button', { name: '收款', exact: true })).toHaveCount(0)
})

test('a payment discovered during invoice release is not offered for a second charge', async ({ page }) => {
  await setup(page, { customerOrder: true, failedInvoice: true, paymentClose: 'already-paid' })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.getByText('支付渠道确认该订单已经支付，未释放支付单。请刷新订单后再处理，不要重复支付或修改订单。', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '收款', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '结账', exact: true })).toBeEnabled()
})

test('an uncertain failed invoice close is attempted once and leaves the order visible', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, failedInvoice: true, paymentClose: 'network' })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.getByText('清理支付失败的支付单失败，订单仍可查看。请稍后刷新重试。', { exact: true })).toBeVisible()
  await expect(page.locator('.dining-round')).toBeVisible()
  await page.waitForTimeout(300)
  expect(requests.filter((request) => request.path.endsWith('/payment/close'))).toHaveLength(1)
  await expect(page.getByRole('button', { name: '收款', exact: true })).toHaveCount(0)

  const dialog = page.getByRole('dialog', { name: '查看桌次', exact: true })
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect.poll(() => requests.filter((request) => request.path.endsWith('/payment/close')).length).toBe(2)
  const closings = requests.filter((request) => request.path.endsWith('/payment/close'))
  expect(closings[1]!.body).toEqual(closings[0]!.body)
})

test('checkout result offers payment code and closes after the receipt is queued', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '结账', exact: true }).click()
  await page.getByRole('button', { name: '确认并处理订单', exact: true }).click()

  const resultDialog = page.getByRole('dialog', { name: '结账结果', exact: true })
  await expect(page.getByText('订单整理完成', { exact: true })).toBeVisible()
  const resultActions = resultDialog.locator('.checkout-result-actions')
  await expect(resultActions.getByRole('button')).toHaveCount(2)
  await expect(resultActions.getByRole('button', { name: '支付码', exact: true })).toBeVisible()
  await expect(resultActions.getByRole('button', { name: '打印小票', exact: true })).toBeVisible()
  await expect(resultActions.locator('svg')).toHaveCount(0)

  await resultActions.getByRole('button', { name: '支付码', exact: true }).click()
  const paymentDialog = page.getByRole('dialog', { name: '订单收款' })
  await expect(paymentDialog).toBeVisible()
  await expect(page.locator('.dining-payment-qr')).toBeVisible()
  await expect(paymentDialog.locator('.dining-payment-scan > header svg')).toHaveCount(0)
  expect(await paymentDialog.evaluate((dialog) => {
    const tableName = dialog.querySelector('.dining-payment-order > header h3')
    const qrCode = dialog.querySelector('.dining-payment-qr')
    const orderLines = dialog.querySelector('.dining-payment-order .dining-lines')
    const follows = (first: Element | null, second: Element | null) => Boolean(first && second && (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING))
    return { qrAfterTable: follows(tableName, qrCode), linesAfterQr: follows(qrCode, orderLines) }
  })).toEqual({ qrAfterTable: true, linesAfterQr: true })
  const paymentUrl = 'https://ns-ultimate.wscoffee.com.cn/h5/payment/p.html?o=10000000-0000-4000-8000-000000000009'
  await expect(page.locator('.dining-payment-url')).toHaveText(paymentUrl)
  await paymentDialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(resultDialog).toBeVisible()

  await resultActions.getByRole('button', { name: '打印小票', exact: true }).click()
  const printDialog = page.getByRole('dialog', { name: '结账小票打印', exact: true })
  await expect(printDialog.getByRole('checkbox', { name: '手打结账小票', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect(printDialog.getByRole('checkbox', { name: '下单成功小票', exact: true })).toHaveCount(0)
  await expect(printDialog.getByRole('checkbox', { name: '付款成功小票', exact: true })).toHaveCount(0)
  await printDialog.getByRole('button', { name: '打印结账小票（1）', exact: true }).click()
  await expect(printDialog).toHaveCount(0)
  await expect(resultDialog).toHaveCount(0)
  expect(requests.filter((request) => request.method === 'POST' && request.path.endsWith(`/trade-orders/${orderId}/print`))).toHaveLength(1)
  expect(requests.some((request) => request.path.includes('huifu-payments') || request.path.includes('/app/orders'))).toBe(false)
})

test('checkout blocks item changes after payment has started', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, payingOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '结账', exact: true }).click()

  await expect(page.locator('.checkout-final-review')).toBeVisible()
  await page.getByRole('button', { name: '增加数量 Soup Regular', exact: true }).click()
  await expect(page.getByText('订单已经发起支付，不能调整，加减产品只能另外加单或者退款方式处理', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await page.getByRole('button', { name: '减少数量 Soup Regular', exact: true }).click()
  await expect(page.getByText('订单已经发起支付，不能调整，加减产品只能另外加单或者退款方式处理', { exact: true })).toBeVisible()
  expect(requests.filter((request) => request.method === 'POST' && request.path.includes('/counter-operations/'))).toHaveLength(0)
})

test('an edit-only employee does not see the batch replacement action', async ({ page }) => {
  await setup(page, { customerOrder: true, editOnly: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.getByRole('button', { name: '加单', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '修改批次', exact: true })).toHaveCount(0)
})

test('session readers without counter-order grants see the session but no order rows or amounts', async ({ page }) => {
  const requests = await setup(page, { sessionOnly: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.getByRole('dialog').getByText('当前账号可查看场次，但没有关联订单及金额的读取权限。', { exact: true })).toBeVisible()
  await expect(page.locator('.dining-round')).toHaveCount(0)
  await expect(page.locator('.dining-detail-hero')).not.toContainText('未结订单金额')
  for (const name of ['加单', '修改批次', '人数与备注', '结束桌次']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
  expect(requests.some((request) => request.path.endsWith('/catalog'))).toBe(false)
})

test('ordering permission alone does not enable customer-order modification', async ({ page }) => {
  await setup(page, { customerOrder: true, noReplace: true })
  await viewTable(page)
  await expect(page.getByRole('button', { name: '修改批次', exact: true })).toHaveCount(0)
})

test('a pending order is visible and can be manually confirmed by cashier staff', async ({ page }) => {
  const requests = await setup(page, { pendingOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.locator('.dining-round')).toHaveCount(1)
  await expect(page.locator('.dining-round')).toContainText('待处理 (pending)')
  await expect(page.getByRole('button', { name: '结账', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '确认订单', exact: true }).click()
  await expect(page.locator('.dining-round')).toContainText('已确认 (confirmed)')
  await expect(page.getByRole('button', { name: '结账', exact: true })).toBeEnabled()
  const write = requests.find((request) => request.path.endsWith('/orders/confirm'))!
  expect(write.body).toMatchObject({ orderUuid: '10000000-0000-4000-8000-000000000009', commandUuid: expect.any(String), version: expect.any(String) })
})

test('a pending order can be cancelled from the cancel action', async ({ page }) => {
  const requests = await setup(page, { pendingOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '取消订单', exact: true }).click()
  const current = page.getByRole('checkbox', { name: '选择订单 #10000000', exact: true })
  await expect(current).toBeEnabled()
  await current.check()
  await page.getByRole('button', { name: '取消所选订单', exact: true }).click()
  await page.getByRole('button', { name: '确认取消', exact: true }).click()
  await expect.poll(() => requests.find((request) => request.path.endsWith('/orders/cancel'))?.body?.orderUuid).toBe(orderId)
  expect(requests.some((request) => request.path.endsWith('/orders/confirm'))).toBe(false)
})

test('an eligible order can be cancelled and closes the order dialog', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const requests = await setup(page, { customerOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '取消订单', exact: true }).click()
  expect(requests.filter((request) => request.path.endsWith('/orders/cancel'))).toHaveLength(0)
  await page.getByRole('checkbox', { name: '选择订单 #10000000', exact: true }).check()
  await page.getByRole('button', { name: '取消所选订单', exact: true }).click()
  const confirmButton = page.getByRole('button', { name: '确认取消', exact: true })
  await confirmButton.click({ trial: true })
  const footerBox = await page.locator('.dining-batch-cancel-confirm .sheet-footer').boundingBox()
  const buttonBox = await confirmButton.boundingBox()
  expect(footerBox).not.toBeNull()
  expect(buttonBox).not.toBeNull()
  expect(footerBox!.x).toBeGreaterThanOrEqual(0)
  expect(buttonBox!.x).toBeGreaterThanOrEqual(0)
  expect(footerBox!.x + footerBox!.width).toBeLessThanOrEqual(320)
  expect(buttonBox!.x + buttonBox!.width).toBeLessThanOrEqual(320)
  expect(footerBox!.y + footerBox!.height).toBeLessThanOrEqual(568)
  await page.getByRole('button', { name: '确认取消', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.dining-card-mode')).toHaveCount(0)
  const write = requests.find((request) => request.path.endsWith('/orders/cancel'))!
  expect(write.body).toMatchObject({ orderUuid: '10000000-0000-4000-8000-000000000009', reason: '收银端取消所选未结订单', commandUuid: expect.any(String), version: expect.any(String) })
})

test('cancel mode only shows the latest confirmed order for the current table', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, orderCount: 2, mergedOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '取消订单', exact: true }).click()
  await expect(page.getByRole('checkbox')).toHaveCount(1)
  await expect(page.getByRole('checkbox', { name: '选择订单 #20000000', exact: true })).toHaveCount(0)
  const current = page.getByRole('checkbox')
  await expect(current).toBeEnabled()
  await current.check()
  await page.getByRole('button', { name: '取消所选订单', exact: true }).click()
  await page.getByRole('button', { name: '确认取消', exact: true }).click()
  await expect.poll(() => requests.find((request) => request.path.endsWith('/orders/cancel'))?.body?.orderUuid).toBe('10000000-0000-4000-8000-000000000010')
})

test('an invoice-linked order closes payment before submitting cancellation', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, invoiceOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '取消订单', exact: true }).click()
  const current = page.getByRole('checkbox')
  await expect(current).toBeEnabled()
  await current.check()
  await page.getByRole('button', { name: '取消所选订单', exact: true }).click()
  await page.getByRole('button', { name: '确认取消', exact: true }).click()
  await expect.poll(() => requests.filter((request) => request.path.endsWith('/payment/close') || request.path.endsWith('/orders/cancel')).length).toBe(2)
  const writes = requests.filter((request) => request.path.endsWith('/payment/close') || request.path.endsWith('/orders/cancel'))
  expect(writes.map((request) => request.path)).toEqual([
    `/api/v1/store/${storeId}/trade-orders/${orderId}/payment/close`,
    `/api/v1/store/${storeId}/counter-operations/counters/${counterId}/orders/cancel`,
  ])
  expect(writes[0]!.body).toMatchObject({ invoiceUuid: invoiceId, reason: 'Release linked invoice before cancelling order.' })
  expect(writes[1]!.body?.orderUuid).toBe(orderId)
})

test('cancellation stops when payment close discovers the invoice was paid', async ({ page }) => {
  const requests = await setup(page, { customerOrder: true, invoiceOrder: true, paymentClose: 'already-paid' })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '取消订单', exact: true }).click()
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: '取消所选订单', exact: true }).click()
  await page.getByRole('button', { name: '确认取消', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('订单已确认收款，不能直接取消；请使用退款。')
  expect(requests.filter((request) => request.path.endsWith('/payment/close'))).toHaveLength(1)
  expect(requests.some((request) => request.path.endsWith('/orders/cancel'))).toBe(false)
})

test('a paid current batch is shown as ineligible and no older batch is selectable', async ({ page }) => {
  await setup(page, { customerOrder: true, paidOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '取消订单', exact: true }).click()
  await expect(page.getByRole('checkbox')).toHaveCount(1)
  await expect(page.getByRole('checkbox')).toBeDisabled()
  await expect(page.getByRole('status').filter({ hasText: '订单已确认收款，不能直接取消' })).toBeVisible()
  await expect(page.getByText('当前桌台没有符合取消条件的未结订单。', { exact: true })).toBeVisible()
})

test('cancellation failure shows the HTTP status and backend message', async ({ page }) => {
  await setup(page, { customerOrder: true, cancelFailure: { status: 409, message: 'staff_order_locked' } })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await page.getByRole('button', { name: '取消订单', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择订单 #10000000', exact: true }).check()
  await page.getByRole('button', { name: '取消所选订单', exact: true }).click()
  await page.getByRole('button', { name: '确认取消', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('订单 #10000000')
  await expect(page.getByRole('alert')).toContainText('HTTP 409 · staff_order_locked')
})

test('cancellation is disabled without its independent grant', async ({ page }) => {
  await setup(page, { customerOrder: true, editOnly: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.getByRole('button', { name: '取消订单', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '取消订单', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '修改批次', exact: true })).toHaveCount(0)
})

test('cancel-only staff can cancel without ordering or replacement access', async ({ page }) => {
  await setup(page, { customerOrder: true, cancelOnly: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.getByRole('button', { name: '取消订单', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '取消订单', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: '修改批次', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '加单', exact: true })).toHaveCount(0)
})

test('read-only dining grants never expose commands or load the menu', async ({ page }) => {
  const requests = await setup(page, { readOnly: true, customerOrder: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.locator('.dining-round')).toHaveCount(1)
  for (const name of ['开台', '加单', '结账', '修改桌次', '结束桌次', '修改批次', '取消批次']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
  }
  await expect(page.getByRole('button', { name: '取消订单', exact: true })).toBeDisabled()
  expect(requests.some((request) => request.path.endsWith('/catalog') || request.method !== 'GET' && request.path.includes('/counter-operations/'))).toBe(false)
})

test('staff cannot open or order on an empty table', async ({ page }) => {
  const requests = await setup(page, { empty: true })
  await page.getByRole('button', { name: 'Window table', exact: true }).click()
  await expect(page.getByRole('button', { name: '开台', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '加单', exact: true })).toHaveCount(0)
  await expect(page.locator('.dining-round')).toHaveCount(0)
  expect(requests.some((request) => request.method !== 'GET' && request.path.includes('/counter-operations/'))).toBe(false)
})
