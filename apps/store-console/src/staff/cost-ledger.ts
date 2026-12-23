import type { StoreApi } from './adapters/live'
import {
  readStoreJournal, readStoreJournalRegisterPage,
  type StoreLedgerJournalDetail, type StoreLedgerJournalRegister,
} from './adapters/store-ledger'

const HEADQUARTERS_PURCHASE_MARKERS = new Set([
  'hq_delivery_purchase',
  'delivery_cost',
  'headquarters_purchase',
  'hq_purchase',
  'niushun_purchase',
])

const asRecord = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown>
  : null
const asText = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

function headquartersPurchaseData(detail: StoreLedgerJournalDetail): Record<string, unknown> | null {
  const metadata = detail.metadata
  if (!metadata || metadata.schema !== 1) return null
  const data = metadata.data
  const markers = [data.template, data.business_type, data.businessType].map(asText).filter((value): value is string => Boolean(value))
  return markers.some(marker => HEADQUARTERS_PURCHASE_MARKERS.has(marker)) ? data : null
}

export function isHeadquartersPurchaseDetail(detail: StoreLedgerJournalDetail): boolean {
  return headquartersPurchaseData(detail) !== null
}

export function journalVoucherAmountMinor(detail: StoreLedgerJournalDetail): string | null {
  if (detail.lines.length < 2) return null
  const positions = new Set<number>()
  let debit = 0n
  let credit = 0n
  for (const line of detail.lines) {
    if (!Number.isInteger(line.position) || line.position <= 0 || positions.has(line.position)) return null
    positions.add(line.position)
    if (!/^[1-9]\d{0,18}$/.test(line.amount)) return null
    const amount = BigInt(line.amount)
    if (amount > 9223372036854775807n) return null
    if (line.side === 'debit') debit += amount
    else if (line.side === 'credit') credit += amount
    else return null
  }
  if (debit <= 0n || debit !== credit) return null
  return debit.toString()
}

export type HeadquartersPurchaseVoucher = {
  id: string
  accountingDate: string
  summary: string
  state: 'draft' | 'posted' | 'voided'
  origin: 'manual' | 'reversal'
  number: string | null
  revision: number
  reversalOf: string | null
  amountMinor: string | null
  sourceNumber: string | null
  deliveryDate: string | null
  supplierName: string | null
  itemNames: string[]
  incomplete: boolean
}

type DetailResult = { ok: true; detail: StoreLedgerJournalDetail } | { ok: false }

export function summarizeHeadquartersPurchaseVouchers(
  rows: readonly StoreLedgerJournalRegister[],
  details: ReadonlyMap<string, DetailResult>,
): { vouchers: HeadquartersPurchaseVoucher[]; complete: boolean } {
  const vouchers: HeadquartersPurchaseVoucher[] = []
  let complete = true
  const seen = new Set<string>()

  for (const row of rows) {
    if (seen.has(row.id)) {
      complete = false
      continue
    }
    seen.add(row.id)
    if (row.origin !== 'manual' && row.origin !== 'reversal') continue

    const own = details.get(row.id)
    if (!own?.ok) {
      complete = false
      continue
    }
    const detail = own.detail
    if (detail.id !== row.id || detail.accounting_date !== row.accounting_date || detail.state !== row.state
      || detail.revision !== row.revision || detail.origin !== row.origin || detail.reversal_of !== row.reversal_of) {
      complete = false
      continue
    }
    let purchaseData: Record<string, unknown> | null = null
    if (row.origin === 'manual') {
      purchaseData = headquartersPurchaseData(detail)
      if (!purchaseData) continue
    } else {
      if (!row.reversal_of) {
        complete = false
        continue
      }
      const original = details.get(row.reversal_of)
      if (!original?.ok) {
        complete = false
        continue
      }
      if (original.detail.id !== row.reversal_of) {
        complete = false
        continue
      }
      if (!isHeadquartersPurchaseDetail(original.detail)) continue
      purchaseData = headquartersPurchaseData(original.detail)
    }

    const amountMinor = journalVoucherAmountMinor(detail)
    const incomplete = amountMinor === null
    if (incomplete) complete = false
    const rawItems = Array.isArray(purchaseData?.items) ? purchaseData.items : []
    const itemNames = rawItems.flatMap((value) => {
      const item = asRecord(value)
      const name = asText(item?.name) ?? asText(item?.item) ?? asText(item?.productName)
      return name ? [name] : []
    })
    vouchers.push({
      id: row.id,
      accountingDate: row.accounting_date,
      summary: row.summary,
      state: row.state,
      origin: row.origin,
      number: row.number,
      revision: row.revision,
      reversalOf: row.reversal_of,
      amountMinor,
      sourceNumber: asText(purchaseData?.deliveryNo) ?? asText(purchaseData?.deliveryNumber) ?? asText(purchaseData?.sourceNumber),
      deliveryDate: asText(purchaseData?.deliveryDate),
      supplierName: asText(purchaseData?.supplierName) ?? asText(purchaseData?.supplier),
      itemNames,
      incomplete,
    })
  }

  return { vouchers, complete }
}

async function allRegisterRows(api: StoreApi): Promise<{ rows: StoreLedgerJournalRegister[]; stable: boolean }> {
  const rows: StoreLedgerJournalRegister[] = []
  const seenPages = new Set<string>()
  for (let page = 1; page <= 10_000; page += 1) {
    const result = await readStoreJournalRegisterPage(api, { page, limit: 100 })
    const signature = result.data.map(row => `${row.id}:${row.revision}:${row.state}`).join('|')
    if (signature && seenPages.has(signature)) return { rows, stable: false }
    if (signature) seenPages.add(signature)
    rows.push(...result.data)
    if (!result.paginator.has_next) return { rows, stable: true }
    if (result.data.length === 0) return { rows, stable: false }
  }
  return { rows, stable: false }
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

export type MonthlyPurchaseCost = {
  count: number
  complete: boolean
  amountMinor: string | null
}

/**
 * Net valid headquarters-purchase cost for an inclusive accounting-date range.
 * Reversal vouchers reduce the purchase cost; voided vouchers are excluded.
 */
export function summarizeMonthlyPurchaseCost(
  vouchers: readonly HeadquartersPurchaseVoucher[],
  from: string,
  to: string,
): MonthlyPurchaseCost {
  let count = 0
  let complete = true
  let total = 0n
  for (const voucher of vouchers) {
    if (voucher.state === 'voided') continue
    if (voucher.accountingDate < from || voucher.accountingDate > to) continue
    count += 1
    if (voucher.incomplete || voucher.amountMinor === null) {
      complete = false
      continue
    }
    const amount = BigInt(voucher.amountMinor)
    total += voucher.origin === 'reversal' ? -amount : amount
  }
  return { count, complete, amountMinor: complete ? total.toString() : null }
}

export async function loadHeadquartersPurchaseVouchers(api: StoreApi): Promise<{ vouchers: HeadquartersPurchaseVoucher[]; complete: boolean }> {
  let last: { vouchers: HeadquartersPurchaseVoucher[]; complete: boolean } = { vouchers: [], complete: false }
  for (let pass = 0; pass < 2; pass += 1) {
    const { rows, stable } = await allRegisterRows(api)
    if (!stable) continue
    const ids = rows.flatMap(row => row.origin === 'manual' || row.origin === 'reversal'
      ? [row.id, ...(row.origin === 'reversal' && row.reversal_of ? [row.reversal_of] : [])]
      : [])
    const details = await loadDetails(api, ids)
    last = summarizeHeadquartersPurchaseVouchers(rows, details)
    if (last.complete) return last
  }
  return last
}
