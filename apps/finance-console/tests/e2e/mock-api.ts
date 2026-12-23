import { deflateSync } from 'node:zlib'
import { expect, type Page, type Route } from '@playwright/test'

export const STORE_A = '11111111-1111-4111-8111-111111111111'
export const STORE_B = '21111111-1111-4111-8111-211111111111'
export const PROFILE_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
export const UUID_PREFIX = '00000000-0000-4000-8000-'
export const uuid = (n: number) => `${UUID_PREFIX}${String(n).padStart(12, '0')}`

export const accounts = [
  { book_id: 2, code: '1002', name: 'Store bank', classification: 'asset', normal_side: 'debit', active: 1, postable: 1 },
  { book_id: 2, code: '1122', name: 'Receivable from HQ', classification: 'asset', normal_side: 'debit', active: 1, postable: 1 },
  { book_id: 2, code: '2202', name: 'Payable to HQ', classification: 'liability', normal_side: 'credit', active: 1, postable: 1 },
  { book_id: 2, code: '6001', name: 'Revenue', classification: 'revenue', normal_side: 'credit', active: 1, postable: 1 },
  { book_id: 2, code: '6401', name: 'Purchase cost', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
  { book_id: 2, code: 'PURCHASE_COST', name: 'Material purchase', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
  { book_id: 2, code: 'HQ_CLEARING', name: 'HQ clearing', classification: 'asset', normal_side: 'debit', active: 1, postable: 1 },
  { book_id: 2, code: '6402', name: 'Disabled cost', classification: 'expense', normal_side: 'debit', active: 0, postable: 1 },
]

export const books = [
  { id: 2, entity: '总店测试账套', currency: 'CNY', scale: 2, timezone: 'Asia/Shanghai', opening_date: '2026-01-01', opening_state: 'open', store_uuid: null },
  { id: 3, entity: '第二测试账套', currency: 'CNY', scale: 2, timezone: 'Asia/Shanghai', opening_date: '2026-01-01', opening_state: 'open', store_uuid: null },
]

export interface MockJournal {
  id: string
  accounting_date: string
  summary: string
  origin: string
  state: 'draft' | 'posted' | 'voided'
  revision: number
  number: string | null
  reversal_of: string | null
  store_uuid: string | null
  lines: Array<{ account_code: string; side: 'debit' | 'credit'; amount: string; description?: string }>
  attachments?: string[]
  metadata?: Record<string, unknown> | null
  reversed_by?: string | null
}

export interface MockOrder {
  uuid: string
  status: string
  paymentStatus?: string | null
  paymentMethod?: string | null
  paidAt?: string | null
  refundedAt?: string | null
  totalAmount: number
  currency: string
  createdAt: string
  metadata?: unknown
  items?: unknown[]
  storeUuid?: string | null
  storeUuidSnapshot?: string | null
}

export interface MockInvoice {
  uuid: string
  sourceType: string
  sourceId: string
  status: string
  amount: number
  refundedAmount: number
  currency: string
  paidAt?: string | null
  refundedAt?: string | null
  createdAt: string
}

export function purchaseSeed(overrides: Partial<MockJournal> = {}): MockJournal {
  return {
    id: uuid(101),
    accounting_date: '2026-12-10',
    summary: 'Store purchase D-001 2026-12-10',
    origin: 'manual',
    state: 'posted',
    revision: 1,
    number: '2026-1',
    reversal_of: null,
    store_uuid: STORE_A,
    attachments: ['/uploads/D-001.jpg'],
    metadata: {
      schema: 1,
      data: {
        template: 'delivery_cost',
        deliveryNo: 'D-001',
        deliveryDate: '2026-12-10',
        items: [{ name: 'Beef', quantity: '1', unit: 'piece', storePriceMinorPerPiece: '300000', lineMinor: '300000' }],
        freightMinor: '0',
        totalMinor: '300000',
      },
    },
    lines: [
      { account_code: '6401', side: 'debit', amount: '300000', description: 'Purchase D-001' },
      { account_code: '2202', side: 'credit', amount: '300000', description: 'Payable D-001' },
    ],
    ...overrides,
  }
}

export function hqSeed(): MockJournal {
  return {
    id: uuid(201),
    accounting_date: '2026-12-02',
    summary: 'HQ capital contribution',
    origin: 'manual',
    state: 'draft',
    revision: 1,
    number: null,
    reversal_of: null,
    store_uuid: null,
    metadata: null,
    attachments: [],
    lines: [
      { account_code: '1002', side: 'debit', amount: '5000', description: 'Bank' },
      { account_code: '6001', side: 'credit', amount: '5000', description: 'Capital' },
    ],
  }
}

export function otherStoreSeed(): MockJournal {
  return {
    ...purchaseSeed({ id: uuid(301), summary: 'Store B private purchase', number: '2026-3', store_uuid: STORE_B }),
    metadata: null,
  }
}

export function headquartersOrderSeed(overrides: Partial<MockOrder> = {}): MockOrder {
  return {
    uuid: uuid(401),
    status: 'paid',
    paymentStatus: 'paid',
    paymentMethod: 'mock',
    paidAt: '2026-12-10T04:05:00+08:00',
    refundedAt: null,
    totalAmount: 9000,
    currency: 'CNY',
    createdAt: '2026-12-10T04:00:00+08:00',
    metadata: {
      _store: { uuid: STORE_A, code: 'A01', name: '测试门店 A', currency: 'CNY' },
      _promotion: { originalAmount: 10000, discountAmount: 1000 },
    },
    items: [],
    ...overrides,
  }
}

export function headquartersInvoiceSeed(overrides: Partial<MockInvoice> = {}): MockInvoice {
  return {
    uuid: uuid(451),
    sourceType: 'trade_order',
    sourceId: uuid(401),
    status: 'partial_refunded',
    amount: 9000,
    refundedAmount: 1000,
    currency: 'CNY',
    paidAt: '2026-12-10T04:05:00+08:00',
    refundedAt: '2026-12-11T09:00:00+08:00',
    createdAt: '2026-12-10T04:04:00+08:00',
    ...overrides,
  }
}

export interface MockOptions {
  capabilities?: string[]
  journals?: MockJournal[]
  orders?: MockOrder[]
  invoices?: MockInvoice[]
  storeChoicesNamed?: boolean
  boundStores?: string[]
  aiModelsStatus?: number
  manageStatus?: number
}

export interface MockControl {
  journals: MockJournal[]
  orders: MockOrder[]
  invoices: MockInvoice[]
  createBodies: Array<Record<string, unknown>>
  voidBodies: Array<Record<string, unknown>>
  uploads: number
  uploadRequests: number
  aiCalls: Array<Record<string, unknown>>
  requests: Array<{ method: string; path: string; body?: unknown }>
  failCreateCount: number
  failUploadCount: number
  aiDelayMs: number
  aiReceiptAmount: string
  aiStatementAmount: string
  capabilities: string[]
}

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])))
  return Buffer.concat([length, typeBytes, data, crc])
}

function makePng(): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(1, 0)
  ihdr.writeUInt32BE(1, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const idat = deflateSync(Buffer.from([0, 200, 80, 40]))
  return Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))])
}

export const PNG_1X1 = makePng()

export function makeTextPdf(text = 'Delivery note D-PDF'): Buffer {
  const stream = `BT /F1 12 Tf 20 100 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'ascii'))
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xrefOffset = Buffer.byteLength(pdf, 'ascii')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, 'ascii')
}

async function json(route: Route, payload: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) })
}

function envelope(data: unknown, extra: Record<string, unknown> = {}) {
  return { code: 0, message: 'SUCCESS', data, ...extra }
}

function rowProjection(journal: MockJournal) {
  return {
    id: journal.id, accounting_date: journal.accounting_date, summary: journal.summary, origin: journal.origin,
    state: journal.state, revision: journal.revision, number: journal.number, reversal_of: journal.reversal_of, store_uuid: journal.store_uuid,
  }
}

function detailProjection(journal: MockJournal, hasAudit: boolean) {
  const base: Record<string, unknown> = {
    id: journal.id, accounting_date: journal.accounting_date, summary: journal.summary, origin: journal.origin,
    state: journal.state, revision: journal.revision, number: journal.number, reversal_of: journal.reversal_of,
    store_uuid: journal.store_uuid, lines: journal.lines, reversed_by: journal.reversed_by ?? null,
  }
  if (hasAudit) {
    base.attachments = journal.attachments ?? []
    base.metadata = journal.metadata ?? {}
    base.evidence = ''
  }
  return base
}

export async function installMockApi(page: Page, options: MockOptions = {}): Promise<MockControl> {
  const capabilities = options.capabilities ?? ['read', 'draft', 'audit']
  const hasAudit = capabilities.includes('audit')
  const control: MockControl = {
    journals: options.journals ? options.journals.map((journal) => ({ ...journal })) : [hqSeed(), purchaseSeed(), otherStoreSeed()],
    orders: options.orders ? options.orders.map((order) => ({ ...order })) : [headquartersOrderSeed()],
    invoices: options.invoices ? options.invoices.map((invoice) => ({ ...invoice })) : [headquartersInvoiceSeed()],
    createBodies: [],
    voidBodies: [],
    uploads: 0,
    uploadRequests: 0,
    aiCalls: [],
    requests: [],
    failCreateCount: 0,
    failUploadCount: 0,
    aiDelayMs: 0,
    aiReceiptAmount: '5500',
    aiStatementAmount: '3000',
    capabilities,
  }
  let nextId = 500

  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const method = request.method()
    let body: unknown
    if (method !== 'GET' && method !== 'HEAD') {
      const text = request.postData()
      if (text && !text.startsWith('------')) {
        try { body = JSON.parse(text) } catch { body = text }
      } else if (text) {
        body = '[multipart]'
      }
    }
    control.requests.push({ method, path: `${path}${url.search}`, body })

    if (path === '/api/auth/login') return json(route, { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 7200 })
    if (path === '/api/auth/token/refresh') return json(route, { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 7200 })
    if (path === '/api/auth/logout') return json(route, { code: 0, data: null })
    if (path === '/api/v1/app/users/me') return json(route, envelope({ uuid: PROFILE_UUID, username: 'hq_manager', email: 'hq@example.test', roles: [] }))

    if (path === '/api/v1/finance/accounting/books') return json(route, envelope(books, {
      paginator: { total: books.length, page: 1, limit: 300, pages: 1, has_previous: false, has_next: false },
    }))
    const workspaceMatch = /^\/api\/v1\/finance\/accounting\/book\/(\d+)\/workspace$/.exec(path)
    if (workspaceMatch) {
      const book = books.find((entry) => entry.id === Number(workspaceMatch[1])) ?? books[0]!
      const boundStores = options.boundStores ?? [STORE_A, STORE_B]
      return json(route, envelope({
        book, accounts, periods: [{ month: '2026-12', state: 'open' }, { month: '2027-01', state: 'open' }],
        capabilities,
        store_uuids: boundStores,
        ...(options.storeChoicesNamed === false ? {} : { stores: [
          { uuid: STORE_A, code: 'A01', name: '测试门店 A', currency: 'CNY' },
          { uuid: STORE_B, code: 'B01', name: '测试门店 B', currency: 'CNY' },
        ].filter((store) => boundStores.includes(store.uuid)) }),
      }))
    }
    if (path === '/api/v1/manage/orders' && method === 'GET') {
      if (options.manageStatus) return json(route, { message: 'finance_access_required', class: 'Forbidden' }, options.manageStatus)
      const pageNo = Number(url.searchParams.get('page') ?? '1')
      const limit = Number(url.searchParams.get('limit') ?? '20')
      const rows = [...control.orders].sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.uuid.localeCompare(left.uuid))
      const pages = Math.max(1, Math.ceil(rows.length / limit))
      return json(route, envelope(rows.slice((pageNo - 1) * limit, pageNo * limit), {
        paginator: { total: rows.length, page: pageNo, limit, pages, has_previous: pageNo > 1, has_next: pageNo < pages },
      }))
    }
    if (path === '/api/v1/manage/invoices' && method === 'GET') {
      if (options.manageStatus) return json(route, { message: 'finance_access_required', class: 'Forbidden' }, options.manageStatus)
      const pageNo = Number(url.searchParams.get('page') ?? '1')
      const limit = Number(url.searchParams.get('limit') ?? '20')
      const rows = [...control.invoices].sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.uuid.localeCompare(left.uuid))
      const pages = Math.max(1, Math.ceil(rows.length / limit))
      return json(route, envelope(rows.slice((pageNo - 1) * limit, pageNo * limit), {
        paginator: { total: rows.length, page: pageNo, limit, pages, has_previous: pageNo > 1, has_next: pageNo < pages },
      }))
    }
    const listMatch = /^\/api\/v1\/finance\/accounting\/book\/(\d+)\/journals$/.exec(path)
    if (listMatch && method === 'GET') {
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      const state = url.searchParams.get('state')
      const pageNo = Number(url.searchParams.get('page') ?? '1')
      const limit = Number(url.searchParams.get('limit') ?? '20')
      const filtered = control.journals.filter((journal) =>
        (!from || journal.accounting_date >= from) && (!to || journal.accounting_date <= to) && (!state || journal.state === state))
        .sort((left, right) => right.accounting_date.localeCompare(left.accounting_date) || right.id.localeCompare(left.id))
      const pages = Math.max(1, Math.ceil(filtered.length / limit))
      return json(route, envelope(filtered.slice((pageNo - 1) * limit, pageNo * limit).map(rowProjection), {
        paginator: { total: filtered.length, page: pageNo, limit, pages, has_previous: pageNo > 1, has_next: pageNo < pages },
      }))
    }
    if (listMatch && method === 'POST') {
      const payload = (body ?? {}) as Record<string, unknown>
      control.createBodies.push(payload)
      if (control.failCreateCount > 0) {
        control.failCreateCount -= 1
        return json(route, { message: 'temporarily_unavailable' }, 503)
      }
      const id = uuid(++nextId)
      const storeUuid = typeof payload.store_uuid === 'string' ? payload.store_uuid : null
      const journal: MockJournal = {
        id, accounting_date: String(payload.accounting_date), summary: String(payload.summary), origin: 'manual', state: 'draft', revision: 1,
        number: null, reversal_of: null, store_uuid: storeUuid, lines: payload.lines as MockJournal['lines'],
        attachments: payload.attachments as string[], metadata: payload.metadata as Record<string, unknown>,
      }
      control.journals.push(journal)
      return json(route, envelope(detailProjection(journal, hasAudit)), 201)
    }
    const detailMatch = /^\/api\/v1\/finance\/accounting\/book\/(\d+)\/journals\/([0-9a-f-]+)$/i.exec(path)
    if (detailMatch && method === 'GET') {
      const journal = control.journals.find((entry) => entry.id === detailMatch[2])
      if (!journal) return json(route, { message: 'journal_not_found' }, 404)
      return json(route, envelope(detailProjection(journal, hasAudit)))
    }
    const voidMatch = /^\/api\/v1\/finance\/accounting\/book\/(\d+)\/commands\/void-draft$/.exec(path)
    if (voidMatch && method === 'POST') {
      const payload = body as { id: string; revision: number; reason: string; command_id: string }
      control.voidBodies.push(payload)
      const journal = control.journals.find((entry) => entry.id === payload.id)
      if (!journal) return json(route, { message: 'journal_not_found' }, 404)
      if (journal.state !== 'draft' || journal.revision !== payload.revision) return json(route, { message: 'stale_draft' }, 409)
      if (typeof payload.reason !== 'string' || !payload.reason.trim()) return json(route, { message: 'invalid_text' }, 400)
      journal.state = 'voided'
      journal.revision += 1
      return json(route, envelope({ id: journal.id, revision: journal.revision }))
    }
    if (path === '/api/v1/app/media/upload' && method === 'POST') {
      control.uploadRequests += 1
      if (control.failUploadCount > 0) {
        control.failUploadCount -= 1
        return json(route, { message: 'media_storage_unavailable' }, 503)
      }
      control.uploads += 1
      const relative = `/uploads/2026/12/upload-${control.uploads}.jpg`
      return json(route, envelope({ id: control.uploads, filename: `upload-${control.uploads}.jpg`, path: relative }), 201)
    }
    return json(route, { message: 'unexpected_endpoint' }, 404)
  })

  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type, x-opencode-session',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json',
  }
  await page.route('**/api/finance-ai/opencode/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders })
      return
    }
    const headers = request.headers()
    if (headers.authorization !== 'Bearer test-key') {
      await route.fulfill({ status: 401, headers: corsHeaders, body: JSON.stringify({ error: 'unauthorized' }) })
      return
    }
    if (url.pathname.endsWith('/models') && request.method() === 'GET') {
      if (options.aiModelsStatus && options.aiModelsStatus !== 200) {
        await route.fulfill({ status: options.aiModelsStatus, headers: corsHeaders, body: JSON.stringify({ error: 'models' }) })
        return
      }
      await route.fulfill({ status: 200, headers: corsHeaders, body: JSON.stringify({ data: [
        { id: 'other-model', name: 'Other Model' },
        { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
      ] }) })
      return
    }
    if (url.pathname.endsWith('/chat/completions') && request.method() === 'POST') {
      if (control.aiDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, control.aiDelayMs))
      const body = JSON.parse(request.postData() ?? '{}') as { messages?: Array<{ content?: unknown }> }
      const text = JSON.stringify(body.messages ?? [])
      control.aiCalls.push(body as unknown as Record<string, unknown>)
      let content: Record<string, unknown>
      if (text.includes('purchase delivery note')) {
        content = {
          supplier: '测试牛肉供应商', delivery_no: 'D-AI-01', delivery_date: '2026-12-14', currency: 'CNY',
          items: [
            { name: 'Beef', quantity: '2.5', unit: 'kg', unit_price: '50', line_amount: '125' },
            { name: 'Box', quantity: '2', unit: 'piece', unit_price: '10', line_amount: '20' },
            { name: 'Greens', quantity: '3.5', unit: 'jin', unit_price: '20', line_amount: '70' },
          ],
          freight: '20', total: '235', uncertain_fields: [],
          account_suggestion: { debit_account: '6401', credit_account: '2202', reason: '与历史购货成本凭证一致', similar_journal_ids: [uuid(101)] },
        }
      } else if (text.includes('store purchase statement')) {
        content = {
          period_start: '2026-12-01', period_end: '2026-12-17', currency: 'CNY',
          rows: [{ delivery_no: 'D-001', delivery_date: '2026-12-10', item_name: 'Beef', quantity: '1', unit: 'piece', amount: control.aiStatementAmount }],
          uncertain_fields: [],
        }
      } else {
        content = {
          payment_date: '2026-12-15', amount: control.aiReceiptAmount, currency: 'CNY', reference: 'R-888', payee_name: '测试门店 A',
          status: 'succeeded', uncertain_fields: [],
          account_suggestion: { debit_account: '1002', credit_account: '1122', reason: '与既有结算回单科目一致', similar_journal_ids: [] },
        }
      }
      await route.fulfill({ status: 200, headers: corsHeaders, body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }) })
      return
    }
    await route.fulfill({ status: 404, headers: corsHeaders, body: JSON.stringify({ error: 'not_found' }) })
  })

  return control
}

export async function login(page: Page, identifier = 'manager', password = 'secret') {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await page.getByPlaceholder('账号 / 邮箱 / 手机号').fill(identifier)
  await page.getByPlaceholder('密码').fill(password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '选择受权账簿' })).toBeVisible()
}

export async function chooseBookAndScope(page: Page, scope: 'hq' | 'store', store?: string) {
  await page.locator('.book-card').filter({ hasText: '总店测试账套' }).getByRole('button', { name: '进入账簿' }).click()
  await expect(page.getByRole('heading', { name: '选择账务视图' })).toBeVisible()
  if (scope === 'hq') {
    await page.locator('.scope-card').filter({ hasText: '总部账' }).click()
    return
  }
  await page.locator('.scope-card').filter({ hasText: '门店账' }).click()
  await expect(page.getByRole('heading', { name: '选择门店' })).toBeVisible()
  if (store) {
    await page.locator('.store-card').filter({ hasText: store }).getByRole('button', { name: '选择门店' }).click()
  }
}

export async function openStore(page: Page, store = '测试门店 A') {
  await login(page)
  await chooseBookAndScope(page, 'store', store)
}

export function apiRequests(control: MockControl, method: string, predicate: (path: string) => boolean) {
  return control.requests.filter((request) => request.method === method && predicate(request.path))
}
