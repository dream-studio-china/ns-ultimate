import assert from 'node:assert/strict'
import test from 'node:test'
import { formatLocalDateTime, normalizeDateTimeValue } from './datetime-value.mjs'

test('normalizes backend ISO datetimes to the picker value format without timezone shifts', () => {
  assert.equal(normalizeDateTimeValue('2026-12-22T09:26:03+08:00'), '2026-12-22 09:26:03')
  assert.equal(normalizeDateTimeValue('2026-12-22T09:26:03.000000Z'), '2026-12-22 09:26:03')
  assert.equal(normalizeDateTimeValue('2026-01-05 09:00:00'), '2026-01-05 09:00:00')
  assert.equal(normalizeDateTimeValue('2026-12-25T10:30'), '2026-12-25 10:30:00')
  assert.equal(normalizeDateTimeValue('2026-12-25'), '2026-12-25 00:00:00')
})

test('keeps empty values empty and preserves unknown strings', () => {
  assert.equal(normalizeDateTimeValue(null), '')
  assert.equal(normalizeDateTimeValue(undefined), '')
  assert.equal(normalizeDateTimeValue(''), '')
  assert.equal(normalizeDateTimeValue('  '), '')
  assert.equal(normalizeDateTimeValue('tomorrow'), 'tomorrow')
})

test('formats local Date instances with the picker value format', () => {
  assert.equal(formatLocalDateTime(new Date(2026, 11, 1, 8, 5, 9)), '2026-12-01 08:05:09')
  assert.equal(normalizeDateTimeValue(new Date(2026, 11, 1, 8, 5, 9)), '2026-12-01 08:05:09')
  assert.equal(formatLocalDateTime(new Date('invalid')), '')
})

test('round-trips picked values instead of collapsing them to December 1st', () => {
  // dayjs treats "yyyy-MM-dd" as literal tokens; the picker must use YYYY-MM-DD.
  const picked = '2026-12-22 09:26:03'
  assert.equal(normalizeDateTimeValue(picked), picked)
  assert.notEqual(normalizeDateTimeValue(picked), '2026-12-01 09:26:03')
})
