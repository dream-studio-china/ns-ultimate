import {
  MAX_INT64, addChecked, byteLength, isIsoDate, minorToDecimal, parseDecimalToMinor,
  type QuantityUnit,
} from './money'
import {
  compactMetadataBytes, isUuid, mappingErrors, validateAttachmentList, validateDeliveryJournal,
  type AccountMapping, type AccountingBook, type DeliveryMetadata, type JournalDetail, type JournalCreatePayload, type JournalLine, type LedgerAccount,
} from './ledger'
import { resolveAttachmentUrl } from './files'

export interface PurchaseEntry {
  kind: 'purchase'
  id: string
  revision: number
  accountingDate: string
  summary: string
  deliveryNo: string
  deliveryDate: string
  supplier?: string
  items: DeliveryMetadata['data']['items']
  freightMinor: bigint
  totalMinor: bigint
  attachments: string[]
  reversedBy?: string | null
}

export interface ReversalEntry {
  kind: 'reversal'
  id: string
  revision: number
  accountingDate: string
  summary: string
  reversalOf: string
  originalDeliveryNo?: string
  amountMinor: bigint
}

export type SettlementReceiptState = 'draft' | 'posted'

export interface SettlementReceiptRecord {
  journalId: string
  revision: number
  state: SettlementReceiptState
  periodStart: string
  periodEnd: string
  amountMinor: bigint
  currency: string
  scale: number
  reference: string
  paymentDate: string
  collectionsMinor: bigint
  carryMinor: bigint
  purchasesMinor: bigint
  deductedMinor: bigint
  paidBeforeMinor: bigint
  netMinor: bigint
}

export interface PeriodDraft {
  id: string
  revision: number
  accountingDate: string
  summary: string
  template: string | null
}

export interface PeriodAnomaly {
  id?: string
  reason: string
  template?: string
}

export interface UnclassifiedEntry {
  id: string
  revision: number
  accountingDate: string
  summary: string
  template: string | null
  amountMinor: bigint | null
}

export interface AnalyzedPeriod {
  from: string
  to: string
  storeUuid: string
  purchases: PurchaseEntry[]
  reversals: ReversalEntry[]
  drafts: PeriodDraft[]
  anomalies: PeriodAnomaly[]
  unclassified: UnclassifiedEntry[]
  settlementReceipts: SettlementReceiptRecord[]
  ignoredCount: number
  netPurchasesMinor: bigint | null
  fingerprint: string
}

const KNOWN_IGNORED_TEMPLATES = new Set(['store_income', 'store_expense', 'daily_cost'])
const SETTLEMENT_TEMPLATE = 'store_settlement_receipt'
const DELIVERY_TEMPLATE = 'delivery_cost'

export function metadataTemplate(metadata: JournalDetail['metadata']): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  if (metadata.schema !== 1) return null
  const data = metadata.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  return typeof (data as Record<string, unknown>).template === 'string' ? String((data as Record<string, unknown>).template) : null
}

function sideTotal(lines: JournalLine[], side: 'debit' | 'credit'): bigint | null {
  let total = 0n
  for (const line of lines) {
    if (line.side !== side) continue
    if (typeof line.amount !== 'string' || !/^[1-9]\d{0,18}$/.test(line.amount)) return null
    const next = addChecked(total, BigInt(line.amount))
    if (next === null) return null
    total = next
  }
  return total
}

function linesAreOpposite(original: JournalLine[], reversal: JournalLine[]): boolean {
  if (!Array.isArray(original) || !Array.isArray(reversal) || original.length === 0 || original.length !== reversal.length) return false
  const key = (line: JournalLine) => `${line.account_code}|${line.side}|${line.amount}`
  const counts = new Map<string, number>()
  for (const line of original) counts.set(key(line), (counts.get(key(line)) ?? 0) + 1)
  for (const line of reversal) {
    const opposite = `${line.account_code}|${line.side === 'debit' ? 'credit' : 'debit'}|${line.amount}`
    const count = counts.get(opposite) ?? 0
    if (count <= 0) return false
    counts.set(opposite, count - 1)
  }
  return [...counts.values()].every((value) => value === 0)
}

export interface SettlementReceiptMetadataData {
  template: 'store_settlement_receipt'
  periodStart: string
  periodEnd: string
  currency: string
  scale: number
  collectionsMinor: string
  carryMinor: string
  purchasesMinor: string
  deductedMinor: string
  paidBeforeMinor: string
  netMinor: string
  amountMinor: string
  paymentDate: string
  reference: string
  sourceId: string
  checkedOn: string
  purchases: Array<Record<string, unknown>>
}

export type ParsedSettlementReceipt =
  | { ok: true; data: SettlementReceiptMetadataData; record: SettlementReceiptRecord }
  | { ok: false; reason: string }

const UNSIGNED = /^(0|[1-9]\d{0,18})$/
const POSITIVE = /^[1-9]\d{0,18}$/
const SIGNED = /^(0|-?[1-9]\d{0,18})$/

export function parseSettlementReceiptMetadata(metadata: Record<string, unknown> | null | undefined, journalId: string, revision: number, state: SettlementReceiptState): ParsedSettlementReceipt {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || metadata.schema !== 1) return { ok: false, reason: 'envelope' }
  const data = metadata.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'envelope' }
  const raw = data as Record<string, unknown>
  if (raw.template !== SETTLEMENT_TEMPLATE) return { ok: false, reason: 'template' }
  if (typeof raw.periodStart !== 'string' || typeof raw.periodEnd !== 'string' || !isIsoDate(raw.periodStart) || !isIsoDate(raw.periodEnd) || raw.periodStart > raw.periodEnd) return { ok: false, reason: 'period' }
  if (typeof raw.currency !== 'string' || !/^[A-Z]{3}$/.test(raw.currency)) return { ok: false, reason: 'currency' }
  if (!Number.isInteger(raw.scale) || (raw.scale as number) < 0 || (raw.scale as number) > 6) return { ok: false, reason: 'scale' }
  const readUnsigned = (field: string): string | null => {
    const value = raw[field]
    return typeof value === 'string' && UNSIGNED.test(value) && BigInt(value) <= MAX_INT64 ? value : null
  }
  const readPositive = (field: string): string | null => {
    const value = raw[field]
    return typeof value === 'string' && POSITIVE.test(value) && BigInt(value) <= MAX_INT64 ? value : null
  }
  const collectionsText = readUnsigned('collectionsMinor')
  if (!collectionsText) return { ok: false, reason: 'collections' }
  const carryTextRaw = raw.carryMinor
  if (typeof carryTextRaw !== 'string' || !SIGNED.test(carryTextRaw) || carryTextRaw === '-0' || carryTextRaw.length > 20 || (carryTextRaw.startsWith('-') ? BigInt(carryTextRaw.slice(1)) : BigInt(carryTextRaw)) > MAX_INT64) return { ok: false, reason: 'carry' }
  const carryText: string = carryTextRaw
  const purchasesText = readUnsigned('purchasesMinor')
  if (!purchasesText) return { ok: false, reason: 'purchasesMinor' }
  const deductedText = readUnsigned('deductedMinor')
  if (!deductedText) return { ok: false, reason: 'deductedMinor' }
  const paidBeforeText = readUnsigned('paidBeforeMinor')
  if (!paidBeforeText) return { ok: false, reason: 'paidBeforeMinor' }
  const netText = readPositive('netMinor')
  if (!netText) return { ok: false, reason: 'netMinor' }
  const amountText = readPositive('amountMinor')
  if (!amountText) return { ok: false, reason: 'amountMinor' }
  if (typeof raw.paymentDate !== 'string' || !isIsoDate(raw.paymentDate)) return { ok: false, reason: 'payment_date' }
  const paymentDateText: string = raw.paymentDate
  if (typeof raw.reference !== 'string' || !raw.reference.trim() || byteLength(raw.reference) > 120) return { ok: false, reason: 'reference' }
  const referenceText: string = raw.reference
  if (typeof raw.sourceId !== 'string' || !raw.sourceId.trim() || byteLength(raw.sourceId) > 120) return { ok: false, reason: 'source' }
  const sourceText: string = raw.sourceId
  if (typeof raw.checkedOn !== 'string' || !isIsoDate(raw.checkedOn)) return { ok: false, reason: 'checked_on' }
  const checkedOnText: string = raw.checkedOn
  if (!Array.isArray(raw.purchases)) return { ok: false, reason: 'purchases' }
  const purchases: Array<Record<string, unknown>> = []
  for (const entry of raw.purchases) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { ok: false, reason: 'purchases' }
    const item = entry as Record<string, unknown>
    if (typeof item.id !== 'string' || !isUuid(item.id) || !Number.isInteger(item.revision) || (item.revision as number) < 1) return { ok: false, reason: 'purchases' }
    if (typeof item.amountMinor !== 'string' || !/^(0|-?[1-9]\d{0,18})$/.test(item.amountMinor) || item.amountMinor === '-0') return { ok: false, reason: 'purchases' }
    if (item.type === 'purchase') {
      if (!POSITIVE.test(item.amountMinor) || BigInt(item.amountMinor) > MAX_INT64) return { ok: false, reason: 'purchases' }
      if (typeof item.deductedMinor !== 'string' || !UNSIGNED.test(item.deductedMinor) || BigInt(item.deductedMinor) > BigInt(item.amountMinor)) return { ok: false, reason: 'purchases' }
    } else if (item.type === 'reversal') {
      if (!item.amountMinor.startsWith('-') || !POSITIVE.test(item.amountMinor.slice(1)) || BigInt(item.amountMinor.slice(1)) > MAX_INT64) return { ok: false, reason: 'purchases' }
      if (typeof item.reversalOf !== 'string' || !isUuid(item.reversalOf)) return { ok: false, reason: 'purchases' }
      if (item.deductedMinor !== undefined) return { ok: false, reason: 'purchases' }
    } else return { ok: false, reason: 'purchases' }
    purchases.push(item)
  }
  const collections = BigInt(collectionsText)
  const carry = BigInt(carryText)
  const purchasesTotal = BigInt(purchasesText)
  const deducted = BigInt(deductedText)
  const paidBefore = BigInt(paidBeforeText)
  const net = BigInt(netText)
  const amount = BigInt(amountText)
  if (deducted > purchasesTotal) return { ok: false, reason: 'deducted_over_purchases' }
  let allocatedAmount = 0n
  let allocatedDeducted = 0n
  for (const item of purchases) {
    const itemAmount = BigInt(item.amountMinor as string)
    allocatedAmount += itemAmount
    if (item.type === 'purchase') allocatedDeducted += BigInt(item.deductedMinor as string)
  }
  if (allocatedAmount !== purchasesTotal || allocatedDeducted !== deducted) return { ok: false, reason: 'allocations_mismatch' }
  const expected = collections + carry - purchasesTotal - paidBefore
  if (expected <= 0n || expected > MAX_INT64 || expected !== net || amount !== net) return { ok: false, reason: 'net_mismatch' }
  const normalized: SettlementReceiptMetadataData = {
    template: SETTLEMENT_TEMPLATE,
    periodStart: raw.periodStart,
    periodEnd: raw.periodEnd,
    currency: raw.currency,
    scale: raw.scale as number,
    collectionsMinor: collectionsText,
    carryMinor: carryText,
    purchasesMinor: purchasesText,
    deductedMinor: deductedText,
    paidBeforeMinor: paidBeforeText,
    netMinor: netText,
    amountMinor: amountText,
    paymentDate: paymentDateText,
    reference: referenceText.trim(),
    sourceId: sourceText.trim(),
    checkedOn: checkedOnText,
    purchases,
  }
  return {
    ok: true,
    data: normalized,
    record: {
      journalId,
      revision,
      state,
      periodStart: normalized.periodStart,
      periodEnd: normalized.periodEnd,
      amountMinor: amount,
      currency: normalized.currency,
      scale: normalized.scale,
      reference: normalized.reference,
      paymentDate: normalized.paymentDate,
      collectionsMinor: collections,
      carryMinor: carry,
      purchasesMinor: purchasesTotal,
      deductedMinor: deducted,
      paidBeforeMinor: paidBefore,
      netMinor: net,
    },
  }
}

/**
 * Analyze store-scoped journal details (including out-of-range originals for
 * reversal lookups). Pure, deterministic, and independent of UI state.
 */
export function analyzeStorePeriod(allDetails: JournalDetail[], options: {
  from: string
  to: string
  storeUuid: string
  trustedOrigins: string[]
  baseOrigin: string
}): AnalyzedPeriod {
  const { from, to, storeUuid, trustedOrigins, baseOrigin } = options
  const byId = new Map(allDetails.map((detail) => [detail.id, detail]))
  const inRange = allDetails
    .filter((detail) => detail.store_uuid === storeUuid && detail.accounting_date >= from && detail.accounting_date <= to)
    .sort((left, right) => left.accounting_date.localeCompare(right.accounting_date) || left.id.localeCompare(right.id))
  const purchases: PurchaseEntry[] = []
  const reversals: ReversalEntry[] = []
  const drafts: PeriodDraft[] = []
  const anomalies: PeriodAnomaly[] = []
  const unclassified: UnclassifiedEntry[] = []
  const settlementReceipts: SettlementReceiptRecord[] = []
  let ignoredCount = 0

  for (const detail of inRange) {
    const template = metadataTemplate(detail.metadata)
    if (detail.state === 'voided') {
      ignoredCount += 1
      continue
    }
    if (detail.state === 'draft') {
      drafts.push({
        id: detail.id,
        revision: detail.revision,
        accountingDate: detail.accounting_date,
        summary: detail.summary,
        template,
      })
      if (template === DELIVERY_TEMPLATE) {
        const valid = validateDeliveryJournal(detail, trustedOrigins, baseOrigin)
        if (!valid.ok) anomalies.push({ id: detail.id, reason: `draft_${valid.reason}`, template })
      } else if (template === SETTLEMENT_TEMPLATE) {
        const parsed = parseSettlementReceiptMetadata(detail.metadata, detail.id, detail.revision, 'draft')
        if (!parsed.ok) anomalies.push({ id: detail.id, reason: `settlement_${parsed.reason}`, template })
        else settlementReceipts.push(parsed.record)
      }
      continue
    }
    if (detail.state !== 'posted') {
      ignoredCount += 1
      continue
    }

    if (detail.reversal_of) {
      const original = byId.get(detail.reversal_of)
      if (!original || original.store_uuid !== storeUuid) {
        anomalies.push({ id: detail.id, reason: 'reversal_original_missing' })
        continue
      }
      const originalTemplate = metadataTemplate(original.metadata)
      if (originalTemplate === DELIVERY_TEMPLATE) {
        const parsed = validateDeliveryJournal(original, trustedOrigins, baseOrigin)
        if (!parsed.ok) {
          anomalies.push({ id: detail.id, reason: `reversal_original_${parsed.reason}`, template: DELIVERY_TEMPLATE })
          continue
        }
        if (!linesAreOpposite(original.lines, detail.lines)) {
          anomalies.push({ id: detail.id, reason: 'reversal_lines_mismatch', template: DELIVERY_TEMPLATE })
          continue
        }
        const debit = sideTotal(detail.lines, 'debit')
        const credit = sideTotal(detail.lines, 'credit')
        if (debit === null || credit === null || debit !== credit || debit !== parsed.totalMinor) {
          anomalies.push({ id: detail.id, reason: 'reversal_total_mismatch', template: DELIVERY_TEMPLATE })
          continue
        }
        reversals.push({
          kind: 'reversal',
          id: detail.id,
          revision: detail.revision,
          accountingDate: detail.accounting_date,
          summary: detail.summary,
          reversalOf: detail.reversal_of,
          originalDeliveryNo: parsed.metadata.data.deliveryNo,
          amountMinor: -parsed.totalMinor,
        })
      } else if (originalTemplate === SETTLEMENT_TEMPLATE) {
        ignoredCount += 1
      } else if (originalTemplate && KNOWN_IGNORED_TEMPLATES.has(originalTemplate)) {
        ignoredCount += 1
      } else if (!originalTemplate && original.origin === 'opening') {
        ignoredCount += 1
      } else {
        anomalies.push({ id: detail.id, reason: 'reversal_original_unclassified', template: originalTemplate ?? undefined })
      }
      continue
    }

    if (template === DELIVERY_TEMPLATE) {
      const valid = validateDeliveryJournal(detail, trustedOrigins, baseOrigin)
      if (!valid.ok) {
        anomalies.push({ id: detail.id, reason: valid.reason, template })
        continue
      }
      purchases.push({
        kind: 'purchase',
        id: detail.id,
        revision: detail.revision,
        accountingDate: detail.accounting_date,
        summary: detail.summary,
        deliveryNo: valid.metadata.data.deliveryNo,
        deliveryDate: valid.metadata.data.deliveryDate,
        ...(valid.metadata.data.supplier ? { supplier: valid.metadata.data.supplier } : {}),
        items: valid.metadata.data.items,
        freightMinor: BigInt(valid.metadata.data.freightMinor),
        totalMinor: valid.totalMinor,
        attachments: valid.attachments,
        reversedBy: detail.reversed_by ?? null,
      })
      continue
    }
    if (template === SETTLEMENT_TEMPLATE) {
      const parsed = parseSettlementReceiptMetadata(detail.metadata, detail.id, detail.revision, 'posted')
      if (!parsed.ok) anomalies.push({ id: detail.id, reason: `settlement_${parsed.reason}`, template })
      else settlementReceipts.push(parsed.record)
      continue
    }
    if (template && KNOWN_IGNORED_TEMPLATES.has(template)) {
      ignoredCount += 1
      continue
    }
    if (detail.origin === 'opening') {
      ignoredCount += 1
      continue
    }
    const debit = sideTotal(detail.lines, 'debit')
    unclassified.push({
      id: detail.id,
      revision: detail.revision,
      accountingDate: detail.accounting_date,
      summary: detail.summary,
      template,
      amountMinor: debit,
    })
  }

  const reversedIds = new Set(reversals.map((entry) => entry.reversalOf))
  for (const purchase of purchases) {
    if (reversedIds.has(purchase.id)) purchase.reversedBy = purchase.reversedBy ?? 'in-period'
  }

  let netPurchasesMinor: bigint | null = null
  if (anomalies.length === 0) {
    let net = 0n
    let failed = false
    for (const purchase of purchases) {
      const next = addChecked(net, purchase.totalMinor)
      if (next === null) { failed = true; break }
      net = next
    }
    if (!failed) {
      for (const reversal of reversals) {
        const next = addChecked(net, reversal.amountMinor)
        if (next === null) { failed = true; break }
        net = next
      }
    }
    netPurchasesMinor = failed ? null : net
    if (failed) anomalies.push({ reason: 'purchase_total_overflow' })
  }

  const fingerprintSource = allDetails
    .filter((detail) => detail.store_uuid === storeUuid)
    .map((detail) => ({
      id: detail.id,
      revision: detail.revision,
      state: detail.state,
      date: detail.accounting_date,
      reversed_by: detail.reversed_by ?? null,
      reversal_of: detail.reversal_of,
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
  const fingerprint = JSON.stringify([from, to, storeUuid, fingerprintSource])

  return {
    from,
    to,
    storeUuid,
    purchases,
    reversals,
    drafts,
    anomalies,
    unclassified,
    settlementReceipts,
    ignoredCount,
    netPurchasesMinor,
    fingerprint,
  }
}

export type SettlementJournalCheck =
  | { ok: true; data: SettlementReceiptMetadataData; attachments: string[] }
  | { ok: false; reason: string }

/** Verify a settlement receipt journal end to end: template, allocations, lines and shared attachments. */
export function validateSettlementJournal(detail: JournalDetail, trustedOrigins: string[], baseOrigin: string): SettlementJournalCheck {
  // The parser also cross-checks that allocations add up to purchasesMinor and deductedMinor.
  const parsed = parseSettlementReceiptMetadata(detail.metadata, detail.id, detail.revision, detail.state === 'posted' ? 'posted' : 'draft')
  if (!parsed.ok) return { ok: false, reason: parsed.reason }
  if (!Array.isArray(detail.attachments) || detail.attachments.length === 0) return { ok: false, reason: 'attachments_missing' }
  if (detail.attachments.length > 20) return { ok: false, reason: 'attachments_too_many' }
  const attachments: string[] = []
  for (const raw of detail.attachments) {
    if (typeof raw !== 'string') return { ok: false, reason: 'attachment_invalid' }
    const safe = resolveAttachmentUrl(raw, baseOrigin, trustedOrigins)
    if (!safe) return { ok: false, reason: 'attachment_untrusted' }
    attachments.push(safe)
  }
  if (!Array.isArray(detail.lines) || detail.lines.length < 2 || detail.lines.length > 100) return { ok: false, reason: 'lines_missing' }
  let debit = 0n
  let credit = 0n
  for (const line of detail.lines) {
    if (!line || (line.side !== 'debit' && line.side !== 'credit')) return { ok: false, reason: 'line_invalid' }
    if (typeof line.amount !== 'string' || !/^[1-9]\d{0,18}$/.test(line.amount) || BigInt(line.amount) > MAX_INT64) return { ok: false, reason: 'line_invalid' }
    if (!/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(line.account_code)) return { ok: false, reason: 'line_invalid' }
    if (line.side === 'debit') {
      const next = addChecked(debit, BigInt(line.amount))
      if (next === null) return { ok: false, reason: 'line_overflow' }
      debit = next
    } else {
      const next = addChecked(credit, BigInt(line.amount))
      if (next === null) return { ok: false, reason: 'line_overflow' }
      credit = next
    }
  }
  const expected = BigInt(parsed.data.netMinor)
  if (debit <= 0n || debit !== credit || debit !== expected) return { ok: false, reason: 'lines_mismatch' }
  return { ok: true, data: parsed.data, attachments }
}

export type ReviewStatus = 'matched' | 'difference'

export interface DocumentReview {
  docId: string
  revision: number
  status: ReviewStatus
  reportedQuantity: string
  reportedAmount: string
  reason: string
}

export function quantitySummary(entry: PurchaseEntry, locale: string): string {
  return entry.items.map((item) => {
    const unit = item.unit === 'piece' ? 'pcs' : item.unit
    const formatted = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(Number(item.quantity))
    return `${formatted} ${unit}`
  }).join(', ')
}

export function pruneReviews(reviews: Record<string, DocumentReview>, purchases: PurchaseEntry[]): Record<string, DocumentReview> {
  const next: Record<string, DocumentReview> = {}
  const known = new Map(purchases.map((purchase) => [purchase.id, purchase]))
  for (const [id, review] of Object.entries(reviews)) {
    const purchase = known.get(id)
    if (!purchase || purchase.revision !== review.revision || purchase.reversedBy) continue
    next[id] = review
  }
  return next
}

export function maxDeductionFor(purchase: PurchaseEntry): bigint {
  return purchase.reversedBy ? 0n : purchase.totalMinor
}

export function matchedReview(review: DocumentReview | undefined, purchase: PurchaseEntry, book: AccountingBook): boolean {
  if (!review || review.revision !== purchase.revision || review.status !== 'matched') return false
  if (review.reportedQuantity.trim() !== quantitySummary(purchase, 'en-US')) return false
  const parsed = parseDecimalToMinor(review.reportedAmount, book.scale, { allowZero: false })
  return parsed.ok && parsed.value === purchase.totalMinor
}

export interface SettlementValues {
  collections: bigint
  carry: bigint
  purchases: bigint
  deducted: bigint
  paidBefore: bigint
  available: bigint
  remainingPurchase: bigint
  net: bigint
  tone: 'payable' | 'zero' | 'carry'
}

export function calculateSettlement(values: { collections: bigint; carry: bigint; purchases: bigint; deducted: bigint; paidBefore: bigint }): SettlementValues | null {
  const { collections, carry, purchases, deducted, paidBefore } = values
  const collectedWithCarry = addChecked(collections, carry)
  if (collectedWithCarry === null) return null
  const afterDeductions = addChecked(collectedWithCarry, -deducted)
  if (afterDeductions === null) return null
  const available = addChecked(afterDeductions, -paidBefore)
  const remaining = addChecked(purchases, -deducted)
  const afterPurchases = addChecked(collectedWithCarry, -purchases)
  if (afterPurchases === null) return null
  const net = addChecked(afterPurchases, -paidBefore)
  if (available === null || remaining === null || net === null) return null
  return {
    ...values,
    available,
    remainingPurchase: remaining,
    net,
    tone: net > 0n ? 'payable' : net === 0n ? 'zero' : 'carry',
  }
}

export interface SettlementFormInput {
  from: string
  to: string
  sourceId: string
  collections: string
  carry: string
  paidBefore: string
  deductions: Record<string, string>
  reference: string
  paymentDate: string
  eChecked: boolean
  unclassifiedAcknowledged: boolean
}

export interface SettlementEvaluation {
  blockers: string[]
  calculation: SettlementValues | null
  allocations: Array<Record<string, unknown>>
  deducted: bigint | null
  paymentsTotal: bigint | null
}

function parseAmountField(raw: string, scale: number, options: { allowNegative?: boolean; allowZero?: boolean }): bigint | null {
  const parsed = parseDecimalToMinor(raw, scale, options)
  return parsed.ok ? parsed.value : null
}

export function evaluateSettlement(context: {
  analysis: AnalyzedPeriod
  inputs: SettlementFormInput
  book: AccountingBook
  accounts: LedgerAccount[]
  mapping: Partial<AccountMapping> | null | undefined
  existingReceipts: SettlementReceiptRecord[]
  reviews: Record<string, DocumentReview>
  periodState: 'open' | 'closed' | 'missing'
  today: string
  hasSharedReceipt: boolean
}): SettlementEvaluation {
  const { analysis, inputs, book, accounts, mapping, existingReceipts, periodState, today, hasSharedReceipt } = context
  const blockers: string[] = []
  const { from, to } = inputs
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) blockers.push('invalid_period')
  if (!inputs.sourceId.trim() || byteLength(inputs.sourceId.trim()) > 120) blockers.push('source_required')
  if (analysis.anomalies.length > 0) blockers.push('purchase_anomalies')
  if (analysis.netPurchasesMinor === null) blockers.push('purchase_incomplete')
  if (analysis.netPurchasesMinor !== null && analysis.netPurchasesMinor < 0n) blockers.push('purchase_net_negative')
  if (analysis.drafts.length > 0) blockers.push('pending_drafts')
  if (analysis.unclassified.length > 0 && !inputs.unclassifiedAcknowledged) blockers.push('unclassified_review')
  if (Object.keys(mappingErrors(accounts, mapping ?? {}, ['settlementDebit', 'settlementCredit'])).length > 0) blockers.push('mapping_invalid')

  const collections = parseAmountField(inputs.collections, book.scale, { allowZero: true })
  const carry = parseAmountField(inputs.carry, book.scale, { allowNegative: true, allowZero: true })
  const paidBefore = parseAmountField(inputs.paidBefore, book.scale, { allowZero: true })
  if (collections === null) blockers.push('collections_invalid')
  if (carry === null) blockers.push('carry_invalid')
  if (paidBefore === null) blockers.push('paid_before_invalid')
  if (!inputs.eChecked) blockers.push('paid_before_unchecked')

  const purchases = analysis.netPurchasesMinor
  let deductedTotal: bigint | null = null
  const allocations: Array<Record<string, unknown>> = []
  if (purchases !== null) {
    let sumDeducted = 0n
    let deductionBad = false
    const deductionMap = new Map<string, bigint>()
    for (const purchase of analysis.purchases) {
      if (purchase.reversedBy) {
        deductionMap.set(purchase.id, 0n)
        continue
      }
      const text = inputs.deductions[purchase.id] ?? ''
      if (text.trim() === '') { blockers.push('deduction_required'); deductionBad = true; continue }
      const parsed = parseAmountField(text, book.scale, { allowZero: true })
      if (parsed === null) { blockers.push('deduction_invalid'); deductionBad = true; continue }
      if (parsed > maxDeductionFor(purchase)) { blockers.push('deduction_exceeds'); deductionBad = true; continue }
      const next = addChecked(sumDeducted, parsed)
      if (next === null) { blockers.push('amount_overflow'); deductionBad = true; continue }
      sumDeducted = next
      deductionMap.set(purchase.id, parsed)
    }
    if (!deductionBad && sumDeducted > purchases) {
      // Still compute the trial breakdown so the operator can see the gap; registration stays blocked.
      blockers.push('deducted_exceeds_period_purchases')
    }
    if (!deductionBad) {
      deductedTotal = sumDeducted
      for (const purchase of analysis.purchases) {
        allocations.push({
          id: purchase.id,
          revision: purchase.revision,
          type: 'purchase',
          amountMinor: purchase.totalMinor.toString(),
          deductedMinor: (deductionMap.get(purchase.id) ?? 0n).toString(),
        })
      }
      for (const reversal of analysis.reversals) {
        allocations.push({
          id: reversal.id,
          revision: reversal.revision,
          type: 'reversal',
          reversalOf: reversal.reversalOf,
          amountMinor: reversal.amountMinor.toString(),
        })
      }
    }
  }

  let calculation: SettlementValues | null = null
  if (collections !== null && carry !== null && paidBefore !== null && purchases !== null && deductedTotal !== null) {
    calculation = calculateSettlement({ collections, carry, purchases, deducted: deductedTotal, paidBefore })
    if (calculation === null) blockers.push('amount_overflow')
  }

  const trimmedReference = inputs.reference.trim()
  if (!trimmedReference || byteLength(trimmedReference) > 120) blockers.push('reference_required')
  if (!isIsoDate(inputs.paymentDate)) blockers.push('payment_date_invalid')
  else {
    if (inputs.paymentDate > today) blockers.push('payment_date_future')
    if (inputs.paymentDate < book.opening_date) blockers.push('payment_date_before_opening')
    if (periodState !== 'open') blockers.push('payment_period_not_open')
  }
  if (!hasSharedReceipt) blockers.push('receipt_attachment_required')
  blockers.push(...reviewBlockers(analysis.purchases, context.reviews, book))

  if (isIsoDate(from) && isIsoDate(to)) {
    for (const receipt of existingReceipts) {
      if (receipt.state !== 'draft' && receipt.state !== 'posted') continue
      if (receipt.periodStart <= to && receipt.periodEnd >= from) blockers.push('settlement_period_overlap')
      if (trimmedReference && receipt.reference.trim().toLowerCase() === trimmedReference.toLowerCase()) blockers.push('settlement_reference_duplicate')
    }
  }
  if (calculation && calculation.net <= 0n) blockers.push('net_not_payable')

  return {
    blockers: [...new Set(blockers)],
    calculation,
    allocations,
    deducted: deductedTotal,
    paymentsTotal: purchasedDebitTotal(analysis),
  }
}

function purchasedDebitTotal(analysis: AnalyzedPeriod): bigint | null {
  if (analysis.netPurchasesMinor === null) return null
  let total = 0n
  for (const purchase of analysis.purchases) {
    const next = addChecked(total, purchase.totalMinor)
    if (next === null) return null
    total = next
  }
  return total
}

export function reviewBlockers(purchases: PurchaseEntry[], reviews: Record<string, DocumentReview>, book: AccountingBook): string[] {
  const blockers: string[] = []
  for (const purchase of purchases) {
    if (purchase.reversedBy) continue
    const review = reviews[purchase.id]
    if (!review || review.revision !== purchase.revision) blockers.push('purchase_unreviewed')
    else if (review.status === 'difference') blockers.push('purchase_difference')
    else if (!matchedReview(review, purchase, book)) blockers.push('purchase_unreviewed')
  }
  return [...new Set(blockers)]
}

export function receiptPeriodState(book: AccountingBook, periods: Array<{ month: string; state: string }>, paymentDate: string): 'open' | 'closed' | 'missing' {
  if (!isIsoDate(paymentDate) || paymentDate < book.opening_date) return 'missing'
  const period = periods.find((entry) => entry.month === paymentDate.slice(0, 7))
  if (!period) return 'missing'
  return period.state === 'open' ? 'open' : 'closed'
}

export function settlementDraftFromEvaluation(context: {
  analysis: AnalyzedPeriod
  evaluation: SettlementEvaluation
  inputs: SettlementFormInput
  book: AccountingBook
  storeUuid: string
  mapping: Pick<AccountMapping, 'settlementDebit' | 'settlementCredit'>
  attachments: string[]
  commandId: string
  checkedOn: string
}): { ok: true; payload: JournalCreatePayload; metadata: { schema: 1; data: SettlementReceiptMetadataData } } | { ok: false; error: string } {
  const { analysis, evaluation, inputs, book, storeUuid, mapping, attachments, commandId, checkedOn } = context
  if (evaluation.blockers.length > 0) return { ok: false, error: evaluation.blockers[0]! }
  if (!evaluation.calculation || evaluation.calculation.net <= 0n) return { ok: false, error: 'net_not_payable' }
  if (!isUuid(storeUuid)) return { ok: false, error: 'store_required' }
  const reference = inputs.reference.trim()
  const sourceId = inputs.sourceId.trim()
  const attachmentError = validateAttachmentList(attachments)
  if (attachmentError) return { ok: false, error: attachmentError }
  const calc = evaluation.calculation
  const { from, to } = inputs
  const data: SettlementReceiptMetadataData = {
    template: SETTLEMENT_TEMPLATE,
    periodStart: from,
    periodEnd: to,
    currency: book.currency,
    scale: book.scale,
    collectionsMinor: calc.collections.toString(),
    carryMinor: calc.carry.toString(),
    purchasesMinor: calc.purchases.toString(),
    deductedMinor: calc.deducted.toString(),
    paidBeforeMinor: calc.paidBefore.toString(),
    netMinor: calc.net.toString(),
    amountMinor: calc.net.toString(),
    paymentDate: inputs.paymentDate,
    reference,
    sourceId,
    checkedOn,
    purchases: evaluation.allocations,
  }
  const metadata = { schema: 1 as const, data }
  if (compactMetadataBytes(metadata) > 8192) return { ok: false, error: 'metadata_too_large' }
  if (metadata.data.purchases.length === 0 && analysis.purchases.length > 0) return { ok: false, error: 'purchase_allocations_missing' }
  const description = `Settlement ${reference}`
  if (byteLength(description) > 240) return { ok: false, error: 'reference_too_long' }
  const payload: JournalCreatePayload = {
    origin: 'manual',
    accounting_date: inputs.paymentDate,
    summary: `Store settlement receipt ${from} to ${to}`,
    lines: [
      { account_code: mapping.settlementDebit, side: 'debit', amount: calc.net.toString(), description },
      { account_code: mapping.settlementCredit, side: 'credit', amount: calc.net.toString(), description },
    ],
    evidence: '',
    attachments,
    metadata: metadata as unknown as { schema: 1; data: Record<string, unknown> },
    store_uuid: storeUuid,
    command_id: commandId,
  }
  if (!isUuid(commandId)) return { ok: false, error: 'command_invalid' }
  return { ok: true, payload, metadata }
}

export interface StatementSuggestion {
  periodStart: string | null
  periodEnd: string | null
  currency: string | null
  rows: Array<{
    deliveryNo: string
    deliveryDate: string | null
    itemName: string | null
    quantity: string | null
    unit: QuantityUnit | null
    amount: string | null
  }>
}

export interface StatementMatchResult {
  matches: Record<string, { reportedQuantity: string; reportedAmount: string; rows: number }>
  unmatched: StatementSuggestion['rows']
  ambiguous: Array<{ deliveryNo: string; count: number }>
  warnings: string[]
}

export function matchStatementToPurchases(suggestion: StatementSuggestion, purchases: PurchaseEntry[], scale: number): StatementMatchResult {
  const byNo = new Map<string, PurchaseEntry[]>()
  for (const purchase of purchases) {
    const key = purchase.deliveryNo.trim().toLowerCase()
    byNo.set(key, [...(byNo.get(key) ?? []), purchase])
  }
  const groups = new Map<string, StatementSuggestion['rows']>()
  for (const row of suggestion.rows) {
    const key = row.deliveryNo.trim().toLowerCase()
    if (!key) continue
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  const matches: StatementMatchResult['matches'] = {}
  const unmatched: StatementSuggestion['rows'] = []
  const ambiguous: StatementMatchResult['ambiguous'] = []
  const warnings: string[] = []
  for (const [key, rows] of groups) {
    const candidates = byNo.get(key) ?? []
    if (candidates.length === 0) { unmatched.push(...rows); continue }
    if (candidates.length > 1) { ambiguous.push({ deliveryNo: key, count: candidates.length }); continue }
    const purchase = candidates[0]!
    let amount = 0n
    let amountBad = false
    const quantities: string[] = []
    for (const row of rows) {
      if (row.amount === null) { amountBad = true; break }
      const parsedAmount = parseDecimalToMinor(row.amount, scale, { allowZero: true })
      if (!parsedAmount.ok) { amountBad = true; break }
      amount += parsedAmount.value
      if (row.quantity) quantities.push(`${row.quantity}${row.unit ? ` ${row.unit === 'piece' ? 'pcs' : row.unit}` : ''}`)
    }
    if (amountBad) { unmatched.push(...rows); warnings.push('statement_amount_invalid'); continue }
    matches[purchase.id] = {
      reportedQuantity: quantities.join(', '),
      reportedAmount: minorToDecimal(amount, scale),
      rows: rows.length,
    }
    if (rows.some((row) => row.deliveryDate && row.deliveryDate !== purchase.deliveryDate)) warnings.push('statement_date_mismatch')
  }
  return { matches, unmatched, ambiguous, warnings }
}

export function evaluateReceiptSuggestion(suggestion: { paymentDate: string | null; amount: string | null; currency: string | null; reference: string | null; status: string | null }, expectedMinor: bigint, currency: string, scale: number): { ok: true; reasons: []; amountMinor: bigint } | { ok: false; reasons: string[]; amountMinor: bigint | null } {
  const reasons: string[] = []
  const amount = suggestion.amount === null ? null : parseDecimalToMinor(suggestion.amount, scale, { allowZero: false })
  const amountMinor = amount?.ok ? amount.value : null
  if (suggestion.status !== 'succeeded') reasons.push('receipt_status_not_succeeded')
  if (suggestion.currency?.toUpperCase() !== currency.toUpperCase()) reasons.push('receipt_currency_mismatch')
  if (amountMinor === null) reasons.push('receipt_amount_invalid')
  else if (amountMinor !== expectedMinor) reasons.push('receipt_amount_mismatch')
  if (suggestion.paymentDate && !isIsoDate(suggestion.paymentDate)) reasons.push('receipt_date_invalid')
  if (!suggestion.reference?.trim()) reasons.push('receipt_reference_missing')
  if (reasons.length || amountMinor === null) return { ok: false, reasons, amountMinor }
  return { ok: true, reasons: [], amountMinor }
}
