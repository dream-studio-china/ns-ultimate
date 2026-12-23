import { describe, expect, it } from 'vitest'
import {
  MATERIAL_PURCHASE_ACCOUNT_CODE, MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE, applyPurchaseAdjustments, applyPurchaseMarkup, buildPurchaseDraft, compactMetadataBytes, filterJournalList, formItemBlank,
  isUuid, mappingErrors, mappingIsValid, materialPurchaseAccountError, materialPurchaseAccountsValid, materialPurchaseClearingAccountError,
  parseDeliveryMetadata,
  validateAttachmentList, validateDeliveryJournal, type AccountMapping, type AccountingBook, type JournalDetail, type LedgerAccount, type PurchaseFormInput,
} from '../../src/domain/ledger'

const book: AccountingBook = {
  id: 7, entity: 'HQ Book', currency: 'CNY', scale: 2, timezone: 'Asia/Shanghai',
  opening_date: '2026-01-01', opening_state: 'open', store_uuid: null,
}

const accounts: LedgerAccount[] = [
  { code: 'PURCHASE_COST', name: 'Material purchase', classification: 'expense', normal_side: 'debit', active: true, postable: true },
  { code: 'HQ_CLEARING', name: 'HQ clearing', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '6401', name: 'Purchase cost', classification: 'expense', normal_side: 'debit', active: true, postable: true },
  { code: '1405', name: 'Inventory', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '2202', name: 'Payable to HQ', classification: 'liability', normal_side: 'credit', active: true, postable: true },
  { code: '1002', name: 'Bank', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '1122', name: 'Receivable from HQ', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '6001', name: 'Revenue', classification: 'revenue', normal_side: 'credit', active: true, postable: true },
  { code: '6402', name: 'Disabled cost', classification: 'expense', normal_side: 'debit', active: false, postable: true },
]
const mapping: AccountMapping = { settlementDebit: '1002', settlementCredit: '1122' }
const storeUuid = '11111111-1111-4111-8111-111111111111'
const attachment = 'https://finance.example.test/uploads/shared.jpg'
const command = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function form(overrides: Partial<PurchaseFormInput> = {}): PurchaseFormInput {
  return {
    deliveryNo: 'D-001', deliveryDate: '2026-12-15', accountingDate: '2026-12-15', supplier: 'Beef Supplier',
    freight: '',
    items: [{ key: '1', name: 'Beef', unit: 'kg', quantity: '2.5', price: '55' }],
    ...overrides,
  }
}

describe('local account mapping', () => {
  it('validates account class, side, active and postable state', () => {
    expect(mappingIsValid(accounts, mapping)).toBe(true)
    expect(mappingErrors(accounts, { ...mapping, settlementDebit: '2203' })).toEqual({ settlementDebit: 'missing' })
    expect(mappingErrors(accounts, { ...mapping, settlementDebit: '2202' })).toEqual({ settlementDebit: 'wrong_class' })
    expect(mappingErrors(accounts, { ...mapping, settlementCredit: '' })).toEqual({ settlementCredit: 'missing' })
  })

  it('fixes store material purchases to active postable PURCHASE_COST -> HQ_CLEARING accounts', () => {
    expect(materialPurchaseAccountError(accounts)).toBeNull()
    expect(materialPurchaseClearingAccountError(accounts)).toBeNull()
    expect(materialPurchaseAccountsValid(accounts)).toBe(true)
    expect(materialPurchaseAccountError(accounts.filter((account) => account.code !== MATERIAL_PURCHASE_ACCOUNT_CODE))).toBe('missing')
    expect(materialPurchaseAccountError(accounts.map((account) => account.code === MATERIAL_PURCHASE_ACCOUNT_CODE ? { ...account, active: false } : account))).toBe('not_postable')
    expect(materialPurchaseAccountError(accounts.map((account) => account.code === MATERIAL_PURCHASE_ACCOUNT_CODE ? { ...account, classification: 'asset' as const } : account))).toBe('wrong_class')
    expect(materialPurchaseClearingAccountError(accounts.filter((account) => account.code !== MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE))).toBe('missing')
    expect(materialPurchaseClearingAccountError(accounts.map((account) => account.code === MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE ? { ...account, active: false } : account))).toBe('not_postable')
    expect(materialPurchaseClearingAccountError(accounts.map((account) => account.code === MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE ? { ...account, classification: 'liability' as const } : account))).toBe('wrong_class')
  })
})

describe('purchase draft creation', () => {
  it('creates a purchase draft from ordinary unit prices and stores the calculated total', () => {
    const result = buildPurchaseDraft({ form: form(), book, storeUuid, accounts, attachments: [attachment], commandId: command })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.storeTotalMinor).toBe(13750n)
    expect(result.metadata).toEqual({
      schema: 1,
      data: {
        template: 'delivery_cost',
        deliveryNo: 'D-001',
        deliveryDate: '2026-12-15',
        supplier: 'Beef Supplier',
        items: [{ name: 'Beef', quantity: '2.5', unit: 'kg', grams: '2500', storePriceMinorPerKg: '5500', lineMinor: '13750' }],
        freightMinor: '0',
        totalMinor: '13750',
      },
    })
    expect(result.payload).toMatchObject({
      origin: 'manual', accounting_date: '2026-12-15', summary: 'Store purchase D-001 2026-12-15',
      attachments: [attachment], store_uuid: storeUuid, command_id: command, evidence: '',
      lines: [
        { account_code: 'PURCHASE_COST', side: 'debit', amount: '13750', description: 'Purchase D-001' },
        { account_code: 'HQ_CLEARING', side: 'credit', amount: '13750', description: 'HQ clearing D-001' },
      ],
    })
    const saved = JSON.stringify(result.payload)
    expect(saved).not.toContain('originalPrice')
    expect(saved).not.toContain('originalTotal')
    expect(saved).not.toContain('difference')
    expect(compactMetadataBytes(result.metadata)).toBeLessThanOrEqual(8192)
  })

  it('builds an unadjusted headquarters-attributed procurement draft when storeUuid is null', () => {
    const result = buildPurchaseDraft({ form: form(), book, storeUuid: null, accounts, attachments: [], commandId: command })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.storeTotalMinor).toBe(13750n)
    expect(result.payload).toMatchObject({
      origin: 'manual', accounting_date: '2026-12-15', summary: 'HQ purchase D-001 2026-12-15',
      attachments: [], store_uuid: null, command_id: command, evidence: '',
      lines: [
        { account_code: 'PURCHASE_COST', side: 'debit', amount: '13750' },
        { account_code: 'HQ_CLEARING', side: 'credit', amount: '13750' },
      ],
    })
    expect(result.metadata.data.items[0]).toMatchObject({ name: 'Beef', storePriceMinorPerKg: '5500', lineMinor: '13750' })
  })

  it('adds freight to the purchase total, journal amounts and delivery metadata', () => {
    const result = buildPurchaseDraft({ form: form({ freight: '12.50' }), book, storeUuid, accounts, attachments: [attachment], commandId: command })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.storeTotalMinor).toBe(15000n)
    expect(result.metadata.data).toMatchObject({ freightMinor: '1250', totalMinor: '15000' })
    expect(result.payload.lines).toEqual([
      { account_code: 'PURCHASE_COST', side: 'debit', amount: '15000', description: 'Purchase D-001' },
      { account_code: 'HQ_CLEARING', side: 'credit', amount: '15000', description: 'HQ clearing D-001' },
    ])
    const invalid = buildPurchaseDraft({ form: form({ freight: '1.234' }), book, storeUuid, accounts, attachments: [attachment], commandId: command })
    expect(invalid.ok === false && invalid.errors).toContain('freight_invalid')
  })

  it('ignores any legacy purchase mapping and always uses PURCHASE_COST -> HQ_CLEARING', () => {
    const result = buildPurchaseDraft(Object.assign(
      { form: form(), book, storeUuid, accounts, attachments: [attachment], commandId: command },
      { mapping: { purchaseDebit: '6401', payableCredit: '2202' } },
    ))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.payload.lines.map((line) => `${line.side}:${line.account_code}`)).toEqual(['debit:PURCHASE_COST', 'credit:HQ_CLEARING'])
    }
    const missingFixedAccount = buildPurchaseDraft({
      form: form(), book, storeUuid,
      accounts: accounts.filter((account) => account.code !== 'PURCHASE_COST'),
      attachments: [attachment], commandId: command,
    })
    expect(missingFixedAccount.ok === false && missingFixedAccount.errors).toContain('material_purchase_account_invalid')
    const missingClearingAccount = buildPurchaseDraft({
      form: form(), book, storeUuid,
      accounts: accounts.filter((account) => account.code !== MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE),
      attachments: [attachment], commandId: command,
    })
    expect(missingClearingAccount.ok === false && missingClearingAccount.errors).toContain('material_purchase_clearing_account_invalid')
  })

  it('accepts kilograms, grams and whole pieces with one ordinary unit-price field', () => {
    const kg = buildPurchaseDraft({
      form: form(),
      book, storeUuid, accounts, attachments: [attachment], commandId: command,
    })
    expect(kg.ok && kg.storeTotalMinor).toBe(13750n)
    const grams = buildPurchaseDraft({
      form: form({ items: [{ ...formItemBlank('1'), name: 'Beef', unit: 'g', quantity: '2500', price: '55' }] }),
      book, storeUuid, accounts, attachments: [attachment], commandId: command,
    })
    expect(grams.ok).toBe(true)
    if (grams.ok) {
      expect(grams.metadata.data.items[0]).toMatchObject({ unit: 'g', quantity: '2500', grams: '2500', storePriceMinorPerKg: '5500', lineMinor: '13750' })
      expect(grams.metadata.data.totalMinor).toBe('13750')
    }
    const pieces = buildPurchaseDraft({
      form: form({ items: [{ ...formItemBlank('1'), name: 'Box', unit: 'piece', quantity: '3', price: '12.34' }] }),
      book, storeUuid, accounts, attachments: [attachment], commandId: command,
    })
    expect(pieces.ok).toBe(true)
    if (pieces.ok) {
      expect(pieces.metadata.data.items[0]).toEqual({ name: 'Box', quantity: '3', unit: 'piece', storePriceMinorPerPiece: '1234', lineMinor: '3702' })
      expect(pieces.metadata.data.items[0]).not.toHaveProperty('grams')
    }
    const jin = buildPurchaseDraft({
      form: form({ items: [{ ...formItemBlank('1'), name: 'Greens', unit: 'jin', quantity: '2.5', price: '50' }] }),
      book, storeUuid, accounts, attachments: [attachment], commandId: command,
    })
    expect(jin.ok).toBe(true)
    if (jin.ok) {
      expect(jin.metadata.data.items[0]).toEqual({
        name: 'Greens', quantity: '2.5', unit: 'jin', grams: '1250',
        storePriceMinorPerJin: '5000', storePriceMinorPerKg: '10000', lineMinor: '12500',
      })
      expect(jin.metadata.data.totalMinor).toBe('12500')
      const parsed = parseDeliveryMetadata(jin.metadata as unknown as Record<string, unknown>)
      expect(parsed.ok && parsed.doc.data.items[0]).toMatchObject({
        unit: 'jin', quantity: '2.5', grams: '1250', storePriceMinorPerJin: '5000', storePriceMinorPerKg: '10000', lineMinor: '12500',
      })
    }
  })

  it('applies fixed unit markup only to selected items', () => {
    const items = [
      { ...formItemBlank('1'), name: 'Beef', unit: 'kg' as const, quantity: '2.5', price: '50' },
      { ...formItemBlank('2'), name: 'Box', unit: 'piece' as const, quantity: '2', price: '10' },
    ]
    const selected = applyPurchaseMarkup(items, ['1'], '5', 2)
    expect(selected.ok && selected.items.map((item) => item.price)).toEqual(['55.00', '10'])
    const none = applyPurchaseMarkup(items, [], '5', 2)
    expect(none.ok && none.items.map((item) => item.price)).toEqual(['50', '10'])
    const invalid = applyPurchaseMarkup(items, ['1'], '-1', 2)
    expect(invalid.ok === false && invalid.errors).toContain('markup_invalid')
  })

  it('applies per-line adjustments and rejects invalid adjusted amounts', () => {
    const items = [
      { ...formItemBlank('1'), name: 'Beef', unit: 'kg' as const, quantity: '2.5', price: '50', adjustment: '5' },
      { ...formItemBlank('2'), name: 'Box', unit: 'piece' as const, quantity: '2', price: '10' },
      { ...formItemBlank('3'), name: 'Greens', unit: 'jin' as const, quantity: '2.5', price: '20', adjustment: '2' },
    ]
    const adjusted = applyPurchaseAdjustments(items, 2)
    expect(adjusted.ok && adjusted.items.map((item) => item.price)).toEqual(['55.00', '10', '22.00'])
    const invalid = applyPurchaseAdjustments([{ ...items[0]!, adjustment: '-1' }], 2)
    expect(invalid.ok === false && invalid.errors).toContain('markup_invalid')
  })

  it('rejects zero lines, invalid prices and precision errors', () => {
    const zeroLine = buildPurchaseDraft({
      form: form({ items: [{ ...formItemBlank('1'), name: 'Tiny', unit: 'kg', quantity: '0.001', price: '0.01' }] }),
      book, storeUuid, accounts, attachments: [attachment], commandId: command,
    })
    expect(zeroLine.ok === false && zeroLine.errors).toContain('item_line_zero')
    const precision = buildPurchaseDraft({
      form: form({ items: [{ ...formItemBlank('1'), name: 'Beef', unit: 'kg', quantity: '2.5555', price: '55' }] }),
      book, storeUuid, accounts, attachments: [attachment], commandId: command,
    })
    expect(precision.ok === false && precision.errors).toContain('item_quantity_invalid')
    const negative = buildPurchaseDraft({ form: form({ items: [{ ...formItemBlank('1'), name: 'Beef', unit: 'kg', quantity: '1', price: '-1' }] }), book, storeUuid, accounts, attachments: [attachment], commandId: command })
    expect(negative.ok === false && negative.errors).toContain('item_price_invalid')
  })

  it('requires explicit store and fixed accounts while allowing manual drafts without an image', () => {
    const noStore = buildPurchaseDraft({ form: form(), book, storeUuid: '', accounts, attachments: [attachment], commandId: command })
    expect(noStore.ok === false && noStore.errors).toContain('store_required')
    const noAttachments = buildPurchaseDraft({ form: form(), book, storeUuid, accounts, attachments: [], commandId: command })
    expect(noAttachments.ok && noAttachments.payload.attachments).toEqual([])
    const badAttachments = buildPurchaseDraft({ form: form(), book, storeUuid, accounts, attachments: ['javascript:alert(1)'], commandId: command })
    expect(badAttachments.ok === false && badAttachments.errors).toContain('attachment_invalid')
    const badFixedAccounts = buildPurchaseDraft({ form: form(), book, storeUuid, accounts: accounts.map((account) => account.code === 'HQ_CLEARING' ? { ...account, active: false } : account), attachments: [attachment], commandId: command })
    expect(badFixedAccounts.ok === false && badFixedAccounts.errors).toContain('material_purchase_clearing_account_invalid')
    const hugeItems = Array.from({ length: 60 }, (_, index) => ({
      key: String(index), name: `Item-${index}-${'长'.repeat(30)}`, unit: 'kg' as const, quantity: '1', price: '1',
    }))
    const huge = buildPurchaseDraft({ form: form({ items: hugeItems }), book, storeUuid, accounts, attachments: [attachment], commandId: command })
    expect(huge.ok === false && huge.errors).toContain('metadata_too_large')
    expect(validateAttachmentList([attachment])).toBeNull()
    expect(validateAttachmentList(Array.from({ length: 21 }, () => attachment))).toBe('attachments_too_many')
    expect(validateAttachmentList(['https://u:p@finance.example.test/x'])).toBe('attachment_invalid')
    expect(isUuid(storeUuid)).toBe(true)
  })
})

describe('delivery snapshot verification', () => {
  const built = buildPurchaseDraft({ form: form(), book, storeUuid, accounts, attachments: [attachment], commandId: command })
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
    total.data.totalMinor = '13751'
    expect(parseDeliveryMetadata(total)).toEqual({ ok: false, reason: 'total_mismatch' })
  })

  it('cross-checks journal lines, attachments, ownership data and URL trust', () => {
    expect(validateDeliveryJournal(detail(), ['https://finance.example.test'], 'https://finance.example.test').ok).toBe(true)
    expect(validateDeliveryJournal(detail(), [], 'https://finance.example.test')).toEqual({ ok: false, reason: 'attachment_untrusted' })
    expect(validateDeliveryJournal(detail({ attachments: [] }), ['https://finance.example.test'], 'https://finance.example.test').ok).toBe(true)
    expect(validateDeliveryJournal(detail({ lines: [fixtureLines[0]!, { ...fixtureLines[1]!, amount: '15749' }] }), ['https://finance.example.test'], 'https://finance.example.test')).toEqual({ ok: false, reason: 'lines_mismatch' })
    expect(validateDeliveryJournal(detail({ lines: [fixtureLines[0]!] }), ['https://finance.example.test'], 'https://finance.example.test')).toEqual({ ok: false, reason: 'lines_mismatch' })
    expect(validateDeliveryJournal(detail({ metadata: { schema: 1, data: { template: 'delivery_cost' } } }), ['https://finance.example.test'], 'https://finance.example.test').ok).toBe(false)
  })
})

describe('home journal list filtering', () => {
  const row = (id: string, state: JournalDetail['state'], accountCodes: string[]): JournalDetail => ({
    id, accounting_date: '2026-12-15', summary: id, origin: 'manual', state, revision: 1, number: null, reversal_of: null,
    store_uuid: null, lines: accountCodes.map((account_code, index) => ({
      account_code, side: index % 2 === 0 ? 'debit' : 'credit', amount: '100',
    })),
  })
  const rows = [
    row('draft-bank', 'draft', ['1002', '6001']),
    row('posted-cost', 'posted', ['6401', '2202']),
    row('voided-bank', 'voided', ['1002', '6001']),
  ]

  it('always hides voided journals', () => {
    expect(filterJournalList(rows).map((entry) => entry.id)).toEqual(['draft-bank', 'posted-cost'])
    expect(filterJournalList(rows, { state: 'all' }).map((entry) => entry.id)).toEqual(['draft-bank', 'posted-cost'])
  })

  it('filters by state and account together', () => {
    expect(filterJournalList(rows, { state: 'draft' }).map((entry) => entry.id)).toEqual(['draft-bank'])
    expect(filterJournalList(rows, { state: 'posted' }).map((entry) => entry.id)).toEqual(['posted-cost'])
    expect(filterJournalList(rows, { accountCode: '1002' }).map((entry) => entry.id)).toEqual(['draft-bank'])
    expect(filterJournalList(rows, { accountCode: '6401' }).map((entry) => entry.id)).toEqual(['posted-cost'])
    expect(filterJournalList(rows, { state: 'posted', accountCode: '1002' })).toEqual([])
  })
})
