import { describe, expect, it, vi } from 'vitest'
import { ApiClient, ApiError } from '../../src/staff/adapters/api-client'
import { StoreApi } from '../../src/staff/adapters/live'

const storeUuid = '00000000-0000-4000-8000-000000000001'
const orderUuid = '00000000-0000-4000-8000-000000000009'
const storeCode = 'S1'
const counterUuid = '00000000-0000-4000-8000-000000000006'

type Call = { path: string; method: string }

function setup(handler: (path: string, method: string) => Promise<unknown>) {
  const client = new ApiClient()
  const calls: Call[] = []
  const data = vi.spyOn(client, 'data').mockImplementation(((path: string, _schema: unknown, method = 'GET') => {
    calls.push({ path, method })
    return handler(path, method)
  }) as unknown as typeof client.data)
  return { api: new StoreApi(client, storeUuid), data, calls }
}

function legacyOrder() {
  return setup((path, method) => {
    if (path === '/api/v1/app/orders' && method === 'POST') return Promise.resolve({ uuid: orderUuid, status: 'pending' })
    if (path === `/api/v1/app/orders/${orderUuid}/confirm` && method === 'POST') return Promise.resolve({ uuid: orderUuid, status: 'confirmed' })
    return Promise.reject(new Error(`unexpected request ${method} ${path}`))
  })
}

describe('legacy order creation for employee counter rounds', () => {
  it('creates a Trade order and confirms it in two sequential requests', async () => {
    const { api, calls } = legacyOrder()

    await expect(api.legacyCreateOrder(storeCode, counterUuid, 'CNY', [{ specificationId: 1, quantity: 1 }], '')).resolves.toEqual({
      uuid: orderUuid,
      status: 'confirmed',
    })
    expect(calls).toEqual([
      { path: '/api/v1/app/orders', method: 'POST' },
      { path: `/api/v1/app/orders/${orderUuid}/confirm`, method: 'POST' },
    ])
  })

  it('treats an already confirmed order as a successful confirmation', async () => {
    const { api, calls } = setup((path, method) => {
      if (path === '/api/v1/app/orders' && method === 'POST') return Promise.resolve({ uuid: orderUuid, status: 'pending' })
      if (path === `/api/v1/app/orders/${orderUuid}/confirm` && method === 'POST') {
        return Promise.reject(new ApiError('request', 400, 'Order cannot be confirmed in current status.'))
      }
      if (path === `/api/v1/app/orders/${orderUuid}` && method === 'GET') return Promise.resolve({ uuid: orderUuid, status: 'confirmed' })
      return Promise.reject(new Error(`unexpected request ${method} ${path}`))
    })

    await expect(api.legacyCreateOrder(storeCode, counterUuid, 'CNY', [{ specificationId: 1, quantity: 1 }], '')).resolves.toEqual({
      uuid: orderUuid,
      status: 'confirmed',
    })
    expect(calls).toEqual([
      { path: '/api/v1/app/orders', method: 'POST' },
      { path: `/api/v1/app/orders/${orderUuid}/confirm`, method: 'POST' },
      { path: `/api/v1/app/orders/${orderUuid}`, method: 'GET' },
    ])
  })

  it('rethrows the confirmation failure when the order is still pending', async () => {
    const { api, calls } = setup((path, method) => {
      if (path === '/api/v1/app/orders' && method === 'POST') return Promise.resolve({ uuid: orderUuid, status: 'pending' })
      if (path === `/api/v1/app/orders/${orderUuid}/confirm` && method === 'POST') {
        return Promise.reject(new ApiError('request', 400, 'Order cannot be confirmed in current status.'))
      }
      if (path === `/api/v1/app/orders/${orderUuid}` && method === 'GET') return Promise.resolve({ uuid: orderUuid, status: 'pending' })
      return Promise.reject(new Error(`unexpected request ${method} ${path}`))
    })

    await expect(api.legacyCreateOrder(storeCode, counterUuid, 'CNY', [{ specificationId: 1, quantity: 1 }], '')).rejects.toMatchObject({
      status: 400,
      serverMessage: 'Order cannot be confirmed in current status.',
    })
    expect(calls).toEqual([
      { path: '/api/v1/app/orders', method: 'POST' },
      { path: `/api/v1/app/orders/${orderUuid}/confirm`, method: 'POST' },
      { path: `/api/v1/app/orders/${orderUuid}`, method: 'GET' },
    ])
  })

  it('keeps the original confirmation failure when the order lookup fails', async () => {
    const { api } = setup((path, method) => {
      if (path === '/api/v1/app/orders' && method === 'POST') return Promise.resolve({ uuid: orderUuid, status: 'pending' })
      if (path === `/api/v1/app/orders/${orderUuid}/confirm` && method === 'POST') {
        return Promise.reject(new ApiError('request', 400, 'Order cannot be confirmed in current status.'))
      }
      if (path === `/api/v1/app/orders/${orderUuid}` && method === 'GET') return Promise.reject(new ApiError('network'))
      return Promise.reject(new Error(`unexpected request ${method} ${path}`))
    })

    await expect(api.legacyCreateOrder(storeCode, counterUuid, 'CNY', [{ specificationId: 1, quantity: 1 }], '')).rejects.toMatchObject({
      status: 400,
      serverMessage: 'Order cannot be confirmed in current status.',
    })
  })

  it('skips confirmation when creation already returned a confirmed order', async () => {
    const { api, calls } = setup((path, method) => {
      if (path === '/api/v1/app/orders' && method === 'POST') return Promise.resolve({ uuid: orderUuid, status: 'confirmed' })
      return Promise.reject(new Error(`unexpected request ${method} ${path}`))
    })

    await expect(api.legacyCreateOrder(storeCode, counterUuid, 'CNY', [{ specificationId: 1, quantity: 1 }], '')).resolves.toEqual({
      uuid: orderUuid,
      status: 'confirmed',
    })
    expect(calls).toEqual([{ path: '/api/v1/app/orders', method: 'POST' }])
  })

  it('requires an explicit confirmed status from the confirmation response schema', async () => {
    const { api, data } = legacyOrder()

    await api.legacyCreateOrder(storeCode, counterUuid, 'CNY', [{ specificationId: 1, quantity: 1 }], '')

    const createSchema = data.mock.calls[0]![1] as { safeParse: (value: unknown) => { success: boolean } }
    const confirmSchema = data.mock.calls[1]![1] as { safeParse: (value: unknown) => { success: boolean } }
    expect(createSchema.safeParse({ uuid: orderUuid }).success).toBe(false)
    expect(confirmSchema.safeParse({ uuid: orderUuid }).success).toBe(false)
    expect(confirmSchema.safeParse({ uuid: orderUuid, status: 'pending' }).success).toBe(false)
    expect(confirmSchema.safeParse({ uuid: orderUuid, status: 'confirmed' }).success).toBe(true)
  })

  it('does not treat unrelated confirmation errors as an already confirmed order', async () => {
    const { api, calls } = setup((path, method) => {
      if (path === '/api/v1/app/orders' && method === 'POST') return Promise.resolve({ uuid: orderUuid, status: 'pending' })
      if (path === `/api/v1/app/orders/${orderUuid}/confirm` && method === 'POST') return Promise.reject(new ApiError('network'))
      return Promise.reject(new Error(`unexpected request ${method} ${path}`))
    })

    await expect(api.legacyCreateOrder(storeCode, counterUuid, 'CNY', [{ specificationId: 1, quantity: 1 }], '')).rejects.toMatchObject({
      kind: 'network',
    })
    expect(calls).toEqual([
      { path: '/api/v1/app/orders', method: 'POST' },
      { path: `/api/v1/app/orders/${orderUuid}/confirm`, method: 'POST' },
    ])
  })
})
