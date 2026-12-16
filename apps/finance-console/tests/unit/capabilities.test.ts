import { describe, expect, it } from 'vitest'
import {
  canOpenPurchase, canOpenReconcile, canPostStoreDraft, canSaveSettlementReceipt, visibleWorkspacePages,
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

  it('maps read, draft, audit and post to independent visible surfaces', () => {
    expect(visibleWorkspacePages(['read'], 'store', store)).toEqual(['home', 'mine'])
    expect(visibleWorkspacePages(['read', 'draft'], 'store', store)).toEqual(['home', 'purchase', 'mine'])
    expect(visibleWorkspacePages(['read', 'audit'], 'store', store)).toEqual(['home', 'reconcile', 'mine'])
    expect(visibleWorkspacePages(['read', 'draft', 'audit'], 'store', store)).toEqual(['home', 'purchase', 'reconcile', 'mine'])
    expect(visibleWorkspacePages(['read', 'audit', 'post'], 'store', store)).toEqual(['home', 'reconcile', 'mine'])
    expect(visibleWorkspacePages(['read', 'draft', 'audit', 'post'], 'store', store)).toEqual(['home', 'purchase', 'reconcile', 'mine'])
  })

  it('requires audit + post + matching store scope for posting and audit + draft for settlement receipts', () => {
    expect(canPostStoreDraft(['read', 'post'], 'store', store, store, 'draft')).toBe(false)
    expect(canPostStoreDraft(['read', 'audit'], 'store', store, store, 'draft')).toBe(false)
    expect(canPostStoreDraft(['read', 'audit', 'post'], 'hq', null, null, 'draft')).toBe(false)
    expect(canPostStoreDraft(['read', 'audit', 'post'], 'store', store, other, 'draft')).toBe(false)
    expect(canPostStoreDraft(['read', 'audit', 'post'], 'store', store, undefined, 'draft')).toBe(false)
    expect(canPostStoreDraft(['read', 'audit', 'post'], 'store', store, store, 'posted')).toBe(false)
    expect(canPostStoreDraft(['read', 'audit', 'post'], 'store', store, store, 'draft')).toBe(true)
    expect(canPostStoreDraft(['read', 'draft', 'audit', 'post'], 'store', store, store, 'draft')).toBe(true)
    expect(canSaveSettlementReceipt(['read', 'draft', 'audit'], 'store', store)).toBe(true)
    expect(canSaveSettlementReceipt(['read', 'draft'], 'store', store)).toBe(false)
  })
})
