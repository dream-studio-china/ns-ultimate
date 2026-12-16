import { describe, expect, it } from 'vitest'
import {
  buildPurchaseDraft, compactMetadataBytes, formItemBlank, isUuid, mappingErrors, mappingIsValid, parseDeliveryMetadata,
  validateAttachmentList, validateDeliveryJournal, type AccountMapping, type AccountingBook, type JournalDetail, type LedgerAccount, type PurchaseFormInput,
} from '../../src/domain/ledger'

const book: AccountingBook = {
  id: 7, entity: 'HQ Book', currency: 'CNY', scale: 2, timezone: 'Asia/Shanghai',
  opening_date: '2026-01-01', opening_state: 'open', store_uuid: null,
}

const accounts: LedgerAccount[] = [
  { code: '6401', name: 'Purchase cost', classification: 'expense', normal_side: 'debit', active: true, postable: true },
  { code: '1405', name: 'Inventory', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '2202', name: 'Payable to HQ', classification: 'liability', normal_side: 'credit', active: true, postable: true },
  { code: '1002', name: 'Bank', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '1122', name: 'Receivable from HQ', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '6001', name: 'Revenue', classification: 'revenue', normal_side: 'credit', active: true, postable: true },
  { code: '6402', name: 'Disabled cost', classification: 'expense', normal_side: 'debit', active: false, postable: true },
]
const mapping: AccountMapping = { purchaseDebit: '6401', payableCredit: '2202', settlementDebit: '1002', settlementCredit: '1122' }
const storeUuid = '11111111-1111-4111-8111-111111111111'
const attachment = 'https://finance.example.test/uploads/shared.jpg'
const command = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function form(overrides: Partial<PurchaseFormInput> = {}): PurchaseFormInput {
  return {
    pricingMode: 'purchase', deliveryNo: 'D-001', deliveryDate: '2026-12-15', accountingDate: '2026-12-15',
    supplier: 'Beef Supplier', freight: '20', originalTotal: '145',
    items: [{ key: '1', name: 'Beef', unit: 'kg', quantity: '2.5', price: '', originalPrice: '50', difference: '5' }],
    ...overrides,
  }
}

describe('local account mapping', () => {
  it('validates account class, side, active and postable state', () => {
    expect(mappingIsValid(accounts, mapping)).toBe(true)
    expect(mappingErrors(accounts, { ...mapping, purchaseDebit: '1405' })).toEqual({})
    expect(mappingErrors(accounts, { ...mapping, purchaseDebit: '6001' })).toEqual({ purchaseDebit: 'wrong_class' })
    expect(mappingErrors(accounts, { ...mapping, purchaseDebit: '6402' })).toEqual({ purchaseDebit: 'not_postable' })
    expect(mappingErrors(accounts, { ...mapping, payableCredit: '2203' })).toEqual({ payableCredit: 'missing' })
    expect(mappingErrors(accounts, { ...mapping, settlementDebit: '2202' })).toEqual({ settlementDebit: 'wrong_class' })
    expect(mappingErrors(accounts, { ...mapping, settlementCredit: '' })).toEqual({ settlementCredit: 'missing' })
  })
})

describe('purchase draft creation', () => {
  it('reproduces the documented 2.5 kg example and keeps original prices out of the store snapshot', () => {
    const result = buildPurchaseDraft({ form: form(), book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.storeTotalMinor).toBe(15750n)
    expect(result.originalTotalMinor).toBe(14500n)
    expect(result.metadata).toEqual({
      schema: 1,
      data: {
        template: 'delivery_cost',
        deliveryNo: 'D-001',
        deliveryDate: '2026-12-15',
        supplier: 'Beef Supplier',
        items: [{ name: 'Beef', quantity: '2.5', unit: 'kg', grams: '2500', storePriceMinorPerKg: '5500', lineMinor: '13750' }],
        freightMinor: '2000',
        totalMinor: '15750',
      },
    })
    expect(result.payload).toMatchObject({
      origin: 'manual', accounting_date: '2026-12-15', summary: 'Store purchase D-001 2026-12-15',
      attachments: [attachment], store_uuid: storeUuid, command_id: command, evidence: '',
      lines: [
        { account_code: '6401', side: 'debit', amount: '15750', description: 'Purchase D-001' },
        { account_code: '2202', side: 'credit', amount: '15750', description: 'Payable D-001' },
      ],
    })
    const saved = JSON.stringify(result.payload)
    expect(saved).not.toContain('originalPrice')
    expect(saved).not.toContain('originalTotal')
    expect(saved).not.toContain('difference')
    expect(saved).not.toContain('5000')
    expect(compactMetadataBytes(result.metadata)).toBeLessThanOrEqual(8192)
  })

  it('accepts direct store prices, grams and whole pieces', () => {
    const store = buildPurchaseDraft({
      form: form({ pricingMode: 'store', originalTotal: '', items: [{ ...formItemBlank('1'), name: 'Beef', unit: 'kg', quantity: '2.5', price: '55' }] }),
      book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command,
    })
    expect(store.ok && store.storeTotalMinor).toBe(15750n)
    expect(store.ok && store.originalTotalMinor).toBeNull()
    const grams = buildPurchaseDraft({
      form: form({ pricingMode: 'store', originalTotal: '', freight: '0', items: [{ ...formItemBlank('1'), name: 'Beef', unit: 'g', quantity: '2500', price: '55' }] }),
      book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command,
    })
    expect(grams.ok).toBe(true)
    if (grams.ok) {
      expect(grams.metadata.data.items[0]).toMatchObject({ unit: 'g', quantity: '2500', grams: '2500', storePriceMinorPerKg: '5500', lineMinor: '13750' })
      expect(grams.metadata.data.totalMinor).toBe('13750')
    }
    const pieces = buildPurchaseDraft({
      form: form({ pricingMode: 'store', originalTotal: '', freight: '0', items: [{ ...formItemBlank('1'), name: 'Box', unit: 'piece', quantity: '3', price: '12.34' }] }),
      book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command,
    })
    expect(pieces.ok).toBe(true)
    if (pieces.ok) {
      expect(pieces.metadata.data.items[0]).toEqual({ name: 'Box', quantity: '3', unit: 'piece', storePriceMinorPerPiece: '1234', lineMinor: '3702' })
      expect(pieces.metadata.data.items[0]).not.toHaveProperty('grams')
    }
  })

  it('rejects mismatched original totals, piece purchase mode, zero lines and precision errors', () => {
    const mismatch = buildPurchaseDraft({ form: form({ originalTotal: '146' }), book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command })
    expect(mismatch.ok === false && mismatch.errors).toContain('original_total_mismatch')
    const pieceMode = buildPurchaseDraft({
      form: form({ items: [{ ...formItemBlank('1'), name: 'Box', unit: 'piece', quantity: '1', price: '', originalPrice: '10', difference: '1' }] }),
      book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command,
    })
    expect(pieceMode.ok === false && pieceMode.errors).toContain('purchase_mode_weight_only')
    const zeroLine = buildPurchaseDraft({
      form: form({ pricingMode: 'store', originalTotal: '', freight: '0', items: [{ ...formItemBlank('1'), name: 'Tiny', unit: 'kg', quantity: '0.001', price: '0.01' }] }),
      book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command,
    })
    expect(zeroLine.ok === false && zeroLine.errors).toContain('item_line_zero')
    const precision = buildPurchaseDraft({
      form: form({ pricingMode: 'store', originalTotal: '', items: [{ ...formItemBlank('1'), name: 'Beef', unit: 'kg', quantity: '2.5555', price: '55' }] }),
      book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command,
    })
    expect(precision.ok === false && precision.errors).toContain('item_quantity_invalid')
    const negative = buildPurchaseDraft({ form: form({ pricingMode: 'store', originalTotal: '', items: [{ ...formItemBlank('1'), name: 'Beef', unit: 'kg', quantity: '1', price: '-1' }] }), book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command })
    expect(negative.ok === false && negative.errors).toContain('item_price_invalid')
  })

  it('requires explicit store, valid attachments, valid mapping and bounded metadata', () => {
    const noStore = buildPurchaseDraft({ form: form(), book, storeUuid: '', accounts, mapping, attachments: [attachment], commandId: command })
    expect(noStore.ok === false && noStore.errors).toContain('store_required')
    const noAttachments = buildPurchaseDraft({ form: form(), book, storeUuid, accounts, mapping, attachments: [], commandId: command })
    expect(noAttachments.ok === false && noAttachments.errors).toContain('attachments_required')
    const badAttachments = buildPurchaseDraft({ form: form(), book, storeUuid, accounts, mapping, attachments: ['javascript:alert(1)'], commandId: command })
    expect(badAttachments.ok === false && badAttachments.errors).toContain('attachment_invalid')
    const badMapping = buildPurchaseDraft({ form: form(), book, storeUuid, accounts, mapping: { ...mapping, payableCredit: '6001' }, attachments: [attachment], commandId: command })
    expect(badMapping.ok === false && badMapping.errors).toContain('mapping_invalid')
    const hugeItems = Array.from({ length: 60 }, (_, index) => ({
      key: String(index), name: `Item-${index}-${'长'.repeat(30)}`, unit: 'kg' as const, quantity: '1', price: '1', originalPrice: '', difference: '',
    }))
    const huge = buildPurchaseDraft({ form: form({ pricingMode: 'store', originalTotal: '', freight: '0', items: hugeItems }), book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command })
    expect(huge.ok === false && huge.errors).toContain('metadata_too_large')
    expect(validateAttachmentList([attachment])).toBeNull()
    expect(validateAttachmentList(Array.from({ length: 21 }, () => attachment))).toBe('attachments_too_many')
    expect(validateAttachmentList(['https://u:p@finance.example.test/x'])).toBe('attachment_invalid')
    expect(isUuid(storeUuid)).toBe(true)
  })
})

describe('delivery snapshot verification', () => {
  const built = buildPurchaseDraft({ form: form(), book, storeUuid, accounts, mapping, attachments: [attachment], commandId: command })
  if (!built.ok) throw new Error('fixture failed')
  const metadata = built.metadata as unknown as Record<string, unknown>
  const fixtureLines = built.payload.lines

  function detail(overrides: Partial<JournalDetail> = {}): JournalDetail {
    return {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', accounting_date: '2026-12-15', summary: 'Store purchase D-001 2026-12-15',
      origin: 'manual', state: 'posted', revision: 1, number: '2026-1', reversal_of: null, store_uuid: storeUuid,
      attachments: [attachment], metadata, lines: fixtureLines, ...overrides,
    }
  }

  it('parses valid snapshot and detects tampering', () => {
    expect(parseDeliveryMetadata(metadata).ok).toBe(true)
    expect(parseDeliveryMetadata(null)).toEqual({ ok: false, reason: 'metadata_missing' })
    expect(parseDeliveryMetadata({ schema: 1, data: { template: 'store_income' } })).toEqual({ ok: false, reason: 'template_mismatch' })
    const tampered = JSON.parse(JSON.stringify(metadata))
    tampered.data.items[0].lineMinor = '13751'
    expect(parseDeliveryMetadata(tampered)).toEqual({ ok: false, reason: 'item_line_mismatch' })
    const mixed = JSON.parse(JSON.stringify(metadata))
    mixed.data.items[0].grams = '2501'
    expect(parseDeliveryMetadata(mixed)).toEqual({ ok: false, reason: 'item_grams' })
    const mixedPiece = JSON.parse(JSON.stringify(metadata))
    mixedPiece.data.items[0].unit = 'piece'
    expect(parseDeliveryMetadata(mixedPiece).ok).toBe(false)
    const total = JSON.parse(JSON.stringify(metadata))
    total.data.totalMinor = '15751'
    expect(parseDeliveryMetadata(total)).toEqual({ ok: false, reason: 'total_mismatch' })
  })

  it('cross-checks journal lines, attachments, ownership data and URL trust', () => {
    expect(validateDeliveryJournal(detail(), ['https://finance.example.test'], 'https://finance.example.test').ok).toBe(true)
    expect(validateDeliveryJournal(detail(), [], 'https://finance.example.test')).toEqual({ ok: false, reason: 'attachment_untrusted' })
    expect(validateDeliveryJournal(detail({ attachments: [] }), ['https://finance.example.test'], 'https://finance.example.test')).toEqual({ ok: false, reason: 'attachments_missing' })
    expect(validateDeliveryJournal(detail({ lines: [fixtureLines[0]!, { ...fixtureLines[1]!, amount: '15749' }] }), ['https://finance.example.test'], 'https://finance.example.test')).toEqual({ ok: false, reason: 'lines_mismatch' })
    expect(validateDeliveryJournal(detail({ lines: [fixtureLines[0]!] }), ['https://finance.example.test'], 'https://finance.example.test')).toEqual({ ok: false, reason: 'lines_mismatch' })
    expect(validateDeliveryJournal(detail({ metadata: { schema: 1, data: { template: 'delivery_cost' } } }), ['https://finance.example.test'], 'https://finance.example.test').ok).toBe(false)
  })
})
