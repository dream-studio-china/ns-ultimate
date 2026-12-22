import type { JournalDetail, LedgerAccount } from './ledger'
import { MAX_INT64 } from './money'

export interface HeadquartersOrder {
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

export interface HeadquartersInvoice {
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

export interface HeadquartersRevenueWindow {
  from: string
  to: string
  timezone: string
  currency: string
  storeUuids: readonly string[]
}

export interface HeadquartersRevenueSummary {
  complete: boolean
  reason: string | null
  orderCount: number
  missingItemOrderIds: string[]
  grossAmountMinor: bigint | null
  discountAmountMinor: bigint | null
  refundAmountMinor: bigint | null
  netAmountMinor: bigint | null
}

export interface HeadquartersCostDraft {
  detail: JournalDetail
  costMinor: bigint | null
}

export interface HeadquartersCostSummary {
  complete: boolean
  reason: string | null
  draftCount: number
  totalCostMinor: bigint | null
  drafts: HeadquartersCostDraft[]
  unknownAccountCodes: string[]
}

const EXCLUDED_ORDER_STATUSES = new Set(['draft', 'pending', 'cancelled', 'merged', 'rejected'])
const PAID_ORDER_STATUSES = new Set(['paid', 'fulfilled', 'completed', 'refunded'])
const PAID_PAYMENT_STATUSES = new Set(['paid', 'partial_refunded', 'partially_refunded', 'refunded'])
const REFUND_PAYMENT_STATUSES = new Set(['partial_refunded', 'partially_refunded', 'refunded'])

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function nonNegativeSafeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function lowerText(value: string | null | undefined): string {
  return value?.trim().toLowerCase() ?? ''
}

function addTotal(current: bigint, next: bigint): bigint | null {
  const value = current + next
  return value > MAX_INT64 || value < -MAX_INT64 ? null : value
}

function normalizedStoreUuid(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : null
}

export function headquartersOrderStoreUuid(order: HeadquartersOrder): string | null {
  const metadata = record(order.metadata)
  const store = record(metadata._store)
  return normalizedStoreUuid(store.uuid)
    ?? normalizedStoreUuid(order.storeUuid)
    ?? normalizedStoreUuid(order.storeUuidSnapshot)
}

function isOrderInBookStores(order: HeadquartersOrder, window: HeadquartersRevenueWindow): boolean {
  const storeUuid = headquartersOrderStoreUuid(order)
  if (storeUuid === null) return false
  return window.storeUuids.some((bound) => normalizedStoreUuid(bound) === storeUuid)
}

export function isPaidRevenueOrder(order: HeadquartersOrder): boolean {
  const status = lowerText(order.status)
  if (EXCLUDED_ORDER_STATUSES.has(status)) return false
  if (PAID_ORDER_STATUSES.has(status)) return true
  if (PAID_PAYMENT_STATUSES.has(lowerText(order.paymentStatus))) return true
  return Boolean(order.paidAt)
}

function orderDate(order: HeadquartersOrder, timezone: string): string | null {
  const date = new Date(order.createdAt)
  if (Number.isNaN(date.getTime())) return null
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date)
    const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? ''
    return `${part('year')}-${part('month')}-${part('day')}`
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

function isPaidOrderInRange(order: HeadquartersOrder, window: HeadquartersRevenueWindow): boolean {
  if (!isPaidRevenueOrder(order) || !isOrderInBookStores(order, window)) return false
  const date = orderDate(order, window.timezone)
  return date !== null && date >= window.from && date <= window.to
}

function promotionOriginalMinor(order: HeadquartersOrder): bigint | null {
  const metadata = record(order.metadata)
  const promotion = record(metadata._promotion)
  const total = BigInt(order.totalAmount)
  const original = nonNegativeSafeInteger(promotion.originalAmount)
  if (original !== null) {
    const value = BigInt(original)
    return value >= total ? value : total
  }
  const discount = nonNegativeSafeInteger(promotion.discountAmount)
  if (discount === null) return null
  const value = addTotal(total, BigInt(discount))
  return value !== null && value >= total ? value : null
}

function itemOriginalMinor(order: HeadquartersOrder): bigint | null {
  if (!Array.isArray(order.items)) return null
  const total = BigInt(order.totalAmount)
  if (order.items.length === 0) return total === 0n ? 0n : null
  let sum = 0n
  for (const raw of order.items) {
    const item = record(raw)
    const expanded = record(item.__metadata)
    const quantity = nonNegativeSafeInteger(expanded.quantity) ?? nonNegativeSafeInteger(item.quantity)
    const unitPrice = nonNegativeSafeInteger(expanded.unitPrice) ?? nonNegativeSafeInteger(item.unitPrice)
    if (quantity === null || quantity < 1 || unitPrice === null) return null
    const lineMinor = BigInt(quantity) * BigInt(unitPrice)
    if (lineMinor > MAX_INT64) return null
    const next = addTotal(sum, lineMinor)
    if (next === null) return null
    sum = next
  }
  return sum >= total ? sum : total
}

function originalAndDiscountMinor(order: HeadquartersOrder): { originalMinor: bigint; discountMinor: bigint } | null {
  const original = promotionOriginalMinor(order) ?? itemOriginalMinor(order)
  if (original === null) return null
  const total = BigInt(order.totalAmount)
  return { originalMinor: original, discountMinor: original - total }
}

export function headquartersOrdersNeedingItemBreakdown(
  orders: readonly HeadquartersOrder[],
  window: HeadquartersRevenueWindow,
): HeadquartersOrder[] {
  return orders.filter((order) => isPaidOrderInRange(order, window) && promotionOriginalMinor(order) === null)
}

export function summarizeHeadquartersRevenue(input: {
  orders: readonly HeadquartersOrder[]
  invoices: readonly HeadquartersInvoice[]
  window: HeadquartersRevenueWindow
}): HeadquartersRevenueSummary {
  const { orders, invoices, window } = input
  const refunds = new Map<string, { amountMinor: bigint; currencies: Set<string> }>()
  let invalid = false
  let reason: string | null = null
  const mark = (nextReason: string) => {
    invalid = true
    reason ??= nextReason
  }

  for (const invoice of invoices) {
    if (invoice.sourceType !== 'trade_order' || invoice.refundedAmount <= 0) continue
    const amountMinor = BigInt(invoice.refundedAmount)
    const current = refunds.get(invoice.sourceId)
    const next = addTotal(current?.amountMinor ?? 0n, amountMinor)
    if (next === null) {
      mark('overflow')
      continue
    }
    const currencies = current?.currencies ?? new Set<string>()
    currencies.add(invoice.currency)
    refunds.set(invoice.sourceId, { amountMinor: next, currencies })
  }

  let orderCount = 0
  let gross = 0n
  let discount = 0n
  let refunded = 0n
  const missingItemOrderIds: string[] = []

  for (const order of orders) {
    if (!isPaidRevenueOrder(order) || !isOrderInBookStores(order, window)) continue
    const date = orderDate(order, window.timezone)
    if (date === null) {
      mark('invalid_timestamp')
      continue
    }
    if (date < window.from || date > window.to) continue
    orderCount += 1
    if (order.currency.toUpperCase() !== window.currency.toUpperCase()) {
      mark('currency_mismatch')
      continue
    }

    const amounts = originalAndDiscountMinor(order)
    if (amounts === null) {
      missingItemOrderIds.push(order.uuid)
      mark('missing_item_breakdown')
      continue
    }

    const total = BigInt(order.totalAmount)
    const refundInfo = refunds.get(order.uuid)
    const refund = refundInfo?.amountMinor ?? 0n
    if ([...refundInfo?.currencies ?? []].some((currency) => currency.toUpperCase() !== window.currency.toUpperCase())) {
      mark('currency_mismatch')
      continue
    }
    if (refund > total) {
      mark('refund_exceeds_total')
      continue
    }
    const status = lowerText(order.status)
    const paymentStatus = lowerText(order.paymentStatus)
    if (refund === 0n && (status === 'refunded' || REFUND_PAYMENT_STATUSES.has(paymentStatus))) {
      mark('refund_invoice_missing')
      continue
    }

    const nextGross = addTotal(gross, amounts.originalMinor)
    const nextDiscount = addTotal(discount, amounts.discountMinor)
    const nextRefunded = addTotal(refunded, refund)
    if (nextGross === null || nextDiscount === null || nextRefunded === null) {
      mark('overflow')
      continue
    }
    gross = nextGross
    discount = nextDiscount
    refunded = nextRefunded
  }

  let net: bigint | null = addTotal(gross, -discount)
  if (net !== null) net = addTotal(net, -refunded)
  if (net === null) mark('overflow')
  const complete = !invalid
  return {
    complete,
    reason: complete ? null : reason,
    orderCount,
    missingItemOrderIds,
    grossAmountMinor: complete ? gross : null,
    discountAmountMinor: complete ? discount : null,
    refundAmountMinor: complete ? refunded : null,
    netAmountMinor: complete ? net : null,
  }
}

export function summarizeHeadquartersCost(input: {
  details: readonly JournalDetail[]
  accounts: readonly LedgerAccount[]
  from: string
  to: string
}): HeadquartersCostSummary {
  const { details, accounts, from, to } = input
  const accountsByCode = new Map(accounts.map((account) => [account.code, account]))
  const unknownAccountCodes = new Set<string>()
  let incomplete = false
  let reason: string | null = null
  let totalCost = 0n
  const drafts: HeadquartersCostDraft[] = []

  const selected = details
    .filter((detail) => detail.state === 'draft' && detail.accounting_date >= from && detail.accounting_date <= to)
    .sort((left, right) => right.accounting_date.localeCompare(left.accounting_date) || right.id.localeCompare(left.id))

  for (const detail of selected) {
    let costMinor = 0n
    let draftComplete = true
    for (const line of detail.lines) {
      const account = accountsByCode.get(line.account_code)
      if (!account) {
        unknownAccountCodes.add(line.account_code)
        draftComplete = false
        incomplete = true
        reason ??= 'unknown_account'
        continue
      }
      if (line.side !== 'debit' || account.classification !== 'expense') continue
      if (!/^[1-9]\d{0,18}$/.test(line.amount)) {
        draftComplete = false
        incomplete = true
        reason ??= 'invalid_amount'
        continue
      }
      const amount = BigInt(line.amount)
      const next = addTotal(costMinor, amount)
      if (amount <= 0n || next === null) {
        draftComplete = false
        incomplete = true
        reason ??= 'overflow'
        continue
      }
      costMinor = next
    }
    if (draftComplete) {
      const nextTotal = addTotal(totalCost, costMinor)
      if (nextTotal === null) {
        incomplete = true
        reason ??= 'overflow'
      } else {
        totalCost = nextTotal
      }
    }
    drafts.push({ detail, costMinor: draftComplete ? costMinor : null })
  }

  return {
    complete: !incomplete,
    reason: incomplete ? reason : null,
    draftCount: selected.length,
    totalCostMinor: incomplete ? null : totalCost,
    drafts,
    unknownAccountCodes: [...unknownAccountCodes].sort(),
  }
}
