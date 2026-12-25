import { z } from 'zod'
import { ApiError, type ApiClient, type RequestOptions } from './client'
import type { JournalDetail, JournalRow, FinanceWorkspace } from '../domain/ledger'
import type { HeadquartersInvoice, HeadquartersOrder } from '../domain/headquarters'

export class LedgerDataIncompleteError extends Error {
  constructor(public readonly reason: string) {
    super(reason)
    this.name = 'LedgerDataIncompleteError'
  }
}

const uuidSchema = z.string().uuid()
const currencySchema = z.string().regex(/^[A-Z]{3}$/)
const apiCurrencySchema = z.string().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase())
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const minorAmountSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const flagSchema = z.preprocess((value) => {
  if (typeof value === 'boolean') return value
  if (value === 0 || value === '0') return false
  if (value === 1 || value === '1') return true
  return value
}, z.boolean())

export const profileSchema = z.object({
  uuid: uuidSchema,
  username: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  roles: z.array(z.string()).default([]),
}).passthrough()

export const bookSchema = z.object({
  id: z.number().int().positive(),
  entity: z.string().min(1),
  currency: currencySchema,
  scale: z.number().int().min(0).max(6),
  timezone: z.string().min(1),
  opening_date: isoDateSchema,
  opening_state: z.string().min(1),
  store_uuid: uuidSchema.nullable().optional(),
})

const accountSchema = z.object({
  code: z.string().regex(/^[A-Z0-9][A-Z0-9._-]{0,31}$/),
  name: z.string().min(1),
  classification: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
  normal_side: z.enum(['debit', 'credit']),
  active: flagSchema,
  postable: flagSchema,
})

const periodSchema = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), state: z.string().min(1) })

const boundStoreSchema = z.object({
  uuid: uuidSchema,
  code: z.string().optional(),
  name: z.string().optional(),
  currency: z.string().optional(),
}).passthrough()

export const workspaceSchema = z.object({
  book: bookSchema.nullable(),
  accounts: z.array(accountSchema),
  periods: z.array(periodSchema),
  capabilities: z.array(z.string()),
  store_uuids: z.array(uuidSchema),
  stores: z.array(boundStoreSchema).optional(),
})

export const journalRowSchema = z.object({
  id: uuidSchema,
  accounting_date: isoDateSchema,
  summary: z.string().max(240),
  origin: z.string().min(1),
  state: z.enum(['draft', 'posted', 'voided']),
  revision: z.number().int().positive(),
  number: z.string().nullable().optional().transform((value) => value ?? null),
  reversal_of: uuidSchema.nullable().optional().transform((value) => value ?? null),
  store_uuid: uuidSchema.nullable().optional(),
})

const journalLineSchema = z.object({
  account_code: z.string().min(1),
  side: z.enum(['debit', 'credit']),
  amount: z.string().regex(/^[1-9]\d{0,18}$/),
  description: z.string().optional(),
  position: z.number().int().positive().optional(),
})

export const journalDetailSchema = z.object({
  id: uuidSchema,
  accounting_date: isoDateSchema,
  summary: z.string().max(240),
  origin: z.string().min(1),
  state: z.enum(['draft', 'posted', 'voided']),
  revision: z.number().int().positive(),
  number: z.string().nullable().optional().transform((value) => value ?? null),
  reversal_of: uuidSchema.nullable().optional().transform((value) => value ?? null),
  store_uuid: uuidSchema.nullable().optional(),
  lines: z.array(journalLineSchema),
  attachments: z.array(z.string()).optional(),
  metadata: z.unknown().optional(),
  evidence: z.string().optional(),
  reversed_by: uuidSchema.nullable().optional(),
  posted_at: z.string().nullable().optional(),
  posted_by: z.string().nullable().optional(),
}).passthrough()

export const paginatorSchema = z.object({
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
  pages: z.number().int().positive(),
  has_previous: z.boolean(),
  has_next: z.boolean(),
})

const expandedOrderItemSchema = z.object({
  quantity: minorAmountSchema.optional(),
  unitPrice: minorAmountSchema.optional(),
  price: minorAmountSchema.optional(),
  specificationTitle: z.string().nullable().optional(),
  productSnapshot: z.unknown().optional(),
}).passthrough()

export const manageOrderSchema = z.object({
  uuid: uuidSchema,
  status: z.string().min(1),
  paymentStatus: z.string().nullable().optional(),
  paymentMethod: z.string().nullable().optional(),
  paidAt: z.string().nullable().optional(),
  refundedAt: z.string().nullable().optional(),
  totalAmount: minorAmountSchema,
  currency: apiCurrencySchema,
  createdAt: z.string().min(1),
  metadata: z.unknown().optional(),
  items: z.array(z.object({
    quantity: minorAmountSchema.optional(),
    unitPrice: minorAmountSchema.optional(),
    price: minorAmountSchema.optional(),
    __metadata: expandedOrderItemSchema.nullable().optional(),
  }).passthrough()).optional(),
  storeUuid: uuidSchema.nullable().optional(),
  storeUuidSnapshot: uuidSchema.nullable().optional(),
}).passthrough()

export const manageInvoiceSchema = z.object({
  uuid: uuidSchema,
  sourceType: z.string().min(1),
  sourceId: z.string().min(1),
  status: z.string().min(1),
  amount: minorAmountSchema,
  refundedAmount: minorAmountSchema,
  currency: apiCurrencySchema,
  paidAt: z.string().nullable().optional(),
  refundedAt: z.string().nullable().optional(),
  createdAt: z.string().min(1),
}).passthrough()

function normalizeMetadata(value: unknown): Record<string, unknown> | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (Array.isArray(value)) {
    if (value.length === 0) return null
    throw new ApiError('invalid')
  }
  if (typeof value === 'object') return value as Record<string, unknown>
  throw new ApiError('invalid')
}

function normalizeDetail(value: z.infer<typeof journalDetailSchema>): JournalDetail {
  return {
    ...value,
    metadata: normalizeMetadata(value.metadata),
  }
}

export async function readProfile(client: ApiClient, options: RequestOptions = {}): Promise<z.infer<typeof profileSchema>> {
  return client.requestData('/api/v1/app/users/me', 'GET', undefined, profileSchema, options)
}

export async function readBooks(client: ApiClient, options: RequestOptions = {}): Promise<z.infer<typeof bookSchema>[]> {
  const result = await fetchAllPages(client, '/api/v1/finance/accounting/books', {}, bookSchema, (book) => String(book.id), options)
  return result.items
}

export async function readWorkspace(client: ApiClient, bookId: number, options: RequestOptions = {}): Promise<FinanceWorkspace> {
  if (!Number.isInteger(bookId) || bookId < 1) throw new ApiError('invalid')
  return client.requestData(`/api/v1/finance/accounting/book/${bookId}/workspace`, 'GET', undefined, workspaceSchema, options) as Promise<FinanceWorkspace>
}

export async function readJournal(client: ApiClient, bookId: number, id: string, options: RequestOptions = {}): Promise<JournalDetail> {
  const envelope = await client.requestEnvelope(`/api/v1/finance/accounting/book/${bookId}/journals/${encodeURIComponent(id)}`, 'GET', undefined, options)
  const parsed = journalDetailSchema.safeParse(envelope.data)
  if (!parsed.success || parsed.data.id !== id) throw new ApiError('invalid')
  return normalizeDetail(parsed.data)
}

/** Fetch every page and prove the paginator is internally consistent. */
export async function fetchAllPages<T>(client: ApiClient, path: string, params: Record<string, string>, schema: z.ZodType<T>, keyOf: (item: T) => string, options: RequestOptions & { maxPages?: number } = {}): Promise<{ items: T[]; total: number }> {
  const limit = 300
  const maxPages = options.maxPages ?? 1000
  const items: T[] = []
  const seen = new Set<string>()
  let expectedTotal: number | null = null
  let expectedPages: number | null = null
  for (let page = 1; page <= maxPages; page += 1) {
    const query = new URLSearchParams({ ...params, page: String(page), limit: String(limit) })
    const envelope = await client.requestEnvelope(`${path}?${query.toString()}`, 'GET', undefined, options)
    const rows = z.array(schema).safeParse(envelope.data)
    if (!rows.success) throw new LedgerDataIncompleteError('invalid_rows')
    const paginator = paginatorSchema.safeParse(envelope.paginator)
    if (!paginator.success) throw new LedgerDataIncompleteError('invalid_paginator')
    const meta = paginator.data
    const computedPages = Math.max(1, Math.ceil(meta.total / meta.limit))
    if (meta.limit !== limit || meta.page !== page || meta.total < 0 || meta.pages !== computedPages || meta.has_previous !== (page > 1) || meta.has_next !== (page < meta.pages)) {
      throw new LedgerDataIncompleteError('inconsistent_paginator')
    }
    if (expectedTotal === null) {
      expectedTotal = meta.total
      expectedPages = meta.pages
      if (expectedPages > maxPages) throw new LedgerDataIncompleteError('page_limit')
    } else if (expectedTotal !== meta.total || expectedPages !== meta.pages) {
      throw new LedgerDataIncompleteError('changing_paginator')
    }
    if (rows.data.length > limit) throw new LedgerDataIncompleteError('page_overflow')
    if (meta.has_next && rows.data.length === 0) throw new LedgerDataIncompleteError('empty_page')
    for (const row of rows.data) {
      const key = keyOf(row)
      if (seen.has(key)) throw new LedgerDataIncompleteError('duplicate_row')
      seen.add(key)
      items.push(row)
    }
    if (!meta.has_next) {
      if (items.length !== meta.total) throw new LedgerDataIncompleteError('total_mismatch')
      return { items, total: meta.total }
    }
  }
  throw new LedgerDataIncompleteError('page_limit')
}

export interface ScopedRows<T> {
  rows: T[]
  unknownIds: string[]
  complete: boolean
}

function hasStoreField(row: { store_uuid?: string | null }): boolean {
  return row.store_uuid !== undefined
}

/**
 * Load the complete book journal set for a date window, then filter by exact
 * attribution in the client. Rows missing attribution are checked through the
 * detail endpoint; unresolved rows make the result explicitly incomplete.
 */
export async function loadScopedJournals(client: ApiClient, bookId: number, target: null | string, params: Record<string, string>, options: RequestOptions & { maxPages?: number } = {}): Promise<ScopedRows<JournalRow>> {
  const path = `/api/v1/finance/accounting/book/${bookId}/journals`
  const base = params
  const result = await fetchAllPages<JournalRow>(client, path, base, journalRowSchema, (row) => row.id, options)
  const resolved: JournalRow[] = []
  const unknownIds: string[] = []
  for (const row of result.items) {
    if (hasStoreField(row)) {
      resolved.push(row)
      continue
    }
    try {
      const detail = await readJournal(client, bookId, row.id, { ...options, suppressForbiddenHandler: true })
      if (hasStoreField(detail)) resolved.push({ ...row, store_uuid: detail.store_uuid })
      else unknownIds.push(row.id)
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'aborted') throw error
      if (error instanceof ApiError && error.kind === 'unauthorized') throw error
      if (error instanceof ApiError && (error.status === 404 || error.status === 403)) unknownIds.push(row.id)
      else if (error instanceof ApiError && error.kind === 'network') throw error
      else unknownIds.push(row.id)
    }
  }
  const rows = resolved.filter((row) => target === null ? row.store_uuid === null : row.store_uuid === target)
  return { rows, unknownIds, complete: unknownIds.length === 0 }
}

export async function loadAllJournalDetails(client: ApiClient, bookId: number, target: null | string, params: Record<string, string>, options: RequestOptions & { concurrency?: number; maxRows?: number } = {}): Promise<{ details: JournalDetail[]; complete: boolean; unknownIds: string[]; tooMany: boolean }> {
  const scoped = await loadScopedJournals(client, bookId, target, params, options)
  const maxRows = options.maxRows ?? 2000
  if (scoped.rows.length > maxRows) return { details: [], complete: false, unknownIds: scoped.unknownIds, tooMany: true }
  const details: JournalDetail[] = new Array(scoped.rows.length)
  let cursor = 0
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, 6))
  const worker = async () => {
    while (cursor < scoped.rows.length) {
      const index = cursor++
      const row = scoped.rows[index]!
      const detail = await readJournal(client, bookId, row.id, options)
      details[index] = detail
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return { details, complete: scoped.complete, unknownIds: scoped.unknownIds, tooMany: false }
}

export interface BookDraftJournalDetails {
  details: JournalDetail[]
  complete: boolean
  failedIds: string[]
  tooMany: boolean
}

/** Load lines only for drafts in the whole book, without applying store attribution. */
export async function loadBookDraftJournalDetails(client: ApiClient, bookId: number, params: Record<string, string>, options: RequestOptions & { concurrency?: number; maxRows?: number; maxPages?: number } = {}): Promise<BookDraftJournalDetails> {
  const path = `/api/v1/finance/accounting/book/${bookId}/journals`
  const listed = await fetchAllPages<JournalRow>(client, path, params, journalRowSchema, (row) => row.id, options)
  const drafts = listed.items.filter((row) => row.state === 'draft')
  const maxRows = options.maxRows ?? 2000
  if (drafts.length > maxRows) return { details: [], complete: false, failedIds: [], tooMany: true }

  const loaded = new Map<string, JournalDetail>()
  const failedIds: string[] = []
  let cursor = 0
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, 6))
  const worker = async () => {
    while (cursor < drafts.length) {
      const index = cursor++
      const row = drafts[index]!
      try {
        const detail = await readJournal(client, bookId, row.id, { ...options, suppressForbiddenHandler: true })
        if (detail.state !== 'draft') failedIds.push(row.id)
        else loaded.set(row.id, detail)
      } catch (error) {
        if (error instanceof ApiError && (error.kind === 'aborted' || error.kind === 'unauthorized' || error.kind === 'network')) throw error
        failedIds.push(row.id)
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  const details = drafts.flatMap((row) => {
    const detail = loaded.get(row.id)
    return detail ? [detail] : []
  })
  return { details, complete: failedIds.length === 0, failedIds, tooMany: false }
}

export async function readAllManageOrders(client: ApiClient, options: RequestOptions & { maxPages?: number } = {}): Promise<HeadquartersOrder[]> {
  const result = await fetchAllPages<HeadquartersOrder>(
    client,
    '/api/v1/manage/orders',
    { '@order': 'entity.createdAt|DESC', '@expands': 'items' },
    manageOrderSchema,
    (order) => order.uuid,
    { ...options, suppressForbiddenHandler: true },
  )
  return result.items
}

export async function readAllManageInvoices(client: ApiClient, options: RequestOptions & { maxPages?: number } = {}): Promise<HeadquartersInvoice[]> {
  const result = await fetchAllPages<HeadquartersInvoice>(
    client,
    '/api/v1/manage/invoices',
    { '@order': 'entity.createdAt|DESC' },
    manageInvoiceSchema,
    (invoice) => invoice.uuid,
    { ...options, suppressForbiddenHandler: true },
  )
  return result.items
}

export interface CreateDraftResponse {
  detail: JournalDetail
}

export async function createJournalDraft(client: ApiClient, bookId: number, payload: unknown, options: RequestOptions = {}): Promise<JournalDetail> {
  const envelope = await client.requestEnvelope(`/api/v1/finance/accounting/book/${bookId}/journals`, 'POST', payload, options)
  const parsed = journalDetailSchema.safeParse(envelope.data)
  if (!parsed.success) throw new ApiError('invalid')
  return normalizeDetail(parsed.data)
}

const postResultSchema = z.object({ id: uuidSchema, revision: z.number().int().positive() })

export async function voidJournalDraft(client: ApiClient, bookId: number, input: { id: string; revision: number; reason: string; command_id: string }, options: RequestOptions = {}): Promise<{ id: string; revision: number }> {
  const response = await client.requestData(`/api/v1/finance/accounting/book/${bookId}/commands/void-draft`, 'POST', input, postResultSchema, options)
  if (response.id !== input.id) throw new ApiError('invalid')
  return response
}

const uploadSchema = z.object({ path: z.string().min(1).max(2048) }).passthrough()

export async function uploadMediaFile(client: ApiClient, file: File, options: RequestOptions = {}): Promise<string> {
  const form = new FormData()
  form.append('file', file)
  const envelope = await client.requestEnvelope('/api/v1/app/media/upload', 'POST', form, { timeoutMs: 60_000, ...options })
  const parsed = uploadSchema.safeParse(envelope.data)
  if (!parsed.success) throw new ApiError('invalid')
  return parsed.data.path
}
