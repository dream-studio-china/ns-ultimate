import { describe, expect, it } from 'vitest'
import {
  MAX_INT64, addChecked, byteLength, formatMoney, formatQuantity, isIsoDate, lineAmountMinor,
  localToday, minorToDecimal, monthStart, parseDecimalToMinor, parseQuantity,
} from '../../src/domain/money'

describe('exact minor-unit money', () => {
  it('parses decimals at the book scale without floating point', () => {
    expect(parseDecimalToMinor('157.50', 2)).toEqual({ ok: true, value: 15750n })
    expect(parseDecimalToMinor('0', 2, { allowZero: true })).toEqual({ ok: true, value: 0n })
    expect(parseDecimalToMinor('-200.00', 2, { allowNegative: true, allowZero: true })).toEqual({ ok: true, value: -20000n })
    expect(parseDecimalToMinor('0.01', 2)).toEqual({ ok: true, value: 1n })
    expect(parseDecimalToMinor('12.345', 2)).toEqual({ ok: false, reason: 'scale' })
    expect(parseDecimalToMinor('abc', 2)).toEqual({ ok: false, reason: 'invalid' })
    expect(parseDecimalToMinor('-1', 2)).toEqual({ ok: false, reason: 'invalid' })
    expect(parseDecimalToMinor('0', 2, { allowZero: false })).toEqual({ ok: false, reason: 'zero' })
    expect(parseDecimalToMinor('92233720368547758.08', 2)).toEqual({ ok: false, reason: 'range' })
    expect(parseDecimalToMinor('92233720368547758.07', 2)).toEqual({ ok: true, value: MAX_INT64 })
  })

  it('formats exact integer values without rounding through Number', () => {
    expect(minorToDecimal('13750', 2)).toBe('137.50')
    expect(minorToDecimal(-20000n, 2)).toBe('-200.00')
    expect(minorToDecimal(5n, 0)).toBe('5')
    expect(formatMoney('9223372036854775807', 'CNY', 2, 'en-US')).toContain('92,233,720,368,547,758.07')
    expect(formatMoney(-20000n, 'CNY', 2, 'zh-CN')).toContain('-200.00')
    expect(formatMoney(15750n, 'CNY', 2, 'en-US')).toBe('CNY 157.50')
  })

  it('rounds weight lines half-up to minor units and never overflows silently', () => {
    expect(lineAmountMinor(5500n, { grams: 2500n })).toBe(13750n)
    expect(lineAmountMinor(1n, { grams: 499n })).toBe(0n)
    expect(lineAmountMinor(1n, { grams: 500n })).toBe(1n)
    expect(lineAmountMinor(5000n, { jinHundredths: 250n })).toBe(12500n)
    expect(lineAmountMinor(1234n, { pieces: 3n })).toBe(3702n)
    expect(addChecked(MAX_INT64, 1n)).toBeNull()
    expect(addChecked(-MAX_INT64, -1n)).toBeNull()
  })
})

describe('quantities and dates', () => {
  it('parses kg, g, jin and whole piece quantities', () => {
    expect(parseQuantity('2.5', 'kg')).toEqual({ ok: true, value: { quantity: '2.5', grams: 2500n } })
    expect(parseQuantity('0.001', 'kg')).toEqual({ ok: true, value: { quantity: '0.001', grams: 1n } })
    expect(parseQuantity('2.500', 'kg')).toEqual({ ok: true, value: { quantity: '2.5', grams: 2500n } })
    expect(parseQuantity('2500', 'g')).toEqual({ ok: true, value: { quantity: '2500', grams: 2500n } })
    expect(parseQuantity('2.5', 'jin')).toEqual({ ok: true, value: { quantity: '2.5', grams: 1250n, jinHundredths: 250n } })
    expect(parseQuantity('3', 'piece')).toEqual({ ok: true, value: { quantity: '3', pieces: 3n } })
    expect(parseQuantity('0.001', 'g')).toEqual({ ok: false, reason: 'invalid' })
    expect(parseQuantity('1.5', 'piece')).toEqual({ ok: false, reason: 'invalid' })
    expect(parseQuantity('0.001', 'jin')).toEqual({ ok: false, reason: 'invalid' })
    expect(parseQuantity('0', 'kg')).toEqual({ ok: false, reason: 'zero' })
    expect(parseQuantity('0', 'jin')).toEqual({ ok: false, reason: 'zero' })
    expect(parseQuantity('0.0001', 'kg')).toEqual({ ok: false, reason: 'invalid' })
  })

  it('formats quantities and validates business dates', () => {
    expect(formatQuantity('2500', 'kg', 'en-US')).toBe('2.5 kg')
    expect(formatQuantity('2500', 'g', 'en-US')).toBe('2,500 g')
    expect(formatQuantity('2.5', 'jin', 'zh-CN')).toBe('2.5 斤')
    expect(formatQuantity('2.50', 'jin', 'en-US')).toBe('2.5 jin')
    expect(formatQuantity('3', 'piece', 'en-US')).toBe('3 pcs')
    expect(isIsoDate('2026-02-29')).toBe(false)
    expect(isIsoDate('2028-02-29')).toBe(true)
    expect(isIsoDate('2026-13-01')).toBe(false)
    expect(localToday('Asia/Shanghai', new Date('2026-12-31T17:30:00Z'))).toBe('2027-01-01')
    expect(localToday('America/Los_Angeles', new Date('2026-12-31T17:30:00Z'))).toBe('2026-12-31')
    expect(monthStart('2026-12-17')).toBe('2026-12-01')
    expect(byteLength('牛肉')).toBe(6)
  })
})
