import { describe, expect, it, vi } from 'vitest'
import { ApiClient, ApiError } from '../../src/api/client'
import {
  createJournalDraft, fetchAllPages, journalRowSchema, LedgerDataIncompleteError, loadBookDraftJournalDetails,
  loadScopedJournals, readAllManageInvoices, readAllManageOrders, readBooks, readJournal, uploadMediaFile, voidJournalDraft,
  type ScopedRows,
} from '../../src/api/finance'
import { journalDetailSchema } from '../../src/api/finance'
import type { JournalRow } from '../../src/domain/ledger'
import type { KeyValueStorage } from '../../src/domain/storage'

function memoryStorage(): KeyValueStorage & { dump(): Record<string, string> } {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
    removeItem: (key) => { values.delete(key) },
    dump: () => Object.fromEntries(values),
  }
}

const tokens = { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 7200 }
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`
const storeA = '11111111-1111-4111-8111-111111111111'
const storeB = '21111111-1111-4111-8111-211111111111'

function row(id: number, storeUuid: string | null | undefined, overrides: Partial<JournalRow> = {}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: uuid(id), accounting_date: '2026-12-15', summary: `Journal ${id}`, origin: 'manual', state: 'posted', revision: 1,
    number: null, reversal_of: null,
  }
  if (storeUuid !== undefined) base.store_uuid = storeUuid
  return { ...base, ...overrides }
}

function detail(id: number, storeUuid: string | null | undefined) {
  const base: Record<string, unknown> = {
    id: uuid(id), accounting_date: '2026-12-15', summary: `Journal ${id}`, origin: 'manual', state: 'draft', revision: 1,
    number: null, reversal_of: null,
    lines: [{ account_code: '6401', side: 'debit', amount: '100' }, { account_code: '2202', side: 'credit', amount: '100' }],
  }
  if (storeUuid !== undefined) base.store_uuid = storeUuid
  return base
}

function fakeClient(handler: (path: string, method: string, body?: unknown) => unknown | Promise<unknown>): ApiClient {
  return {
    requestEnvelope: vi.fn(async (path: string, method = 'GET', body?: unknown) => handler(path, method, body)),
    requestData: vi.fn(async (path: string, method: string, body: unknown) => {
      const envelope = await handler(path, method, body) as { data?: unknown }
      return envelope?.data
    }),
  } as unknown as ApiClient
}

describe('ApiClient authentication envelope', () => {
  it('logs in, sends bearer requests, validates envelopes and refreshes a rotating token once', async () => {
    const storage = memoryStorage()
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      if (url === '/api/auth/login') return jsonResponse(tokens)
      if (url === '/api/auth/token/refresh') return jsonResponse({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 7200 })
      if (calls.filter((call) => call.url === '/api/v1/app/users/me').length === 1 && init.headers && (init.headers as Record<string, string>).Authorization === 'Bearer access-1') {
        return jsonResponse({ message: 'expired' }, 401)
      }
      return jsonResponse({ code: 0, data: { ok: true } })
    })
    const client = new ApiClient(fetcher as unknown as typeof fetch, storage)
    const expired = vi.fn()
    client.setExpiredHandler(expired)
    await client.login('alice', 'secret')
    expect(client.hasSession()).toBe(true)
    expect(storage.dump()['ns-finance-console.auth.tokens']).toContain('refresh-1')
    const data = await client.requestEnvelope('/api/v1/app/users/me')
    expect(data.data).toEqual({ ok: true })
    expect(calls.map((call) => call.url)).toEqual(['/api/auth/login', '/api/v1/app/users/me', '/api/auth/token/refresh', '/api/v1/app/users/me'])
    const refreshCall = calls[2]!
    expect(JSON.parse(String(refreshCall.init.body))).toEqual({ refresh_token: 'refresh-1' })
    expect(refreshCall.init.credentials).toBe('omit')
    expect(refreshCall.init.redirect).toBe('error')
    expect(storage.dump()['ns-finance-console.auth.tokens']).toContain('access-2')
    expect(expired).not.toHaveBeenCalled()
    expect(calls[1]!.init.headers).toMatchObject({ Authorization: 'Bearer access-1', Accept: 'application/json' })
  })

  it('expires locally when refresh fails and never replays a rotating refresh token', async () => {
    const storage = memoryStorage()
    const now = Date.now()
    const fetcher = vi.fn(async (url: string) => {
      if (url === '/api/auth/login') return jsonResponse(tokens)
      if (url === '/api/v1/finance/accounting/books?page=1&limit=300') return jsonResponse({ message: 'expired' }, 401)
      if (url === '/api/auth/token/refresh') return jsonResponse({ message: 'reuse' }, 401)
      return jsonResponse({ code: 0, data: [] })
    })
    const client = new ApiClient(fetcher as unknown as typeof fetch, storage)
    const expired = vi.fn()
    client.setExpiredHandler(expired)
    await client.login('alice', 'secret')
    await expect(client.requestEnvelope('/api/v1/finance/accounting/books?page=1&limit=300')).rejects.toMatchObject({ kind: 'unauthorized' })
    expect(expired).toHaveBeenCalledTimes(1)
    expect(client.hasSession()).toBe(false)
    expect(storage.dump()['ns-finance-console.auth.tokens']).toBeUndefined()
    expect(fetcher.mock.calls.filter((call) => call[0] === '/api/auth/token/refresh')).toHaveLength(1)
    expect(Date.now() - now).toBeLessThan(5000)
  })

  it('maps network, aborted, forbidden and malformed responses without leaking transport details', async () => {
    const storage = memoryStorage()
    const fetcher = vi.fn(async (url: string) => {
      if (url === '/api/auth/login') return jsonResponse(tokens)
      if (url === '/api/v1/abort') throw new DOMException('Aborted', 'AbortError')
      if (url === '/api/v1/network') throw new TypeError('fetch failed')
      if (url === '/api/v1/forbidden') return jsonResponse({ message: 'finance_access_required', class: 'Forbidden' }, 403)
      if (url === '/api/v1/code') return jsonResponse({ code: 5, message: 'ignored' })
      return jsonResponse({ code: 0, data: 123 })
    })
    const client = new ApiClient(fetcher as unknown as typeof fetch, storage)
    const forbidden = vi.fn()
    client.setForbiddenHandler(forbidden)
    await client.login('alice', 'secret')
    await expect(client.requestEnvelope('/api/v1/network')).rejects.toMatchObject({ kind: 'network' })
    await expect(client.requestEnvelope('/api/v1/forbidden')).rejects.toMatchObject({ kind: 'forbidden', status: 403, serverMessage: 'finance_access_required' })
    expect(forbidden).toHaveBeenCalledTimes(1)
    await expect(client.requestEnvelope('/api/v1/forbidden', 'GET', undefined, { suppressForbiddenHandler: true })).rejects.toMatchObject({ kind: 'forbidden', status: 403 })
    expect(forbidden).toHaveBeenCalledTimes(1)
    await expect(client.requestEnvelope('/api/v1/code')).rejects.toMatchObject({ kind: 'request' })
    await expect(client.requestEnvelope('/api/v1/outside/../secret')).rejects.toMatchObject({ kind: 'invalid' })
    const controller = new AbortController()
    controller.abort()
    await expect(client.requestEnvelope('/api/v1/abort', 'GET', undefined, { signal: controller.signal })).rejects.toMatchObject({ kind: 'aborted' })
    await expect(client.requestEnvelope('/api/v1/abort')).rejects.toMatchObject({ kind: 'aborted' })
    const recorded = fetcher.mock.calls as unknown as Array<[string, RequestInit]>
    expect(recorded.every((call) => call[1].credentials === 'omit' && call[1].redirect === 'error' && call[1].cache === 'no-store')).toBe(true)
  })

  it('uploads authenticated multipart files without a JSON content type', async () => {
    const storage = memoryStorage()
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      if (url === '/api/auth/login') return jsonResponse(tokens)
      return jsonResponse({ code: 0, data: { id: 1, path: '/uploads/2026/12/shared.jpg' } })
    })
    const client = new ApiClient(fetcher as unknown as typeof fetch, storage)
    await client.login('alice', 'secret')
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'shared.jpg', { type: 'image/jpeg' })
    const path = await uploadMediaFile(client, file)
    expect(path).toBe('/uploads/2026/12/shared.jpg')
    const uploadCall = calls[1]!
    expect(uploadCall.url).toBe('/api/v1/app/media/upload')
    expect(uploadCall.init.method).toBe('POST')
    expect(uploadCall.init.body).toBeInstanceOf(FormData)
    expect((uploadCall.init.headers as Record<string, string>)['Content-Type']).toBeUndefined()
    expect((uploadCall.init.headers as Record<string, string>).Authorization).toBe('Bearer access-1')
  })

  it('logs out locally even if the server revoke request is unavailable', async () => {
    const storage = memoryStorage()
    const fetcher = vi.fn(async (url: string) => {
      if (url === '/api/auth/login') return jsonResponse(tokens)
      throw new TypeError('offline')
    })
    const client = new ApiClient(fetcher as unknown as typeof fetch, storage)
    await client.login('alice', 'secret')
    await client.logout()
    expect(client.hasSession()).toBe(false)
    expect(storage.dump()['ns-finance-console.auth.tokens']).toBeUndefined()
  })
})

describe('Finance pagination and scoped loading', () => {
  it('loads every management order and invoice page with expanded order items', async () => {
    const orders = Array.from({ length: 301 }, (_, index) => ({
      uuid: uuid(index + 1), status: 'paid', paymentStatus: 'paid', totalAmount: 9000, currency: 'cny',
      createdAt: '2026-12-10T04:00:00+08:00', metadata: { _store: { uuid: storeA }, _promotion: { originalAmount: 10000, discountAmount: 1000 } },
      items: [{ uuid: uuid(1000 + index), __metadata: { quantity: 1, unitPrice: 10000, price: 10000 } }],
    }))
    const paginator = (page: number, total: number) => ({ total, page, limit: 300, pages: Math.max(1, Math.ceil(total / 300)), has_previous: page > 1, has_next: page * 300 < total })
    const queries: string[] = []
    const orderClient = fakeClient((path) => {
      queries.push(path)
      const page = Number(new URL(path, 'http://local').searchParams.get('page'))
      return { code: 0, data: page === 1 ? orders.slice(0, 300) : orders.slice(300), paginator: paginator(page, orders.length) }
    })
    const loadedOrders = await readAllManageOrders(orderClient)
    expect(loadedOrders).toHaveLength(301)
    expect(loadedOrders[300]).toMatchObject({ uuid: uuid(301), currency: 'CNY' })
    expect(loadedOrders[0]?.items?.[0]).toMatchObject({ uuid: uuid(1000), __metadata: { unitPrice: 10000 } })
    expect(new URL(queries[0]!, 'http://local').searchParams.get('@expands')).toBe('items')
    expect(new URL(queries[0]!, 'http://local').searchParams.get('@order')).toBe('entity.createdAt|DESC')

    const duplicateClient = fakeClient(() => ({
      code: 0,
      data: [orders[0], orders[0]],
      paginator: { total: 2, page: 1, limit: 300, pages: 1, has_previous: false, has_next: false },
    }))
    await expect(readAllManageOrders(duplicateClient)).rejects.toMatchObject({ reason: 'duplicate_row' })

    const invoices = [
      { uuid: uuid(501), sourceType: 'trade_order', sourceId: uuid(1), status: 'partial_refunded', amount: 9000, refundedAmount: 1000, currency: 'cny', createdAt: '2026-12-11T09:00:00+08:00' },
      { uuid: uuid(502), sourceType: 'trade_order', sourceId: uuid(2), status: 'paid', amount: 5000, refundedAmount: 0, currency: 'CNY', createdAt: '2026-12-11T10:00:00+08:00' },
    ]
    const invoiceClient = fakeClient(() => ({
      code: 0,
      data: invoices,
      paginator: { total: invoices.length, page: 1, limit: 300, pages: 1, has_previous: false, has_next: false },
    }))
    const loadedInvoices = await readAllManageInvoices(invoiceClient)
    expect(loadedInvoices).toHaveLength(2)
    expect(loadedInvoices[0]).toMatchObject({ sourceType: 'trade_order', sourceId: uuid(1), refundedAmount: 1000, currency: 'CNY' })
  })

  it('keeps optional management-order and invoice 403 responses local instead of triggering a global reload', async () => {
    const storage = memoryStorage()
    const fetcher = vi.fn(async (url: string) => {
      if (url === '/api/auth/login') return jsonResponse(tokens)
      return jsonResponse({ message: 'finance_access_required', class: 'Forbidden' }, 403)
    })
    const client = new ApiClient(fetcher as unknown as typeof fetch, storage)
    const forbidden = vi.fn()
    client.setForbiddenHandler(forbidden)
    await client.login('alice', 'secret')

    await expect(readAllManageOrders(client)).rejects.toMatchObject({ kind: 'forbidden', status: 403 })
    await expect(readAllManageInvoices(client)).rejects.toMatchObject({ kind: 'forbidden', status: 403 })
    expect(forbidden).not.toHaveBeenCalled()
  })

  it('loads details only for draft journals across the whole book and reports unavailable details', async () => {
    const rows = [row(1, null, { state: 'draft' }), row(2, storeA, { state: 'posted' }), row(3, storeB, { state: 'draft' })]
    const calls: string[] = []
    const client = fakeClient((path) => {
      calls.push(path)
      if (path.includes('/journals?')) {
        return { code: 0, data: rows, paginator: { total: rows.length, page: 1, limit: 300, pages: 1, has_previous: false, has_next: false } }
      }
      const id = Number(path.match(/journals\/([0-9a-f-]+)$/i)?.[1]?.slice(-12))
      return { code: 0, data: detail(id, id === 1 ? null : storeB) }
    })

    const result = await loadBookDraftJournalDetails(client, 7, { from: '2026-12-01', to: '2026-12-31' })
    expect(result).toMatchObject({ complete: true, failedIds: [], tooMany: false })
    expect(result.details.map((entry) => entry.id)).toEqual([uuid(1), uuid(3)])
    expect(calls.filter((path) => path.includes('/journals?')).every((path) => !path.includes('store_uuid'))).toBe(true)
    expect(calls.some((path) => path.endsWith(`/journals/${uuid(2)}`))).toBe(false)

    const limited = await loadBookDraftJournalDetails(client, 7, {}, { maxRows: 1 })
    expect(limited).toEqual({ details: [], complete: false, failedIds: [], tooMany: true })

    const partialClient = fakeClient((path) => {
      if (path.includes('/journals?')) {
        return { code: 0, data: rows, paginator: { total: rows.length, page: 1, limit: 300, pages: 1, has_previous: false, has_next: false } }
      }
      if (path.endsWith(`/journals/${uuid(1)}`)) return { code: -1, message: 'not_found' }
      return { code: 0, data: detail(3, storeB) }
    })
    const partial = await loadBookDraftJournalDetails(partialClient, 7, {})
    expect(partial.complete).toBe(false)
    expect(partial.failedIds).toEqual([uuid(1)])
    expect(partial.details.map((entry) => entry.id)).toEqual([uuid(3)])
  })

  it('fetches every book page and rejects inconsistent paginators, duplicate rows and changing totals', async () => {
    const book = (id: number) => ({ id, entity: `Book ${id}`, currency: 'CNY', scale: 2, timezone: 'Asia/Shanghai', opening_date: '2026-01-01', opening_state: 'open' })
    const firstPage = Array.from({ length: 300 }, (_, index) => book(index + 1))
    const lastBook = book(301)
    const paginator = (page: number, total: number, limit = 300) => ({ total, page, limit, pages: Math.max(1, Math.ceil(total / limit)), has_previous: page > 1, has_next: page * limit < total })
    const client = fakeClient((path) => {
      const page = Number(new URL(path, 'http://local').searchParams.get('page'))
      return { code: 0, data: page === 1 ? firstPage : [lastBook], paginator: paginator(page, 301) }
    })
    const result = await readBooks(client)
    expect(result).toHaveLength(301)
    expect(result[300]!.id).toBe(301)

    const inconsistent = fakeClient(() => ({ code: 0, data: [row(1, null)], paginator: { total: 2, page: 1, limit: 300, pages: 1, has_previous: false, has_next: true } }))
    await expect(fetchAllPages(inconsistent, '/api/v1/finance/accounting/book/3/journals', {}, journalRowSchema, (item) => item.id)).rejects.toBeInstanceOf(LedgerDataIncompleteError)

    const duplicate = fakeClient(() => ({
      code: 0,
      data: Array.from({ length: 300 }, () => row(1, null)),
      paginator: paginator(1, 300),
    }))
    await expect(fetchAllPages(duplicate, '/api/v1/finance/accounting/book/3/journals', {}, journalRowSchema, (item) => item.id)).rejects.toMatchObject({ reason: 'duplicate_row' })

    let totalCall = 0
    const changing = fakeClient((path) => {
      const page = Number(new URL(path, 'http://local').searchParams.get('page'))
      totalCall += 1
      if (page === 1) return { code: 0, data: Array.from({ length: 300 }, (_, index) => row(index + 1, null)), paginator: paginator(1, 301) }
      return { code: 0, data: [row(301, null)], paginator: paginator(2, 302) }
    })
    await expect(fetchAllPages(changing, '/api/v1/finance/accounting/book/3/journals', {}, journalRowSchema, (item) => item.id)).rejects.toMatchObject({ reason: 'changing_paginator' })
    expect(totalCall).toBe(2)
  })

  it('filters Headquarters and store attribution exactly and verifies missing store_uuid through detail', async () => {
    const rowsPage = [
      row(1, null), row(2, storeA), row(3, storeB), row(4, undefined), row(5, undefined), row(6, undefined),
    ]
    const detailResponses: Record<number, Record<string, unknown>> = {
      4: detail(4, storeA),
      5: detail(5, null),
      6: detail(6, undefined),
    }
    const client = fakeClient((path) => {
      if (path.includes('/journals?')) return { code: 0, data: rowsPage, paginator: { total: rowsPage.length, page: 1, limit: 300, pages: 1, has_previous: false, has_next: false } }
      const id = Number(path.match(/journals\/([0-9a-f-]+)$/i)?.[1]?.slice(-12))
      if (detailResponses[id]) return { code: 0, data: detailResponses[id] }
      return { code: 0, data: detail(99, null) }
    })
    const hq: ScopedRows<JournalRow> = await loadScopedJournals(client, 7, null, { from: '2026-12-01', to: '2026-12-31' })
    expect(hq.rows.map((entry) => entry.id)).toEqual([uuid(1), uuid(5)])
    expect(hq.complete).toBe(false)
    expect(hq.unknownIds).toEqual([uuid(6)])
    const store: ScopedRows<JournalRow> = await loadScopedJournals(client, 7, storeA, {})
    expect(store.rows.map((entry) => entry.id)).toEqual([uuid(2), uuid(4)])
    expect(store.unknownIds).toEqual([uuid(6)])
    const other: ScopedRows<JournalRow> = await loadScopedJournals(client, 7, storeB, {})
    expect(other.rows.map((entry) => entry.id)).toEqual([uuid(3)])
    const detailClient = fakeClient(() => ({ code: 0, data: detail(4, storeA) }))
    const parsed = await readJournal(detailClient, 7, uuid(4))
    expect(parsed.store_uuid).toBe(storeA)
    expect(() => journalDetailSchema.parse({ ...detail(4, storeA), lines: [{ account_code: 'x', side: 'debit', amount: '0' }] })).toThrow()
  })

  it('normalizes empty metadata objects and rejects misplaced payloads on create/void', async () => {
    const calls: Array<{ path: string; method: string; body: unknown }> = []
    const client = fakeClient((path, method, body) => {
      calls.push({ path, method, body })
      if (path.endsWith('/commands/void-draft')) return { code: 0, data: { id: uuid(1), revision: 3 } }
      if (method === 'POST') return { code: 0, data: { ...detail(1, storeA), metadata: [], attachments: [] } }
      return { code: 0, data: detail(1, null) }
    })
    const payload = {
      origin: 'manual' as const, accounting_date: '2026-12-15', summary: 'Store purchase D-1 2026-12-15',
      lines: [{ account_code: 'PURCHASE_COST', side: 'debit' as const, amount: '100' }, { account_code: 'HQ_CLEARING', side: 'credit' as const, amount: '100' }],
      evidence: '' as const, attachments: ['https://finance.example.test/uploads/a.jpg'], metadata: { schema: 1 as const, data: { template: 'delivery_cost' } },
      store_uuid: storeA, command_id: uuid(50),
    }
    const created = await createJournalDraft(client, 7, payload)
    expect(created.store_uuid).toBe(storeA)
    expect(created.metadata).toBeNull()
    expect(calls[0]).toEqual({ path: '/api/v1/finance/accounting/book/7/journals', method: 'POST', body: payload })
    const voided = await voidJournalDraft(client, 7, { id: uuid(1), revision: 2, reason: 'Duplicate', command_id: uuid(51) })
    expect(voided).toEqual({ id: uuid(1), revision: 3 })
    expect(calls[1]).toEqual({
      path: '/api/v1/finance/accounting/book/7/commands/void-draft', method: 'POST',
      body: { id: uuid(1), revision: 2, reason: 'Duplicate', command_id: uuid(51) },
    })
    const wrongVoid = fakeClient(() => ({ code: 0, data: { id: uuid(99), revision: 3 } }))
    await expect(voidJournalDraft(wrongVoid, 7, { id: uuid(1), revision: 2, reason: 'Duplicate', command_id: uuid(51) })).rejects.toBeInstanceOf(ApiError)
  })
})
