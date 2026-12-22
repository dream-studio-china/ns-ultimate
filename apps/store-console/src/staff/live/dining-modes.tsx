import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Button, Dialog } from 'antd-mobile'
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Eye,
  Layers3,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react'
import { useI18n, type MessageKey } from '../../shared/i18n'
import {
  can,
  type LiveCategory,
  type LiveProduct,
  type LiveSpecification,
  type LiveStore,
  StoreApi,
  type StoreAccess,
} from '../adapters/live'
import type {
  CheckoutRule,
  CheckoutRuleType,
  ChoiceDiningRule,
  DiningMode,
  DiningModesConfig,
  DiningRule,
  DiningRuleType,
  FixedDiningRule,
  PerGuestDiningRule,
} from '../dining-mode'
import {
  changeCheckoutRuleTypeDraft,
  changeDiningRuleTypeDraft,
  cloneDiningMode,
  createCheckoutRuleDraft,
  createDiningModeDraft,
  createDiningRuleDraft,
  createTimeWindowDraft,
  type DiningSettingsIssue,
  type DiningSettingsIssueCode,
  normalizeDiningModesSettings,
  sortedDiningModesSettings,
  validateDiningModesSettings,
} from '../dining-mode-settings'
import { EditorPreview, EditorSection, EditorToggle, errorKey, LiveSheet, MutationForm, Notice, StatusPill } from './ui'
import './dining-modes.css'

const ISSUE_KEYS: Record<DiningSettingsIssueCode, MessageKey> = {
  diningModeNameRequired: 'diningModeNameRequired',
  diningModeNameDuplicate: 'diningModeNameDuplicate',
  diningModePriorityInvalid: 'diningModePriorityInvalid',
  diningModeDaysRequired: 'diningModeDaysRequired',
  diningModeWindowsRequired: 'diningModeWindowsRequired',
  diningModeWindowInvalid: 'diningModeWindowInvalid',
  diningModeCatalogRequired: 'diningModeCatalogRequired',
  diningRuleSpecificationRequired: 'diningRuleSpecificationRequired',
  diningRuleQuantityInvalid: 'diningRuleQuantityInvalid',
  diningRuleCategoryRequired: 'diningRuleCategoryRequired',
  diningRuleSpecificationsRequired: 'diningRuleSpecificationsRequired',
  diningRuleSelectionRangeInvalid: 'diningRuleSelectionRangeInvalid',
  diningRuleRequiredMinimum: 'diningRuleRequiredMinimum',
  diningCheckoutNameRequired: 'diningCheckoutNameRequired',
  diningCheckoutTitleRequired: 'diningCheckoutTitleRequired',
  diningCheckoutCategoryRequired: 'diningCheckoutCategoryRequired',
  diningCheckoutTypeDuplicate: 'diningCheckoutTypeDuplicate',
}

const WEEKDAY_KEYS: MessageKey[] = [
  'diningWeekdayMonday', 'diningWeekdayTuesday', 'diningWeekdayWednesday', 'diningWeekdayThursday',
  'diningWeekdayFriday', 'diningWeekdaySaturday', 'diningWeekdaySunday',
]

const RULE_TYPE_LABELS: Record<DiningRuleType, MessageKey> = {
  fixed_item: 'diningRuleFixed',
  per_guest_item: 'diningRulePerGuest',
  choice_group: 'diningRuleChoice',
}

const CHECKOUT_TYPE_LABELS: Record<CheckoutRuleType, MessageKey> = {
  confirm_participants: 'diningModeCheckoutGuests',
  confirm_required_items: 'diningModeCheckoutRequired',
  suggest_category: 'diningModeCheckoutSuggest',
}

interface PickerOption { value: string; label: string; detail?: string }
interface SpecificationOption extends PickerOption { productUuid: string; productName: string; specificationName: string }

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function storeSettingsRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try { return asRecord(JSON.parse(value)) } catch { return {} }
  }
  return asRecord(value)
}

function canEditSettings(access: StoreAccess): boolean {
  return access.membership.status === 'active' && access.profile.roles.includes('ROLE_ADMIN')
}

function replaceValue(values: readonly string[], value: string, checked: boolean): string[] {
  return checked ? [...new Set([...values, value])] : values.filter((item) => item !== value)
}

function toggleDay(days: readonly number[], day: number, checked: boolean): number[] {
  const next = checked ? [...new Set([...days, day])] : days.filter((item) => item !== day)
  return next.sort((left, right) => left - right)
}

function timeWindowText(start: string, end: string): string {
  return `${start || '--:--'}–${end || '--:--'}`
}

function modeTimeSummary(mode: DiningMode, t: (key: MessageKey) => string): string {
  if (mode.availability.allDay) return t('diningModeAllDaySummary')
  const windows = mode.availability.timeWindows.map((window) => timeWindowText(window.start, window.end)).join(' / ')
  return windows || t('diningModeWindowsRequired')
}

function modeDaySummary(mode: DiningMode, t: (key: MessageKey) => string): string {
  if (!mode.availability.daysOfWeek.length) return t('diningModeDaysRequired')
  if (mode.availability.daysOfWeek.length === 7) return t('diningModeEveryDay')
  return mode.availability.daysOfWeek
    .slice()
    .sort((left, right) => left - right)
    .map((day) => t(WEEKDAY_KEYS[day - 1]!))
    .join(' / ')
}

function modeName(mode: DiningMode, t: (key: MessageKey) => string): string {
  return mode.name.trim() || t('diningModeUnnamed')
}

function issueContext(issue: DiningSettingsIssue, config: DiningModesConfig, t: (key: MessageKey) => string): string {
  const parts: string[] = []
  const mode = issue.modeUuid ? config.modes.find((item) => item.uuid === issue.modeUuid) : config.modes[issue.modeIndex ?? -1]
  if (mode) parts.push(t('diningModeIssueMode').replace('{name}', modeName(mode, t)))
  if (issue.ruleIndex !== undefined) parts.push(t('diningModeIssueRule').replace('{index}', String(issue.ruleIndex + 1)))
  if (issue.checkoutRuleIndex !== undefined) parts.push(t('diningModeIssueCheckoutRule').replace('{index}', String(issue.checkoutRuleIndex + 1)))
  if (issue.windowIndex !== undefined) parts.push(t('diningModeIssueWindow').replace('{index}', String(issue.windowIndex + 1)))
  return parts.join(' · ')
}

function CheckboxPicker({ title, options, selected, onChange, emptyText, searchPlaceholder, readOnly }: {
  title: string
  options: readonly PickerOption[]
  selected: readonly string[]
  onChange: (next: string[]) => void
  emptyText: string
  searchPlaceholder: string
  readOnly: boolean
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const known = useMemo(() => new Set(options.map((option) => option.value)), [options])
  const missing: PickerOption[] = selected.filter((value) => !known.has(value)).map((value) => ({ value, label: t('diningModeUnknownOption').replace('{id}', value.slice(0, 8)) }))
  const allOptions = [...missing, ...options]
  const needle = query.trim().toLocaleLowerCase()
  const visible = needle ? allOptions.filter((option) => `${option.label} ${option.detail ?? ''}`.toLocaleLowerCase().includes(needle)) : allOptions
  return <details className="dining-check-picker">
    <summary><span>{title}</span><small>{t('diningModeSelectedCount').replace('{count}', String(selected.length))}</small><ChevronDown size={15} /></summary>
    <div className="dining-check-picker-body">
      <label className="dining-check-picker-search"><Search size={15} /><input aria-label={`${title} ${searchPlaceholder}`} placeholder={searchPlaceholder} value={query} onChange={(event) => setQuery(event.target.value)} />{query && <button type="button" aria-label={t('close')} onClick={() => setQuery('')}><X size={14} /></button>}</label>
      {visible.length ? <div className="dining-check-options">{visible.map((option) => <label key={option.value} className={selectedSet.has(option.value) ? 'is-selected' : ''}>
        <input type="checkbox" checked={selectedSet.has(option.value)} disabled={readOnly} onChange={(event) => onChange(replaceValue(selected, option.value, event.target.checked))} />
        <span><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>
      </label>)}</div> : <p className="dining-check-empty">{emptyText}</p>}
    </div>
  </details>
}

function SpecificationSelect({ value, options, onChange, readOnly, label, placeholder }: {
  value: string
  options: readonly SpecificationOption[]
  onChange: (value: string) => void
  readOnly: boolean
  label: string
  placeholder: string
}) {
  const { t } = useI18n()
  const groups = new Map<string, { label: string; rows: SpecificationOption[] }>()
  for (const option of options) {
    const group = groups.get(option.productUuid) ?? { label: option.productName, rows: [] }
    group.rows.push(option)
    groups.set(option.productUuid, group)
  }
  const known = options.some((option) => option.value === value)
  return <label className="field"><span>{label}</span><select value={value} disabled={readOnly} onChange={(event) => onChange(event.target.value)}>
    <option value="">{placeholder}</option>
    {value && !known && <option value={value}>{t('diningModeUnknownOption').replace('{id}', value.slice(0, 8))}</option>}
    {[...groups.values()].map((group) => <optgroup label={group.label} key={group.label}>{group.rows.map((option) => <option key={option.value} value={option.value}>{option.specificationName}{option.detail ? ` · ${option.detail}` : ''}</option>)}</optgroup>)}
  </select></label>
}

function DiningRuleEditor({ rule, index, count, readOnly, categoryOptions, specificationOptions, specsLoading, onChange, onMove, onRemove }: {
  rule: DiningRule
  index: number
  count: number
  readOnly: boolean
  categoryOptions: readonly LiveCategory[]
  specificationOptions: readonly SpecificationOption[]
  specsLoading: boolean
  onChange: (rule: DiningRule) => void
  onMove: (direction: -1 | 1) => void
  onRemove: () => void
}) {
  const { t } = useI18n()
  const patch = (value: Record<string, unknown>) => onChange({ ...rule, ...value } as DiningRule)
  const changeType = (type: DiningRuleType) => onChange(changeDiningRuleTypeDraft(rule, type))
  const fixed = rule as FixedDiningRule | PerGuestDiningRule
  const choice = rule as ChoiceDiningRule
  return <article className="dining-rule-card">
    <header className="dining-rule-card-header"><span className="dining-rule-number">{index + 1}</span><select aria-label={t('diningModeRuleType')} value={rule.type} disabled={readOnly} onChange={(event) => changeType(event.target.value as DiningRuleType)}>{Object.entries(RULE_TYPE_LABELS).map(([value, key]) => <option value={value} key={value}>{t(key)}</option>)}</select><div className="dining-rule-actions"><button type="button" className="workspace-icon" aria-label={t('moveUp')} disabled={readOnly || index === 0} onClick={() => onMove(-1)}><ArrowUp size={15} /></button><button type="button" className="workspace-icon" aria-label={t('moveDown')} disabled={readOnly || index === count - 1} onClick={() => onMove(1)}><ArrowDown size={15} /></button><button type="button" className="workspace-icon danger" aria-label={t('delete')} disabled={readOnly} onClick={onRemove}><Trash2 size={15} /></button></div></header>
    <label className="field"><span>{t('diningModeRuleName')}</span><input maxLength={60} value={rule.name} disabled={readOnly} placeholder={t('diningModeRuleNamePlaceholder')} onChange={(event) => patch({ name: event.target.value })} /></label>
    {rule.type === 'choice_group' ? <>
      <div className="field"><span>{t('diningModeRuleSource')}</span><div className="dining-choice-target" role="group" aria-label={t('diningModeRuleSource')}>
        <button type="button" className={choice.targetType === 'category' ? 'active' : ''} aria-pressed={choice.targetType === 'category'} disabled={readOnly} onClick={() => patch({ targetType: 'category' })}>{t('diningModeRuleByCategory')}</button>
        <button type="button" className={choice.targetType === 'specifications' ? 'active' : ''} aria-pressed={choice.targetType === 'specifications'} disabled={readOnly} onClick={() => patch({ targetType: 'specifications' })}>{t('diningModeRuleBySpecifications')}</button>
      </div></div>
      {choice.targetType === 'category' ? <label className="field"><span>{t('diningModeRuleCategory')}</span><select value={choice.categoryUuid} disabled={readOnly} onChange={(event) => patch({ categoryUuid: event.target.value })}><option value="">{t('diningModeSelectCategory')}</option>{choice.categoryUuid && !categoryOptions.some((category) => category.uuid === choice.categoryUuid) && <option value={choice.categoryUuid}>{t('diningModeUnknownOption').replace('{id}', choice.categoryUuid.slice(0, 8))}</option>}{categoryOptions.map((category) => <option key={category.uuid} value={category.uuid}>{category.name}{category.enabled ? '' : ` · ${t('disabled')}`}</option>)}</select></label> : <div className="field"><span>{t('diningModeRuleSpecifications')}</span>{specsLoading && <p className="helper" role="status">{t('diningModeSpecsLoading')}</p>}<div className="dining-inline-picker"><SpecCheckboxList selected={choice.specificationUuids} options={specificationOptions} disabled={readOnly} onChange={(specificationUuids) => patch({ specificationUuids })} /></div></div>}
      <div className="dining-number-grid"><label className="field"><span>{t('diningModeRuleMinSelections')}</span><input type="number" min={0} max={99} value={choice.minSelections} disabled={readOnly} onChange={(event) => patch({ minSelections: Number(event.target.value) })} /></label><label className="field"><span>{t('diningModeRuleMaxSelections')}</span><input type="number" min={1} max={99} value={choice.maxSelections} disabled={readOnly} onChange={(event) => patch({ maxSelections: Number(event.target.value) })} /></label><label className="field"><span>{t('diningModeRuleQuantityPerSelection')}</span><input type="number" min={1} max={99} value={choice.quantityPerSelection} disabled={readOnly} onChange={(event) => patch({ quantityPerSelection: Number(event.target.value) })} /></label></div>
    </> : <>
      <SpecificationSelect label={t('diningModeRuleSpecification')} placeholder={t('diningModeRuleSelectSpecification')} value={fixed.specificationUuid} options={specificationOptions} readOnly={readOnly} onChange={(specificationUuid) => patch({ specificationUuid })} />
      {specsLoading && <p className="helper" role="status">{t('diningModeSpecsLoading')}</p>}
      <label className="field"><span>{t(rule.type === 'per_guest_item' ? 'diningModeRuleQuantityPerGuest' : 'diningRuleDefaultQuantity')}</span><input type="number" min={1} max={99} value={rule.type === 'per_guest_item' ? (rule as PerGuestDiningRule).quantityPerGuest : (fixed as FixedDiningRule).quantity} disabled={readOnly} onChange={(event) => patch(rule.type === 'per_guest_item' ? { quantityPerGuest: Number(event.target.value) } : { quantity: Number(event.target.value) })} /></label>
    </>}
    <footer className="dining-rule-card-footer"><label className="dining-check"><input type="checkbox" checked={rule.required} disabled={readOnly} onChange={(event) => patch({ required: event.target.checked })} /><span>{t('diningRuleRequired')}</span></label><label className="dining-check"><input type="checkbox" checked={rule.allowRemove} disabled={readOnly} onChange={(event) => patch({ allowRemove: event.target.checked })} /><span>{t('diningModeRuleAllowRemove')}</span></label></footer>
  </article>
}

function SpecCheckboxList({ selected, options, disabled, onChange }: {
  selected: readonly string[]
  options: readonly SpecificationOption[]
  disabled: boolean
  onChange: (next: string[]) => void
}) {
  const { t } = useI18n()
  return <CheckboxPicker title={t('diningModeSelectSpecifications')} options={options} selected={selected} onChange={onChange} emptyText={t('diningModeNoSpecifications')} searchPlaceholder={t('diningModeSearchSpecifications')} readOnly={disabled} />
}

function CheckoutRuleEditor({ rule, index, count, usedTypes, readOnly, categories, onChange, onMove, onRemove }: {
  rule: CheckoutRule
  index: number
  count: number
  usedTypes: ReadonlySet<CheckoutRuleType>
  readOnly: boolean
  categories: readonly LiveCategory[]
  onChange: (rule: CheckoutRule) => void
  onMove: (direction: -1 | 1) => void
  onRemove: () => void
}) {
  const { t } = useI18n()
  const patch = (value: Record<string, unknown>) => onChange({ ...rule, ...value } as CheckoutRule)
  const changeType = (type: CheckoutRuleType) => onChange(changeCheckoutRuleTypeDraft(rule, type))
  return <article className="dining-rule-card dining-checkout-rule-card">
    <header className="dining-rule-card-header"><span className="dining-rule-number">{index + 1}</span><select aria-label={t('diningModeCheckoutType')} value={rule.type} disabled={readOnly} onChange={(event) => changeType(event.target.value as CheckoutRuleType)}>{Object.entries(CHECKOUT_TYPE_LABELS).map(([value, key]) => <option key={value} value={value} disabled={value !== rule.type && value !== 'suggest_category' && usedTypes.has(value as CheckoutRuleType)}>{t(key)}</option>)}</select><div className="dining-rule-actions"><button type="button" className="workspace-icon" aria-label={t('moveUp')} disabled={readOnly || index === 0} onClick={() => onMove(-1)}><ArrowUp size={15} /></button><button type="button" className="workspace-icon" aria-label={t('moveDown')} disabled={readOnly || index === count - 1} onClick={() => onMove(1)}><ArrowDown size={15} /></button><button type="button" className="workspace-icon danger" aria-label={t('delete')} disabled={readOnly} onClick={onRemove}><Trash2 size={15} /></button></div></header>
    <div className="dining-two-column-fields"><label className="field"><span>{t('diningModeCheckoutName')}</span><input maxLength={60} value={rule.name} disabled={readOnly} placeholder={t('diningModeCheckoutNamePlaceholder')} onChange={(event) => patch({ name: event.target.value })} /></label><label className="field"><span>{t('diningModeCheckoutTitle')}</span><input maxLength={120} value={rule.title} disabled={readOnly} placeholder={t('diningModeCheckoutTitlePlaceholder')} onChange={(event) => patch({ title: event.target.value })} /></label></div>
    {rule.type === 'suggest_category' ? <label className="field"><span>{t('diningModeCheckoutCategory')}</span><select value={rule.categoryUuid} disabled={readOnly} onChange={(event) => patch({ categoryUuid: event.target.value })}><option value="">{t('diningModeSelectCategory')}</option>{rule.categoryUuid && !categories.some((category) => category.uuid === rule.categoryUuid) && <option value={rule.categoryUuid}>{t('diningModeUnknownOption').replace('{id}', rule.categoryUuid.slice(0, 8))}</option>}{categories.map((category) => <option key={category.uuid} value={category.uuid}>{category.name}{category.enabled ? '' : ` · ${t('disabled')}`}</option>)}</select></label> : <label className="dining-check"><input type="checkbox" checked={rule.required} disabled={readOnly} onChange={(event) => patch({ required: event.target.checked })} /><span>{t('diningModeCheckoutRequiredCheckbox')}</span></label>}
    <p className="dining-rule-note">{rule.type === 'suggest_category' ? t('diningModeCheckoutSuggestHint') : t(CHECKOUT_TYPE_LABELS[rule.type])}</p>
  </article>
}

function DiningModeEditor({ api, access, baseConfig, baseSettings, mode, isNew, readOnly, onClose, onSaved }: {
  api: StoreApi
  access: StoreAccess
  baseConfig: DiningModesConfig
  baseSettings: Record<string, unknown>
  mode: DiningMode
  isNew: boolean
  readOnly: boolean
  onClose: () => void
  onSaved: (store: LiveStore) => void
}) {
  const { t } = useI18n()
  const formId = useId()
  const [draft, setDraft] = useState(() => cloneDiningMode(mode))
  const [busy, setBusy] = useState(false)
  const [categories, setCategories] = useState<LiveCategory[]>([])
  const [products, setProducts] = useState<LiveProduct[]>([])
  const [specificationMap, setSpecificationMap] = useState<Map<string, LiveSpecification[]>>(() => new Map())
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [catalogError, setCatalogError] = useState<MessageKey | null>(null)
  const [specsLoading, setSpecsLoading] = useState(false)
  const [specsIncomplete, setSpecsIncomplete] = useState(false)
  const requestVersion = useRef(0)
  const issues = useMemo(() => validateDiningModesSettings({ ...baseConfig, modes: replaceDraft(baseConfig.modes, draft, isNew) }), [baseConfig, draft, isNew])

  const loadCatalog = useCallback(async () => {
    const request = ++requestVersion.current
    setCatalogLoading(true)
    setCatalogError(null)
    setSpecsIncomplete(false)
    try {
      const [categoryResult, productResult] = await Promise.all([
        can(access, 'product_category', 'read') ? api.allCategories() : Promise.resolve({ items: [], page: 1, hasNext: false }),
        can(access, 'product', 'read') ? api.allProducts() : Promise.resolve({ items: [], page: 1, hasNext: false }),
      ])
      if (request !== requestVersion.current) return
      const nextCategories = [...categoryResult.items].sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))
      const nextProducts = [...productResult.items].sort((left, right) => left.name.localeCompare(right.name))
      setCategories(nextCategories)
      setProducts(nextProducts)
      setCatalogLoading(false)
      if (!can(access, 'specification', 'read') || !nextProducts.length) return
      setSpecsLoading(true)
      const nextSpecifications = new Map<string, LiveSpecification[]>()
      let cursor = 0
      let failed = false
      const worker = async () => {
        while (cursor < nextProducts.length && request === requestVersion.current) {
          const product = nextProducts[cursor++]!
          try {
            const result = await api.allSpecifications(product.uuid)
            nextSpecifications.set(product.uuid, [...result.items].sort((left, right) => left.sort - right.sort || left.name.localeCompare(right.name)))
          } catch {
            failed = true
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, nextProducts.length) }, () => worker()))
      if (request !== requestVersion.current) return
      setSpecificationMap(nextSpecifications)
      setSpecsIncomplete(failed)
    } catch {
      if (request === requestVersion.current) {
        setCatalogError('diningModeCatalogLoadError')
        setCatalogLoading(false)
      }
    } finally {
      if (request === requestVersion.current) setSpecsLoading(false)
    }
  }, [access, api])

  useEffect(() => {
    void loadCatalog()
    return () => { requestVersion.current += 1 }
  }, [loadCatalog])

  const categoryNames = useMemo(() => new Map(categories.map((category) => [category.uuid, category.name])), [categories])
  const categoryOptions = useMemo<PickerOption[]>(() => categories.map((category) => ({
    value: category.uuid,
    label: category.name,
    detail: category.enabled ? undefined : t('disabled'),
  })), [categories, t])
  const productOptions = useMemo<PickerOption[]>(() => products.map((product) => ({
    value: product.uuid,
    label: product.name,
    detail: [(product.category?.uuid ? categoryNames.get(product.category.uuid) : null) ?? null,
      product.status === 'inactive' ? t('listingInactive') : null,
      product.isSoldout ? t('soldOut') : null].filter(Boolean).join(' · '),
  })), [categoryNames, products, t])
  const specificationOptions = useMemo<SpecificationOption[]>(() => products.flatMap((product) => (specificationMap.get(product.uuid) ?? []).map((specification) => ({
    value: specification.uuid,
    label: `${product.name} · ${specification.name}`,
    detail: specification.status === 'active' ? undefined : t('listingInactive'),
    productUuid: product.uuid,
    productName: product.name,
    specificationName: specification.name,
  }))).sort((left, right) => left.label.localeCompare(right.label)), [products, specificationMap, t])

  const patchMode = (value: Partial<DiningMode>) => setDraft((current) => ({ ...current, ...value }))
  const patchAvailability = (value: Partial<DiningMode['availability']>) => setDraft((current) => ({ ...current, availability: { ...current.availability, ...value } }))
  const replaceRule = (index: number, rule: DiningRule) => setDraft((current) => ({ ...current, rules: current.rules.map((item, itemIndex) => itemIndex === index ? rule : item) }))
  const replaceCheckoutRule = (index: number, rule: CheckoutRule) => setDraft((current) => ({ ...current, checkoutRules: current.checkoutRules.map((item, itemIndex) => itemIndex === index ? rule : item) }))
  const moveRule = (index: number, direction: -1 | 1) => setDraft((current) => ({ ...current, rules: moveItem(current.rules, index, direction) }))
  const moveCheckoutRule = (index: number, direction: -1 | 1) => setDraft((current) => ({ ...current, checkoutRules: moveItem(current.checkoutRules, index, direction) }))

  const save = async () => {
    const nextConfig = normalizeDiningModesSettings({ ...baseConfig, modes: replaceDraft(baseConfig.modes, draft, isNew) })
    const nextIssues = validateDiningModesSettings(nextConfig)
    if (nextIssues.length) throw new Error(nextIssues[0]!.code)
    const updated = await api.updateStoreSettings({ ...baseSettings, diningModes: nextConfig })
    onSaved(updated)
  }

  const title = isNew ? t('diningModeAddTitle') : readOnly ? t('diningModeViewTitle') : t('diningModeEditTitle')
  const usedCheckoutTypes = new Set(draft.checkoutRules.map((rule) => rule.type))
  return <LiveSheet open title={title} className="resource-editor dining-mode-editor" onClose={() => { if (!busy) onClose() }} footer={<div className="editor-footer"><p><Eye size={13} />{t(readOnly ? 'diningModeViewOnly' : 'diningModeSaveHint')}</p><div><Button disabled={busy} onClick={onClose}>{t(readOnly ? 'close' : 'cancel')}</Button>{!readOnly && <Button type="submit" form={formId} color="primary" loading={busy} disabled={catalogLoading || Boolean(catalogError) || issues.length > 0}><Check size={17} />{t('save')}</Button>}</div></div>}>
    <MutationForm id={formId} actions={false} submit={save} onDone={() => { onClose() }} onBusyChange={setBusy}>
      <EditorPreview icon={UtensilsCrossed} label="diningModeSettings" name={modeName(draft, t)} detail={`${t('diningModePriorityShort').replace('{value}', String(draft.priority))} · ${modeTimeSummary(draft, t)}`}><StatusPill muted={!draft.enabled}>{t(draft.enabled ? 'enabled' : 'disabled')}</StatusPill></EditorPreview>
      <fieldset disabled={readOnly} className="dining-mode-fieldset">
        {catalogError && <Notice icon={RefreshCw} title="diningModeCatalogLoadError"><button type="button" className="text-action" onClick={() => void loadCatalog()}>{t('refresh')}</button></Notice>}
        {!readOnly && issues.length > 0 && <div className="dining-validation" role="alert"><strong>{t('diningModeValidationTitle')}</strong><ul>{issues.slice(0, 8).map((issue, index) => <li key={`${issue.code}-${issue.modeUuid ?? ''}-${issue.ruleUuid ?? ''}-${index}`}><span>{issueContext(issue, { ...baseConfig, modes: replaceDraft(baseConfig.modes, draft, isNew) }, t)}</span>{t(ISSUE_KEYS[issue.code])}</li>)}</ul>{issues.length > 8 && <small>{t('diningModeMoreIssues').replace('{count}', String(issues.length - 8))}</small>}</div>}

        <EditorSection title="diningModeBasic" index="01">
          <label className="field"><span>{t('diningModeName')}</span><input required maxLength={60} value={draft.name} placeholder={t('diningModeNamePlaceholder')} onChange={(event) => patchMode({ name: event.target.value })} /></label>
          <div className="dining-two-column-fields"><label className="field"><span>{t('diningModePriority')}</span><input type="number" min={0} max={9999} step={1} value={draft.priority} onChange={(event) => patchMode({ priority: Number(event.target.value) })} /></label><label className="field"><span>{t('diningModeSwitchLabel')}</span><input maxLength={60} value={draft.switchButtonLabel} placeholder={t('diningModeSwitchLabelPlaceholder')} onChange={(event) => patchMode({ switchButtonLabel: event.target.value })} /></label></div>
          <p className="dining-field-hint">{t('diningModeSwitchLabelHint')}</p>
          <EditorToggle label="diningModeImmediateSettlement" hint="diningModeImmediateSettlementHint" checked={draft.immediateSettlement} onChange={(immediateSettlement) => patchMode({ immediateSettlement })} />
          <EditorToggle label="diningModeEnabled" hint="diningModeEnabledHint" checked={draft.enabled} onChange={(enabled) => patchMode({ enabled })} />
        </EditorSection>

        <EditorSection title="diningModeAvailability" index="02">
          <EditorToggle label="diningModeAllDay" hint="diningModeAllDayHint" checked={draft.availability.allDay} onChange={(allDay) => patchAvailability({ allDay })} />
          <div className="field"><span>{t('diningModeWeekdays')}</span><div className="dining-weekday-grid" role="group" aria-label={t('diningModeWeekdays')}>{WEEKDAY_KEYS.map((key, index) => { const day = index + 1; const active = draft.availability.daysOfWeek.includes(day); return <button type="button" key={day} className={active ? 'active' : ''} aria-pressed={active} onClick={() => patchAvailability({ daysOfWeek: toggleDay(draft.availability.daysOfWeek, day, !active) })}>{t(key)}</button> })}</div></div>
          {!draft.availability.allDay && <div className="field"><span>{t('diningModeTimeWindows')}</span><div className="dining-time-windows">{draft.availability.timeWindows.length === 0 && <p className="dining-inline-empty">{t('diningModeWindowsRequired')}</p>}{draft.availability.timeWindows.map((window, index) => <div className="dining-time-window" key={index}><label><span>{t('diningModeTimeWindowStart')}</span><input type="time" value={window.start} onChange={(event) => patchAvailability({ timeWindows: draft.availability.timeWindows.map((item, itemIndex) => itemIndex === index ? { ...item, start: event.target.value } : item) })} /></label><span>—</span><label><span>{t('diningModeTimeWindowEnd')}</span><input type="time" value={window.end} onChange={(event) => patchAvailability({ timeWindows: draft.availability.timeWindows.map((item, itemIndex) => itemIndex === index ? { ...item, end: event.target.value } : item) })} /></label><button type="button" className="workspace-icon danger" aria-label={t('diningModeRemoveWindow')} onClick={() => patchAvailability({ timeWindows: draft.availability.timeWindows.filter((_, itemIndex) => itemIndex !== index) })}><Trash2 size={15} /></button></div>)}</div><Button size="small" fill="outline" onClick={() => patchAvailability({ timeWindows: [...draft.availability.timeWindows, createTimeWindowDraft()] })}><Plus size={15} />{t('diningModeAddWindow')}</Button><p className="dining-field-hint">{t('diningModeEndExclusiveHint')}</p></div>}
        </EditorSection>

        <EditorSection title="diningModeCatalog" index="03">
          <p className="dining-section-hint">{t('diningModeCatalogHint')}</p>
          {catalogLoading ? <p className="helper" role="status">{t('loading')}</p> : <>
            <CheckboxPicker title={t('diningModeCatalogCategories')} options={categoryOptions} selected={draft.catalog.categoryUuids} onChange={(categoryUuids) => setDraft((current) => ({ ...current, catalog: { ...current.catalog, categoryUuids } }))} emptyText={t('diningModeNoCategories')} searchPlaceholder={t('diningModeSearchCategories')} readOnly={readOnly} />
            <CheckboxPicker title={t('diningModeCatalogProducts')} options={productOptions} selected={draft.catalog.productUuids} onChange={(productUuids) => setDraft((current) => ({ ...current, catalog: { ...current.catalog, productUuids } }))} emptyText={t('diningModeNoProducts')} searchPlaceholder={t('diningModeSearchProducts')} readOnly={readOnly} />
          </>}
          {specsIncomplete && <p className="dining-field-warning" role="status">{t('diningModeSpecsPartial')}</p>}
        </EditorSection>

        <EditorSection title="diningRules" index="04">
          <p className="dining-section-hint">{t('diningRulesHint')}</p>
          {draft.rules.length === 0 && <p className="dining-inline-empty">{t('diningModeRulesEmpty')}</p>}
          {draft.rules.map((rule, index) => <DiningRuleEditor key={rule.uuid} rule={rule} index={index} count={draft.rules.length} readOnly={readOnly} categoryOptions={categories} specificationOptions={specificationOptions} specsLoading={specsLoading} onChange={(next) => replaceRule(index, next)} onMove={(direction) => moveRule(index, direction)} onRemove={() => setDraft((current) => ({ ...current, rules: current.rules.filter((_, itemIndex) => itemIndex !== index) }))} />)}
          <div className="dining-add-actions"><Button size="small" fill="outline" onClick={() => setDraft((current) => ({ ...current, rules: [...current.rules, createDiningRuleDraft('fixed_item')] }))}><Plus size={14} />{t('diningModeAddFixedRule')}</Button><Button size="small" fill="outline" onClick={() => setDraft((current) => ({ ...current, rules: [...current.rules, createDiningRuleDraft('per_guest_item')] }))}><Plus size={14} />{t('diningModeAddPerGuestRule')}</Button><Button size="small" fill="outline" onClick={() => setDraft((current) => ({ ...current, rules: [...current.rules, createDiningRuleDraft('choice_group')] }))}><Plus size={14} />{t('diningModeAddChoiceRule')}</Button></div>
          <p className="dining-field-hint">{t('diningModeRuleOrderHint')}</p>
        </EditorSection>

        <EditorSection title="checkoutRules" index="05">
          <p className="dining-section-hint">{t('diningModeCheckoutHint')}</p>
          {draft.checkoutRules.length === 0 && <p className="dining-inline-empty">{t('diningModeCheckoutEmpty')}</p>}
          {draft.checkoutRules.map((rule, index) => <CheckoutRuleEditor key={rule.uuid} rule={rule} index={index} count={draft.checkoutRules.length} usedTypes={usedCheckoutTypes} readOnly={readOnly} categories={categories} onChange={(next) => replaceCheckoutRule(index, next)} onMove={(direction) => moveCheckoutRule(index, direction)} onRemove={() => setDraft((current) => ({ ...current, checkoutRules: current.checkoutRules.filter((_, itemIndex) => itemIndex !== index) }))} />)}
          <div className="dining-add-actions"><Button size="small" fill="outline" disabled={usedCheckoutTypes.has('confirm_participants')} onClick={() => setDraft((current) => ({ ...current, checkoutRules: [...current.checkoutRules, createCheckoutRuleDraft('confirm_participants')] }))}><Plus size={14} />{t('diningModeAddConfirmGuests')}</Button><Button size="small" fill="outline" disabled={usedCheckoutTypes.has('confirm_required_items')} onClick={() => setDraft((current) => ({ ...current, checkoutRules: [...current.checkoutRules, createCheckoutRuleDraft('confirm_required_items')] }))}><Plus size={14} />{t('diningModeAddConfirmRequired')}</Button><Button size="small" fill="outline" onClick={() => setDraft((current) => ({ ...current, checkoutRules: [...current.checkoutRules, createCheckoutRuleDraft('suggest_category')] }))}><Plus size={14} />{t('diningModeAddSuggestCategory')}</Button></div>
        </EditorSection>
      </fieldset>
    </MutationForm>
  </LiveSheet>
}

function replaceDraft(modes: readonly DiningMode[], draft: DiningMode, isNew: boolean): DiningMode[] {
  if (isNew || !modes.some((mode) => mode.uuid === draft.uuid)) return [...modes, draft]
  return modes.map((mode) => mode.uuid === draft.uuid ? draft : mode)
}

function moveItem<T>(items: readonly T[], index: number, direction: -1 | 1): T[] {
  const destination = index + direction
  if (index < 0 || destination < 0 || destination >= items.length) return [...items]
  const next = [...items]
  ;[next[index], next[destination]] = [next[destination]!, next[index]!]
  return next
}

export function LiveDiningModes({ api, access, onStoreChange }: {
  api: StoreApi
  access: StoreAccess
  onStoreChange?: (store: LiveStore) => void
}) {
  const { t } = useI18n()
  const canEdit = canEditSettings(access)
  const settings = useMemo(() => storeSettingsRecord(access.store.settings), [access.store.settings])
  const config = useMemo(() => normalizeDiningModesSettings(settings.diningModes), [settings.diningModes])
  const sorted = useMemo(() => sortedDiningModesSettings(config), [config])
  const [editing, setEditing] = useState<{ mode: DiningMode; isNew: boolean } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const [saved, setSaved] = useState(false)

  const addMode = () => {
    const maxPriority = config.modes.reduce((max, mode) => Math.max(max, Number.isInteger(mode.priority) ? mode.priority : 0), 0)
    setEditing({ mode: createDiningModeDraft({ priority: Math.min(9999, maxPriority + 10) }), isNew: true })
    setError(null)
    setSaved(false)
  }

  const persist = async (nextConfig: DiningModesConfig) => {
    const updated = await api.updateStoreSettings({ ...settings, diningModes: normalizeDiningModesSettings(nextConfig) })
    onStoreChange?.(updated)
    setSaved(true)
  }

  const removeMode = async (mode: DiningMode) => {
    if (!canEdit || busyId) return
    setError(null)
    setSaved(false)
    const confirmed = await Dialog.confirm({
      title: t('diningModeDeleteTitle').replace('{name}', modeName(mode, t)),
      content: t('diningModeDeleteHint'),
      confirmText: t('delete'),
      cancelText: t('cancel'),
    })
    if (!confirmed) return
    setBusyId(mode.uuid)
    try {
      await persist({ ...config, modes: config.modes.filter((item) => item.uuid !== mode.uuid) })
    } catch (cause) {
      setError(errorKey(cause))
    } finally {
      setBusyId(null)
    }
  }

  return <section className="dining-modes-workspace" aria-label={t('diningModeSettings')}>
    <div className="dining-modes-heading"><div><h2>{t('diningModeSettings')}</h2><p>{t('diningModeSettingsHint')}</p></div>{canEdit && <Button className="workspace-primary" color="primary" onClick={addMode}><Plus size={16} />{t('diningModeAdd')}</Button>}</div>
    {!canEdit && <Notice icon={Eye} title="diningModeReadOnlyTitle">{t('diningModeAdminOnly')}</Notice>}
    {saved && <p className="workspace-success" role="status"><CheckCircle2 size={16} />{t('diningModeSaved')}</p>}
    {error && <div className="workspace-error" role="alert"><p>{t(error)}</p></div>}
    {sorted.length === 0 ? <div className="workspace-empty dining-modes-empty"><span className="empty-illustration"><UtensilsCrossed size={30} strokeWidth={1.3} /></span><h2>{t('diningModeEmpty')}</h2><p>{t('diningModeEmptyHint')}</p>{canEdit && <Button color="primary" onClick={addMode}><Plus size={16} />{t('diningModeAddFirst')}</Button>}</div> : <div className="dining-mode-list">{sorted.map(({ mode }) => <article className={`dining-mode-card ${mode.enabled ? '' : 'is-disabled'}`} key={mode.uuid}>
      <header className="dining-mode-card-header"><div><span className="dining-mode-icon"><UtensilsCrossed size={19} /></span><div><h3>{modeName(mode, t)}</h3><p>{t('diningModePriorityShort').replace('{value}', String(mode.priority))}{mode.switchButtonLabel.trim() ? ` · ${mode.switchButtonLabel.trim()}` : ''}</p></div></div><StatusPill muted={!mode.enabled}>{t(mode.enabled ? 'enabled' : 'disabled')}</StatusPill></header>
      <dl className="dining-mode-summary"><div><dt><Clock3 size={14} />{t('diningModeAvailability')}</dt><dd>{modeTimeSummary(mode, t)} · {modeDaySummary(mode, t)}</dd></div><div><dt><Layers3 size={14} />{t('diningModeCatalog')}</dt><dd>{t('diningModeCatalogSummary').replace('{categories}', String(mode.catalog.categoryUuids.length)).replace('{products}', String(mode.catalog.productUuids.length))}</dd></div><div><dt><ReceiptText size={14} />{t('diningRules')}</dt><dd>{t('diningModeRulesSummary').replace('{rules}', String(mode.rules.length)).replace('{checkout}', String(mode.checkoutRules.length))}</dd></div></dl>
      <footer className="dining-mode-card-actions">{canEdit ? <><Button disabled={busyId !== null} onClick={() => { setEditing({ mode: cloneDiningMode(mode), isNew: false }); setError(null); setSaved(false) }}><Pencil size={14} />{t('edit')}</Button><button type="button" className="workspace-icon danger" aria-label={`${t('delete')} ${modeName(mode, t)}`} disabled={busyId !== null} onClick={() => void removeMode(mode)}><Trash2 size={16} /></button></> : <Button onClick={() => { setEditing({ mode: cloneDiningMode(mode), isNew: false }); setError(null); setSaved(false) }}><Eye size={14} />{t('diningModeDetails')}</Button>}</footer>
    </article>)}</div>}
    {editing && <DiningModeEditor key={`${editing.mode.uuid}:${editing.isNew ? 'new' : 'edit'}`} api={api} access={access} baseConfig={config} baseSettings={settings} mode={editing.mode} isNew={editing.isNew} readOnly={!canEdit} onClose={() => setEditing(null)} onSaved={(store) => { onStoreChange?.(store); setSaved(true); setEditing(null) }} />}
  </section>
}
