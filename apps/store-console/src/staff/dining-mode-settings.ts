import {
  ALL_WEEKDAYS,
  type CheckoutRule,
  type CheckoutRuleType,
  type ChoiceDiningRule,
  type DiningMode,
  type DiningModesConfig,
  type DiningRule,
  type DiningRuleType,
  type FixedDiningRule,
  type PerGuestDiningRule,
} from './dining-mode'

export const DINING_MODES_VERSION = 1 as const
export const DINING_WEEKDAYS = [...ALL_WEEKDAYS] as number[]

const TIME_PATTERN = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/

export type DiningSettingsIssueCode =
  | 'diningModeNameRequired'
  | 'diningModeNameDuplicate'
  | 'diningModePriorityInvalid'
  | 'diningModeDaysRequired'
  | 'diningModeWindowsRequired'
  | 'diningModeWindowInvalid'
  | 'diningModeCatalogRequired'
  | 'diningRuleSpecificationRequired'
  | 'diningRuleQuantityInvalid'
  | 'diningRuleCategoryRequired'
  | 'diningRuleSpecificationsRequired'
  | 'diningRuleSelectionRangeInvalid'
  | 'diningRuleRequiredMinimum'
  | 'diningCheckoutNameRequired'
  | 'diningCheckoutTitleRequired'
  | 'diningCheckoutCategoryRequired'
  | 'diningCheckoutTypeDuplicate'

export interface DiningSettingsIssue {
  code: DiningSettingsIssueCode
  modeUuid?: string
  modeIndex?: number
  ruleUuid?: string
  ruleIndex?: number
  checkoutRuleIndex?: number
  windowIndex?: number
}

const clone = <T>(value: T): T => value === undefined ? value : JSON.parse(JSON.stringify(value)) as T
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const text = (value: unknown): string => typeof value === 'string' ? value : ''
const integer = (value: unknown, fallback: number): number => Number.isInteger(Number(value)) ? Number(value) : fallback
const uniqueText = (value: unknown): string[] => [...new Set((Array.isArray(value) ? value : [])
  .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
  .map((item) => item.trim()))]
const jsonValue = (value: unknown): unknown => {
  if (typeof value !== 'string' || !value.trim()) return value
  try { return JSON.parse(value) } catch { return {} }
}
const identifier = (value: unknown): string => text(value).trim() || newIdentifier()

export function newIdentifier(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16)
    const result = character === 'x' ? random : (random & 0x3) | 0x8
    return result.toString(16)
  })
}

export function createTimeWindowDraft(overrides: Partial<{ start: string; end: string }> = {}): { start: string; end: string } {
  return { start: '08:00', end: '10:00', ...overrides }
}

export function createDiningRuleDraft(type: DiningRuleType = 'fixed_item', overrides: Record<string, unknown> = {}): DiningRule {
  const nextType: DiningRuleType = ['fixed_item', 'per_guest_item', 'choice_group'].includes(type) ? type : 'fixed_item'
  const base = {
    uuid: newIdentifier(),
    name: '',
    type: nextType,
    required: nextType !== 'fixed_item',
    allowRemove: nextType === 'fixed_item',
    ...clone(overrides),
  }
  if (nextType === 'choice_group') {
    return {
      ...base,
      type: 'choice_group',
      targetType: 'category',
      categoryUuid: '',
      specificationUuids: [],
      minSelections: 1,
      maxSelections: 1,
      quantityPerSelection: 1,
    }
  }
  return {
    ...base,
    type: nextType,
    specificationUuid: '',
    ...(nextType === 'per_guest_item' ? { quantityPerGuest: 1 } : { quantity: 1 }),
  } as FixedDiningRule | PerGuestDiningRule
}

export function changeDiningRuleTypeDraft(rule: DiningRule, type: DiningRuleType): DiningRule {
  return createDiningRuleDraft(type, {
    uuid: rule.uuid,
    name: rule.name,
  })
}

export function createCheckoutRuleDraft(type: CheckoutRuleType = 'confirm_participants', overrides: Record<string, unknown> = {}): CheckoutRule {
  const nextType: CheckoutRuleType = ['confirm_participants', 'confirm_required_items', 'suggest_category'].includes(type)
    ? type
    : 'confirm_participants'
  return {
    uuid: newIdentifier(),
    name: '',
    title: '',
    type: nextType,
    required: nextType !== 'suggest_category',
    categoryUuid: '',
    ...clone(overrides),
  }
}

export function changeCheckoutRuleTypeDraft(rule: CheckoutRule, type: CheckoutRuleType): CheckoutRule {
  return createCheckoutRuleDraft(type, {
    uuid: rule.uuid,
    name: rule.name,
    title: rule.title,
  })
}

export function createDiningModeDraft(overrides: Record<string, unknown> = {}): DiningMode {
  return {
    uuid: newIdentifier(),
    name: '',
    enabled: true,
    priority: 10,
    immediateSettlement: false,
    switchButtonLabel: '',
    availability: {
      allDay: true,
      daysOfWeek: [...DINING_WEEKDAYS],
      timeWindows: [],
    },
    catalog: {
      categoryUuids: [],
      productUuids: [],
    },
    rules: [],
    checkoutRules: [],
    ...clone(overrides),
  } as DiningMode
}

export function cloneDiningMode(mode: DiningMode): DiningMode {
  return clone(mode)
}

function normalizeRule(value: unknown): DiningRule {
  const source = record(value)
  const type: DiningRuleType = source.type === 'per_guest_item' || source.type === 'choice_group'
    ? source.type
    : 'fixed_item'
  const base = {
    ...source,
    uuid: identifier(source.uuid),
    name: text(source.name),
    title: text(source.title),
    type,
    required: Boolean(source.required),
    allowRemove: source.allowRemove === undefined ? type === 'fixed_item' : Boolean(source.allowRemove),
  }
  if (type === 'choice_group') {
    return {
      ...base,
      type,
      targetType: source.targetType === 'specifications' ? 'specifications' : 'category',
      categoryUuid: text(source.categoryUuid),
      specificationUuids: uniqueText(source.specificationUuids),
      minSelections: integer(source.minSelections, 1),
      maxSelections: integer(source.maxSelections, 1),
      quantityPerSelection: integer(source.quantityPerSelection, 1),
    } as ChoiceDiningRule
  }
  return {
    ...base,
    type,
    specificationUuid: text(source.specificationUuid),
    ...(type === 'per_guest_item'
      ? { quantityPerGuest: integer(source.quantityPerGuest, 1) }
      : { quantity: integer(source.quantity, 1) }),
  } as FixedDiningRule | PerGuestDiningRule
}

function normalizeCheckoutRule(value: unknown): CheckoutRule {
  const source = record(value)
  const type: CheckoutRuleType = source.type === 'confirm_required_items' || source.type === 'suggest_category'
    ? source.type
    : 'confirm_participants'
  return {
    ...source,
    uuid: identifier(source.uuid),
    name: text(source.name),
    title: text(source.title),
    type,
    required: type === 'suggest_category' ? false : source.required !== false,
    categoryUuid: type === 'suggest_category' ? text(source.categoryUuid) : '',
  }
}

function normalizeMode(value: unknown): DiningMode {
  const source = record(value)
  const availability = record(source.availability)
  const catalog = record(source.catalog)
  const rawDays = Array.isArray(availability.daysOfWeek) ? availability.daysOfWeek : DINING_WEEKDAYS
  const days = [...new Set(rawDays.map(Number).filter((day) => ALL_WEEKDAYS.includes(day as typeof ALL_WEEKDAYS[number])))]
  const windows = (Array.isArray(availability.timeWindows) ? availability.timeWindows : []).map((entry) => {
    const window = record(entry)
    return {
      ...window,
      start: text(window.start),
      end: text(window.end),
    }
  })
  return {
    ...source,
    uuid: identifier(source.uuid),
    name: text(source.name),
    enabled: source.enabled !== false,
    priority: integer(source.priority, 10),
    immediateSettlement: source.immediateSettlement === true,
    switchButtonLabel: text(source.switchButtonLabel),
    availability: {
      ...availability,
      allDay: availability.allDay !== false,
      daysOfWeek: days,
      timeWindows: windows,
    },
    catalog: {
      ...catalog,
      categoryUuids: uniqueText(catalog.categoryUuids),
      productUuids: uniqueText(catalog.productUuids),
    },
    rules: (Array.isArray(source.rules) ? source.rules : []).map(normalizeRule),
    checkoutRules: (Array.isArray(source.checkoutRules) ? source.checkoutRules : []).map(normalizeCheckoutRule),
  } as DiningMode
}

export function normalizeDiningModesSettings(value: unknown): DiningModesConfig {
  const parsed = jsonValue(value)
  const source = Array.isArray(parsed) ? { modes: parsed } : record(parsed)
  return {
    ...source,
    version: DINING_MODES_VERSION,
    modes: (Array.isArray(source.modes) ? source.modes : []).map(normalizeMode),
  } as DiningModesConfig
}

export function validateDiningModesSettings(value: unknown): DiningSettingsIssue[] {
  const config = normalizeDiningModesSettings(value)
  const issues: DiningSettingsIssue[] = []
  const names = new Set<string>()

  for (const [modeIndex, mode] of config.modes.entries()) {
    if (!mode.enabled) continue
    const ref = { modeUuid: mode.uuid, modeIndex }
    const name = mode.name.trim()
    if (!name) issues.push({ code: 'diningModeNameRequired', ...ref })
    else {
      const key = name.normalize('NFKC').toLocaleLowerCase()
      if (names.has(key)) issues.push({ code: 'diningModeNameDuplicate', ...ref })
      names.add(key)
    }

    if (!Number.isInteger(mode.priority) || mode.priority < 0 || mode.priority > 9999) {
      issues.push({ code: 'diningModePriorityInvalid', ...ref })
    }
    if (!mode.availability.daysOfWeek.length) {
      issues.push({ code: 'diningModeDaysRequired', ...ref })
    }
    if (!mode.availability.allDay) {
      if (!mode.availability.timeWindows.length) {
        issues.push({ code: 'diningModeWindowsRequired', ...ref })
      }
      for (const [windowIndex, window] of mode.availability.timeWindows.entries()) {
        if (!TIME_PATTERN.test(window.start) || !TIME_PATTERN.test(window.end) || window.start === window.end) {
          issues.push({ code: 'diningModeWindowInvalid', ...ref, windowIndex })
        }
      }
    }
    if (!mode.catalog.categoryUuids.length && !mode.catalog.productUuids.length) {
      issues.push({ code: 'diningModeCatalogRequired', ...ref })
    }

    for (const [ruleIndex, rule] of mode.rules.entries()) {
      const ruleRef = { ...ref, ruleUuid: rule.uuid, ruleIndex }
      if (rule.type === 'choice_group') {
        if (rule.targetType === 'category' && !rule.categoryUuid) {
          issues.push({ code: 'diningRuleCategoryRequired', ...ruleRef })
        }
        if (rule.targetType === 'specifications' && !rule.specificationUuids.length) {
          issues.push({ code: 'diningRuleSpecificationsRequired', ...ruleRef })
        }
        if (!Number.isInteger(rule.minSelections) || rule.minSelections < 0
          || !Number.isInteger(rule.maxSelections) || rule.maxSelections < 1
          || rule.maxSelections < rule.minSelections) {
          issues.push({ code: 'diningRuleSelectionRangeInvalid', ...ruleRef })
        }
        if (rule.required && rule.minSelections < 1) {
          issues.push({ code: 'diningRuleRequiredMinimum', ...ruleRef })
        }
        if (!Number.isInteger(rule.quantityPerSelection) || rule.quantityPerSelection < 1 || rule.quantityPerSelection > 99) {
          issues.push({ code: 'diningRuleQuantityInvalid', ...ruleRef })
        }
      } else {
        if (!rule.specificationUuid.trim()) {
          issues.push({ code: 'diningRuleSpecificationRequired', ...ruleRef })
        }
        const quantity = rule.type === 'per_guest_item' ? rule.quantityPerGuest : rule.quantity
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
          issues.push({ code: 'diningRuleQuantityInvalid', ...ruleRef })
        }
      }
    }

    const checkoutTypes = new Set<CheckoutRuleType>()
    for (const [checkoutRuleIndex, rule] of mode.checkoutRules.entries()) {
      const ruleRef = { ...ref, checkoutRuleIndex }
      if (!rule.name.trim()) issues.push({ code: 'diningCheckoutNameRequired', ...ruleRef })
      if (!rule.title.trim()) issues.push({ code: 'diningCheckoutTitleRequired', ...ruleRef })
      if (rule.type === 'suggest_category' && !rule.categoryUuid.trim()) {
        issues.push({ code: 'diningCheckoutCategoryRequired', ...ruleRef })
      }
      if (rule.type !== 'suggest_category' && checkoutTypes.has(rule.type)) {
        issues.push({ code: 'diningCheckoutTypeDuplicate', ...ruleRef })
      }
      checkoutTypes.add(rule.type)
    }
  }

  return issues
}

export function sortedDiningModesSettings(value: unknown): { mode: DiningMode; index: number }[] {
  return normalizeDiningModesSettings(value).modes
    .map((mode, index) => ({ mode, index }))
    .sort((left, right) => right.mode.priority - left.mode.priority || left.index - right.index)
}
