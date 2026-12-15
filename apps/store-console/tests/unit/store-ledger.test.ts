import { describe, expect, it, vi } from 'vitest'
import type { StoreApi } from '../../src/staff/adapters/live'
import { buildStoreJournalMetadata, createStoreJournal, minorFromDecimal, money, newCommandId, postStoreJournal, purchaseSnapshot, readLedgerWorkspace, workspaceSchema } from '../../src/staff/adapters/store-ledger'

describe('store ledger amount helpers', () => {
  it('converts positive decimal input to exact minor units at the book scale', () => {
    expect(minorFromDecimal('120.00', 2)).toBe('12000')
    expect(minorFromDecimal('0.01', 2)).toBe('1')
    expect(minorFromDecimal('12', 0)).toBe('12')
    expect(minorFromDecimal('1.2', 3)).toBe('1200')
    expect(minorFromDecimal('90071992547409.93', 2)).toBe('9007199254740993')
    for (const value of ['', '0', '0.00', '-1', '1.001', '1e2', '92233720368547758.08']) {
      expect(minorFromDecimal(value, 2), value).toBeNull()
    }
  })

  it('formats exact minor units for display', () => {
    expect(money('9007199254740993', 2)).toBe('90071992547409.93')
    expect(money('1', 2)).toBe('0.01')
    expect(money('12', 0)).toBe('12')
  })

  it('creates v4 command identifiers for retry-safe saves', () => {
    expect(newCommandId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('frontend-owned journal metadata', () => {
  it('calculates the purchase snapshot in the selected unit and base unit', () => {
    expect(purchaseSnapshot('12000', 2, 'Coffee beans', '2.5', 'kg')).toEqual({
      item: 'Coffee beans',
      quantity: '2.5',
      unit: 'kg',
      baseUnit: 'g',
      baseQuantity: '2500',
      unitPrice: '0.048',
    })
    expect(purchaseSnapshot('12000', 2, 'Box', '3', 'piece')).toEqual({
      item: 'Box',
      quantity: '3',
      unit: 'piece',
      baseUnit: 'piece',
      baseQuantity: '3',
      unitPrice: '40',
    })
    for (const [item, quantity, unit] of [['', '2', 'kg'], ['Beans', '0', 'kg'], ['Beans', '1.5', 'piece'], ['Beans', '1.2345', 'kg']] as const) {
      expect(purchaseSnapshot('12000', 2, item, quantity, unit), item + quantity + unit).toBeNull()
    }
  })

  it('builds an extensible schema and data envelope for category, purchase, and reference', () => {
    const category = { code: 'EXPENSE', name: 'Rent', classification: 'expense' as const }
    const purchase = purchaseSnapshot('12000', 2, 'Coffee beans', '2.5', 'kg')
    expect(buildStoreJournalMetadata({ direction: 'expense', category, purchase: purchase ?? undefined, reference: ' INV-1 ' })).toEqual({
      schema: 1,
      data: {
        template: 'store_expense',
        category: { code: 'EXPENSE', name: 'Rent', classification: 'expense' },
        reference: 'INV-1',
        purchase: {
          item: 'Coffee beans', quantity: '2.5', unit: 'kg', baseUnit: 'g', baseQuantity: '2500', unitPrice: '0.048',
        },
      },
    })
    expect(buildStoreJournalMetadata({ direction: 'income', category: { code: 'SALES', name: 'Sales', classification: 'revenue' } })).toEqual({
      schema: 1,
      data: { template: 'store_income', category: { code: 'SALES', name: 'Sales', classification: 'revenue' } },
    })
  })
})

describe('store scoped accounting endpoints', () => {
  it('keeps the backend book identity, store binding, and opening state when reading workspace data', () => {
    const workspace = workspaceSchema.parse({
      book: {
        id: 2, entity: 'NS001', store_uuid: '00000000-0000-4000-8000-000000000001', currency: 'CNY', scale: 2,
        opening_date: '2026-12-01', opening_state: 'pending', timezone: 'Asia/Shanghai',
      },
      accounts: [], periods: [{ month: '2026-12', state: 'open' }],
    })
    expect(workspace.book).toMatchObject({ id: 2, store_uuid: '00000000-0000-4000-8000-000000000001', opening_state: 'pending' })
  })

  it('loads accounts, creates a journal, and posts it under the connected store', async () => {
    const data = vi.fn().mockResolvedValue({})
    const api = {
      base: '/api/v1/store/00000000-0000-4000-8000-000000000001',
      client: { data },
    } as unknown as StoreApi
    const endpoint = `${api.base}/accounting`
    const input = {
      accounting_date: '2026-12-15',
      summary: 'Purchase',
      lines: [
        { account_code: 'EXPENSE', side: 'debit' as const, amount: '12000' },
        { account_code: 'CASH', side: 'credit' as const, amount: '12000' },
      ],
      command_id: newCommandId(),
    }

    await readLedgerWorkspace(api)
    await createStoreJournal(api, input)
    await postStoreJournal(api, '00000000-0000-4000-8000-000000000009', { revision: 1, command_id: newCommandId() })

    expect(data.mock.calls[0]?.[0]).toBe(`${endpoint}/workspace`)
    expect(data.mock.calls[1]?.slice(0, 4)).toEqual([`${endpoint}/journals`, expect.anything(), 'POST', input])
    expect(data.mock.calls[2]?.slice(0, 3)).toEqual([
      `${endpoint}/journals/00000000-0000-4000-8000-000000000009/post`, expect.anything(), 'POST',
    ])
  })
})
