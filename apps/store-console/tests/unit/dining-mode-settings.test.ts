import { describe, expect, it } from 'vitest'
import type { ChoiceDiningRule, DiningModesConfig, FixedDiningRule } from '../../src/staff/dining-mode'
import {
  changeCheckoutRuleTypeDraft,
  changeDiningRuleTypeDraft,
  createCheckoutRuleDraft,
  createDiningModeDraft,
  createDiningRuleDraft,
  normalizeDiningModesSettings,
  sortedDiningModesSettings,
  validateDiningModesSettings,
} from '../../src/staff/dining-mode-settings'

const ids = {
  mode: '00000000-0000-4000-8000-000000000101',
  category: '00000000-0000-4000-8000-000000000102',
  product: '00000000-0000-4000-8000-000000000103',
  specification: '00000000-0000-4000-8000-000000000104',
  rule: '00000000-0000-4000-8000-000000000105',
  checkoutRule: '00000000-0000-4000-8000-000000000106',
}

function validConfig(): DiningModesConfig {
  return {
    version: 1,
    modes: [{
      uuid: ids.mode,
      name: 'Hotpot',
      enabled: true,
      priority: 20,
      immediateSettlement: false,
      switchButtonLabel: 'Only hotpot',
      availability: { allDay: false, daysOfWeek: [1, 2, 3, 4, 5], timeWindows: [{ start: '17:00', end: '23:30' }] },
      catalog: { categoryUuids: [ids.category], productUuids: [ids.product] },
      rules: [{
        uuid: ids.rule,
        name: 'Broth',
        type: 'fixed_item',
        required: true,
        allowRemove: false,
        specificationUuid: ids.specification,
        quantity: 2,
      }],
      checkoutRules: [{
        uuid: ids.checkoutRule,
        name: 'Confirm guests',
        title: 'Confirm guest count',
        type: 'confirm_participants',
        required: true,
        categoryUuid: '',
      }],
    }],
  }
}

describe('dining mode settings', () => {
  it('preserves unknown persisted fields while filling editable defaults', () => {
    const normalized = normalizeDiningModesSettings({
      version: 99,
      futureTopLevel: { enabled: true },
      modes: [{
        uuid: ids.mode,
        name: 'Hotpot',
        futureModeField: 'keep',
        priority: 30,
        immediateSettlement: true,
        availability: { allDay: false, daysOfWeek: [1, 8], timeWindows: [{ start: '18:00', end: '22:00', label: 'Dinner' }] },
        catalog: { categoryUuids: [ids.category, ids.category], futureCatalogField: true },
        rules: [{ uuid: ids.rule, type: 'choice_group', targetType: 'category', categoryUuid: ids.category, futureRuleField: 7 }],
        checkoutRules: [{ uuid: ids.checkoutRule, type: 'suggest_category', categoryUuid: ids.category, futureCheckoutField: 'keep' }],
      }],
    })

    expect(normalized.version).toBe(1)
    expect((normalized as unknown as Record<string, unknown>).futureTopLevel).toEqual({ enabled: true })
    expect((normalized.modes[0] as unknown as Record<string, unknown>).futureModeField).toBe('keep')
    expect(normalized.modes[0]!.immediateSettlement).toBe(true)
    expect(normalized.modes[0]!.availability.daysOfWeek).toEqual([1])
    expect((normalized.modes[0]!.availability.timeWindows[0] as unknown as Record<string, unknown>).label).toBe('Dinner')
    expect(normalized.modes[0]!.catalog.categoryUuids).toEqual([ids.category])
    expect(normalized.modes[0]!.rules[0]!.required).toBe(false)
    expect((normalized.modes[0]!.rules[0] as unknown as Record<string, unknown>).futureRuleField).toBe(7)
    expect((normalized.modes[0]!.checkoutRules[0] as unknown as Record<string, unknown>).futureCheckoutField).toBe('keep')
  })

  it('defaults immediate settlement to false and only accepts boolean true', () => {
    expect(createDiningModeDraft().immediateSettlement).toBe(false)
    const normalized = normalizeDiningModesSettings({
      version: 1,
      modes: [
        { uuid: ids.mode, name: 'Pay first', immediateSettlement: true },
        { uuid: `${ids.mode}-legacy`, name: 'Legacy', immediateSettlement: 'true' },
      ],
    })

    expect(normalized.modes.map((mode) => mode.immediateSettlement)).toEqual([true, false])
  })

  it('accepts a complete configuration and catches disabled incomplete modes', () => {
    expect(validateDiningModesSettings(validConfig())).toEqual([])
    const config = validConfig()
    config.modes.push(createDiningModeDraft({ name: '', enabled: false }))
    expect(validateDiningModesSettings(config)).toEqual([])
  })

  it('reports duplicate names, invalid time ranges and incomplete choice groups', () => {
    const config = validConfig()
    const duplicate = createDiningModeDraft({ name: ' hotpot ', priority: 10 })
    duplicate.catalog.categoryUuids = [ids.category]
    const choice = createDiningRuleDraft('choice_group', { required: true }) as ChoiceDiningRule
    duplicate.rules = [{ ...choice, minSelections: 0, maxSelections: 0, targetType: 'specifications', specificationUuids: [] }]
    config.modes.push(duplicate)
    config.modes[0]!.availability.timeWindows = [{ start: '10:00', end: '10:00' }]

    const codes = validateDiningModesSettings(config).map((issue) => issue.code)
    expect(codes).toContain('diningModeNameDuplicate')
    expect(codes).toContain('diningModeWindowInvalid')
    expect(codes).toContain('diningRuleSpecificationsRequired')
    expect(codes).toContain('diningRuleSelectionRangeInvalid')
    expect(codes).toContain('diningRuleRequiredMinimum')
  })

  it('requires a catalog, checkout copy and unique mandatory checkout rule types', () => {
    const config = validConfig()
    config.modes[0]!.catalog = { categoryUuids: [], productUuids: [] }
    config.modes[0]!.checkoutRules = [
      createCheckoutRuleDraft('confirm_required_items'),
      createCheckoutRuleDraft('confirm_required_items'),
    ]
    const codes = validateDiningModesSettings(config).map((issue) => issue.code)
    expect(codes).toContain('diningModeCatalogRequired')
    expect(codes).toContain('diningCheckoutNameRequired')
    expect(codes).toContain('diningCheckoutTitleRequired')
    expect(codes).toContain('diningCheckoutTypeDuplicate')
  })

  it('creates rule drafts and changes rule types without changing identity', () => {
    const fixed = createDiningRuleDraft('fixed_item') as FixedDiningRule
    fixed.name = 'Broth'
    const choice = changeDiningRuleTypeDraft(fixed, 'choice_group') as ChoiceDiningRule
    expect(choice.uuid).toBe(fixed.uuid)
    expect(choice.name).toBe('Broth')
    expect(choice.targetType).toBe('category')
    expect(choice.required).toBe(true)
    expect(choice.allowRemove).toBe(false)

    const checkout = createCheckoutRuleDraft('confirm_participants', { name: 'Guests', title: 'Confirm guests' })
    const suggested = changeCheckoutRuleTypeDraft(checkout, 'suggest_category')
    expect(suggested.uuid).toBe(checkout.uuid)
    expect(suggested.name).toBe('Guests')
    expect(suggested.required).toBe(false)
  })

  it('sorts enabled and disabled modes by priority while preserving configuration order on ties', () => {
    const config = validConfig()
    config.modes.push(createDiningModeDraft({ name: 'Tie', priority: 20 }), createDiningModeDraft({ name: 'Top', priority: 50 }))
    expect(sortedDiningModesSettings(config).map(({ mode }) => mode.name)).toEqual(['Top', 'Hotpot', 'Tie'])
  })
})
