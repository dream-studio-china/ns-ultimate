import { describe, expect, it } from 'vitest'
import { buildStoreJournalMetadata, minorFromDecimal, money, newCommandId, purchaseSnapshot } from '../../src/staff/adapters/store-ledger'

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
      expect(purchaseSnapshot('12000', 2, item, quantity, unit)).toBeNull()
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
