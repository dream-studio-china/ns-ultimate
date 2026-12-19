import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'
import { awardStatusExpression } from './lottery-filter-expressions.mjs'

const transient = loader => {
  let pending = null
  return () => {
    if (!pending) pending = loader().finally(() => { pending = null })
    return pending
  }
}

const endpoint = path => apiPath(API_PREFIX, path)
const loadCampaigns = transient(() => fetchAllPages(request.get, endpoint('manage/lottery-campaigns'), { '@order': 'entity.id|DESC' }, 100))
const loadPrizes = transient(() => fetchAllPages(request.get, endpoint('manage/lottery-prizes'), { '@order': 'entity.id|DESC' }, 100))
const loadStores = transient(() => fetchAllPages(request.get, endpoint('manage/stores'), { '@order': 'entity.name|ASC' }, 100))

const sorted = options => options.sort((left, right) => left.label.localeCompare(right.label))

const selectFilter = (label, expression, data) => ({
  label,
  type: 'select',
  default: null,
  expression,
  data
})

export const textFilter = (label, expression) => ({
  label,
  type: 'input',
  default: null,
  expression
})

export const choiceFilter = (label, expression, choices) => selectFilter(
  label,
  expression,
  choices.map(choice => typeof choice === 'string'
    ? { value: choice, label: choice }
    : { value: String(choice.value), label: choice.label })
)

export const booleanFilter = (label, expression = 'entity.getEnabled() == :value') => selectFilter(label, expression, [
  { value: '1', label: t('Yes') },
  { value: '0', label: t('No') }
])

export const dateFromFilter = (label, expression) => ({
  label,
  type: 'date',
  default: null,
  expression: `${expression} >= ':value 00:00:00'`
})

export const dateToFilter = (label, expression) => ({
  label,
  type: 'date',
  default: null,
  expression: `${expression} <= ':value 23:59:59'`
})

export const campaignSelectFilter = (label = t('Campaign'), expression = 'entity.getCampaign().getId() == :value') => {
  const load = transient(() => loadCampaigns().then(rows => sorted(rows
    .filter(campaign => campaign?.id !== null && campaign?.id !== undefined)
    .map(campaign => ({
      value: String(campaign.id),
      label: `${campaign.name}${campaign.storeName ? ` · ${campaign.storeName}` : ` · ${t('Global')}`}${campaign.enabled === false ? ` · ${t('Disabled')}` : ''}`
    })))))
  return () => load().then(options => selectFilter(label, expression, options))
}

export const prizeSelectFilter = (label = t('Reusable prize'), expression = 'entity.getPrize().getId() == :value') => {
  const load = transient(() => loadPrizes().then(rows => sorted(rows
    .filter(prize => prize?.id !== null && prize?.id !== undefined)
    .map(prize => ({
      value: String(prize.id),
      label: `${prize.name}${prize.enabled === false ? ` · ${t('Disabled')}` : ''}`
    })))))
  return () => load().then(options => selectFilter(label, expression, options))
}

export const storeSelectFilter = (label = t('Store'), expression = 'entity.getStoreUuid() == :value') => {
  const load = transient(() => loadStores().then(rows => sorted(rows
    .filter(store => typeof store?.uuid === 'string' && store.uuid)
    .map(store => ({
      value: store.uuid,
      label: `${store.name || store.code || store.uuid}${store.code ? ` (${store.code})` : ''}`
    })))))
  return () => load().then(options => selectFilter(label, expression, options))
}

/** Award status is derived from physical items, redemption and expiry columns. */
export const awardStatusFilter = (now = new Date()) => {
  const expression = awardStatusExpression(now)
  return () => Promise.resolve(selectFilter(t('Status'), expression, [
    { value: 'completed', label: t('Completed') },
    { value: 'pending_redemption', label: t('Pending redemption') },
    { value: 'redeemed', label: t('Redeemed') },
    { value: 'expired', label: t('Expired') }
  ]))
}

export const probabilityModeFilter = (label = t('Probability mode')) => choiceFilter(label, "entity.getProbabilityMode() == ':value'", [
  { value: 'fixed', label: t('Fixed probability') },
  { value: 'weighted', label: t('Weighted probability') }
])

export const redemptionScopeFilter = (label = t('Redemption scope')) => choiceFilter(label, "entity.getRedemptionScope() == ':value'", [
  { value: 'issuer_store', label: t('Campaign store only') },
  { value: 'selected_stores', label: t('Selected stores') },
  { value: 'any_store', label: t('Any active store') }
])
