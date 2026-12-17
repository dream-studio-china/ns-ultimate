import { z } from 'zod'
import { PURCHASE_DRAFT_PREFIX, safeRead, safeRemove, safeWrite, type KeyValueStorage } from '../domain/storage'
import type { PurchaseFormInput } from '../domain/ledger'
import type { AiAccountSuggestion, PurchaseAiSuggestion, PurchaseSuggestionPatch } from '../domain/ai'
import { MAX_ATTACHMENTS } from '../domain/files'

const itemSchema = z.object({
  key: z.string().min(1).max(80),
  name: z.string().max(160),
  unit: z.enum(['', 'kg', 'g', 'piece']),
  quantity: z.string().max(30),
  price: z.string().max(40),
  originalPrice: z.string().max(40),
  difference: z.string().max(40),
})

const formSchema = z.object({
  pricingMode: z.enum(['store', 'purchase']),
  deliveryNo: z.string().max(120),
  deliveryDate: z.string().max(10),
  accountingDate: z.string().max(10),
  supplier: z.string().max(160),
  freight: z.string().max(22),
  originalTotal: z.string().max(22),
  items: z.array(itemSchema).min(1).max(100),
})

const accountSuggestionSchema = z.object({
  debitAccountCode: z.string().max(32).nullable(),
  creditAccountCode: z.string().max(32).nullable(),
  reason: z.string().max(240).nullable(),
  similarJournalIds: z.array(z.string().max(64)).max(5),
  rejected: z.boolean(),
})

const suggestionSchema = z.object({
  accountSuggestion: accountSuggestionSchema.nullable().optional(),
  historyCount: z.number().int().nonnegative().max(50).optional(),
  patch: z.object({
    header: z.object({
      supplier: z.string().optional(),
      deliveryNo: z.string().optional(),
      deliveryDate: z.string().optional(),
      freight: z.string().optional(),
      originalTotal: z.string().optional(),
    }),
    items: z.array(z.object({
      name: z.string(),
      unit: z.enum(['', 'kg', 'g', 'piece']),
      quantity: z.string(),
      price: z.string(),
      originalPrice: z.string(),
    })).max(100),
  }),
  parsed: z.object({
    supplier: z.string().nullable(),
    deliveryNo: z.string().nullable(),
    deliveryDate: z.string().nullable(),
    currency: z.string().nullable(),
    items: z.array(z.object({
      name: z.string().nullable(),
      quantity: z.string().nullable(),
      unit: z.enum(['kg', 'g', 'piece']).nullable(),
      unitPrice: z.string().nullable(),
      lineAmount: z.string().nullable(),
    })),
    freight: z.string().nullable(),
    total: z.string().nullable(),
    uncertainFields: z.array(z.string()),
  }),
  providerName: z.string().max(120),
  model: z.string().max(160),
  pages: z.number().int().positive().max(MAX_ATTACHMENTS),
  currency: z.string().nullable(),
})

const draftSchema = z.object({
  form: formSchema,
  aiSuggestion: suggestionSchema.nullable(),
})

export interface StoredPurchaseDraft {
  form: PurchaseFormInput
  aiSuggestion: {
    patch: PurchaseSuggestionPatch
    parsed: PurchaseAiSuggestion
    providerName: string
    model: string
    pages: number
    currency: string | null
    accountSuggestion?: AiAccountSuggestion | null
    historyCount?: number
  } | null
}

export function purchaseDraftKey(userUuid: string, bookId: number, storeUuid: string): string {
  return `${PURCHASE_DRAFT_PREFIX}:${userUuid}:${bookId}:${storeUuid}`
}

export function readPurchaseDraft(storage: KeyValueStorage | null, userUuid: string, bookId: number, storeUuid: string): StoredPurchaseDraft | null {
  const raw = safeRead(storage, purchaseDraftKey(userUuid, bookId, storeUuid))
  if (!raw) return null
  try {
    const parsed = draftSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return null
    const form: PurchaseFormInput = { ...parsed.data.form, items: parsed.data.form.items.map((item) => ({ ...item })) }
    const suggestion = parsed.data.aiSuggestion
    return {
      form,
      aiSuggestion: suggestion ? {
        ...suggestion,
        parsed: { ...suggestion.parsed, items: suggestion.parsed.items.map((item) => ({ ...item })) },
        patch: { header: { ...suggestion.patch.header }, items: suggestion.patch.items.map((item) => ({ ...item })) },
      } : null,
    }
  } catch {
    return null
  }
}

export function writePurchaseDraft(storage: KeyValueStorage | null, userUuid: string, bookId: number, storeUuid: string, draft: StoredPurchaseDraft): boolean {
  return safeWrite(storage, purchaseDraftKey(userUuid, bookId, storeUuid), JSON.stringify(draft))
}

export function clearPurchaseDraft(storage: KeyValueStorage | null, userUuid: string, bookId: number, storeUuid: string): void {
  safeRemove(storage, purchaseDraftKey(userUuid, bookId, storeUuid))
}
