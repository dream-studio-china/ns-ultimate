import { afterEach, describe, expect, it } from 'vitest'
import { clearSessionPurchases, findSessionDuplicates, rememberSessionPurchase } from '../../src/features/purchase-session'
import { readLocalMapping, writeLocalMapping } from '../../src/api/mapping-settings'
import { clearPurchaseDraft, readPurchaseDraft, writePurchaseDraft, type StoredPurchaseDraft } from '../../src/features/purchase-draft'
import type { KeyValueStorage } from '../../src/domain/storage'

afterEach(() => clearSessionPurchases())

describe('session duplicate reminders', () => {
  it('matches supplier + delivery number or shared/local file digest without claiming cross-device uniqueness', () => {
    rememberSessionPurchase({ deliveryNo: 'D-001', supplier: 'Beef Co', digests: ['hash-a'], journalId: 'j1' })
    expect(findSessionDuplicates({ deliveryNo: ' d-001 ', supplier: 'beef co', digests: [] })).toHaveLength(1)
    expect(findSessionDuplicates({ deliveryNo: 'D-001', supplier: 'Other Co', digests: [] })).toHaveLength(0)
    expect(findSessionDuplicates({ deliveryNo: 'D-002', supplier: 'Other Co', digests: ['hash-a'] })).toHaveLength(1)
    expect(findSessionDuplicates({ deliveryNo: 'D-002', supplier: '', digests: ['hash-b'] })).toHaveLength(0)
    expect(findSessionDuplicates({ deliveryNo: '', supplier: '', digests: [] })).toHaveLength(0)
    clearSessionPurchases()
    expect(findSessionDuplicates({ deliveryNo: 'D-001', supplier: 'Beef Co', digests: ['hash-a'] })).toHaveLength(0)
  })
})

describe('local mapping preferences', () => {
  it('stores mappings separately per account, book and currency and tolerates corrupt storage', () => {
    const values = new Map<string, string>()
    const storage: KeyValueStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value) },
      removeItem: (key) => { values.delete(key) },
    }
    const mapping = { settlementDebit: '1002', settlementCredit: '1122' }
    expect(writeLocalMapping(storage, 'user-a', 2, 'CNY', mapping)).toBe(true)
    expect(readLocalMapping(storage, 'user-a', 2, 'CNY')).toEqual(mapping)
    expect(readLocalMapping(storage, 'user-b', 2, 'CNY')).toBeNull()
    expect(readLocalMapping(storage, 'user-a', 3, 'CNY')).toBeNull()
    expect(readLocalMapping(storage, 'user-a', 2, 'USD')).toBeNull()
    storage.setItem('ns-finance-console.mapping.v1:bad:2:CNY', '{bad')
    expect(readLocalMapping(storage, 'bad', 2, 'CNY')).toBeNull()
    expect(readLocalMapping(null, 'user-a', 2, 'CNY')).toBeNull()
    storage.setItem('ns-finance-console.mapping.v1:legacy:2:CNY', JSON.stringify({
      purchaseDebit: '6401', payableCredit: '2202', settlementDebit: '1002', settlementCredit: '1122',
    }))
    expect(readLocalMapping(storage, 'legacy', 2, 'CNY')).toEqual({ settlementDebit: '1002', settlementCredit: '1122' })
  })
})

describe('recoverable purchase draft', () => {
  it('round-trips form values and AI suggestions by user/book/store and rejects malformed storage', () => {
    const values = new Map<string, string>()
    const storage: KeyValueStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value) },
      removeItem: (key) => { values.delete(key) },
    }
    const draft: StoredPurchaseDraft = {
      entryMode: 'recognize',
      markup: '5',
      selectedItemKeys: ['i1'],
      form: {
        deliveryNo: 'D-001', deliveryDate: '2026-12-12', accountingDate: '2026-12-17', supplier: 'Beef Co', freight: '12.50',
        items: [{ key: 'i1', name: 'Beef', unit: 'kg', quantity: '2.5', price: '50', adjustment: '5' }],
      },
      aiSuggestion: null,
    }
    expect(writePurchaseDraft(storage, 'user-a', 2, 'store-a', draft)).toBe(true)
    expect(readPurchaseDraft(storage, 'user-a', 2, 'store-a')).toEqual(draft)
    expect(readPurchaseDraft(storage, 'user-b', 2, 'store-a')).toBeNull()
    expect(readPurchaseDraft(storage, 'user-a', 2, 'store-b')).toBeNull()
    storage.setItem('ns-finance-console.purchase-draft.v1:user-a:2:store-a', '{"form":{"bad":true}}')
    expect(readPurchaseDraft(storage, 'user-a', 2, 'store-a')).toBeNull()
    clearPurchaseDraft(storage, 'user-a', 2, 'store-a')
    expect(readPurchaseDraft(storage, 'user-a', 2, 'store-a')).toBeNull()
  })
})
