import { describe, expect, it } from 'vitest'
import {
  headquartersOrderStoreUuid,
  summarizeHeadquartersCost,
  summarizeHeadquartersRevenue,
  type HeadquartersInvoice,
  type HeadquartersOrder,
  type HeadquartersRevenueWindow,
} from '../../src/domain/headquarters'
import type { JournalDetail, LedgerAccount } from '../../src/domain/ledger'
import { MAX_INT64 } from '../../src/domain/money'

const STORE_A = '11111111-1111-4111-8111-111111111111'
const STORE_B = '21111111-1111-4111-8111-211111111111'
const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`

const window: HeadquartersRevenueWindow = {
  from: '2026-12-01',
  to: '2026-12-31',
  timezone: 'Asia/Shanghai',
  currency: 'CNY',
  storeUuids: [STORE_A],
}

const accounts: LedgerAccount[] = [
  { code: '1002', name: 'Bank', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '2202', name: 'Payable', classification: 'liability', normal_side: 'credit', active: true, postable: true },
  { code: '6001', name: 'Revenue', classification: 'revenue', normal_side: 'credit', active: true, postable: true },
  { code: '6401', name: 'Purchase cost', classification: 'expense', normal_side: 'debit', active: true, postable: true },
]

function order(overrides: Partial<HeadquartersOrder> = {}): HeadquartersOrder {
  return {
    uuid: uuid(1),
    status: 'paid',
    paymentStatus: 'paid',
    paymentMethod: 'mock',
    paidAt: '2026-12-10T04:05:00+08:00',
    totalAmount: 9000,
    currency: 'CNY',
    createdAt: '2026-12-10T04:00:00+08:00',
    metadata: {
      _store: { uuid: STORE_A },
      _promotion: { originalAmount: 10000, discountAmount: 1000 },
    },
    ...overrides,
  }
}

function invoice(overrides: Partial<HeadquartersInvoice> = {}): HeadquartersInvoice {
  return {
    uuid: uuid(50),
    sourceType: 'trade_order',
    sourceId: uuid(1),
    status: 'partial_refunded',
    amount: 9000,
    refundedAmount: 1000,
    currency: 'CNY',
    createdAt: '2026-12-10T04:04:00+08:00',
    ...overrides,
  }
}

function draft(id: number, overrides: Partial<JournalDetail> = {}): JournalDetail {
  return {
    id: uuid(id),
    accounting_date: '2026-12-10',
    summary: `Draft ${id}`,
    origin: 'manual',
    state: 'draft',
    revision: 1,
    number: null,
    reversal_of: null,
    store_uuid: STORE_A,
    lines: [
      { account_code: '6401', side: 'debit', amount: '3000' },
      { account_code: '2202', side: 'credit', amount: '3000' },
    ],
    ...overrides,
  }
}

describe('Headquarters revenue summary', () => {
  it('uses the original order amount as gross revenue and reconciles discount, refund and net amounts', () => {
    const summary = summarizeHeadquartersRevenue({ orders: [order()], invoices: [invoice()], window })

    expect(summary).toMatchObject({ complete: true, reason: null, orderCount: 1, missingItemOrderIds: [] })
    expect(summary.grossAmountMinor).toBe(10000n)
    expect(summary.discountAmountMinor).toBe(1000n)
    expect(summary.refundAmountMinor).toBe(1000n)
    expect(summary.netAmountMinor).toBe(8000n)
  })

  it('derives original amount from expanded order items when the promotion snapshot is absent', () => {
    const summary = summarizeHeadquartersRevenue({
      orders: [order({
        totalAmount: 8000,
        metadata: { _store: { uuid: STORE_A } },
        items: [
          { uuid: uuid(11), __metadata: { quantity: 2, unitPrice: 3000, price: 6000 } },
          { uuid: uuid(12), quantity: 1, unitPrice: 2500 },
        ],
      })],
      invoices: [],
      window,
    })

    expect(summary.complete).toBe(true)
    expect(summary.grossAmountMinor).toBe(8500n)
    expect(summary.discountAmountMinor).toBe(500n)
    expect(summary.netAmountMinor).toBe(8000n)
  })

  it('uses the promotion discount fallback and accepts legacy store attribution fields', () => {
    const legacy = order({ totalAmount: 9700, metadata: { _promotion: { discountAmount: 300 } }, storeUuidSnapshot: STORE_A })
    const summary = summarizeHeadquartersRevenue({ orders: [legacy], invoices: [], window })

    expect(headquartersOrderStoreUuid(legacy)).toBe(STORE_A)
    expect(summary.complete).toBe(true)
    expect(summary.grossAmountMinor).toBe(10000n)
    expect(summary.discountAmountMinor).toBe(300n)
  })

  it('includes only paid orders from bound stores and the selected period', () => {
    const paidInRange = order({ uuid: uuid(2), metadata: { _store: { uuid: STORE_A }, _promotion: { originalAmount: 5000 } }, totalAmount: 5000 })
    const summary = summarizeHeadquartersRevenue({
      orders: [
        paidInRange,
        order({ uuid: uuid(3), metadata: { _store: { uuid: STORE_B } } }),
        order({ uuid: uuid(4), status: 'confirmed', paymentStatus: null, paidAt: null }),
        order({ uuid: uuid(5), status: 'cancelled', paymentStatus: 'paid' }),
        order({ uuid: uuid(6), createdAt: '2026-11-30T23:59:59+08:00' }),
        order({ uuid: uuid(7), createdAt: '2027-01-01T00:00:00+08:00' }),
      ],
      invoices: [],
      window,
    })

    expect(summary.complete).toBe(true)
    expect(summary.orderCount).toBe(1)
    expect(summary.grossAmountMinor).toBe(5000n)
  })

  it('sums confirmed refunds for an order and rejects refunds above the order total', () => {
    const valid = summarizeHeadquartersRevenue({
      orders: [order()],
      invoices: [invoice({ uuid: uuid(51), refundedAmount: 400 }), invoice({ uuid: uuid(52), refundedAmount: 600 })],
      window,
    })
    expect(valid.complete).toBe(true)
    expect(valid.refundAmountMinor).toBe(1000n)

    const excessive = summarizeHeadquartersRevenue({ orders: [order()], invoices: [invoice({ refundedAmount: 9001 })], window })
    expect(excessive.complete).toBe(false)
    expect(excessive.reason).toBe('refund_exceeds_total')
    expect(excessive.netAmountMinor).toBeNull()
  })

  it('marks missing item breakdown, currency mismatch, missing refund invoices and invalid timestamps as incomplete', () => {
    const missingItems = summarizeHeadquartersRevenue({
      orders: [order({ totalAmount: 500, metadata: { _store: { uuid: STORE_A } }, items: [] })],
      invoices: [],
      window,
    })
    expect(missingItems.complete).toBe(false)
    expect(missingItems.reason).toBe('missing_item_breakdown')
    expect(missingItems.missingItemOrderIds).toEqual([uuid(1)])
    expect(missingItems.grossAmountMinor).toBeNull()

    const wrongCurrency = summarizeHeadquartersRevenue({ orders: [order({ currency: 'USD' })], invoices: [], window })
    expect(wrongCurrency.reason).toBe('currency_mismatch')

    const refundedWithoutInvoice = summarizeHeadquartersRevenue({ orders: [order({ status: 'refunded' })], invoices: [], window })
    expect(refundedWithoutInvoice.reason).toBe('refund_invoice_missing')

    const invalidDate = summarizeHeadquartersRevenue({ orders: [order({ createdAt: 'not-a-date' })], invoices: [], window })
    expect(invalidDate.reason).toBe('invalid_timestamp')
  })
})

describe('Headquarters draft cost summary', () => {
  it('counts only expense debits from draft journals in the selected period', () => {
    const summary = summarizeHeadquartersCost({
      details: [
        draft(1, { lines: [{ account_code: '6401', side: 'debit', amount: '3000' }, { account_code: '2202', side: 'credit', amount: '3000' }] }),
        draft(2, { lines: [{ account_code: '1002', side: 'debit', amount: '5000' }, { account_code: '6401', side: 'credit', amount: '5000' }] }),
        draft(3, { state: 'posted', lines: [{ account_code: '6401', side: 'debit', amount: '7000' }] }),
        draft(4, { state: 'voided', lines: [{ account_code: '6401', side: 'debit', amount: '8000' }] }),
        draft(5, { accounting_date: '2026-11-30', lines: [{ account_code: '6401', side: 'debit', amount: '9000' }] }),
      ],
      accounts,
      from: window.from,
      to: window.to,
    })

    expect(summary.complete).toBe(true)
    expect(summary.draftCount).toBe(2)
    expect(summary.totalCostMinor).toBe(3000n)
    expect(summary.drafts.map((entry) => entry.detail.id)).toEqual([uuid(2), uuid(1)])
    expect(summary.drafts.map((entry) => entry.costMinor)).toEqual([0n, 3000n])
  })

  it('withholds total cost when a draft references an unknown ledger account', () => {
    const summary = summarizeHeadquartersCost({
      details: [draft(1, { lines: [{ account_code: '6401', side: 'debit', amount: '3000' }, { account_code: '9999', side: 'credit', amount: '3000' }] })],
      accounts,
      from: window.from,
      to: window.to,
    })

    expect(summary.complete).toBe(false)
    expect(summary.reason).toBe('unknown_account')
    expect(summary.totalCostMinor).toBeNull()
    expect(summary.drafts[0]?.costMinor).toBeNull()
    expect(summary.unknownAccountCodes).toEqual(['9999'])
  })

  it('withholds total cost on invalid amounts and fixed-width overflow', () => {
    const invalidAmount = summarizeHeadquartersCost({
      details: [draft(1, { lines: [{ account_code: '6401', side: 'debit', amount: '0' }] })],
      accounts,
      from: window.from,
      to: window.to,
    })
    expect(invalidAmount.complete).toBe(false)
    expect(invalidAmount.reason).toBe('invalid_amount')

    const overflow = summarizeHeadquartersCost({
      details: [draft(1, { lines: [
        { account_code: '6401', side: 'debit', amount: MAX_INT64.toString() },
        { account_code: '6401', side: 'debit', amount: '1' },
      ] })],
      accounts,
      from: window.from,
      to: window.to,
    })
    expect(overflow.complete).toBe(false)
    expect(overflow.reason).toBe('overflow')
    expect(overflow.totalCostMinor).toBeNull()
  })
})
