import { z } from 'zod'
import { ApiError } from './api-client'
import type { StoreApi } from './live'

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
export const minor = z.string().regex(/^-?\d+$/)

export const accountSchema = z.object({
  code: z.string(),
  name: z.string(),
  classification: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
  normal_side: z.enum(['debit', 'credit']),
  active: z.union([z.number().int(), z.boolean()]),
  postable: z.union([z.number().int(), z.boolean()]),
})

export const workspaceSchema = z.object({
  book: z.object({
    id: z.number().int().positive(),
    entity: z.string(),
    store_uuid: z.string().uuid().nullable().optional(),
    currency: z.string(),
    scale: z.number().int().min(0).max(6),
    opening_date: isoDate,
    opening_state: z.string().optional(),
    timezone: z.string(),
  }),
  accounts: z.array(accountSchema),
  periods: z.array(z.object({ month: z.string(), state: z.string() })),
})

export const journalSchema = z.object({
  id: z.string().uuid(),
  summary: z.string(),
  accounting_date: isoDate,
  number: z.string().nullable(),
  state: z.enum(['draft', 'posted', 'voided']),
  revision: z.number().int().positive(),
})

export const storeMetadataSchema = z.object({
  schema: z.number().int().positive(),
  data: z.record(z.string(), z.unknown()),
})

export const journalRegisterSchema = journalSchema.extend({
  origin: z.enum(['manual', 'opening', 'reversal']),
  reversal_of: z.string().uuid().nullable(),
  store_uuid: z.string().uuid().nullable(),
})

export const journalDetailSchema = journalRegisterSchema.extend({
  lines: z.array(z.object({
    position: z.number(),
    account_code: z.string(),
    side: z.enum(['debit', 'credit']),
    amount: minor,
  })),
  metadata: storeMetadataSchema.optional(),
  reversed_by: z.string().uuid().nullable().optional(),
})

export type StoreLedgerAccount = z.infer<typeof accountSchema>
export type StoreLedgerWorkspace = z.infer<typeof workspaceSchema>
export type StoreLedgerJournal = z.infer<typeof journalSchema>
export type StoreLedgerJournalRegister = z.infer<typeof journalRegisterSchema>
export type StoreLedgerJournalDetail = z.infer<typeof journalDetailSchema>
export type StoreJournalMetadata = z.infer<typeof storeMetadataSchema>

export const purchaseUnits = ['g', 'kg', 'ml', 'l', 'piece'] as const
export type PurchaseUnit = typeof purchaseUnits[number]
export type StorePurchaseSnapshot = {
  item: string
  quantity: string
  unit: PurchaseUnit
  baseUnit: 'g' | 'ml' | 'piece'
  baseQuantity: string
  unitPrice: string
}

const purchaseUnitFactors: Record<PurchaseUnit, readonly ['g' | 'ml' | 'piece', bigint]> = {
  g: ['g', 1n], kg: ['g', 1000n], ml: ['ml', 1n], l: ['ml', 1000n], piece: ['piece', 1n],
}

const base = (api: StoreApi) => `${api.base}/accounting`

export function readLedgerWorkspace(api: StoreApi) {
  return api.client.data(`${base(api)}/workspace`, workspaceSchema)
}

export function readStoreJournals(api: StoreApi, page: number) {
  return api.client.list(`${base(api)}/journals`, journalSchema, page)
}

const journalRegisterPageSchema = z.object({
  data: z.array(journalRegisterSchema),
  paginator: z.object({ page: z.number().int().positive(), has_next: z.boolean() }),
})

export async function readStoreJournalRegisterPage(
  api: StoreApi,
  input: { from?: string; to?: string; page: number; limit?: number },
) {
  const query = new URLSearchParams()
  if (input.from) query.set('from', input.from)
  if (input.to) query.set('to', input.to)
  query.set('page', String(input.page))
  query.set('limit', String(input.limit ?? 100))
  const response = await api.client.request(`${base(api)}/journals?${query}`)
  const parsed = journalRegisterPageSchema.safeParse(response)
  if (!parsed.success || parsed.data.paginator.page !== input.page) throw new ApiError('invalid')
  return parsed.data
}

export function readStoreJournal(api: StoreApi, id: string) {
  return api.client.data(`${base(api)}/journals/${z.string().uuid().parse(id)}`, journalDetailSchema)
}

export function createStoreJournal(api: StoreApi, input: {
  accounting_date: string
  summary: string
  lines: { account_code: string; side: 'debit' | 'credit'; amount: string }[]
  metadata?: StoreJournalMetadata
  command_id: string
}) {
  return api.client.data(`${base(api)}/journals`, journalDetailSchema, 'POST', input)
}

export function postStoreJournal(api: StoreApi, id: string, input: { revision: number; command_id: string }) {
  return api.client.data(`${base(api)}/journals/${z.string().uuid().parse(id)}/post`, journalDetailSchema, 'POST', input)
}

export function voidStoreJournal(api: StoreApi, id: string, input: { revision: number; reason: string; command_id: string }) {
  return api.client.data(`${base(api)}/journals/${z.string().uuid().parse(id)}/void`, journalDetailSchema, 'POST', input)
}

export function newCommandId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 15) | 64
  bytes[8] = (bytes[8]! & 63) | 128
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Convert a positive decimal amount to exact minor-unit digits at the book scale. */
export function minorFromDecimal(value: string, scale: number): string | null {
  if (!Number.isInteger(scale) || scale < 0 || scale > 6) return null
  const text = value.trim()
  const fraction = scale === 0 ? '' : `(?:\\.\\d{1,${scale}})?`
  if (!new RegExp(`^(?:0|[1-9]\\d{0,18})${fraction}$`).test(text)) return null
  const [whole, part = ''] = text.split('.')
  const digits = `${whole}${part.padEnd(scale, '0')}`.replace(/^0+(?=\d)/, '')
  if (digits === '0') return null
  if (digits.length > 19 || (digits.length === 19 && digits > '9223372036854775807')) return null
  return digits
}

export function money(amount: string, scale: number) {
  const sign = amount.startsWith('-') ? '-' : ''
  const raw = amount.replace(/^-/, '').padStart(scale + 1, '0')
  return `${sign}${scale ? `${raw.slice(0, -scale)}.${raw.slice(-scale)}` : raw}`
}

function formatScaled(value: bigint, decimals: number): string {
  if (decimals === 0) return value.toString()
  const raw = value.toString().padStart(decimals + 1, '0')
  return `${raw.slice(0, -decimals)}.${raw.slice(-decimals)}`
}

function stripDecimal(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
}

/**
 * Build the frontend-owned purchase snapshot from a journal amount and the
 * optional purchase quantity. Unit prices are display metadata, not an
 * authoritative accounting amount.
 */
export function purchaseSnapshot(amountMinor: string, scale: number, item: string, quantity: string, unit: PurchaseUnit): StorePurchaseSnapshot | null {
  const name = item.trim()
  if (!name || name.length > 160 || !Number.isInteger(scale) || scale < 0 || scale > 6 || !/^\d+$/.test(amountMinor)) return null
  const amount = BigInt(amountMinor)
  if (amount <= 0n) return null
  const match = /^(0|[1-9]\d{0,8})(?:\.(\d{1,3}))?$/.exec(quantity.trim())
  if (!match) return null
  const whole = match[1]!
  const fraction = match[2] ?? ''
  if (unit === 'piece' && fraction) return null
  const quantityDigits = BigInt(`${whole}${fraction}`)
  if (quantityDigits === 0n) return null
  const quantityDecimals = fraction.length
  const [baseUnit, factor] = purchaseUnitFactors[unit]
  const baseQuantity = stripDecimal(formatScaled(quantityDigits * factor, quantityDecimals))
  const numerator = amount * (10n ** BigInt(quantityDecimals)) * 100_000_000n
  const denominator = (10n ** BigInt(scale)) * quantityDigits * factor
  const rounded = (numerator * 2n + denominator) / (denominator * 2n)
  const unitPrice = stripDecimal(formatScaled(rounded, 8))
  return {
    item: name,
    quantity: stripDecimal(formatScaled(quantityDigits, quantityDecimals)),
    unit,
    baseUnit,
    baseQuantity,
    unitPrice,
  }
}

export function buildStoreJournalMetadata(input: {
  direction: 'income' | 'expense'
  category: Pick<StoreLedgerAccount, 'code' | 'name' | 'classification'>
  reference?: string
  purchase?: StorePurchaseSnapshot
}): StoreJournalMetadata {
  const data: Record<string, unknown> = {
    template: input.direction === 'income' ? 'store_income' : 'store_expense',
    category: {
      code: input.category.code,
      name: input.category.name,
      classification: input.category.classification,
    },
  }
  if (input.reference?.trim()) data.reference = input.reference.trim()
  if (input.purchase) data.purchase = input.purchase
  return { schema: 1, data }
}
