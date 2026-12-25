import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import DateTimeField from '../../components/common/DateTimeField.vue'
import { textFilter, booleanFilter, campaignSelectFilter, prizeSelectFilter, redemptionScopeFilter } from '../../components/lottery/lottery-filters.mjs'
import LotteryCampaignSelectField from '../../components/lottery/LotteryCampaignSelectField.vue'
import LotteryPrizeSelectField from '../../components/lottery/LotteryPrizeSelectField.vue'
import LotteryStoresField from '../../components/lottery/LotteryStoresField.vue'
import LotteryRedemptionScopeLabel from '../../components/lottery/LotteryRedemptionScopeLabel.js'

const field = (property, label, extra = {}) => {
  const { field_options: fieldOptions = {}, ...rest } = extra
  return {
    property,
    label: t(label),
    field_options: { label: t(label), ...fieldOptions },
    ...rest
  }
}

const scopeOptions = [
  { value: 'issuer_store', label: t('Campaign store only') },
  { value: 'selected_stores', label: t('Selected stores') },
  { value: 'any_store', label: t('Any active store') }
]

const dateTimeField = typeof DateTimeField === 'undefined' ? undefined : DateTimeField

export default {
  LotteryCampaignPrize: {
    entity: { name: 'LotteryCampaignPrize', prefix: '/api/v1/manage', plural: 'lottery-campaign-prizes' },
    form: {
      fields: [
        field('campaignId', 'Campaign', { component: LotteryCampaignSelectField, required: true }),
        field('prizeId', 'Reusable prize', { component: LotteryPrizeSelectField, required: true }),
        field('displayName', 'Display name', { required: true }),
        field('enabled', 'Enabled', { type: 'boolean', default_value: true }),
        field('sortOrder', 'Sort order', { type: 'integer', default_value: 0 }),
        field('weight', 'Weight', { type: 'integer', required: true, default_value: 1000000, help: t('Weight help') }),
        field('totalLimit', 'Total limit', { type: 'integer', required: false }),
        field('dailyLimit', 'Daily limit', { type: 'integer', required: false }),
        field('perUserTotalLimit', 'Per-user total limit', { type: 'integer', required: false }),
        field('perUserDailyLimit', 'Per-user daily limit', { type: 'integer', required: false }),
        field('availableFrom', 'Available from', { type: 'datetime', component: dateTimeField, required: false }),
        field('availableUntil', 'Available until', { type: 'datetime', component: dateTimeField, required: false }),
        field('redemptionScope', 'Redemption scope', { type: 'select', required: true, default_value: 'any_store', type_options: { options: scopeOptions } }),
        field('selectedStoreUuids', 'Selected stores', { component: LotteryStoresField, required: false }),
        field('redeemValidDays', 'Redeem within days', { type: 'integer', required: false }),
        field('redeemValidUntil', 'Redeem before', { type: 'datetime', component: dateTimeField, required: false })
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['batch_edit'],
      list_filter: {
        campaignId: campaignSelectFilter(t('Campaign')),
        prizeId: prizeSelectFilter(t('Reusable prize')),
        displayName: textFilter(t('Display name'), "entity.getDisplayName() matches ':value'"),
        enabled: booleanFilter(t('Enabled')),
        redemptionScope: redemptionScopeFilter()
      },
      list_display: [
        field('id', 'ID'),
        field('campaignName', 'Campaign'),
        field('prizeName', 'Prize library'),
        field('displayName', 'Display name'),
        field('weight', 'Weight'),
        field('awardedCount', 'Awarded count'),
        field('totalLimit', 'Total limit'),
        field('redemptionScope', 'Redemption scope', { component: LotteryRedemptionScopeLabel }),
        field('enabled', 'Enabled'),
        field('updatedAt', 'Updated at')
      ]
    },
    detail: {
      detail_display: [
        field('id', 'ID'),
        field('uuid', 'UUID'),
        field('campaignId', 'Campaign ID'),
        field('campaignUuid', 'Campaign UUID'),
        field('campaignName', 'Campaign'),
        field('prizeId', 'Prize ID'),
        field('prizeUuid', 'Prize UUID'),
        field('prizeName', 'Prize library'),
        field('prizeDescription', 'Prize description'),
        field('prizeEnabled', 'Prize enabled'),
        field('displayName', 'Display name'),
        field('enabled', 'Enabled'),
        field('sortOrder', 'Sort order'),
        field('weight', 'Weight'),
        field('totalLimit', 'Total limit'),
        field('dailyLimit', 'Daily limit'),
        field('perUserTotalLimit', 'Per-user total limit'),
        field('perUserDailyLimit', 'Per-user daily limit'),
        field('awardedCount', 'Awarded count'),
        field('remaining', 'Remaining'),
        field('availableFrom', 'Available from'),
        field('availableUntil', 'Available until'),
        field('redemptionScope', 'Redemption scope', { component: LotteryRedemptionScopeLabel }),
        field('selectedStoreUuids', 'Selected stores', { type: 'json', full_width: true }),
        field('redeemValidDays', 'Redeem within days'),
        field('redeemValidUntil', 'Redeem before'),
        field('items', 'Reward items', { type: 'json', full_width: true }),
        field('createdAt', 'Created at'),
        field('updatedAt', 'Updated at')
      ]
    }
  }
}
