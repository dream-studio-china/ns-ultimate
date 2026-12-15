import { z } from 'zod'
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
    entity: z.string(),
    currency: z.string(),
    scale: z.number().int().min(0).max(6),
    opening_date: isoDate,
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

export const journalDetailSchema = journalSchema.extend({
  lines: z.array(z.object({
    position: z.number(),
    account_code: z.string(),
    side: z.enum(['debit', 'credit']),
    amount: minor,
  })),
})

export type StoreLedgerAccount = z.infer<typeof accountSchema>
export type StoreLedgerWorkspace = z.infer<typeof workspaceSchema>
export type StoreLedgerJournal = z.infer<typeof journalSchema>
export type StoreLedgerJournalDetail = z.infer<typeof journalDetailSchema>

const base = (api: StoreApi) => `${api.base}/accounting`

export function readLedgerWorkspace(api: StoreApi) {
  return api.client.data(`${base(api)}/workspace`, workspaceSchema)
}

export function readStoreJournals(api: StoreApi, page: number) {
  return api.client.list(`${base(api)}/journals`, journalSchema, page)
}

export function readStoreJournal(api: StoreApi, id: string) {
  return api.client.data(`${base(api)}/journals/${z.string().uuid().parse(id)}`, journalDetailSchema)
}

export function createStoreJournal(api: StoreApi, input: { accounting_date: string; summary: string; lines: { account_code: string; side: 'debit' | 'credit'; amount: string }[]; command_id: string }) {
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
