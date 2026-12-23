import { describe, expect, it, vi } from 'vitest'
import type { StoreApi } from '../../src/staff/adapters/live'
import {
  minorFromDecimal, type StoreJournalMetadata, type StoreLedgerAccount,
  type StoreLedgerJournalDetail, type StoreLedgerJournalRegister,
} from '../../src/staff/adapters/store-ledger'
import {
  buildDailyCostLines, buildDailyCostMetadata, buildDailyCostSummary, checkDailyCostDate,
  isDailyCostCalendarDate, loadDailyCostDay, loadDailyCostRange, metadataWithinLimit, normalizeDailyCostItems,
  resolveDailyCostAccounts, summarizeDailyCosts, validDailyCostSummary, type DailyCostItem,
} from '../../src/staff/daily-costs'

const STORE = '00000000-0000-4000-8000-000000000001'
const USER = '00000000-0000-4000-8000-000000000002'
const DATE = '2026-12-15'

const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`

const accounts: StoreLedgerAccount[] = [
  { code: 'HQ_CLEARING', name: '总部往来', classification: 'asset', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'STORE_BANK', name: '门店银行', classification: 'asset', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'STORE_CASH', name: '门店现金', classification: 'asset', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'CASH_DISABLED', name: 'Closed cash', classification: 'asset', normal_side: 'debit', active: 0, postable: 1 },
  { code: 'PURCHASE_COST', name: '物料采购', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'SALARY_EXPENSE', name: '工资', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'RENT_EXPENSE', name: '租金', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'OTHER_OPERATING_EXPENSE', name: '其他日常成本', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'MAINTENANCE_EXPENSE', name: '维修', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'UTILITY_EXPENSE', name: '水电燃气', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'CONSUMABLES_EXPENSE', name: '消耗品', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'TRANSPORT_EXPENSE', name: '临时运输', classification: 'expense', normal_side: 'debit', active: 1, postable: 1 },
  { code: 'OLD_PURCHASE', name: '旧采购科目', classification: 'expense', normal_side: 'debit', active: 0, postable: 0 },
  { code: 'STAFF_ADVANCE_PAYABLE', name: '店长垫付报销款', classification: 'liability', normal_side: 'credit', active: 1, postable: 1 },
  { code: 'SALARY_PAYABLE', name: '应付工资', classification: 'liability', normal_side: 'credit', active: 1, postable: 1 },
  { code: 'RENT_PAYABLE', name: '应付租金', classification: 'liability', normal_side: 'credit', active: 1, postable: 1 },
  { code: 'UTILITY_PAYABLE', name: '应付水电燃气费', classification: 'liability', normal_side: 'credit', active: 1, postable: 1 },
  { code: 'PAYABLE', name: 'Payable', classification: 'liability', normal_side: 'credit', active: 1, postable: 1 },
]

function costRow(number: number, overrides: Partial<StoreLedgerJournalRegister> = {}): StoreLedgerJournalRegister {
  return {
    id: uuid(number), summary: '物料采购: 牛肉 × 20', accounting_date: DATE, number: null, state: 'posted', revision: 2,
    origin: 'manual', reversal_of: null, store_uuid: STORE, ...overrides,
  }
}

function costMetadata(
  template = 'daily_cost',
  options: { categoryId?: string; categoryLabel?: string; accountCode?: string; items?: DailyCostItem[] } = {},
): StoreJournalMetadata {
  return {
    schema: 1,
    data: {
      template,
      category: {
        id: options.categoryId ?? 'purchase',
        label: options.categoryLabel ?? '物料采购',
        account_code: options.accountCode ?? 'PURCHASE_COST',
      },
      ...(options.items ?? [{ name: '牛肉', quantity: '20' }]).length
        ? { items: options.items ?? [{ name: '牛肉', quantity: '20' }] }
        : {},
      createdBy: { uuid: USER },
      createdAt: '2026-12-15T01:00:00Z',
    },
  }
}

function lines(amount = '10000', expense = 'PURCHASE_COST', payment = 'STORE_BANK') {
  return [
    { position: 1, account_code: expense, side: 'debit' as const, amount },
    { position: 2, account_code: payment, side: 'credit' as const, amount },
  ]
}

function detail(
  row: StoreLedgerJournalRegister,
  overrides: Omit<Partial<StoreLedgerJournalDetail>, 'metadata'> & { metadata?: StoreJournalMetadata | null } = {},
): StoreLedgerJournalDetail {
  const { metadata = costMetadata(), ...rest } = overrides
  return {
    ...row,
    lines: lines(),
    reversed_by: null,
    ...(metadata === null ? {} : { metadata }),
    ...rest,
  }
}

function details(...entries: StoreLedgerJournalDetail[]) {
  return new Map(entries.map(entry => [entry.id, { ok: true as const, detail: entry }]))
}

describe('daily cost account auto matching', () => {
  it('matches every cost item directly to active postable backend accounts', () => {
    const resolved = resolveDailyCostAccounts(accounts)
    expect(Object.fromEntries(Object.entries(resolved.categoryAccounts).map(([id, account]) => [id, account?.code]))).toEqual({
      purchase: 'PURCHASE_COST',
      salary: 'SALARY_EXPENSE',
      rent: 'RENT_EXPENSE',
      other_daily: 'OTHER_OPERATING_EXPENSE',
      repair: 'MAINTENANCE_EXPENSE',
      utility: 'UTILITY_EXPENSE',
      consumables: 'CONSUMABLES_EXPENSE',
      temporary_transport: 'TRANSPORT_EXPENSE',
    })
    expect(resolved.defaultPaymentAccounts.purchase?.code).toBe('STAFF_ADVANCE_PAYABLE')
    expect(resolved.defaultPaymentAccounts.salary?.code).toBe('STORE_BANK')
    expect(resolved.defaultPaymentAccounts.rent?.code).toBe('STORE_BANK')
    expect(resolved.categoryPaymentAccounts.purchase.map(account => account.code)).toEqual([
      'STAFF_ADVANCE_PAYABLE', 'STORE_BANK', 'STORE_CASH',
    ])
    expect(resolved.categoryPaymentAccounts.salary.map(account => account.code)).toEqual([
      'STORE_BANK', 'STORE_CASH', 'SALARY_PAYABLE',
    ])
    expect(resolved.categoryPaymentAccounts.rent.map(account => account.code)).toEqual([
      'STORE_BANK', 'STORE_CASH', 'RENT_PAYABLE',
    ])
    const paymentCodes = Object.values(resolved.categoryPaymentAccounts).flat().map(account => account.code)
    expect(paymentCodes).not.toContain('HQ_CLEARING')
  })

  it('uses the next preferred payment account and ignores inactive or wrong-classification accounts', () => {
    const limited = accounts.map(account => {
      if (account.code === 'STAFF_ADVANCE_PAYABLE') return { ...account, active: 0 }
      if (account.code === 'PURCHASE_COST') return { ...account, classification: 'asset' as const }
      if (account.code === 'OTHER_OPERATING_EXPENSE') return { ...account, postable: 0 }
      return account
    })
    const resolved = resolveDailyCostAccounts(limited)
    expect(resolved.defaultPaymentAccounts.purchase?.code).toBe('STORE_BANK')
    expect(resolved.categoryAccounts.purchase).toBeNull()
    expect(resolved.categoryAccounts.other_daily).toBeNull()
    expect(resolved.categoryAccounts.repair?.code).toBe('MAINTENANCE_EXPENSE')
  })

  it('uses eligible store accounts, supports payable defaults, and never offers headquarters collection', () => {
    const onlyAsset: StoreLedgerAccount = {
      code: 'ONLY_BANK', name: 'Only bank', classification: 'asset', normal_side: 'debit', active: 1, postable: 1,
    }
    expect(resolveDailyCostAccounts([onlyAsset]).defaultPaymentAccounts.purchase?.code).toBe('ONLY_BANK')
    expect(resolveDailyCostAccounts([
      onlyAsset,
      { ...onlyAsset, code: 'OTHER_BANK', name: 'Other bank' },
    ]).categoryPaymentAccounts.purchase.map(account => account.code)).toEqual(['ONLY_BANK', 'OTHER_BANK'])

    const onlyAdvance = accounts.find(account => account.code === 'STAFF_ADVANCE_PAYABLE')!
    const payableOnly = resolveDailyCostAccounts([onlyAdvance])
    expect(payableOnly.defaultPaymentAccounts.purchase?.code).toBe('STAFF_ADVANCE_PAYABLE')

    const hqOnly = resolveDailyCostAccounts(accounts.filter(account => account.code === 'HQ_CLEARING'))
    expect(hqOnly.categoryPaymentAccounts.purchase).toEqual([])
    expect(hqOnly.defaultPaymentAccounts.purchase).toBeNull()
  })
})

describe('daily cost items, summary, amount, and metadata validation', () => {
  it('validates real calendar dates and open accounting periods', () => {
    expect(isDailyCostCalendarDate('2024-02-29')).toBe(true)
    expect(isDailyCostCalendarDate('2026-02-29')).toBe(false)
    expect(isDailyCostCalendarDate('2026-12-15T00:00:00')).toBe(false)
    expect(checkDailyCostDate('2026-12-15', '2026-12-01', [{ month: '2026-12', state: 'open' }])).toBeNull()
    expect(checkDailyCostDate('2026-12-15', '2026-12-01', [])).toBeNull()
    expect(checkDailyCostDate('2026-12-15', '2026-12-16', [{ month: '2026-12', state: 'open' }])).toBe('before_opening')
    expect(checkDailyCostDate('2026-12-15', '2026-12-01', [{ month: '2026-11', state: 'locked' }, { month: '2026-12', state: 'locked' }])).toBe('period_closed')
    expect(checkDailyCostDate('2026-02-30', '2026-12-01', [{ month: '2026-02', state: 'open' }])).toBe('invalid_date')
  })

  it('normalizes purchase rows, skips blank rows, and rejects incomplete rows', () => {
    expect(normalizeDailyCostItems([
      { name: ' 牛肉 ', quantity: ' 2.5000 ' },
      { name: '', quantity: '' },
      { name: '土豆', quantity: '20' },
    ])).toEqual([
      { name: '牛肉', quantity: '2.5' },
      { name: '土豆', quantity: '20' },
    ])
    expect(normalizeDailyCostItems([{ name: '', quantity: '' }])).toEqual([])
    for (const row of [
      { name: '牛肉', quantity: '' },
      { name: '', quantity: '2' },
      { name: '牛肉', quantity: '0' },
      { name: '牛肉', quantity: '-1' },
      { name: '牛肉', quantity: '1.23456' },
      { name: 'a'.repeat(161), quantity: '1' },
    ]) {
      expect(normalizeDailyCostItems([row]), JSON.stringify(row)).toBeNull()
    }
    expect(normalizeDailyCostItems(Array.from({ length: 100 }, (_, index) => ({ name: `商品${index}`, quantity: '1' })))).toHaveLength(100)
    expect(normalizeDailyCostItems(Array.from({ length: 101 }, (_, index) => ({ name: `商品${index}`, quantity: '1' })))).toBeNull()
  })

  it('builds a readable automatic summary within the backend UTF-8 limit', () => {
    const items = [{ name: '牛肉', quantity: '20' }, { name: '土豆', quantity: '2.5' }]
    expect(buildDailyCostSummary('物料采购', items)).toBe('物料采购: 牛肉 × 20, 土豆 × 2.5')
    expect(buildDailyCostSummary('物料采购', [])).toBe('物料采购')
    const long = buildDailyCostSummary('物料采购', [{ name: '牛'.repeat(100), quantity: '1' }])
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(240)
    expect(long.endsWith('…')).toBe(true)
  })

  it('stores purchase account, items, creator and timestamp in schema metadata', () => {
    const metadata = buildDailyCostMetadata({
      categoryId: 'purchase', categoryLabel: '物料采购', expenseAccountCode: 'PURCHASE_COST',
      items: [{ name: '牛肉', quantity: '2.5' }, { name: '土豆', quantity: '20' }],
      createdByUuid: USER, createdAt: '2026-12-15T01:00:00Z',
    })
    expect(metadata).toEqual({
      schema: 1,
      data: {
        template: 'daily_cost',
        category: { id: 'purchase', label: '物料采购', account_code: 'PURCHASE_COST' },
        items: [{ name: '牛肉', quantity: '2.5' }, { name: '土豆', quantity: '20' }],
        createdBy: { uuid: USER },
        createdAt: '2026-12-15T01:00:00Z',
      },
    })
    expect(metadataWithinLimit(metadata)).toBe(true)
    expect(metadataWithinLimit({ schema: 1, data: { value: '维'.repeat(2730) } })).toBe(false)
  })

  it('trims summaries and converts exact amounts into one debit and one credit', () => {
    expect(validDailyCostSummary('  物料采购  ')).toBe('物料采购')
    expect(validDailyCostSummary('')).toBeNull()
    expect(validDailyCostSummary('物料\0采购')).toBeNull()
    const amount = minorFromDecimal('125.50', 2)
    expect(amount).toBe('12550')
    expect(minorFromDecimal('125.501', 2)).toBeNull()
    expect(buildDailyCostLines(amount!, 'PURCHASE_COST', 'STORE_BANK')).toEqual([
      { account_code: 'PURCHASE_COST', side: 'debit', amount: '12550' },
      { account_code: 'STORE_BANK', side: 'credit', amount: '12550' },
    ])
  })
})

describe('daily cost day summaries', () => {
  it('uses actual journal lines with BigInt, lists voided entries, and excludes unrelated journals', () => {
    const posted = costRow(1)
    const draft = costRow(2, { state: 'draft', revision: 1, summary: '物料采购: 清洁剂 × 2' })
    const voided = costRow(3, { state: 'voided', revision: 3, summary: '重复登记' })
    const otherExpense = costRow(4)
    const delivery = costRow(5)
    const opening = costRow(6, { origin: 'opening', state: 'posted' })
    const ordinary = costRow(7)
    const huge = '9007199254740993'
    const result = summarizeDailyCosts(
      [posted, draft, voided, otherExpense, delivery, opening, ordinary], details(
        detail(posted, { lines: lines(huge) }),
        detail(draft, {
          lines: lines('3000', 'CONSUMABLES_EXPENSE'),
          metadata: costMetadata('daily_cost', { categoryId: 'consumables', categoryLabel: '消耗品', accountCode: 'CONSUMABLES_EXPENSE', items: [{ name: '清洁剂', quantity: '2' }] }),
        }),
        detail(voided, { lines: lines('5000') }),
        detail(otherExpense, { lines: lines('9000'), metadata: costMetadata('store_expense') }),
        detail(delivery, { lines: lines('7000'), metadata: costMetadata('delivery_cost') }),
        detail(opening, { lines: lines('4000'), metadata: null }),
        detail(ordinary, { lines: lines('8000'), metadata: null }),
      ), accounts, DATE,
    )

    expect(result.complete).toBe(true)
    expect(result.postedNet).toBe(huge)
    expect(result.draftNet).toBe('3000')
    expect(result.totalNet).toBe('9007199254743993')
    expect(result.entries.map(entry => entry.summary)).toEqual(['物料采购: 牛肉 × 20', '物料采购: 清洁剂 × 2', '重复登记'])
    expect(result.entries[0].items).toEqual([{ name: '牛肉', quantity: '20' }])
    expect(result.entries[2]).toMatchObject({ state: 'voided', amountMinor: '5000', incomplete: false })
  })

  it('keeps historical amounts when the mapped accounts are now inactive', () => {
    const row = costRow(1)
    const result = summarizeDailyCosts([row], details(detail(row, {
      lines: lines('1200', 'OLD_PURCHASE', 'CASH_DISABLED'),
      metadata: costMetadata('daily_cost', { accountCode: 'OLD_PURCHASE' }),
    })), accounts, DATE)
    expect(result.complete).toBe(true)
    expect(result.postedNet).toBe('1200')
  })

  it('counts store-paid liabilities such as staff reimbursement and salary payable', () => {
    const purchase = costRow(1)
    const salary = costRow(2, { state: 'draft', revision: 1, summary: '工资' })
    const result = summarizeDailyCosts([purchase, salary], details(
      detail(purchase, { lines: lines('10000', 'PURCHASE_COST', 'STAFF_ADVANCE_PAYABLE') }),
      detail(salary, {
        state: 'draft', revision: 1,
        lines: lines('5000', 'SALARY_EXPENSE', 'SALARY_PAYABLE'),
        metadata: costMetadata('daily_cost', {
          categoryId: 'salary', categoryLabel: '工资', accountCode: 'SALARY_EXPENSE', items: [],
        }),
      }),
    ), accounts, DATE)

    expect(result.complete).toBe(true)
    expect(result.postedNet).toBe('10000')
    expect(result.draftNet).toBe('5000')
    expect(result.totalNet).toBe('15000')
  })

  it.each([
    ['unbalanced lines', lines('10000', 'PURCHASE_COST', 'STORE_BANK').map((line, index) => index === 1 ? { ...line, amount: '9000' } : line)],
    ['wrong expense side', lines().map((line, index) => index === 0 ? { ...line, side: 'credit' as const } : line)],
    ['wrong payment side', lines().map((line, index) => index === 1 ? { ...line, side: 'debit' as const } : line)],
    ['wrong classification', lines('10000', 'PAYABLE', 'STORE_BANK')],
    ['missing account', lines('10000', 'UNKNOWN', 'STORE_BANK')],
    ['duplicate line positions', lines().map((line, index) => index === 1 ? { ...line, position: 1 } : line)],
    ['zero amount', lines('0')],
  ])('marks a daily cost incomplete for %s', (_name, invalidLines) => {
    const row = costRow(1)
    const result = summarizeDailyCosts([row], details(detail(row, { lines: invalidLines })), accounts, DATE)
    expect(result.complete).toBe(false)
    expect(result.postedNet).toBeNull()
    expect(result.draftNet).toBeNull()
    expect(result.totalNet).toBeNull()
    expect(result.entries[0]).toMatchObject({ incomplete: true, amountMinor: null })
  })

  it('marks duplicate registers, date leaks, detail mismatches, and missing details incomplete', () => {
    const row = costRow(1)
    const makeDetails = () => details(detail(row))
    expect(summarizeDailyCosts([row, row], makeDetails(), accounts, DATE).complete).toBe(false)
    expect(summarizeDailyCosts([row], makeDetails(), accounts, '2026-12-16').complete).toBe(false)
    expect(summarizeDailyCosts([row], new Map(), accounts, DATE).complete).toBe(false)
    expect(summarizeDailyCosts([row], details(detail(row, { id: uuid(99) })), accounts, DATE).complete).toBe(false)
    expect(summarizeDailyCosts([row], details(detail(row, { revision: 3 })), accounts, DATE).complete).toBe(false)
    expect(summarizeDailyCosts([row], details(detail(row, { state: 'draft' })), accounts, DATE).complete).toBe(false)
  })

  it('does not count a draft twice after it is posted', () => {
    const draft = costRow(1, { state: 'draft', revision: 1 })
    const asDraft = summarizeDailyCosts([draft], details(detail(draft)), accounts, DATE)
    expect(asDraft).toMatchObject({ complete: true, postedNet: '0', draftNet: '10000', totalNet: '10000' })

    const posted = costRow(1, { state: 'posted', revision: 2, number: '2026-1' })
    const asPosted = summarizeDailyCosts([posted], details(detail(posted)), accounts, DATE)
    expect(asPosted).toMatchObject({ complete: true, postedNet: '10000', draftNet: '0', totalNet: '10000' })
    expect(asPosted.entries).toHaveLength(1)
  })

  it('nets a same-day reversal and carries the original purchase items', () => {
    const original = costRow(1, { revision: 2, number: '2026-1' })
    const reversal = costRow(2, {
      state: 'posted', revision: 2, origin: 'reversal', reversal_of: original.id,
      accounting_date: '2026-12-16', summary: '冲销：物料采购',
    })
    const reversalLines = [
      { position: 1, account_code: 'PURCHASE_COST', side: 'credit' as const, amount: '10000' },
      { position: 2, account_code: 'STORE_BANK', side: 'debit' as const, amount: '10000' },
    ]
    const originalDetail = detail(original, { reversed_by: reversal.id })
    const reversalDetail = detail(reversal, { lines: reversalLines, metadata: null })

    const sameDay = summarizeDailyCosts(
      [original, { ...reversal, accounting_date: DATE }],
      details(originalDetail, { ...reversalDetail, accounting_date: DATE }),
      accounts, DATE,
    )
    expect(sameDay.complete).toBe(true)
    expect(sameDay.postedNet).toBe('0')
    expect(sameDay.entries.find(entry => entry.origin === 'reversal')).toMatchObject({
      amountMinor: '-10000', categoryId: 'purchase', items: [{ name: '牛肉', quantity: '20' }], reversalOf: original.id,
    })

    const crossDay = summarizeDailyCosts([reversal], details(originalDetail, reversalDetail), accounts, '2026-12-16')
    expect(crossDay.complete).toBe(true)
    expect(crossDay.postedNet).toBe('-10000')
    expect(crossDay.entries).toHaveLength(1)
    expect(crossDay.entries[0]).toMatchObject({ origin: 'reversal', amountMinor: '-10000', createdByUuid: null })
  })

  it('excludes reversals of other expense templates and marks unverifiable reversals incomplete', () => {
    const original = costRow(1)
    const reversal = costRow(2, { origin: 'reversal', reversal_of: original.id, summary: '冲销其他支出' })
    const reversalLines = [
      { position: 1, account_code: 'PURCHASE_COST', side: 'credit' as const, amount: '10000' },
      { position: 2, account_code: 'STORE_BANK', side: 'debit' as const, amount: '10000' },
    ]
    const originalDetail = detail(original, { metadata: costMetadata('store_expense'), reversed_by: reversal.id })
    const reversalDetail = detail(reversal, { lines: reversalLines, metadata: null })
    expect(summarizeDailyCosts([reversal], details(originalDetail, reversalDetail), accounts, DATE)).toMatchObject({
      complete: true, postedNet: '0', entries: [],
    })

    expect(summarizeDailyCosts([reversal], details(reversalDetail), accounts, DATE).complete).toBe(false)
    const badSource = { ...originalDetail, reversed_by: uuid(99) }
    expect(summarizeDailyCosts([reversal], details(badSource, reversalDetail), accounts, DATE).complete).toBe(false)
    const draftReversal = { ...reversal, state: 'draft' as const }
    expect(summarizeDailyCosts([draftReversal], details(originalDetail, { ...reversalDetail, ...draftReversal }), accounts, DATE).complete).toBe(false)
  })
})

function registerPage(rows: StoreLedgerJournalRegister[], page: number, hasNext: boolean) {
  return { code: 0, data: rows, paginator: { page, has_next: hasNext } }
}

function fakeApi(overrides: {
  request: (path: string, call: number) => unknown
  data: (path: string, call: number) => unknown
}) {
  let requestCalls = 0
  let dataCalls = 0
  const request = vi.fn(async (path: string) => overrides.request(path, ++requestCalls))
  const data = vi.fn(async (path: string) => overrides.data(path, ++dataCalls))
  return { api: { base: `/api/v1/store/${STORE}`, client: { request, data } } as unknown as StoreApi, request, data }
}

describe('loading a complete daily cost day', () => {
  it('reads every page directly from the backend, reuses details, and sums the selected date', async () => {
    const first = costRow(1)
    const second = costRow(2, { summary: '物料采购: 土豆 × 20', number: '2026-2' })
    const { api, request, data } = fakeApi({
      request: (path, call) => {
        expect(path).toContain(`?from=${DATE}&to=${DATE}&page=${call}&limit=100`)
        return call === 1 ? registerPage([first], 1, true) : registerPage([second], 2, false)
      },
      data: (path) => path.endsWith(first.id) ? detail(first) : detail(second, { lines: lines('2500', 'UTILITY_EXPENSE') }),
    })

    const result = await loadDailyCostDay(api, DATE, accounts)
    expect(result).toMatchObject({ date: DATE, complete: true, postedNet: '12500', draftNet: '0', totalNet: '12500' })
    expect(result.entries).toHaveLength(2)
    expect(request).toHaveBeenCalledTimes(2)
    expect(data).toHaveBeenCalledTimes(2)
  })

  it('retries an inconsistent snapshot once and accepts the stable second read', async () => {
    const draftRow = costRow(1, { state: 'draft', revision: 1 })
    const postedRow = costRow(1, { state: 'posted', revision: 2, number: '2026-1' })
    const { api, request } = fakeApi({
      request: (_path, call) => call <= 1 ? registerPage([draftRow], 1, false) : registerPage([postedRow], 1, false),
      data: (_path, call) => call === 1 ? detail(postedRow) : detail(postedRow),
    })

    const result = await loadDailyCostDay(api, DATE, accounts)
    expect(result).toMatchObject({ complete: true, postedNet: '10000', draftNet: '0', totalNet: '10000' })
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('marks the day incomplete when repeated reads remain inconsistent or a detail fails', async () => {
    const row = costRow(1)
    const duplicate = fakeApi({
      request: () => registerPage([row, row], 1, false),
      data: () => detail(row),
    })
    const repeated = await loadDailyCostDay(duplicate.api, DATE, accounts)
    expect(repeated.complete).toBe(false)
    expect(repeated.totalNet).toBeNull()
    expect(duplicate.request).toHaveBeenCalledTimes(2)

    const failure = fakeApi({
      request: () => registerPage([row], 1, false),
      data: () => { throw new Error('detail unavailable') },
    })
    const failed = await loadDailyCostDay(failure.api, DATE, accounts)
    expect(failed.complete).toBe(false)
    expect(failed.postedNet).toBeNull()
    expect(failed.entries[0]).toMatchObject({ incomplete: true, amountMinor: null })
  })

  it('returns a definite zero only after a complete query with no matching daily costs', async () => {
    const other = costRow(1)
    const { api } = fakeApi({
      request: () => registerPage([other], 1, false),
      data: () => detail(other, { metadata: costMetadata('store_expense') }),
    })
    await expect(loadDailyCostDay(api, DATE, accounts)).resolves.toMatchObject({
      complete: true, postedNet: '0', draftNet: '0', totalNet: '0', entries: [],
    })
  })
})

describe('loading a monthly daily-cost range', () => {
  it('summarizes each day from one register read and totals the month to date', async () => {
    const first = costRow(1, { accounting_date: '2026-12-01' })
    const second = costRow(2, { accounting_date: '2026-12-02', summary: '日常采购: 土豆 × 2' })
    const { api, request, data } = fakeApi({
      request: (path) => {
        expect(path).toContain('?from=2026-12-01&to=2026-12-22&page=1&limit=100')
        return registerPage([first, second], 1, false)
      },
      data: (path) => path.endsWith(first.id) ? detail(first) : detail(second, { lines: lines('2500', 'UTILITY_EXPENSE') }),
    })

    const result = await loadDailyCostRange(api, '2026-12-01', '2026-12-22', accounts)
    expect(result).toMatchObject({ from: '2026-12-01', to: '2026-12-22', complete: true, totalNet: '12500' })
    expect(result.days).toHaveLength(22)
    expect(result.days[0]).toMatchObject({ date: '2026-12-01', totalNet: '10000' })
    expect(result.days[1]).toMatchObject({ date: '2026-12-02', totalNet: '2500' })
    expect(result.days[21]?.totalNet).toBe('0')
    expect(request).toHaveBeenCalledTimes(1)
    expect(data).toHaveBeenCalledTimes(2)
  })

  it('rejects an invalid range without requesting the backend', async () => {
    const request = vi.fn()
    const data = vi.fn()
    const api = { base: `/api/v1/store/${STORE}`, client: { request, data } } as unknown as StoreApi
    await expect(loadDailyCostRange(api, '2026-12-22', '2026-12-01', accounts)).resolves.toMatchObject({
      complete: false, totalNet: null, days: [],
    })
    expect(request).not.toHaveBeenCalled()
    expect(data).not.toHaveBeenCalled()
  })
})
