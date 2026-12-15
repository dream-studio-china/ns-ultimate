import { describe, expect, it } from 'vitest'
import { minorFromDecimal, money, newCommandId } from '../../src/staff/adapters/store-ledger'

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
