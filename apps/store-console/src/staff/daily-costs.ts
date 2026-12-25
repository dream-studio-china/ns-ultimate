import type { StoreApi } from './adapters/live'
import {
  readStoreJournal, readStoreJournalRegisterPage, type StoreLedgerAccount, type StoreLedgerJournalDetail,
  type StoreLedgerJournalRegister, type StoreJournalMetadata,
} from './adapters/store-ledger'

export const DAILY_COST_CATEGORY_IDS = ['purchase', 'salary', 'rent', 'other_daily', 'repair', 'utility', 'consumables', 'temporary_transport'] as const
export type DailyCostCategoryId = typeof DAILY_COST_CATEGORY_IDS[number]
export const DEFAULT_DAILY_COST_CATEGORY: DailyCostCategoryId = 'purchase'

export const DAILY_COST_EXPENSE_ACCOUNT_CODES: Readonly<Record<DailyCostCategoryId, string>> = {
  purchase: 'PURCHASE_COST',
  salary: 'SALARY_EXPENSE',
  rent: 'RENT_EXPENSE',
  other_daily: 'OTHER_OPERATING_EXPENSE',
  repair: 'MAINTENANCE_EXPENSE',
  utility: 'UTILITY_EXPENSE',
  consumables: 'CONSUMABLES_EXPENSE',
  temporary_transport: 'TRANSPORT_EXPENSE',
}

export const DAILY_COST_FORBIDDEN_PAYMENT_ACCOUNT_CODES = ['HQ_CLEARING'] as const

const DAILY_COST_PAYABLE_ACCOUNT_CODES: Readonly<Record<DailyCostCategoryId, readonly string[]>> = {
  purchase: ['STAFF_ADVANCE_PAYABLE'],
  salary: ['SALARY_PAYABLE'],
  rent: ['RENT_PAYABLE'],
  other_daily: ['STAFF_ADVANCE_PAYABLE'],
  repair: ['STAFF_ADVANCE_PAYABLE'],
  utility: ['UTILITY_PAYABLE'],
  consumables: ['STAFF_ADVANCE_PAYABLE'],
  temporary_transport: ['STAFF_ADVANCE_PAYABLE'],
}

const DAILY_COST_PAYMENT_PREFERENCE: Readonly<Record<DailyCostCategoryId, readonly string[]>> = {
  purchase: ['STAFF_ADVANCE_PAYABLE', 'STORE_BANK', 'STORE_CASH'],
  salary: ['STORE_BANK', 'STORE_CASH', 'SALARY_PAYABLE'],
  rent: ['STORE_BANK', 'STORE_CASH', 'RENT_PAYABLE'],
  other_daily: ['STAFF_ADVANCE_PAYABLE', 'STORE_BANK', 'STORE_CASH'],
  repair: ['STAFF_ADVANCE_PAYABLE', 'STORE_BANK', 'STORE_CASH'],
  utility: ['STORE_BANK', 'STORE_CASH', 'UTILITY_PAYABLE'],
  consumables: ['STAFF_ADVANCE_PAYABLE', 'STORE_BANK', 'STORE_CASH'],
  temporary_transport: ['STAFF_ADVANCE_PAYABLE', 'STORE_BANK', 'STORE_CASH'],
}

export type DailyCostItem = { name: string; quantity: string }
export type DailyCostAccounts = {
  categoryAccounts: Record<DailyCostCategoryId, StoreLedgerAccount | null>
  categoryPaymentAccounts: Record<DailyCostCategoryId, StoreLedgerAccount[]>
  defaultPaymentAccounts: Record<DailyCostCategoryId, StoreLedgerAccount | null>
}

export type DailyCostPeriod = { month: string; state: string }
export type DailyCostDateProblem = 'invalid_date' | 'before_opening' | 'period_closed'

const usable = (account: StoreLedgerAccount) => Boolean(Number(account.active)) && Boolean(Number(account.postable))
const byteLength = (value: string) => new TextEncoder().encode(value).length

export function checkDailyCostDate(
  date: string,
  openingDate: string,
  periods: readonly DailyCostPeriod[],
): DailyCostDateProblem | null {
  if (!isDailyCostCalendarDate(date)) return 'invalid_date'
  if (date < openingDate) return 'before_opening'
  // The backend returns locked periods only; a month on or after the opening
  // date remains open unless it is explicitly listed as non-open.
  const period = periods.find(period => period.month === date.slice(0, 7))
  if (period && period.state !== 'open') return 'period_closed'
  return null
}

export function isDailyCostCalendarDate(date: string): boolean {
  const match = /^([1-9]\d{3})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
}

export function validDailyCostSummary(value: string): string | null {
  const summary = value.trim()
  if (!summary || summary.includes('\0') || byteLength(summary) > 240) return null
  return summary
}

export function resolveDailyCostAccounts(accounts: readonly StoreLedgerAccount[]): DailyCostAccounts {
  const byCode = new Map(accounts.map(account => [account.code, account]))
  const forbiddenPayments = new Set<string>(DAILY_COST_FORBIDDEN_PAYMENT_ACCOUNT_CODES)
  const usableAssets = accounts.filter(account => usable(account) && account.classification === 'asset' && !forbiddenPayments.has(account.code))
  const categoryAccounts = {} as Record<DailyCostCategoryId, StoreLedgerAccount | null>
  const categoryPaymentAccounts = {} as Record<DailyCostCategoryId, StoreLedgerAccount[]>
  const defaultPaymentAccounts = {} as Record<DailyCostCategoryId, StoreLedgerAccount | null>
  for (const id of DAILY_COST_CATEGORY_IDS) {
    const account = byCode.get(DAILY_COST_EXPENSE_ACCOUNT_CODES[id])
    categoryAccounts[id] = account && usable(account) && account.classification === 'expense' ? account : null

    const eligible: StoreLedgerAccount[] = []
    const seen = new Set<string>()
    const payableAccounts = DAILY_COST_PAYABLE_ACCOUNT_CODES[id]
      .map(code => byCode.get(code))
      .filter((account): account is StoreLedgerAccount => Boolean(account && usable(account) && account.classification === 'liability'))
    for (const candidate of [...payableAccounts, ...usableAssets]) {
      if (seen.has(candidate.code)) continue
      seen.add(candidate.code)
      eligible.push(candidate)
    }
    const ordered: StoreLedgerAccount[] = []
    for (const code of DAILY_COST_PAYMENT_PREFERENCE[id]) {
      const preferred = eligible.find(account => account.code === code)
      if (preferred && !ordered.some(account => account.code === preferred.code)) ordered.push(preferred)
    }
    for (const account of eligible) {
      if (!ordered.some(candidate => candidate.code === account.code)) ordered.push(account)
    }
    categoryPaymentAccounts[id] = ordered
    defaultPaymentAccounts[id] = ordered[0] ?? null
  }
  return { categoryAccounts, categoryPaymentAccounts, defaultPaymentAccounts }
}

function normalizeDailyCostQuantity(value: string): string | null {
  const match = /^(0|[1-9]\d{0,8})(?:\.(\d{1,4}))?$/.exec(value.trim())
  if (!match) return null
  const whole = match[1]!
  const fraction = (match[2] ?? '').replace(/0+$/, '')
  if (whole === '0' && !fraction) return null
  return fraction ? `${whole}.${fraction}` : whole
}

/** Validate and normalize partial purchase rows. Completely blank rows are ignored. */
export function normalizeDailyCostItems(rows: readonly DailyCostItem[]): DailyCostItem[] | null {
  const items: DailyCostItem[] = []
  for (const row of rows) {
    const name = row.name.trim()
    const rawQuantity = row.quantity.trim()
    if (!name && !rawQuantity) continue
    const quantity = normalizeDailyCostQuantity(rawQuantity)
    if (!name || name.includes('\0') || byteLength(name) > 160 || !quantity || items.length >= 100) return null
    items.push({ name, quantity })
  }
  return items
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (byteLength(value) <= maxBytes) return value
  const ellipsis = '…'
  const limit = Math.max(0, maxBytes - byteLength(ellipsis))
  let result = ''
  let used = 0
  for (const character of value) {
    const size = byteLength(character)
    if (used + size > limit) break
    result += character
    used += size
  }
  return `${result}${ellipsis}`
}

export function buildDailyCostSummary(categoryLabel: string, items: readonly DailyCostItem[]): string {
  const label = categoryLabel.trim()
  const itemSummary = items.map(item => `${item.name} × ${item.quantity}`).join(', ')
  return truncateUtf8(itemSummary ? `${label}: ${itemSummary}` : label, 240)
}

export function buildDailyCostLines(amountMinor: string, expenseAccount: string, paymentAccount: string) {
  return [
    { account_code: expenseAccount, side: 'debit' as const, amount: amountMinor },
    { account_code: paymentAccount, side: 'credit' as const, amount: amountMinor },
  ]
}

export function buildDailyCostMetadata(input: {
  categoryId: DailyCostCategoryId
  categoryLabel: string
  expenseAccountCode: string
  items?: readonly DailyCostItem[]
  createdByUuid: string
  createdAt: string
}): StoreJournalMetadata {
  return {
    schema: 1,
    data: {
      template: 'daily_cost',
      category: { id: input.categoryId, label: input.categoryLabel, account_code: input.expenseAccountCode },
      ...(input.items?.length ? { items: input.items.map(item => ({ name: item.name, quantity: item.quantity })) } : {}),
      createdBy: { uuid: input.createdByUuid },
      createdAt: input.createdAt,
    },
  }
}

export function metadataWithinLimit(metadata: StoreJournalMetadata): boolean {
  return new TextEncoder().encode(JSON.stringify(metadata)).length <= 8192
}

type DetailResult = { ok: true; detail: StoreLedgerJournalDetail } | { ok: false }

export type DailyCostEntry = {
  id: string
  accountingDate: string
  summary: string
  state: 'draft' | 'posted' | 'voided'
  origin: 'manual' | 'reversal'
  revision: number
  number: string | null
  categoryId: string | null
  categoryLabel: string | null
  items: DailyCostItem[]
  amountMinor: string | null
  createdByUuid: string | null
  createdAt: string | null
  reversalOf: string | null
  incomplete: boolean
}

export type DailyCostDay = {
  date: string
  complete: boolean
  postedNet: string | null
  draftNet: string | null
  totalNet: string | null
  entries: DailyCostEntry[]
}

const asRecord = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const asText = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

export function dailyCostSnapshot(detail: StoreLedgerJournalDetail) {
  const metadata = detail.metadata
  if (!metadata || metadata.schema !== 1) return null
  const data = metadata.data
  if (data.template !== 'daily_cost') return null
  const category = asRecord(data.category)
  const createdBy = asRecord(data.createdBy)
  const items: DailyCostItem[] = []
  if (Array.isArray(data.items)) {
    for (const value of data.items) {
      const item = asRecord(value)
      const name = asText(item?.name)
      const rawQuantity = asText(item?.quantity)
      const quantity = rawQuantity ? normalizeDailyCostQuantity(rawQuantity) : null
      if (name && quantity) items.push({ name, quantity })
    }
  }
  return {
    categoryId: asText(category?.id),
    categoryLabel: asText(category?.label),
    items,
    createdByUuid: asText(createdBy?.uuid),
    createdAt: asText(data.createdAt),
  }
}

function validatedExpenseAmount(detail: StoreLedgerJournalDetail, accounts: ReadonlyMap<string, StoreLedgerAccount>, origin: 'manual' | 'reversal'): bigint | null {
  if (detail.lines.length < 2) return null
  const positions = new Set<number>()
  let expenseAmount = 0n
  let paymentAmount = 0n
  for (const line of detail.lines) {
    if (!Number.isInteger(line.position) || line.position <= 0 || positions.has(line.position)) return null
    positions.add(line.position)
    if (!/^[1-9]\d{0,18}$/.test(line.amount)) return null
    const amount = BigInt(line.amount)
    if (amount <= 0n || amount > 9223372036854775807n) return null
    const account = accounts.get(line.account_code)
    if (!account) return null
    if (account.classification === 'expense') {
      const expectedSide = origin === 'manual' ? 'debit' : 'credit'
      if (line.side !== expectedSide) return null
      expenseAmount += amount
    } else if (account.classification === 'asset' || account.classification === 'liability') {
      const expectedSide = origin === 'manual' ? 'credit' : 'debit'
      if (line.side !== expectedSide) return null
      paymentAmount += amount
    } else {
      return null
    }
  }
  if (expenseAmount <= 0n || expenseAmount !== paymentAmount) return null
  return origin === 'manual' ? expenseAmount : -expenseAmount
}

function fallbackEntry(row: StoreLedgerJournalRegister, incomplete: boolean): DailyCostEntry {
  return {
    id: row.id, accountingDate: row.accounting_date, summary: row.summary, state: row.state,
    origin: row.origin === 'reversal' ? 'reversal' : 'manual', revision: row.revision, number: row.number,
    categoryId: null, categoryLabel: null, items: [], amountMinor: null, createdByUuid: null, createdAt: null,
    reversalOf: row.reversal_of, incomplete,
  }
}

export function summarizeDailyCosts(
  rows: readonly StoreLedgerJournalRegister[],
  details: ReadonlyMap<string, DetailResult>,
  accounts: readonly StoreLedgerAccount[],
  date: string,
): DailyCostDay {
  const accountByCode = new Map(accounts.map(account => [account.code, account]))
  const entries: DailyCostEntry[] = []
  let postedNet = 0n
  let draftNet = 0n
  let complete = true
  const conflictedIds = new Set<string>()

  const seen = new Map<string, StoreLedgerJournalRegister>()
  for (const row of rows) {
    const previous = seen.get(row.id)
    if (previous) {
      complete = false
      conflictedIds.add(row.id)
      continue
    }
    seen.set(row.id, row)
  }

  for (const row of seen.values()) {
    if (conflictedIds.has(row.id)) {
      entries.push(fallbackEntry(row, true))
      continue
    }
    if (row.accounting_date !== date) {
      complete = false
      entries.push(fallbackEntry(row, true))
      continue
    }
    if (row.origin !== 'manual' && row.origin !== 'reversal') continue
    const result = details.get(row.id)
    if (!result?.ok) {
      complete = false
      entries.push(fallbackEntry(row, true))
      continue
    }
    const detail = result.detail
    if (detail.id !== row.id || detail.accounting_date !== row.accounting_date || detail.state !== row.state || detail.revision !== row.revision
      || detail.origin !== row.origin || detail.reversal_of !== row.reversal_of) {
      complete = false
      entries.push(fallbackEntry(row, true))
      continue
    }

    if (row.origin === 'manual') {
      const snapshot = dailyCostSnapshot(detail)
      if (!snapshot) continue
      const amount = validatedExpenseAmount(detail, accountByCode, 'manual')
      const incomplete = amount === null
      if (incomplete) complete = false
      entries.push({
        id: row.id, accountingDate: row.accounting_date, summary: row.summary, state: row.state, origin: 'manual',
        revision: row.revision, number: row.number, ...snapshot, amountMinor: amount?.toString() ?? null,
        reversalOf: null, incomplete,
      })
      if (!amount || row.state === 'voided') continue
      if (row.state === 'posted') postedNet += amount
      else draftNet += amount
      continue
    }

    if (row.state !== 'posted') {
      complete = false; entries.push(fallbackEntry(row, true)); continue
    }
    const originalId = row.reversal_of
    if (!originalId) {
      complete = false; entries.push(fallbackEntry(row, true)); continue
    }
    const original = details.get(originalId)
    if (!original?.ok) {
      complete = false; entries.push(fallbackEntry(row, true)); continue
    }
    const originalDetail = original.detail
    if (originalDetail.id !== originalId || originalDetail.origin !== 'manual' || originalDetail.state !== 'posted'
      || (originalDetail.reversed_by && originalDetail.reversed_by !== row.id)) {
      complete = false; entries.push(fallbackEntry(row, true)); continue
    }
    const originalSnapshot = dailyCostSnapshot(original.detail)
    if (!originalSnapshot) continue
    const amount = validatedExpenseAmount(detail, accountByCode, 'reversal')
    const incomplete = amount === null
    if (incomplete) complete = false
    entries.push({
      id: row.id, accountingDate: row.accounting_date, summary: row.summary, state: row.state, origin: 'reversal',
      revision: row.revision, number: row.number, categoryId: originalSnapshot.categoryId,
      categoryLabel: originalSnapshot.categoryLabel, items: originalSnapshot.items, amountMinor: amount?.toString() ?? null,
      createdByUuid: null, createdAt: null, reversalOf: originalId, incomplete,
    })
    if (!amount) continue
    postedNet += amount
  }

  return {
    date,
    complete,
    postedNet: complete ? postedNet.toString() : null,
    draftNet: complete ? draftNet.toString() : null,
    totalNet: complete ? (postedNet + draftNet).toString() : null,
    entries,
  }
}

type RegisterRows = { rows: StoreLedgerJournalRegister[]; stable: boolean }

async function allStoreJournalRowsRange(api: StoreApi, from: string, to: string): Promise<RegisterRows> {
  const rows: StoreLedgerJournalRegister[] = []
  const seenPages = new Set<string>()
  for (let page = 1; page <= 10_000; page += 1) {
    const result = await readStoreJournalRegisterPage(api, { from, to, page, limit: 100 })
    const signature = result.data.map(row => `${row.id}:${row.revision}:${row.state}`).join('|')
    if (signature && seenPages.has(signature)) return { rows, stable: false }
    if (signature) seenPages.add(signature)
    rows.push(...result.data)
    if (!result.paginator.has_next) return { rows, stable: true }
    if (result.data.length === 0) return { rows, stable: false }
  }
  return { rows, stable: false }
}

async function allStoreJournalRows(api: StoreApi, date: string): Promise<RegisterRows> {
  return allStoreJournalRowsRange(api, date, date)
}

function addCalendarDay(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  const value = new Date(Date.UTC(year, month - 1, day + 1))
  return value.toISOString().slice(0, 10)
}

async function loadDetails(api: StoreApi, ids: readonly string[]): Promise<Map<string, DetailResult>> {
  const unique = [...new Set(ids)]
  const results = new Map<string, DetailResult>()
  let next = 0
  async function worker() {
    for (;;) {
      const index = next++
      if (index >= unique.length) return
      const id = unique[index]!
      try { results.set(id, { ok: true, detail: await readStoreJournal(api, id) }) }
      catch { results.set(id, { ok: false }) }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, () => worker()))
  return results
}

export async function loadDailyCostDay(api: StoreApi, date: string, accounts: readonly StoreLedgerAccount[]): Promise<DailyCostDay> {
  async function attempt(): Promise<DailyCostDay | null> {
    const { rows, stable } = await allStoreJournalRows(api, date)
    if (!stable) return null
    const ids = rows.flatMap(row => row.origin === 'manual' || row.origin === 'reversal'
      ? [row.id, ...(row.origin === 'reversal' && row.reversal_of ? [row.reversal_of] : [])]
      : [])
    const details = await loadDetails(api, ids)
    return summarizeDailyCosts(rows, details, accounts, date)
  }

  let last: DailyCostDay | null = null
  for (let pass = 0; pass < 2; pass += 1) {
    const result = await attempt()
    if (result) last = result
    if (result?.complete) return result
  }
  return last ?? { date, complete: false, postedNet: null, draftNet: null, totalNet: null, entries: [] }
}

export type DailyCostRange = {
  from: string
  to: string
  complete: boolean
  postedNet: string | null
  draftNet: string | null
  totalNet: string | null
  days: DailyCostDay[]
}

/** Load and summarize every calendar day in an inclusive date range with one register read. */
export async function loadDailyCostRange(
  api: StoreApi,
  from: string,
  to: string,
  accounts: readonly StoreLedgerAccount[],
): Promise<DailyCostRange> {
  if (!isDailyCostCalendarDate(from) || !isDailyCostCalendarDate(to) || from > to) {
    return { from, to, complete: false, postedNet: null, draftNet: null, totalNet: null, days: [] }
  }
  async function attempt(): Promise<DailyCostRange | null> {
    const { rows, stable } = await allStoreJournalRowsRange(api, from, to)
    if (!stable) return null
    const ids = rows.flatMap(row => row.origin === 'manual' || row.origin === 'reversal'
      ? [row.id, ...(row.origin === 'reversal' && row.reversal_of ? [row.reversal_of] : [])]
      : [])
    const details = await loadDetails(api, ids)
    const rowsByDate = new Map<string, StoreLedgerJournalRegister[]>()
    let complete = true
    for (const row of rows) {
      if (row.accounting_date < from || row.accounting_date > to) {
        complete = false
        continue
      }
      const dayRows = rowsByDate.get(row.accounting_date) ?? []
      dayRows.push(row)
      rowsByDate.set(row.accounting_date, dayRows)
    }
    const days: DailyCostDay[] = []
    let postedNet = 0n
    let draftNet = 0n
    let totalNet = 0n
    for (let date = from; date <= to; date = addCalendarDay(date)) {
      const day = summarizeDailyCosts(rowsByDate.get(date) ?? [], details, accounts, date)
      days.push(day)
      if (!day.complete || day.postedNet === null || day.draftNet === null || day.totalNet === null) {
        complete = false
        continue
      }
      postedNet += BigInt(day.postedNet)
      draftNet += BigInt(day.draftNet)
      totalNet += BigInt(day.totalNet)
    }
    return {
      from, to, complete, days,
      postedNet: complete ? postedNet.toString() : null,
      draftNet: complete ? draftNet.toString() : null,
      totalNet: complete ? totalNet.toString() : null,
    }
  }

  let last: DailyCostRange | null = null
  for (let pass = 0; pass < 2; pass += 1) {
    const result = await attempt()
    if (result) last = result
    if (result?.complete) return result
  }
  return last ?? { from, to, complete: false, postedNet: null, draftNet: null, totalNet: null, days: [] }
}
