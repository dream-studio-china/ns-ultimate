import { isDailyCostCalendarDate } from './daily-costs'

export const FIXED_COST_CATEGORIES = ['salary', 'rent', 'utility', 'maintenance', 'other_expense'] as const
export type FixedCostCategory = typeof FIXED_COST_CATEGORIES[number]
export type FixedCostFrequency = 'monthly' | 'daily'

export type FixedCostVersion = {
  ruleId: string
  versionId: string
  name: string
  category: FixedCostCategory
  amountMinor: string
  frequency: FixedCostFrequency
  effectiveFrom: string
  endDate: string | null
  enabled: boolean
  note: string
  updatedAt: string
}

export type FixedCostPlan = {
  version: 1
  revision: number
  currency: string
  scale: number
  timezone: string
  versions: FixedCostVersion[]
}

export type FixedCostScope = Pick<FixedCostPlan, 'currency' | 'scale' | 'timezone'>
export type FixedCostStorage = Pick<Storage, 'getItem' | 'setItem'>
export type FixedCostReadResult =
  | { status: 'ready'; plan: FixedCostPlan }
  | { status: 'empty'; plan: FixedCostPlan }
  | { status: 'error'; problem: 'invalid' | 'mismatch' | 'unavailable' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const asRecord = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown>
  : null
const asText = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

export function fixedCostStorageKey(userUuid: string, storeUuid: string, bookId: number): string {
  return `ns-store-console:fixed-costs:v1:${userUuid}:${storeUuid}:${bookId}`
}

export function emptyFixedCostPlan(scope: FixedCostScope): FixedCostPlan {
  return { version: 1, revision: 0, currency: scope.currency, scale: scope.scale, timezone: scope.timezone, versions: [] }
}

function parseVersion(value: unknown): FixedCostVersion | null {
  const row = asRecord(value)
  if (!row) return null
  const ruleId = asText(row.ruleId)
  const versionId = asText(row.versionId)
  const name = asText(row.name)
  const category = asText(row.category)
  const amountMinor = asText(row.amountMinor)
  const frequency = asText(row.frequency)
  const effectiveFrom = asText(row.effectiveFrom)
  const endDate = row.endDate === null ? null : asText(row.endDate)
  const enabled = typeof row.enabled === 'boolean' ? row.enabled : null
  const note = typeof row.note === 'string' ? row.note.trim() : null
  const updatedAt = asText(row.updatedAt)
  if (!ruleId || !UUID.test(ruleId) || !versionId || !UUID.test(versionId) || !name || name.length > 160
    || !category || !FIXED_COST_CATEGORIES.includes(category as FixedCostCategory)
    || !amountMinor || !/^[1-9]\d{0,18}$/.test(amountMinor) || BigInt(amountMinor) > 9223372036854775807n
    || (frequency !== 'monthly' && frequency !== 'daily') || !effectiveFrom || !isDailyCostCalendarDate(effectiveFrom)
    || (endDate !== null && (!isDailyCostCalendarDate(endDate) || endDate < effectiveFrom))
    || enabled === null || note === null || note.length > 1000 || !updatedAt) return null
  return {
    ruleId, versionId, name, category: category as FixedCostCategory, amountMinor,
    frequency, effectiveFrom, endDate, enabled, note, updatedAt,
  }
}

export function readFixedCostPlan(storage: FixedCostStorage | null, key: string, scope: FixedCostScope): FixedCostReadResult {
  const empty = emptyFixedCostPlan(scope)
  if (!storage) return { status: 'error', problem: 'unavailable' }
  let raw: string | null
  try { raw = storage.getItem(key) }
  catch { return { status: 'error', problem: 'unavailable' } }
  if (!raw) return { status: 'empty', plan: empty }
  let decoded: unknown
  try { decoded = JSON.parse(raw) } catch { return { status: 'error', problem: 'invalid' } }
  const stored = asRecord(decoded)
  if (!stored || stored.version !== 1 || !Number.isInteger(stored.revision) || (stored.revision as number) < 0 || !Array.isArray(stored.versions)
    || typeof stored.currency !== 'string' || typeof stored.scale !== 'number' || typeof stored.timezone !== 'string') {
    return { status: 'error', problem: 'invalid' }
  }
  if (!stored.currency.trim() || !Number.isInteger(stored.scale) || stored.scale < 0 || stored.scale > 6 || !stored.timezone.trim()) {
    return { status: 'error', problem: 'invalid' }
  }
  if (stored.currency !== scope.currency || stored.scale !== scope.scale || stored.timezone !== scope.timezone) {
    return { status: 'error', problem: 'mismatch' }
  }
  if (stored.versions.length > 10_000) return { status: 'error', problem: 'invalid' }
  const versions: FixedCostVersion[] = []
  for (const value of stored.versions) {
    const parsed = parseVersion(value)
    if (!parsed) return { status: 'error', problem: 'invalid' }
    versions.push(parsed)
  }
  return {
    status: 'ready',
    plan: {
      version: 1, revision: stored.revision as number, currency: stored.currency,
      scale: stored.scale, timezone: stored.timezone, versions,
    },
  }
}

export function saveFixedCostPlan(storage: FixedCostStorage | null, key: string, plan: FixedCostPlan): boolean {
  if (!storage) return false
  try {
    storage.setItem(key, JSON.stringify(plan))
    return true
  } catch {
    return false
  }
}

export function appendFixedCostVersion(plan: FixedCostPlan, version: FixedCostVersion): FixedCostPlan {
  if (plan.versions.some(existing => existing.versionId === version.versionId)) return plan
  const versions = plan.versions.filter(existing => existing.ruleId !== version.ruleId || existing.effectiveFrom !== version.effectiveFrom)
  return { ...plan, revision: plan.revision + 1, versions: [...versions, version] }
}

export function disableFixedCostVersion(
  plan: FixedCostPlan,
  ruleId: string,
  versionId: string,
  effectiveFrom: string,
  updatedAt: string,
): FixedCostPlan | null {
  const current = latestVersion(plan.versions, ruleId, effectiveFrom)
  if (!current || !UUID.test(versionId) || !isDailyCostCalendarDate(effectiveFrom)) return null
  const disabled: FixedCostVersion = {
    ...current,
    versionId,
    effectiveFrom,
    endDate: null,
    enabled: false,
    updatedAt,
  }
  const withoutSupersededFuturePlans: FixedCostPlan = {
    ...plan,
    versions: plan.versions.filter(version => version.ruleId !== ruleId || version.effectiveFrom <= effectiveFrom),
  }
  return appendFixedCostVersion(withoutSupersededFuturePlans, disabled)
}

function latestVersion(versions: readonly FixedCostVersion[], ruleId: string, date: string): FixedCostVersion | null {
  let latest: FixedCostVersion | null = null
  let latestIndex = -1
  for (const [index, version] of versions.entries()) {
    if (version.ruleId !== ruleId || version.effectiveFrom > date) continue
    if (!latest || version.effectiveFrom > latest.effectiveFrom
      || (version.effectiveFrom === latest.effectiveFrom && index > latestIndex)) {
      latest = version
      latestIndex = index
    }
  }
  return latest
}

export function fixedCostVersionOn(plan: FixedCostPlan, ruleId: string, date: string): FixedCostVersion | null {
  if (!isDailyCostCalendarDate(date)) return null
  return latestVersion(plan.versions, ruleId, date)
}

export type FixedCostRuleSummary = {
  ruleId: string
  current: FixedCostVersion | null
  future: FixedCostVersion[]
}

export function summarizeFixedCostRules(plan: FixedCostPlan, date: string): FixedCostRuleSummary[] {
  if (!isDailyCostCalendarDate(date)) return []
  const ruleIds = [...new Set(plan.versions.map(version => version.ruleId))]
  return ruleIds.map((ruleId) => {
    const versions = plan.versions
      .filter(version => version.ruleId === ruleId)
      .sort((left, right) => left.effectiveFrom.localeCompare(right.effectiveFrom))
    return {
      ruleId,
      current: latestVersion(versions, ruleId, date),
      future: versions.filter(version => version.effectiveFrom > date),
    }
  }).sort((left, right) => {
    const leftVersion = left.current ?? left.future[0]
    const rightVersion = right.current ?? right.future[0]
    return (leftVersion?.name ?? '').localeCompare(rightVersion?.name ?? '', 'zh-CN')
  })
}

export function activeFixedCostVersions(plan: FixedCostPlan, date: string): FixedCostVersion[] {
  if (!isDailyCostCalendarDate(date)) return []
  const ruleIds = [...new Set(plan.versions.map(version => version.ruleId))]
  return ruleIds.flatMap((ruleId) => {
    const version = latestVersion(plan.versions, ruleId, date)
    return version?.enabled && (!version.endDate || date <= version.endDate) ? [version] : []
  })
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function cumulativeMonthAmount(amount: bigint, day: number, days: number): bigint {
  return (2n * amount * BigInt(day) + BigInt(days)) / (2n * BigInt(days))
}

export function fixedCostDailyAllocationMinor(plan: FixedCostPlan, date: string): string {
  const active = activeFixedCostVersions(plan, date)
  const [year, month, day] = date.split('-').map(Number)
  const days = daysInMonth(year, month)
  let total = 0n
  for (const version of active) {
    if (version.frequency === 'daily') {
      total += BigInt(version.amountMinor)
      continue
    }
    const amount = BigInt(version.amountMinor)
    const allocated = cumulativeMonthAmount(amount, day, days) - cumulativeMonthAmount(amount, day - 1, days)
    total += allocated
  }
  return total.toString()
}

export function addCalendarDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const value = new Date(Date.UTC(year, month - 1, day + days))
  return value.toISOString().slice(0, 10)
}

/** Sum each calendar day's fixed-cost allocation across an inclusive date range. */
export function fixedCostRangeAllocationMinor(plan: FixedCostPlan, from: string, to: string): string {
  if (!isDailyCostCalendarDate(from) || !isDailyCostCalendarDate(to) || from > to) return '0'
  let total = 0n
  for (let date = from; date <= to; date = addCalendarDays(date, 1)) {
    total += BigInt(fixedCostDailyAllocationMinor(plan, date))
  }
  return total.toString()
}
