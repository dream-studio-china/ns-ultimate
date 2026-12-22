import { describe, expect, it } from 'vitest'
import {
  canOpenPurchase, canOpenReconcile, canSaveSettlementReceipt, canVoidJournal, visibleWorkspacePages,
} from '../../src/domain/capabilities'

const store = '11111111-1111-4111-8111-111111111111'
const other = '21111111-1111-4111-8111-211111111111'

describe('capability combinations', () => {
  it('hides store operations without global read or without a selected store', () => {
    expect(visibleWorkspacePages(['draft', 'audit', 'post'], 'store', store)).toEqual(['home', 'mine'])
    expect(visibleWorkspacePages(['read', 'draft', 'audit'], 'store', null)).toEqual(['home', 'mine'])
    expect(visibleWorkspacePages(['read', 'draft', 'audit'], 'hq', store)).toEqual(['home', 'mine'])
    expect(canOpenPurchase(['read'], 'store', store)).toBe(false)
    expect(canOpenReconcile(['read'], 'store', store)).toBe(false)
    expect(canSaveSettlementReceipt(['read', 'audit'], 'store', store)).toBe(false)
  })

  it('maps read, draft and audit to independent visible surfaces', () => {
    expect(visibleWorkspacePages(['read'], 'store', store)).toEqual(['home', 'mine'])
    expect(visibleWorkspacePages(['read', 'draft'], 'store', store)).toEqual(['home', 'purchase', 'mine'])
    expect(visibleWorkspacePages(['read', 'audit'], 'store', store)).toEqual(['home', 'mine'])
    expect(visibleWorkspacePages(['read', 'draft', 'audit'], 'store', store)).toEqual(['home', 'purchase', 'mine'])
    expect(visibleWorkspacePages(['read', 'audit', 'post'], 'store', store)).toEqual(['home', 'mine'])
    expect(visibleWorkspacePages(['read', 'draft', 'audit', 'post'], 'store', store)).toEqual(['home', 'purchase', 'mine'])
  })

  it('keeps reconciliation reachable by capability but hidden from navigation for now', () => {
    expect(canOpenReconcile(['read', 'audit'], 'store', store)).toBe(true)
    expect(visibleWorkspacePages(['read', 'audit'], 'store', store)).not.toContain('reconcile')
  })

  it('requires audit + draft for settlement receipts and draft + matching scope for voiding', () => {
    expect(canVoidJournal(['read', 'post'], 'hq', null, null, 'draft')).toBe(false)
    expect(canVoidJournal(['read', 'draft'], 'hq', null, null, 'draft')).toBe(true)
    expect(canVoidJournal(['read', 'draft'], 'hq', null, store, 'draft')).toBe(false)
    expect(canVoidJournal(['read', 'draft'], 'hq', null, undefined, 'draft')).toBe(false)
    expect(canVoidJournal(['read', 'draft'], null, null, null, 'draft')).toBe(false)
    expect(canVoidJournal(['read', 'draft'], 'store', store, store, 'draft')).toBe(true)
    expect(canVoidJournal(['read', 'draft'], 'store', store, other, 'draft')).toBe(false)
    expect(canVoidJournal(['read', 'draft'], 'store', null, store, 'draft')).toBe(false)
    expect(canVoidJournal(['read', 'draft'], 'store', store, undefined, 'draft')).toBe(false)
    expect(canVoidJournal(['read', 'draft', 'audit'], 'store', store, store, 'posted')).toBe(false)
    expect(canVoidJournal(['read'], 'store', store, store, 'draft')).toBe(false)
    expect(canSaveSettlementReceipt(['read', 'draft', 'audit'], 'store', store)).toBe(true)
    expect(canSaveSettlementReceipt(['read', 'draft'], 'store', store)).toBe(false)
  })
})
