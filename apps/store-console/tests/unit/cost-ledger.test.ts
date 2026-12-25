import { describe, expect, it, vi } from 'vitest'
import type { StoreApi } from '../../src/staff/adapters/live'
import type {
  StoreJournalMetadata, StoreLedgerJournalDetail, StoreLedgerJournalRegister,
} from '../../src/staff/adapters/store-ledger'
import {
  isHeadquartersPurchaseDetail, journalVoucherAmountMinor, loadHeadquartersPurchaseVouchers,
  summarizeHeadquartersPurchaseVouchers, summarizeMonthlyPurchaseCost, type HeadquartersPurchaseVoucher,
} from '../../src/staff/cost-ledger'

const STORE = '00000000-0000-4000-8000-000000000001'
const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`
const DATE = '2026-12-15'

function row(value: number, overrides: Partial<StoreLedgerJournalRegister> = {}): StoreLedgerJournalRegister {
  return {
    id: uuid(value), summary: '总部送货', accounting_date: DATE, number: null, state: 'posted', revision: 2,
    origin: 'manual', reversal_of: null, store_uuid: STORE, ...overrides,
  }
}

function metadata(template: string, extra: Record<string, unknown> = {}): StoreJournalMetadata {
  return { schema: 1, data: { template, ...extra } }
}

function detail(value: number, overrides: Partial<StoreLedgerJournalDetail> = {}): StoreLedgerJournalDetail {
  const base = row(value)
  return {
    ...base,
    lines: [
      { position: 1, account_code: 'PURCHASE_COST', side: 'debit', amount: '12345' },
      { position: 2, account_code: 'HQ_PAYABLE', side: 'credit', amount: '12345' },
    ],
    metadata: metadata('hq_delivery_purchase', {
      sourceNumber: 'DEL-001', deliveryDate: '2026-12-14', supplierName: '牛顺总部',
      items: [{ name: '牛肉', quantity: '20' }],
    }),
    reversed_by: null,
    ...overrides,
  }
}

function detailResult(...entries: StoreLedgerJournalDetail[]) {
  return new Map(entries.map(entry => [entry.id, { ok: true as const, detail: entry }]))
}

function purchaseVoucher(id: string, overrides: Partial<HeadquartersPurchaseVoucher> = {}): HeadquartersPurchaseVoucher {
  return {
    id, accountingDate: DATE, summary: '总部送货', state: 'posted', origin: 'manual', number: null, revision: 1,
    reversalOf: null, amountMinor: '12345', sourceNumber: null, deliveryDate: null, supplierName: null,
    itemNames: [], incomplete: false, ...overrides,
  }
}

describe('headquarters purchase voucher recognition', () => {
  it('recognizes only schema-1 headquarters purchase metadata markers', () => {
    expect(isHeadquartersPurchaseDetail(detail(1))).toBe(true)
    expect(isHeadquartersPurchaseDetail(detail(2, { metadata: metadata('delivery_cost') }))).toBe(true)
    expect(isHeadquartersPurchaseDetail(detail(3, {
      metadata: { schema: 1, data: { business_type: 'hq_delivery_purchase' } },
    }))).toBe(true)
    expect(isHeadquartersPurchaseDetail(detail(4, { metadata: metadata('daily_cost') }))).toBe(false)
    expect(isHeadquartersPurchaseDetail(detail(5, { metadata: { schema: 2, data: { template: 'delivery_cost' } } }))).toBe(false)
  })

  it('validates balanced vouchers and rejects incomplete lines', () => {
    expect(journalVoucherAmountMinor(detail(1))).toBe('12345')
    expect(journalVoucherAmountMinor(detail(2, {
      lines: [
        { position: 1, account_code: 'A', side: 'debit', amount: '100' },
        { position: 2, account_code: 'B', side: 'credit', amount: '99' },
      ],
    }))).toBeNull()
    expect(journalVoucherAmountMinor(detail(3, {
      lines: [
        { position: 1, account_code: 'A', side: 'debit', amount: '100' },
        { position: 1, account_code: 'B', side: 'credit', amount: '100' },
      ],
    }))).toBeNull()
  })

  it('filters purchase vouchers and includes their reversals while excluding other journals', () => {
    const purchase = row(1)
    const daily = row(2, { summary: '日常成本' })
    const reversal = row(3, { origin: 'reversal', reversal_of: purchase.id, summary: '冲销总部送货' })
    const ordinaryReversal = row(4, { origin: 'reversal', reversal_of: daily.id })
    const details = detailResult(
      detail(1),
      detail(2, { metadata: metadata('daily_cost') }),
      detail(3, {
        origin: 'reversal', reversal_of: purchase.id,
        lines: [
          { position: 1, account_code: 'HQ_PAYABLE', side: 'debit', amount: '12345' },
          { position: 2, account_code: 'PURCHASE_COST', side: 'credit', amount: '12345' },
        ],
      }),
      detail(4, {
        origin: 'reversal', reversal_of: daily.id,
        metadata: metadata('daily_cost'),
      }),
    )
    const result = summarizeHeadquartersPurchaseVouchers([purchase, daily, reversal, ordinaryReversal], details)
    expect(result.complete).toBe(true)
    expect(result.vouchers.map(item => item.id)).toEqual([purchase.id, reversal.id])
    expect(result.vouchers[0]).toMatchObject({
      amountMinor: '12345', sourceNumber: 'DEL-001', deliveryDate: '2026-12-14',
      supplierName: '牛顺总部', itemNames: ['牛肉'], incomplete: false,
    })
    expect(result.vouchers[1]).toMatchObject({ origin: 'reversal', reversalOf: purchase.id, amountMinor: '12345' })
  })

  it('sums valid monthly purchase costs and nets reversals while excluding voided and out-of-range vouchers', () => {
    const result = summarizeMonthlyPurchaseCost([
      purchaseVoucher(uuid(1), { amountMinor: '12000' }),
      purchaseVoucher(uuid(2), { accountingDate: '2026-12-20', origin: 'reversal', amountMinor: '2000' }),
      purchaseVoucher(uuid(3), { state: 'voided', amountMinor: '99999' }),
      purchaseVoucher(uuid(4), { accountingDate: '2026-11-30', amountMinor: '88888' }),
      purchaseVoucher(uuid(5), { accountingDate: '2026-11-01', amountMinor: '77777' }),
    ], '2026-12-01', '2026-12-31')
    expect(result).toEqual({ count: 2, complete: true, amountMinor: '10000' })

    const incomplete = summarizeMonthlyPurchaseCost([
      purchaseVoucher(uuid(6), { amountMinor: '500' }),
      purchaseVoucher(uuid(7), { amountMinor: null, incomplete: true }),
    ], '2026-12-01', '2026-12-31')
    expect(incomplete).toEqual({ count: 2, complete: false, amountMinor: null })
  })

  it('marks duplicate rows and unreconciled details as incomplete', () => {
    const purchase = row(1)
    const duplicate = summarizeHeadquartersPurchaseVouchers([purchase, purchase], detailResult(detail(1)))
    expect(duplicate.complete).toBe(false)
    expect(duplicate.vouchers).toHaveLength(1)

    const missing = summarizeHeadquartersPurchaseVouchers([purchase], new Map())
    expect(missing.complete).toBe(false)
    expect(missing.vouchers).toEqual([])

    const changed = summarizeHeadquartersPurchaseVouchers([purchase], detailResult(detail(1, { revision: 3 })))
    expect(changed.complete).toBe(false)
    expect(changed.vouchers).toEqual([])
  })
})

describe('headquarters purchase loading', () => {
  it('page-reads journals without an implicit date range and loads matching details', async () => {
    const purchase = row(1)
    const daily = row(2, { summary: '日常成本' })
    const request = vi.fn(async (_url: string) => ({
      data: [purchase, daily],
      paginator: { page: 1, has_next: false },
    }))
    const data = vi.fn(async (url: string) => url.endsWith(`/${purchase.id}`)
      ? detail(1)
      : detail(2, { metadata: metadata('daily_cost') }))
    const api = { base: `/api/v1/store/${STORE}`, client: { request, data } } as unknown as StoreApi

    const result = await loadHeadquartersPurchaseVouchers(api)
    expect(result.complete).toBe(true)
    expect(result.vouchers.map(voucher => voucher.id)).toEqual([purchase.id])
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0]?.[0]).toBe(`/api/v1/store/${STORE}/accounting/journals?page=1&limit=100`)
    expect(data).toHaveBeenCalledTimes(2)
  })

  it('reports incomplete when a detail request fails', async () => {
    const purchase = row(1)
    const request = vi.fn(async (_url: string) => ({
      data: [purchase], paginator: { page: 1, has_next: false },
    }))
    const data = vi.fn(async () => { throw new Error('detail failed') })
    const api = { base: `/api/v1/store/${STORE}`, client: { request, data } } as unknown as StoreApi

    const result = await loadHeadquartersPurchaseVouchers(api)
    expect(result.complete).toBe(false)
    expect(result.vouchers).toEqual([])
    expect(request).toHaveBeenCalledTimes(2)
  })
})
