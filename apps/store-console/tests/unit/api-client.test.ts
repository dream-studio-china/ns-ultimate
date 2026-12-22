import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ApiClient, ApiError } from '../../src/staff/adapters/api-client'
import { authorizationSchema, productSchema, can, StoreApi, type StoreAccess } from '../../src/staff/adapters/live'

const tokens = (suffix = 'one') => ({ access_token: `test-access-${suffix}`, refresh_token: `test-refresh-${suffix}`, expires_in: 60 })
const json = (data: unknown, status = 200) => Response.json(data, { status })
const success = () => json({ code: 0, data: [] })
const store = '00000000-0000-4000-8000-000000000001'
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

describe('staff API transport', () => {
  it('retains a merge blocker without requiring it from older backends', async () => {
    const blocker = { reason: 'payment_evidence_or_link', orderUuid: store }
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(tokens()))
      .mockResolvedValueOnce(json({ code: 409, message: 'staff_order_locked', blocker }, 409))
      .mockResolvedValueOnce(json({ code: 409, message: 'staff_order_locked' }, 409))
    const client = new ApiClient(fetcher)
    await client.login('staff', 'test-only')
    await expect(client.request('/api/merge', 'POST')).rejects.toMatchObject({ status: 409, serverMessage: 'staff_order_locked', blocker })
    await expect(client.request('/api/merge', 'POST')).rejects.toMatchObject({ status: 409, serverMessage: 'staff_order_locked', blocker: undefined })
  })

  it('uses same-origin bearer requests without cookies and respects 204 responses', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(tokens())).mockResolvedValueOnce(new Response(null, { status: 204 }))
    const client = new ApiClient(fetcher)
    await client.login('staff', 'test-only')
    await expect(client.request('/api/v1/store/example/products/example', 'DELETE')).resolves.toBeUndefined()
    expect(fetcher.mock.calls[1][1]).toMatchObject({ method: 'DELETE', credentials: 'omit', redirect: 'error', headers: { Authorization: 'Bearer test-access-one' } })
    await expect(client.request('https://example.test/api/')).rejects.toMatchObject({ kind: 'invalid' })
  })
  it('single-flights rotating refreshes and handles a late 401 from the old access token', async () => {
    const late = deferred<Response>()
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (path, init) => {
      if (path === '/api/auth/login') return json(tokens())
      if (path === '/api/auth/token/refresh') return json(tokens('two'))
      if ((init?.headers as Record<string, string>).Authorization === 'Bearer test-access-two') return success()
      return path === '/api/late' ? late.promise : new Response(null, { status: 401 })
    })
    const client = new ApiClient(fetcher)
    await client.login('staff', 'test-only')
    const lateRequest = client.request('/api/late')
    await Promise.all([client.request('/api/first'), client.request('/api/second')])
    late.resolve(new Response(null, { status: 401 }))
    await lateRequest
    expect(fetcher.mock.calls.filter(([path]) => path === '/api/auth/token/refresh')).toHaveLength(1)
  })
  it('clears the session after failed refresh and never replays a network-failed write', async () => {
    const expired = vi.fn()
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(tokens())).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response(null, { status: 401 }))
    const client = new ApiClient(fetcher, expired)
    await client.login('staff', 'test-only')
    await expect(client.request('/api/products', 'POST', { name: 'Item' })).rejects.toMatchObject({ kind: 'network' })
    expect(fetcher).toHaveBeenCalledTimes(2)
    await expect(client.request('/api/products')).rejects.toMatchObject({ kind: 'unauthorized' })
    expect(expired).toHaveBeenCalledOnce()
    await expect(client.request('/api/products')).rejects.toMatchObject({ kind: 'unauthorized' })
    expect(fetcher).toHaveBeenCalledTimes(4)
  })
  it('rejects forbidden, application errors, malformed JSON and invalid pagination without fallback', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(tokens()))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(json({ code: 123, data: [] }))
      .mockResolvedValueOnce(new Response('<html>error</html>'))
      .mockResolvedValueOnce(json({ code: 0, data: [] }))
    const client = new ApiClient(fetcher)
    await client.login('staff', 'test-only')
    await expect(client.request('/api/items')).rejects.toMatchObject({ kind: 'forbidden' })
    await expect(client.request('/api/items')).rejects.toMatchObject({ kind: 'request' })
    await expect(client.request('/api/items')).rejects.toMatchObject({ kind: 'invalid' })
    await expect(client.list('/api/items', z.string(), 1)).rejects.toMatchObject({ kind: 'invalid' })
  })
  it('does not restore tokens from a refresh that finishes after logout', async () => {
    const refresh = deferred<Response>()
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (path) => {
      if (path === '/api/auth/login') return json(tokens())
      if (path === '/api/auth/token/refresh') return refresh.promise
      if (path === '/api/auth/logout') return new Response(null, { status: 204 })
      return new Response(null, { status: 401 })
    })
    const client = new ApiClient(fetcher)
    await client.login('staff', 'test-only')
    const pending = client.request('/api/products')
    const rejection = expect(pending).rejects.toMatchObject({ kind: 'unauthorized' })
    await vi.waitFor(() => expect(fetcher.mock.calls.some(([path]) => path === '/api/auth/token/refresh')).toBe(true))
    await client.logout()
    refresh.resolve(json(tokens('two')))
    await rejection
    await expect(client.request('/api/products')).rejects.toMatchObject({ kind: 'unauthorized' })
  })
  it('reads pagination and validates record DTOs', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(tokens())).mockResolvedValueOnce(json({ code: 0, data: ['value'], paginator: { page: 2, has_next: true } }))
    const client = new ApiClient(fetcher)
    await client.login('staff', 'test-only')
    expect(await client.list('/api/items', z.string(), 2)).toEqual({ items: ['value'], hasNext: true })
    expect(fetcher.mock.calls[1][0]).toBe('/api/items?page=2&limit=30')
  })
  it('keeps report context and downloads CSV through the authenticated transport', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(tokens()))
      .mockResolvedValueOnce(json({ code: 0, data: [], report: { cutoff: '3' } }))
      .mockResolvedValueOnce(new Response('code,amount\nCASH,1\n', { headers: { 'Content-Type': 'text/csv; charset=utf-8' } }))
      .mockResolvedValueOnce(json({ code: 0, data: [] }))
    const client = new ApiClient(fetcher)
    await client.login('staff', 'test-only')
    const path = `/api/v1/store/${store}/accounting/reports/trial`
    await expect(client.request(path)).resolves.toMatchObject({ report: { cutoff: '3' } })
    expect(await (await client.downloadCsv(`${path}/csv?cutoff=3`)).text()).toContain('CASH,1')
    expect(fetcher.mock.calls[2][1]).toMatchObject({ headers: { Authorization: 'Bearer test-access-one', Accept: 'text/csv' } })
    await expect(client.downloadCsv(`${path}/csv`)).rejects.toMatchObject({ kind: 'invalid' })
  })
})
describe('store-scoped permissions and adapters', () => {
  it('accepts PHP empty product metadata without inventing a cover image', () => {
    const product = productSchema.parse({ uuid: store, name: 'Product', status: 'active', category: null, metadata: [], version: 'a'.repeat(64), isSoldout: false, description: null, sortOrder: 0, recommendationLevel: 0, extensionEditable: true, settings: { kitchenPrinterEnable: false, startSaleTime: '', endSaleTime: '' } })
    expect(product.metadata).toBeNull()
    // Missing means the connected backend does not support the setting yet.
    expect(product.settings.kitchenTicketDisabled).toBeUndefined()
  })
  it('identifies membership lookup failures without exposing server messages or credentials', async () => {
    const client = new ApiClient()
    vi.spyOn(client, 'data').mockImplementation(async (path) => {
      if (path.endsWith('/membership')) throw new ApiError('request', 404)
      return {}
    })
    await expect(StoreApi.access(client, store)).rejects.toMatchObject({ step: 'checkMembership', kind: 'request', status: 404 })
  })
  it('normalizes PHP empty scope arrays without granting permissions or accepting populated arrays', () => {
    expect(authorizationSchema.parse({ permissions: [], storeScopes: [] })).toEqual({ permissions: [], storeScopes: {} })
    expect(authorizationSchema.parse({ permissions: [], storeScopes: {} })).toEqual({ permissions: [], storeScopes: {} })
    expect(authorizationSchema.safeParse({ permissions: [], storeScopes: [store] }).success).toBe(false)
  })
  const access: StoreAccess = {
    store: { uuid: store, name: 'Store', code: 'S1', currency: 'CNY', timezone: 'UTC' },
    membership: { status: 'active', role: 'manager' },
    profile: { uuid: store, username: 'staff', roles: ['ROLE_USER'] },
    authorization: { permissions: ['store:product:read', 'store:product:update'], storeScopes: { 'store:product:read': [store], 'store:product:update': ['00000000-0000-4000-8000-000000000002'] } },
  }
  it('requires active membership and exact per-action store scopes rather than role labels or global permissions', () => {
    expect(can(access, 'product', 'read')).toBe(true)
    expect(can(access, 'product', 'update')).toBe(false)
    expect(can(access, 'counter', 'create')).toBe(false)
    expect(can({ ...access, membership: { ...access.membership, status: 'suspended' } }, 'product', 'read')).toBe(false)
    const admin = { ...access, profile: { ...access.profile, roles: ['ROLE_ADMIN'] } }
    expect(can(admin, 'product', 'update')).toBe(true)
    expect(can({ ...admin, membership: { ...access.membership, status: 'revoked' } }, 'product', 'update')).toBe(false)
  })
  it('uses only staff endpoints and validates path identifiers', async () => {
    const client = new ApiClient()
    const request = vi.spyOn(client, 'request').mockResolvedValue({ code: 0 })
    const api = new StoreApi(client, store)
    await api.save('product-categories', null, { name: 'Category' })
    expect(request).toHaveBeenCalledWith(`/api/v1/store/${store}/product-categories`, 'POST', { name: 'Category' })
    expect(() => new StoreApi(client, '../manage')).toThrow()
    expect(() => api.remove('products', '../orders')).toThrow()
  })
  it('uses Alipay Native only when explicitly selected and preserves the existing WeChat payment default', async () => {
    const client = new ApiClient()
    const data = vi.spyOn(client, 'data').mockResolvedValue({ status: 'paying', payUrl: 'https://qr.example.test/alipay', qrCode: 'https://qr.example.test/alipay' })
    const api = new StoreApi(client, store)
    const invoiceUuid = '00000000-0000-4000-8000-000000000003'
    const result = await api.startHuifuPayment(invoiceUuid, { channel: 'alipay' })
    expect(data.mock.calls[0]?.[3]).toEqual({ invoiceUuid, channel: 'alipay', tradeType: 'A_NATIVE' })
    expect(result.status).toBe('paying')
    expect(result.qrCode).toBe('https://qr.example.test/alipay')
    await api.startHuifuPayment(invoiceUuid)
    expect(data.mock.calls[1]?.[3]).toEqual({ invoiceUuid, channel: 'native', tradeType: 'T_NATIVE' })
  })
  it('sends raster uploads as multipart without overriding the browser boundary', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(tokens())).mockResolvedValueOnce(json({ code: 0, data: { uuid: store, url: 'https://cdn.example.com/test.png' } }))
    const client = new ApiClient(fetcher)
    await client.login('staff', 'test-only')
    const uploaded = await new StoreApi(client, store).uploadImage(new File(['test'], 'test.png', { type: 'image/png' }), store)
    const init = fetcher.mock.calls[1]![1]!
    expect(init.body).toBeInstanceOf(FormData)
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined()
    expect((init.body as FormData).get('commandUuid')).toBe(store)
    expect((init.body as FormData).get('storage')).toBe('qiniu')
    expect(uploaded).toEqual({ uuid: store, url: 'https://cdn.example.com/test.png' })
    expect(init.credentials).toBe('omit')
  })
  it('changes the signed-in user password through the app identity endpoint', async () => {
    const client = new ApiClient()
    const request = vi.spyOn(client, 'request').mockResolvedValue({ code: 0, data: null })
    const result = await new StoreApi(client, store).changePassword('current-secret', 'new-secret')
    expect(request).toHaveBeenCalledWith('/api/v1/app/users/change-password', 'POST', {
      currentPassword: 'current-secret',
      newPassword: 'new-secret',
    })
    expect(result).toEqual({ code: 0, data: null })
  })
  it('updates dining modes through the administrator store endpoint without dropping sibling settings', async () => {
    const client = new ApiClient()
    const settings = { paymentRate: 0.0038, diningModes: { version: 1, modes: [] }, order: { requireAcceptance: true } }
    const data = vi.spyOn(client, 'data').mockResolvedValue({ uuid: store, name: 'Store', code: 'S1', currency: 'CNY', timezone: 'UTC', settings })
    const result = await new StoreApi(client, store).updateStoreSettings(settings)
    expect(data).toHaveBeenCalledWith(`/api/v1/manage/stores/${store}`, expect.anything(), 'PUT', { settings })
    expect(result.settings).toEqual(settings)
  })
  it('validates server-wide result pagination and sends bounded search parameters without query expressions', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(tokens())).mockResolvedValueOnce(json({ code: 0, data: { items: [], total: 0, page: 2, hasNext: false } })).mockResolvedValueOnce(json({ code: 0, data: { items: [], total: 0, page: 99, hasNext: false } }))
    const client = new ApiClient(fetcher)
    await client.login('staff', 'test-only')
    const api = new StoreApi(client, store)
    expect(await api.products(2, ' special % ', 'soldout')).toEqual({ items: [], total: 0, page: 2, hasNext: false })
    expect(fetcher.mock.calls[1]![0]).toBe(`/api/v1/store/${store}/operations/products?page=2&limit=30&q=special+%25&status=soldout`)
    await expect(api.products(1)).rejects.toMatchObject({ kind: 'invalid' })
  })
  it('uses the manual print options and Trade order command contract', async () => {
    const client = new ApiClient()
    const tradeOrderUuid = '00000000-0000-4000-8000-000000000003'
    const commandUuid = '00000000-0000-4000-8000-000000000004'
    const requestUuid = '00000000-0000-4000-8000-000000000005'
    const data = vi.spyOn(client, 'data')
      .mockResolvedValueOnce({ items: [{ ruleUuid: store, name: 'Checkout receipt', deviceName: 'Counter printer', kind: 'receipt', copies: 1, ticketMode: 'single' }] })
      .mockResolvedValueOnce({ commandUuid, tradeOrderUuid, status: 'queued', requestUuids: [requestUuid] })
    const api = new StoreApi(client, store)
    expect(await api.printOptions()).toMatchObject([{ ruleUuid: store, kind: 'receipt' }])
    expect(await api.manualPrintOrder(tradeOrderUuid, store, commandUuid, '  Customer receipt  ')).toMatchObject({ status: 'queued', requestUuids: [requestUuid] })
    expect(data.mock.calls[0]![0]).toBe(`/api/v1/store/${store}/operations/print-options`)
    expect(data.mock.calls[1]).toEqual([
      `/api/v1/store/${store}/operations/trade-orders/${tradeOrderUuid}/print`,
      expect.anything(),
      'POST',
      { commandUuid, ruleUuid: store, reason: 'Customer receipt' },
    ])
    await expect(api.manualPrintOrder(tradeOrderUuid, store, commandUuid, '   ')).rejects.toMatchObject({ kind: 'invalid' })
  })
})
