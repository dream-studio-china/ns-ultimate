import { z } from 'zod'
import { PURCHASE_DRAFT_PREFIX, safeRead, safeRemove, safeWrite, type KeyValueStorage } from '../domain/storage'
import type { PurchaseEntryMode, PurchaseFormInput } from '../domain/ledger'
import type { PurchaseAiSuggestion, PurchaseSuggestionPatch } from '../domain/ai'
import { MAX_ATTACHMENTS } from '../domain/files'

const rawItemSchema = z.object({
  key: z.string().min(1).max(80),
  name: z.string().max(160),
  unit: z.enum(['', 'kg', 'g', 'jin', 'piece']),
  quantity: z.string().max(30),
  price: z.string().max(40),
  adjustment: z.string().max(22).optional(),
  originalPrice: z.string().max(40).optional(),
}).transform(({ originalPrice, ...item }) => ({
  ...item,
  // Recover drafts created by the old purchase-price form without keeping its extra fields.
  price: item.price || originalPrice || '',
}))

const rawFormSchema = z.object({
  deliveryNo: z.string().max(120),
  deliveryDate: z.string().max(10),
  accountingDate: z.string().max(10),
  supplier: z.string().max(160),
  freight: z.string().max(22).optional(),
  items: z.array(rawItemSchema).min(1).max(100),
}).transform(({ deliveryNo, deliveryDate, accountingDate, supplier, freight, items }) => ({
  deliveryNo, deliveryDate, accountingDate, supplier, freight: freight ?? '', items,
}))

const rawPatchSchema = z.object({
  header: z.object({
    supplier: z.string().optional(),
    deliveryNo: z.string().optional(),
    deliveryDate: z.string().optional(),
    freight: z.string().optional(),
  }),
  items: z.array(z.object({
    name: z.string(),
    unit: z.enum(['', 'kg', 'g', 'jin', 'piece']),
    quantity: z.string(),
    price: z.string(),
    originalPrice: z.string().optional(),
  }).transform(({ originalPrice, ...item }) => ({ ...item, price: item.price || originalPrice || '' }))).max(100),
}).transform(({ header, items }) => ({ header, items }))

const suggestionSchema = z.object({
  patch: rawPatchSchema,
  parsed: z.object({
    supplier: z.string().nullable(),
    deliveryNo: z.string().nullable(),
    deliveryDate: z.string().nullable(),
    currency: z.string().nullable(),
    items: z.array(z.object({
      name: z.string().nullable(),
      quantity: z.string().nullable(),
      unit: z.enum(['kg', 'g', 'jin', 'piece']).nullable(),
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

const rawDraftSchema = z.object({
  entryMode: z.enum(['manual', 'recognize']).optional(),
  markup: z.string().max(22).optional(),
  selectedItemKeys: z.array(z.string().min(1).max(80)).max(100).optional(),
  form: rawFormSchema,
  aiSuggestion: suggestionSchema.nullable(),
}).transform((draft) => {
  const entryMode: PurchaseEntryMode = draft.entryMode ?? (draft.aiSuggestion ? 'recognize' : 'manual')
  return {
    ...draft,
    entryMode,
    markup: draft.markup ?? '',
    selectedItemKeys: draft.selectedItemKeys ?? (entryMode === 'recognize' ? draft.form.items.map((item) => item.key) : []),
  }
})

export interface StoredPurchaseDraft {
  entryMode: PurchaseEntryMode
  markup: string
  selectedItemKeys: string[]
  form: PurchaseFormInput
  aiSuggestion: {
    patch: PurchaseSuggestionPatch
    parsed: PurchaseAiSuggestion
    providerName: string
    model: string
    pages: number
    currency: string | null
  } | null
}

export function purchaseDraftKey(userUuid: string, bookId: number, storeUuid: string): string {
  return `${PURCHASE_DRAFT_PREFIX}:${userUuid}:${bookId}:${storeUuid}`
}

export function readPurchaseDraft(storage: KeyValueStorage | null, userUuid: string, bookId: number, storeUuid: string): StoredPurchaseDraft | null {
  const raw = safeRead(storage, purchaseDraftKey(userUuid, bookId, storeUuid))
  if (!raw) return null
  try {
    const parsed = rawDraftSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return null
    const draft = parsed.data
    const form: PurchaseFormInput = { ...draft.form, items: draft.form.items.map((item) => ({ ...item })) }
    const suggestion = draft.aiSuggestion
    return {
      entryMode: draft.entryMode,
      markup: draft.markup,
      selectedItemKeys: [...draft.selectedItemKeys],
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
