import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sortRows, summarize } from './order-print-audit.mjs'

test('summarizes the full result set and keeps the newest orders first within each severity', () => {
  const rows = [
    { order: { id: 6 }, audit: { status: 'matched' } },
    { order: { id: 5 }, audit: { status: 'review' } },
    { order: { id: 4 }, audit: { status: 'extra' } },
    { order: { id: 3 }, audit: { status: 'none' } },
    { order: { id: 2 }, audit: { status: 'extra' } },
    { order: { id: 1 }, audit: { status: 'missing' } }
  ]
  assert.deepEqual(summarize(rows), { all: 6, matched: 1, review: 1, missing: 1, extra: 2, none: 1 })
  assert.deepEqual(sortRows(rows, 'all').map(row => row.order.id), [4, 2, 1, 5, 6, 3])
  assert.deepEqual(sortRows(rows, 'extra').map(row => row.order.id), [4, 2])
  assert.equal(rows[0].order.id, 6)
})

test('full records open in centered dialogs instead of navigating', () => {
  const trace = readFileSync(new URL('./OrderPrintTrace.vue', import.meta.url), 'utf8')
  const jobs = readFileSync(new URL('./AuditJobList.vue', import.meta.url), 'utf8')
  for (const source of [trace, jobs]) {
    assert.doesNotMatch(source, /<router-link/)
    assert.match(source, /<audit-record-dialog/)
  }
  const dialog = readFileSync(new URL('./AuditRecordDialog.vue', import.meta.url), 'utf8')
  assert.match(dialog, /align-center/)
  assert.match(dialog, /append-to-body/)
  assert.match(dialog, /<template #actions \/>/)
})
