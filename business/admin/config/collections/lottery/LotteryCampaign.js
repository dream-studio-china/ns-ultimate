import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import DateTimeField from '../../components/common/DateTimeField.vue'
import { textFilter, booleanFilter, choiceFilter, storeSelectFilter, probabilityModeFilter } from '../../components/lottery/lottery-filters.mjs'
import LotteryStoreField from '../../components/lottery/LotteryStoreField.vue'
import LotteryTimezoneField from '../../components/lottery/LotteryTimezoneField.vue'
import LotteryStoresField from '../../components/lottery/LotteryStoresField.vue'
import LotteryModeLabel from '../../components/lottery/LotteryModeLabel.js'
import LotteryRedemptionScopeLabel from '../../components/lottery/LotteryRedemptionScopeLabel.js'
import LotteryCampaignSummaryAction from '../../components/lottery/LotteryCampaignSummaryAction.vue'
import LotteryProbabilityPreviewAction from '../../components/lottery/LotteryProbabilityPreviewAction.vue'

const field = (property, label, extra = {}) => {
  const { field_options: fieldOptions = {}, ...rest } = extra
  return {
    property,
    label: t(label),
    field_options: { label: t(label), ...fieldOptions },
    ...rest
  }
}

const probabilityOptions = [
  { value: 'fixed', label: t('Fixed probability') },
  { value: 'weighted', label: t('Weighted probability') }
]

const dateTimeField = typeof DateTimeField === 'undefined' ? undefined : DateTimeField

const scopeOptions = [
  { value: 'issuer_store', label: t('Campaign store only') },
  { value: 'selected_stores', label: t('Selected stores') },
  { value: 'any_store', label: t('Any active store') }
]

export default {
  LotteryCampaign: {
    entity: { name: 'LotteryCampaign', prefix: '/api/v1/manage', plural: 'lottery-campaigns' },
    form: {
      fields: [
        field('name', 'Name', { required: true }),
        field('description', 'Description', { type: 'text', required: false }),
        field('storeUuid', 'Store', { component: LotteryStoreField, required: false }),
        field('timezone', 'Timezone', { component: LotteryTimezoneField, required: true, default_value: 'Asia/Shanghai' }),
        field('startAt', 'Start time', { type: 'datetime', component: dateTimeField, required: false }),
        field('endAt', 'End time', { type: 'datetime', component: dateTimeField, required: false }),
        field('enabled', 'Enabled', { type: 'boolean', default_value: false }),
        field('probabilityMode', 'Probability mode', { type: 'select', required: true, default_value: 'fixed', type_options: { options: probabilityOptions } }),
        field('noPrizeWeight', 'No-prize weight', { type: 'integer', required: false, default_value: 0, help: t('Weight help') }),
        field('perUserTotalLimit', 'Per-user total draws', { type: 'integer', required: false }),
        field('perUserDailyLimit', 'Per-user daily draws', { type: 'integer', required: false }),
        field('defaultRedemptionMode', 'Default redemption scope', { type: 'select', required: true, default_value: 'any_store', type_options: { options: scopeOptions } }),
        field('defaultRedemptionStoreUuids', 'Selected stores', { component: LotteryStoresField, required: false })
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['batch_edit'],
      actions: [
        { name: 'lottery-campaign-statistics', position: 'top', component: LotteryCampaignSummaryAction },
        { name: 'lottery-probability-preview', position: 'top', component: LotteryProbabilityPreviewAction }
      ],
      list_filter: {
        name: textFilter(t('Name'), "entity.getName() matches ':value'"),
        storeUuid: storeSelectFilter(t('Store'), "entity.getStore().getUuid() == ':value'"),
        timezone: textFilter(t('Timezone'), "entity.getTimezone() matches ':value'"),
        enabled: booleanFilter(t('Enabled')),
        probabilityMode: probabilityModeFilter(),
        defaultRedemptionMode: choiceFilter(t('Default redemption scope'), "entity.getDefaultRedemptionMode() == ':value'", scopeOptions)
      },
      list_display: [
        field('id', 'ID'),
        field('name', 'Name'),
        field('storeName', 'Store'),
        field('timezone', 'Timezone'),
        field('startAt', 'Start time'),
        field('endAt', 'End time'),
        field('probabilityMode', 'Probability mode', { component: LotteryModeLabel }),
        field('enabled', 'Enabled'),
        field('prizeCount', 'Prize entries'),
        field('createdAt', 'Created at')
      ]
    },
    detail: {
      detail_display: [
        field('id', 'ID'),
        field('uuid', 'UUID'),
        field('name', 'Name'),
        field('description', 'Description', { full_width: true }),
        field('storeUuid', 'Store UUID'),
        field('storeName', 'Store'),
        field('storeCode', 'Store code'),
        field('timezone', 'Timezone'),
        field('startAt', 'Start time'),
        field('endAt', 'End time'),
        field('enabled', 'Enabled'),
        field('probabilityMode', 'Probability mode', { component: LotteryModeLabel }),
        field('noPrizeWeight', 'No-prize weight'),
        field('perUserTotalLimit', 'Per-user total limit'),
        field('perUserDailyLimit', 'Per-user daily limit'),
        field('defaultRedemptionMode', 'Default redemption scope', { component: LotteryRedemptionScopeLabel }),
        field('defaultRedemptionStoreUuids', 'Selected stores', { type: 'json', full_width: true }),
        field('createdAt', 'Created at'),
        field('updatedAt', 'Updated at')
      ]
    }
  }
}
