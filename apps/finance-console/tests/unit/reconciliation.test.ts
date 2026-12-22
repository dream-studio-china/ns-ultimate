import { describe, expect, it } from 'vitest'
import {
  buildPurchaseDraft, formItemBlank, type AccountMapping, type AccountingBook, type JournalDetail, type JournalLine, type LedgerAccount,
} from '../../src/domain/ledger'
import { minorToDecimal, parseDecimalToMinor } from '../../src/domain/money'
import {
  analyzeStorePeriod, calculateSettlement, evaluateReceiptSuggestion, evaluateSettlement, matchStatementToPurchases, maxDeductionFor,
  metadataTemplate, parseSettlementReceiptMetadata, pruneReviews, quantitySummary, receiptPeriodState, settlementDraftFromEvaluation,
  validateSettlementJournal, type DocumentReview, type SettlementFormInput, type StatementSuggestion,
} from '../../src/domain/reconciliation'

const origin = 'https://finance.example.test'
const trusted = [origin]
const storeUuid = '11111111-1111-4111-8111-111111111111'
const otherStoreUuid = '21111111-1111-4111-8111-111111111111'
const book: AccountingBook = { id: 7, entity: 'HQ Book', currency: 'CNY', scale: 2, timezone: 'Asia/Shanghai', opening_date: '2026-01-01', opening_state: 'open', store_uuid: null }
const accounts: LedgerAccount[] = [
  { code: 'PURCHASE_COST', name: 'Material purchase', classification: 'expense', normal_side: 'debit', active: true, postable: true },
  { code: 'HQ_CLEARING', name: 'HQ clearing', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '6401', name: 'Purchase cost', classification: 'expense', normal_side: 'debit', active: true, postable: true },
  { code: '2202', name: 'Payable to HQ', classification: 'liability', normal_side: 'credit', active: true, postable: true },
  { code: '1002', name: 'Bank', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '1122', name: 'Receivable from HQ', classification: 'asset', normal_side: 'debit', active: true, postable: true },
  { code: '6001', name: 'Revenue', classification: 'revenue', normal_side: 'credit', active: true, postable: true },
]
const mapping: AccountMapping = { settlementDebit: '1002', settlementCredit: '1122' }
const periods = [{ month: '2026-12', state: 'open' }]
const from = '2026-12-01'
const to = '2026-12-31'
const today = '2026-12-17'

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`
}

function makePurchase(options: {
  id?: number
  no: string
  total: string
  accountingDate?: string
  deliveryDate?: string
  state?: 'draft' | 'posted'
  store?: string
  withAttachments?: boolean
  metadataOverride?: Record<string, unknown> | null
  linesOverride?: JournalLine[]
}): JournalDetail {
  const built = buildPurchaseDraft({
    form: {
      deliveryNo: options.no, deliveryDate: options.deliveryDate ?? '2026-12-15', accountingDate: options.accountingDate ?? '2026-12-15',
      supplier: 'Supplier', freight: '',
      items: [{ ...formItemBlank('1'), name: 'Stock', unit: 'piece', quantity: '1', price: options.total }],
    },
    book, storeUuid: options.store ?? storeUuid, accounts,
    attachments: [`${origin}/uploads/${options.no}.jpg`], commandId: uuid(options.id ?? 1),
  })
  if (!built.ok) throw new Error(`fixture ${options.no}: ${built.errors.join(',')}`)
  return {
    id: uuid(options.id ?? 1), accounting_date: options.accountingDate ?? '2026-12-15', summary: built.payload.summary,
    origin: 'manual', state: options.state ?? 'posted', revision: 1, number: options.state === 'draft' ? null : '2026-1',
    reversal_of: null, store_uuid: options.store ?? storeUuid,
    attachments: options.withAttachments === false ? [] : built.payload.attachments,
    metadata: options.metadataOverride === undefined ? built.payload.metadata : options.metadataOverride,
    lines: options.linesOverride ?? built.payload.lines,
  }
}

function makeReversal(original: JournalDetail, options: { id?: number; accountingDate?: string; store?: string; badLines?: boolean } = {}): JournalDetail {
  const opposite: JournalLine[] = original.lines.map((line) => ({
    account_code: line.account_code,
    side: line.side === 'debit' ? 'credit' : 'debit',
    amount: line.amount,
    description: line.description,
  }))
  if (options.badLines) opposite[0] = { ...opposite[0]!, amount: '1' }
  return {
    id: uuid(options.id ?? 90), accounting_date: options.accountingDate ?? '2026-12-16', summary: `Reversal ${original.summary}`,
    origin: 'manual', state: 'posted', revision: 1, number: '2026-2', reversal_of: original.id,
    store_uuid: options.store ?? original.store_uuid, lines: opposite,
  }
}

function analyze(details: JournalDetail[], range: { from?: string; to?: string } = {}) {
  return analyzeStorePeriod(details, { from: range.from ?? from, to: range.to ?? to, storeUuid, trustedOrigins: trusted, baseOrigin: origin })
}

function matchedReview(analysis: ReturnType<typeof analyze>, docId: string): DocumentReview {
  const purchase = analysis.purchases.find((entry) => entry.id === docId)!
  return {
    docId, revision: purchase.revision, status: 'matched',
    reportedQuantity: quantitySummary(purchase, 'en-US'),
    reportedAmount: minorToDecimal(purchase.totalMinor, 2), reason: '',
  }
}

function inputs(overrides: Partial<SettlementFormInput> = {}): SettlementFormInput {
  return {
    from, to, sourceId: 'STMT-1', collections: '9500', carry: '-200', paidBefore: '800',
    deductions: {}, reference: 'RCPT-1', paymentDate: '2026-12-15', eChecked: true, unclassifiedAcknowledged: false,
    ...overrides,
  }
}

function evaluate(analysis: ReturnType<typeof analyze>, overrides: {
  inputs?: Partial<SettlementFormInput>
  reviews?: Record<string, DocumentReview>
  existingReceipts?: Parameters<typeof evaluateSettlement>[0]['existingReceipts']
  periodState?: 'open' | 'closed' | 'missing'
  mapping?: Partial<AccountMapping> | null
  hasSharedReceipt?: boolean
} = {}) {
  return evaluateSettlement({
    analysis,
    inputs: inputs(overrides.inputs),
    book,
    accounts,
    mapping: overrides.mapping === undefined ? mapping : overrides.mapping,
    existingReceipts: overrides.existingReceipts ?? [],
    reviews: overrides.reviews ?? {},
    periodState: overrides.periodState ?? 'open',
    today,
    hasSharedReceipt: overrides.hasSharedReceipt ?? true,
  })
}

describe('period analysis', () => {
  it('aggregates active purchases by accounting date and keeps ignored entries out', () => {
    const purchase = makePurchase({ id: 1, no: 'D-001', total: '3000', accountingDate: '2026-12-10' })
    const draft = makePurchase({ id: 2, no: 'D-002', total: '50', accountingDate: '2026-12-11', state: 'draft' })
    const ignored: JournalDetail = {
      id: uuid(3), accounting_date: '2026-12-12', summary: 'Store expense', origin: 'manual', state: 'posted', revision: 1,
      number: '2026-3', reversal_of: null, store_uuid: storeUuid, metadata: { schema: 1, data: { template: 'store_expense' } },
      attachments: [`${origin}/uploads/x.jpg`], lines: [{ account_code: '6401', side: 'debit', amount: '100' }, { account_code: '1002', side: 'credit', amount: '100' }],
    }
    const opening: JournalDetail = {
      id: uuid(4), accounting_date: '2026-12-01', summary: 'Opening', origin: 'opening', state: 'posted', revision: 1,
      number: '2026-4', reversal_of: null, store_uuid: storeUuid, lines: [{ account_code: '1002', side: 'debit', amount: '999' }],
    }
    const otherStore = makePurchase({ id: 5, no: 'D-003', total: '99', accountingDate: '2026-12-12', store: otherStoreUuid })
    const analysis = analyze([purchase, draft, ignored, opening, otherStore])
    expect(analysis.purchases.map((entry) => entry.id)).toEqual([purchase.id, draft.id])
    expect(analysis.netPurchasesMinor).toBe(305000n)
    expect(analysis.ignoredCount).toBe(2)
    expect(analysis.anomalies).toEqual([])
    expect(metadataTemplate(purchase.metadata)).toBe('delivery_cost')
    expect(metadataTemplate(null)).toBeNull()
  })

  it('counts reversals by reversal date without subtracting reversed_by twice', () => {
    const original = makePurchase({ id: 1, no: 'D-001', total: '100', accountingDate: '2026-12-10' })
    const samePeriod = makeReversal(original, { id: 2, accountingDate: '2026-12-12' })
    const withReversedBy: JournalDetail = { ...original, reversed_by: samePeriod.id }
    const analysis = analyze([withReversedBy, samePeriod])
    expect(analysis.purchases).toHaveLength(1)
    expect(analysis.purchases[0]!.reversedBy).toBe(samePeriod.id)
    expect(analysis.reversals).toHaveLength(1)
    expect(analysis.reversals[0]!.amountMinor).toBe(-10000n)
    expect(analysis.netPurchasesMinor).toBe(0n)
    expect(maxDeductionFor(analysis.purchases[0]!)).toBe(0n)

    const november = makePurchase({ id: 3, no: 'D-NOV', total: '80', accountingDate: '2026-11-30', deliveryDate: '2026-11-30' })
    const december = makeReversal(november, { id: 4, accountingDate: '2026-12-03' })
    const cross = analyze([november, december])
    expect(cross.purchases).toHaveLength(0)
    expect(cross.reversals).toHaveLength(1)
    expect(cross.netPurchasesMinor).toBe(-8000n)
  })

  it('flags bad snapshots, unbalanced lines, missing originals and cross-store reversals as anomalies', () => {
    const tamperedMetadata = JSON.parse(JSON.stringify(makePurchase({ id: 1, no: 'D-001', total: '100' }).metadata)) as { data: { items: Array<{ lineMinor: string }> } }
    tamperedMetadata.data.items[0]!.lineMinor = '9999'
    const badSnapshot = makePurchase({ id: 1, no: 'D-001', total: '100', metadataOverride: tamperedMetadata })
    const badLines = makePurchase({ id: 2, no: 'D-002', total: '50', linesOverride: [{ account_code: '6401', side: 'debit', amount: '5000' }, { account_code: '2202', side: 'credit', amount: '4900' }] })
    const missingOriginal: JournalDetail = { ...makeReversal(makePurchase({ id: 4, no: 'D-004', total: '10' }), { id: 5 }), reversal_of: uuid(999) }
    const crossStore = makeReversal(makePurchase({ id: 6, no: 'D-006', total: '10', store: otherStoreUuid }), { id: 7, store: storeUuid })
    const invalid = analyze([badSnapshot, badLines, missingOriginal, crossStore])
    expect(invalid.anomalies.length).toBeGreaterThanOrEqual(4)
    expect(invalid.anomalies.map((entry) => entry.reason)).toEqual(expect.arrayContaining(['item_line_mismatch', 'lines_mismatch', 'reversal_original_missing']))
    expect(makePurchase({ id: 8, no: 'D-008', total: '10', withAttachments: false })).toBeTruthy()
    expect(analyze([makePurchase({ id: 8, no: 'D-008', total: '10', withAttachments: false })]).anomalies).toEqual([])
    expect(invalid.netPurchasesMinor).toBeNull()
    const badReversal = analyze([makePurchase({ id: 1, no: 'D-001', total: '100' }), makeReversal(makePurchase({ id: 1, no: 'D-001', total: '100' }), { id: 2, badLines: true })])
    expect(badReversal.anomalies.some((entry) => entry.reason === 'reversal_lines_mismatch')).toBe(true)
  })

  it('reports unclassified posted journals without silently treating them as purchases', () => {
    const unclassified: JournalDetail = {
      id: uuid(50), accounting_date: '2026-12-10', summary: 'Historical adjustment', origin: 'manual', state: 'posted', revision: 1,
      number: '2026-50', reversal_of: null, store_uuid: storeUuid, attachments: [],
      lines: [{ account_code: '6401', side: 'debit', amount: '500' }, { account_code: '1002', side: 'credit', amount: '500' }],
    }
    const analysis = analyze([unclassified])
    expect(analysis.unclassified).toHaveLength(1)
    expect(analysis.unclassified[0]!.amountMinor).toBe(500n)
    expect(analysis.netPurchasesMinor).toBe(0n)
  })
})

describe('settlement calculation and authorization rules', () => {
  const purchase = makePurchase({ id: 1, no: 'D-001', total: '3000', accountingDate: '2026-12-10' })
  const analysis = analyze([purchase])
  const review = { [purchase.id]: matchedReview(analysis, purchase.id) }

  it('reproduces the fixed 5500 payout example regardless of D allocation', () => {
    const base = evaluate(analysis, { inputs: { deductions: { [purchase.id]: '1000' } }, reviews: review })
    expect(base.blockers).toEqual([])
    expect(base.calculation).toMatchObject({
      collections: 950000n, carry: -20000n, purchases: 300000n, deducted: 100000n, paidBefore: 80000n,
      available: 750000n, remainingPurchase: 200000n, net: 550000n, tone: 'payable',
    })
    const zeroD = evaluate(analysis, { inputs: { deductions: { [purchase.id]: '0' } }, reviews: review })
    const fullD = evaluate(analysis, { inputs: { deductions: { [purchase.id]: '3000' } }, reviews: review })
    expect(zeroD.calculation?.net).toBe(550000n)
    expect(fullD.calculation?.net).toBe(550000n)
    expect(zeroD.calculation?.available).toBe(850000n)
    expect(fullD.calculation?.remainingPurchase).toBe(0n)
  })

  it('shows zero and negative nets without creating payments', () => {
    const small = makePurchase({ id: 2, no: 'D-002', total: '700' })
    const smallAnalysis = analyze([small])
    const result = evaluate(smallAnalysis, {
      inputs: { collections: '500', carry: '0', paidBefore: '0', deductions: { [small.id]: '0' } },
      reviews: { [small.id]: matchedReview(smallAnalysis, small.id) },
    })
    expect(result.calculation).toMatchObject({ net: -20000n, tone: 'carry', available: 50000n, remainingPurchase: 70000n })
    expect(result.blockers).toContain('net_not_payable')
    expect(calculateSettlement({ collections: 50000n, carry: 0n, purchases: 30000n, deducted: 0n, paidBefore: 0n })).toMatchObject({ net: 20000n, tone: 'payable' })
    expect(calculateSettlement({ collections: 50000n, carry: 0n, purchases: 50000n, deducted: 0n, paidBefore: 0n })).toMatchObject({ net: 0n, tone: 'zero' })
    expect(calculateSettlement({ collections: 9223372036854775807n, carry: 1n, purchases: 0n, deducted: 0n, paidBefore: 0n })).toBeNull()
  })

  it('blocks unreviewed, mismatched quantity, differences and unmapped accounts', () => {
    const noReview = evaluate(analysis, { inputs: { deductions: { [purchase.id]: '0' } } })
    expect(noReview.blockers).toContain('purchase_unreviewed')
    const wrongQty = evaluate(analysis, {
      inputs: { deductions: { [purchase.id]: '0' } },
      reviews: { [purchase.id]: { ...review[purchase.id]!, reportedQuantity: '0 pcs' } },
    })
    expect(wrongQty.blockers).toContain('purchase_unreviewed')
    const difference = evaluate(analysis, {
      inputs: { deductions: { [purchase.id]: '0' } },
      reviews: { [purchase.id]: { ...review[purchase.id]!, status: 'difference', reason: 'Short delivery' } },
    })
    expect(difference.blockers).toContain('purchase_difference')
    const badMapping = evaluate(analysis, { inputs: { deductions: { [purchase.id]: '0' } }, reviews: review, mapping: { ...mapping, settlementDebit: '6001' } })
    expect(badMapping.blockers).toContain('mapping_invalid')
  })

  it('counts draft vouchers as active and blocks anomalies, unclassified entries, unconfirmed zero fields and uploading gaps', () => {
    const draft = makePurchase({ id: 2, no: 'D-002', total: '100', state: 'draft' })
    const draftAnalysis = analyze([purchase, draft])
    expect(draftAnalysis.purchases.map((entry) => entry.id)).toEqual([purchase.id, draft.id])
    expect(draftAnalysis.netPurchasesMinor).toBe(310000n)
    const draftBlocked = evaluate(draftAnalysis, { inputs: { deductions: { [purchase.id]: '0' } }, reviews: review })
    expect(draftBlocked.blockers).not.toContain('pending_drafts')
    expect(draftBlocked.blockers).toEqual(expect.arrayContaining(['purchase_unreviewed', 'deduction_required']))
    const bad = analyze([makePurchase({ id: 3, no: 'D-003', total: '100', linesOverride: [{ account_code: '6401', side: 'debit', amount: '10000' }, { account_code: '2202', side: 'credit', amount: '9900' }] })])
    const badBlocked = evaluate(bad, { inputs: { deductions: {} } })
    expect(badBlocked.blockers).toEqual(expect.arrayContaining(['purchase_anomalies', 'purchase_incomplete']))
    const unclassified: JournalDetail = {
      id: uuid(77), accounting_date: '2026-12-10', summary: 'Unknown', origin: 'manual', state: 'posted', revision: 1,
      number: '2026-77', reversal_of: null, store_uuid: storeUuid, lines: [{ account_code: '6401', side: 'debit', amount: '500' }, { account_code: '1002', side: 'credit', amount: '500' }],
    }
    const mixed = analyze([purchase, unclassified])
    expect(evaluate(mixed, { inputs: { deductions: { [purchase.id]: '0' } }, reviews: review }).blockers).toContain('unclassified_review')
    expect(evaluate(mixed, { inputs: { deductions: { [purchase.id]: '0' }, unclassifiedAcknowledged: true }, reviews: review }).blockers).not.toContain('unclassified_review')
    const unconfirmed = evaluate(analysis, {
      inputs: { deductions: { [purchase.id]: '0' }, eChecked: false, collections: '', carry: '' },
      reviews: review, hasSharedReceipt: false,
    })
    expect(unconfirmed.blockers).toEqual(expect.arrayContaining(['collections_invalid', 'carry_invalid', 'paid_before_unchecked', 'receipt_attachment_required']))
    expect(unconfirmed.calculation).toBeNull()
  })

  it('bounds per-document deductions and blocks deductions exceeding the net after reversals', () => {
    const exceedsDoc = evaluate(analysis, { inputs: { deductions: { [purchase.id]: '3000.01' } }, reviews: review })
    expect(exceedsDoc.blockers).toContain('deduction_exceeds')
    const missingDoc = evaluate(analysis, { inputs: { deductions: {} }, reviews: review })
    expect(missingDoc.blockers).toContain('deduction_required')
    const reverseOriginal = makePurchase({ id: 10, no: 'D-OLD', total: '1000', accountingDate: '2026-11-20', deliveryDate: '2026-11-20' })
    const crossReversal = makeReversal(reverseOriginal, { id: 11, accountingDate: '2026-12-05' })
    const withReversal = analyze([purchase, reverseOriginal, crossReversal])
    expect(withReversal.netPurchasesMinor).toBe(200000n)
    const tooMuchD = evaluate(withReversal, { inputs: { deductions: { [purchase.id]: '3000' } }, reviews: review })
    expect(tooMuchD.blockers).toContain('deducted_exceeds_period_purchases')
    const negativeAnalysis = analyze([makePurchase({ id: 20, no: 'D-A', total: '100', accountingDate: '2026-12-05' }), makePurchase({ id: 21, no: 'D-B', total: '500', accountingDate: '2026-11-05', deliveryDate: '2026-11-05' }), makeReversal(makePurchase({ id: 21, no: 'D-B', total: '500', accountingDate: '2026-11-05', deliveryDate: '2026-11-05' }), { id: 22, accountingDate: '2026-12-06' })])
    expect(negativeAnalysis.netPurchasesMinor).toBe(-40000n)
    const neg = evaluate(negativeAnalysis, {
      inputs: { deductions: { [negativeAnalysis.purchases[0]!.id]: '0' } },
      reviews: { [negativeAnalysis.purchases[0]!.id]: matchedReview(negativeAnalysis, negativeAnalysis.purchases[0]!.id) },
    })
    expect(neg.blockers).toContain('purchase_net_negative')
    expect(neg.calculation?.purchases).toBe(-40000n)
  })

  it('checks payment dates, period state and duplicate/overlapping receipts', () => {
    const draftEvaluation = evaluate(analysis, { inputs: { deductions: { [purchase.id]: '1000' } }, reviews: review })
    const draft = settlementDraftFromEvaluation({
      analysis, evaluation: draftEvaluation, inputs: inputs({ deductions: { [purchase.id]: '1000' } }), book, storeUuid, mapping,
      attachments: [`${origin}/uploads/receipt.jpg`], commandId: uuid(300), checkedOn: today,
    })
    expect(draft.ok).toBe(true)
    if (!draft.ok) return
    expect(draft.payload.store_uuid).toBe(storeUuid)
    expect(draft.payload.lines).toEqual([
      { account_code: '1002', side: 'debit', amount: '550000', description: 'Settlement RCPT-1' },
      { account_code: '1122', side: 'credit', amount: '550000', description: 'Settlement RCPT-1' },
    ])
    expect(draft.metadata.data).toMatchObject({
      template: 'store_settlement_receipt', periodStart: from, periodEnd: to, currency: 'CNY', scale: 2,
      collectionsMinor: '950000', carryMinor: '-20000', purchasesMinor: '300000', deductedMinor: '100000',
      paidBeforeMinor: '80000', netMinor: '550000', amountMinor: '550000', reference: 'RCPT-1', sourceId: 'STMT-1', checkedOn: today,
    })
    expect(draft.metadata.data.purchases).toEqual([{ id: purchase.id, revision: 1, type: 'purchase', amountMinor: '300000', deductedMinor: '100000' }])
    const parsed = parseSettlementReceiptMetadata(draft.metadata as unknown as Record<string, unknown>, uuid(400), 1, 'draft')
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.record).toMatchObject({ periodStart: from, periodEnd: to, amountMinor: 550000n, reference: 'RCPT-1', netMinor: 550000n, state: 'draft' })
    }
    const settlementDetail: JournalDetail = {
      id: uuid(400), accounting_date: '2026-12-15', summary: draft.payload.summary, origin: 'manual', state: 'draft', revision: 1,
      number: null, reversal_of: null, store_uuid: storeUuid, attachments: draft.payload.attachments,
      metadata: draft.metadata as unknown as Record<string, unknown>, lines: draft.payload.lines,
    }
    expect(validateSettlementJournal(settlementDetail, trusted, origin).ok).toBe(true)
    expect(validateSettlementJournal({ ...settlementDetail, state: 'posted' }, trusted, origin).ok).toBe(true)
    expect(validateSettlementJournal({ ...settlementDetail, attachments: [] }, trusted, origin)).toEqual({ ok: false, reason: 'attachments_missing' })
    expect(validateSettlementJournal({ ...settlementDetail, attachments: ['javascript:alert(1)'] }, trusted, origin)).toEqual({ ok: false, reason: 'attachment_untrusted' })
    expect(validateSettlementJournal({ ...settlementDetail, lines: [{ ...draft.payload.lines[0]!, amount: '549999' }, draft.payload.lines[1]!] }, trusted, origin)).toEqual({ ok: false, reason: 'lines_mismatch' })
    const allocationTamper = JSON.parse(JSON.stringify(draft.metadata))
    allocationTamper.data.purchases[0].deductedMinor = '0'
    expect(parseSettlementReceiptMetadata(allocationTamper, uuid(400), 1, 'draft')).toEqual({ ok: false, reason: 'allocations_mismatch' })
    const analyzedDraftReceipt = analyze([settlementDetail])
    expect(analyzedDraftReceipt.settlementReceipts).toHaveLength(1)
    expect(analyzedDraftReceipt.settlementReceipts[0]).toMatchObject({ journalId: uuid(400), state: 'draft', reference: 'RCPT-1' })
    expect(analyzedDraftReceipt.anomalies).toEqual([])
    const tampered = JSON.parse(JSON.stringify(draft.metadata))
    tampered.data.netMinor = '550001'
    tampered.data.amountMinor = '550001'
    expect(parseSettlementReceiptMetadata(tampered, uuid(400), 1, 'draft')).toEqual({ ok: false, reason: 'net_mismatch' })
    const overDeducted = JSON.parse(JSON.stringify(draft.metadata))
    overDeducted.data.purchases[0].deductedMinor = '300001'
    expect(parseSettlementReceiptMetadata(overDeducted, uuid(400), 1, 'draft')).toEqual({ ok: false, reason: 'purchases' })
    const overlap = evaluate(analysis, {
      inputs: { deductions: { [purchase.id]: '0' } }, reviews: review, existingReceipts: [parsed.ok ? parsed.record : (null as never)],
    })
    expect(overlap.blockers).toEqual(expect.arrayContaining(['settlement_period_overlap', 'settlement_reference_duplicate']))
    const future = evaluate(analysis, { inputs: { deductions: { [purchase.id]: '0' }, paymentDate: '2026-12-18' }, reviews: review })
    expect(future.blockers).toContain('payment_date_future')
    const closed = evaluate(analysis, { inputs: { deductions: { [purchase.id]: '0' } }, reviews: review, periodState: 'closed' })
    expect(closed.blockers).toContain('payment_period_not_open')
    expect(receiptPeriodState(book, periods, '2026-12-15')).toBe('open')
    expect(receiptPeriodState(book, periods, '2027-01-15')).toBe('missing')
    expect(receiptPeriodState(book, [{ month: '2026-12', state: 'locked' }], '2026-12-15')).toBe('closed')
  })

  it('refuses to build a draft with blockers and prunes invalidated reviews', () => {
    const evaluated = evaluate(analysis, { inputs: { deductions: { [purchase.id]: '0' } }, reviews: {} })
    const draft = settlementDraftFromEvaluation({
      analysis, evaluation: evaluated, inputs: inputs(), book, storeUuid, mapping,
      attachments: [`${origin}/uploads/receipt.jpg`], commandId: uuid(301), checkedOn: today,
    })
    expect(draft).toEqual({ ok: false, error: 'purchase_unreviewed' })
    const pruned = pruneReviews({ [purchase.id]: review[purchase.id]! }, [{ ...analysis.purchases[0]!, revision: 2 }])
    expect(pruned).toEqual({})
    const reversedPruned = pruneReviews({ [purchase.id]: review[purchase.id]! }, [{ ...analysis.purchases[0]!, reversedBy: 'x' }])
    expect(reversedPruned).toEqual({})
  })
})

describe('statement matching and receipt checks', () => {
  const p1 = makePurchase({ id: 1, no: 'D-001', total: '100', deliveryDate: '2026-12-10', accountingDate: '2026-12-10' })
  const p2 = makePurchase({ id: 2, no: 'D-002', total: '200', deliveryDate: '2026-12-11', accountingDate: '2026-12-11' })
  const analysis = analyze([p1, p2])

  it('matches unique delivery numbers, aggregates statement lines and reports unmatched/ambiguous rows', () => {
    const statement: StatementSuggestion = {
      periodStart: from, periodEnd: to, currency: 'CNY',
      rows: [
        { deliveryNo: 'd-001', deliveryDate: '2026-12-10', itemName: 'Stock', quantity: '1', unit: 'piece', amount: '60' },
        { deliveryNo: 'D-001', deliveryDate: '2026-12-10', itemName: 'Stock', quantity: '2', unit: 'piece', amount: '40' },
        { deliveryNo: 'D-404', deliveryDate: '2026-12-09', itemName: null, quantity: null, unit: null, amount: '30' },
      ],
    }
    const result = matchStatementToPurchases(statement, analysis.purchases, 2)
    expect(result.matches[p1.id]).toEqual({ reportedQuantity: '1 pcs, 2 pcs', reportedAmount: '100.00', rows: 2 })
    expect(result.matches[p2.id]).toBeUndefined()
    expect(result.unmatched).toHaveLength(1)
    expect(result.unmatched[0]!.deliveryNo).toBe('D-404')
    const ambiguous = matchStatementToPurchases({ ...statement, rows: [{ deliveryNo: 'D-002', deliveryDate: '2026-12-12', itemName: null, quantity: null, unit: null, amount: '200' }] }, [...analysis.purchases, { ...analysis.purchases[1]!, id: uuid(99) }], 2)
    expect(ambiguous.ambiguous).toEqual([{ deliveryNo: 'd-002', count: 2 }])
    const dateMismatch = matchStatementToPurchases({ ...statement, rows: [{ deliveryNo: 'D-001', deliveryDate: '2026-12-12', itemName: null, quantity: null, unit: null, amount: '100' }] }, analysis.purchases, 2)
    expect(dateMismatch.warnings).toContain('statement_date_mismatch')
    expect(dateMismatch.matches[p1.id]).toMatchObject({ reportedAmount: '100.00' })
    const invalid = matchStatementToPurchases({ ...statement, rows: [{ deliveryNo: 'D-002', deliveryDate: null, itemName: null, quantity: null, unit: null, amount: 'bad' }] }, analysis.purchases, 2)
    expect(invalid.warnings).toContain('statement_amount_invalid')
    expect(invalid.unmatched).toHaveLength(1)
  })

  it('checks AI receipts against expected payout, status, currency and reference', () => {
    const good = evaluateReceiptSuggestion({ paymentDate: '2026-12-15', amount: '5500', currency: 'CNY', reference: 'R1', status: 'succeeded' }, 550000n, 'CNY', 2)
    expect(good).toEqual({ ok: true, reasons: [], amountMinor: 550000n })
    const bad = evaluateReceiptSuggestion({ paymentDate: '2026-12-15', amount: '5499', currency: 'USD', reference: null, status: 'processing' }, 550000n, 'CNY', 2)
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.reasons).toEqual(expect.arrayContaining(['receipt_status_not_succeeded', 'receipt_currency_mismatch', 'receipt_amount_mismatch', 'receipt_reference_missing']))
    }
    const invalid = evaluateReceiptSuggestion({ paymentDate: 'bad', amount: null, currency: 'CNY', reference: 'R1', status: 'succeeded' }, 550000n, 'CNY', 2)
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) expect(invalid.reasons).toEqual(expect.arrayContaining(['receipt_amount_invalid', 'receipt_date_invalid']))
    expect(parseDecimalToMinor('5500', 2)).toEqual({ ok: true, value: 550000n })
  })
})
