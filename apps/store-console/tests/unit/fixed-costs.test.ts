import { describe, expect, it } from 'vitest'
import {
  activeFixedCostVersions, addCalendarDays, appendFixedCostVersion, disableFixedCostVersion,
  emptyFixedCostPlan, fixedCostDailyAllocationMinor, fixedCostRangeAllocationMinor, fixedCostStorageKey, fixedCostVersionOn,
  readFixedCostPlan, saveFixedCostPlan, summarizeFixedCostRules, type FixedCostPlan,
  type FixedCostStorage, type FixedCostVersion,
} from '../../src/staff/fixed-costs'

const USER = '00000000-0000-4000-8000-000000000001'
const STORE = '00000000-0000-4000-8000-000000000002'
const RULE = '00000000-0000-4000-8000-000000000010'
const SCOPE = { currency: 'CNY', scale: 2, timezone: 'Asia/Shanghai' }

const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`

function version(value: number, overrides: Partial<FixedCostVersion> = {}): FixedCostVersion {
  return {
    ruleId: RULE,
    versionId: uuid(value),
    name: '店面租金',
    category: 'rent',
    amountMinor: '3100',
    frequency: 'monthly',
    effectiveFrom: '2026-12-01',
    endDate: null,
    enabled: true,
    note: '',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

function planWith(versions: FixedCostVersion[]): FixedCostPlan {
  return { ...emptyFixedCostPlan(SCOPE), revision: versions.length, versions }
}

function memoryStorage(initial: string | null = null): FixedCostStorage & { value: string | null } {
  return {
    value: initial,
    getItem() { return this.value },
    setItem(_key, value) { this.value = value },
  }
}

describe('fixed cost local persistence', () => {
  it('uses a user, store and book isolated storage key', () => {
    expect(fixedCostStorageKey(USER, STORE, 7)).toBe(`ns-store-console:fixed-costs:v1:${USER}:${STORE}:7`)
  })

  it('distinguishes an empty plan from storage errors and rejects damaged or mismatched plans', () => {
    expect(readFixedCostPlan(null, 'key', SCOPE)).toEqual({ status: 'error', problem: 'unavailable' })
    expect(readFixedCostPlan({ getItem() { throw new Error('blocked') }, setItem() {} }, 'key', SCOPE)).toEqual({ status: 'error', problem: 'unavailable' })
    expect(readFixedCostPlan(memoryStorage(), 'key', SCOPE)).toEqual({ status: 'empty', plan: emptyFixedCostPlan(SCOPE) })
    expect(readFixedCostPlan(memoryStorage('{'), 'key', SCOPE)).toEqual({ status: 'error', problem: 'invalid' })
    expect(readFixedCostPlan(memoryStorage(JSON.stringify({ ...emptyFixedCostPlan(SCOPE), currency: 'USD' })), 'key', SCOPE))
      .toEqual({ status: 'error', problem: 'mismatch' })
    expect(readFixedCostPlan(memoryStorage(JSON.stringify({ ...emptyFixedCostPlan(SCOPE), scale: 3 })), 'key', SCOPE))
      .toEqual({ status: 'error', problem: 'mismatch' })
    expect(readFixedCostPlan(memoryStorage(JSON.stringify({ ...emptyFixedCostPlan(SCOPE), timezone: 'UTC' })), 'key', SCOPE))
      .toEqual({ status: 'error', problem: 'mismatch' })
  })

  it('round-trips a versioned plan and reports storage write failures', () => {
    const plan = appendFixedCostVersion(emptyFixedCostPlan(SCOPE), version(1))
    const storage = memoryStorage()
    expect(saveFixedCostPlan(storage, 'key', plan)).toBe(true)
    expect(readFixedCostPlan(storage, 'key', SCOPE)).toEqual({ status: 'ready', plan })
    expect(saveFixedCostPlan({ getItem() { return null }, setItem() { throw new Error('quota') } }, 'key', plan)).toBe(false)
  })
})

describe('fixed cost versions and allocation', () => {
  it('replaces the same rule and effective date without changing an idempotent version', () => {
    const first = appendFixedCostVersion(emptyFixedCostPlan(SCOPE), version(1, { amountMinor: '10000' }))
    const replaced = appendFixedCostVersion(first, version(2, { amountMinor: '12000' }))
    expect(replaced.revision).toBe(2)
    expect(replaced.versions).toHaveLength(1)
    expect(replaced.versions[0]?.amountMinor).toBe('12000')
    expect(appendFixedCostVersion(replaced, version(2, { amountMinor: '12000' }))).toBe(replaced)
  })

  it('spreads monthly amounts exactly over 28, 29, 30 and 31 day months', () => {
    for (const [year, month, days] of [[2026, 2, 28], [2024, 2, 29], [2026, 4, 30], [2026, 12, 31]] as const) {
      const plan = planWith([version(1, { amountMinor: '100', effectiveFrom: `${year}-${String(month).padStart(2, '0')}-01` })])
      let total = 0n
      for (let day = 1; day <= days; day += 1) {
        const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        const allocated = fixedCostDailyAllocationMinor(plan, date)
        expect(['3', '4']).toContain(allocated)
        total += BigInt(allocated)
      }
      expect(total).toBe(100n)
    }

    const oneCent = planWith([version(1, { amountMinor: '1', effectiveFrom: '2026-04-01' })])
    let total = 0n
    for (let day = 1; day <= 30; day += 1) total += BigInt(fixedCostDailyAllocationMinor(oneCent, `2026-04-${String(day).padStart(2, '0')}`))
    expect(total).toBe(1n)
  })

  it('sums monthly allocation from month start through the selected day', () => {
    const plan = planWith([version(1, { amountMinor: '3100', effectiveFrom: '2026-12-01' })])
    expect(fixedCostRangeAllocationMinor(plan, '2026-12-01', '2026-12-22')).toBe('2200')
    expect(fixedCostRangeAllocationMinor(plan, '2026-12-01', '2026-12-31')).toBe('3100')
    expect(fixedCostRangeAllocationMinor(plan, '2026-12-22', '2026-12-01')).toBe('0')
  })

  it('respects inclusive effective and end dates and adds daily rules without rounding', () => {
    const plan = planWith([
      version(1, { amountMinor: '3100', effectiveFrom: '2026-12-10', endDate: '2026-12-20' }),
      version(2, { ruleId: uuid(20), name: '每日清洁', category: 'other_expense', amountMinor: '500', frequency: 'daily' }),
    ])
    expect(fixedCostDailyAllocationMinor(plan, '2026-12-09')).toBe('500')
    expect(fixedCostDailyAllocationMinor(plan, '2026-12-10')).toBe('600')
    expect(fixedCostDailyAllocationMinor(plan, '2026-12-20')).toBe('600')
    expect(fixedCostDailyAllocationMinor(plan, '2026-12-21')).toBe('500')
  })

  it('applies revisions only from their effective date without resetting the monthly remainder sequence', () => {
    const plan = planWith([
      version(1, { amountMinor: '3000', effectiveFrom: '2026-12-01' }),
      version(2, { amountMinor: '6000', effectiveFrom: '2026-12-16' }),
    ])
    expect(fixedCostDailyAllocationMinor(plan, '2026-12-15')).toBe('97')
    expect(fixedCostDailyAllocationMinor(plan, '2026-12-16')).toBe('194')

    const renamed = planWith([
      version(1, { amountMinor: '100', effectiveFrom: '2026-12-01', name: '租金' }),
      version(2, { amountMinor: '100', effectiveFrom: '2026-12-16', name: '新租金' }),
    ])
    let total = 0n
    for (let day = 1; day <= 31; day += 1) total += BigInt(fixedCostDailyAllocationMinor(renamed, `2026-12-${String(day).padStart(2, '0')}`))
    expect(total).toBe(100n)
  })

  it('disables from the selected future date, clears an old end date, and supersedes later plans', () => {
    const current = version(1, { endDate: '2026-12-31' })
    const future = version(2, { effectiveFrom: '2026-12-25', amountMinor: '9000' })
    const plan = planWith([current, future])
    const disabled = disableFixedCostVersion(plan, RULE, uuid(3), '2026-12-16', '2026-12-15T08:00:00.000Z')
    expect(disabled).not.toBeNull()
    const latest = fixedCostVersionOn(disabled!, RULE, '2026-12-16')
    expect(latest).toMatchObject({ versionId: uuid(3), effectiveFrom: '2026-12-16', enabled: false, endDate: null })
    expect(activeFixedCostVersions(disabled!, '2026-12-15')).toHaveLength(1)
    expect(activeFixedCostVersions(disabled!, '2026-12-16')).toEqual([])
    expect(activeFixedCostVersions(disabled!, '2026-12-25')).toEqual([])
  })

  it('groups current and future versions and handles calendar boundaries', () => {
    const plan = planWith([
      version(1),
      version(2, { effectiveFrom: '2026-12-25', amountMinor: '4000' }),
      version(3, { ruleId: uuid(20), name: '薪资', category: 'salary', effectiveFrom: '2026-12-20' }),
    ])
    const summaries = summarizeFixedCostRules(plan, '2026-12-15')
    expect(summaries).toHaveLength(2)
    expect(summaries.find(row => row.ruleId === RULE)?.future).toHaveLength(1)
    expect(summaries.find(row => row.ruleId === uuid(20))?.current).toBeNull()
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addCalendarDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addCalendarDays('2025-02-28', 1)).toBe('2025-03-01')
  })
})
