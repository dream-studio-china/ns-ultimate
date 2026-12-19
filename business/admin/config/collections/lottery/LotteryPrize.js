import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import { textFilter, booleanFilter, choiceFilter } from '../../components/lottery/lottery-filters.mjs'
import LotteryPrizeItemsField from '../../components/lottery/LotteryPrizeItemsField.vue'
import LotteryPrizeItemsDisplay from '../../components/lottery/LotteryPrizeItemsDisplay.js'
import LotteryJsonDisplay from '../../components/lottery/LotteryJsonDisplay.vue'

const field = (property, label, extra = {}) => {
  const { field_options: fieldOptions = {}, ...rest } = extra
  return {
    property,
    label: t(label),
    field_options: { label: t(label), ...fieldOptions },
    ...rest
  }
}

export default {
  LotteryPrize: {
    entity: { name: 'LotteryPrize', prefix: '/api/v1/manage', plural: 'lottery-prizes' },
    form: {
      fields: [
        field('name', 'Name', { required: true }),
        field('description', 'Description', { type: 'text', required: false }),
        field('enabled', 'Enabled', { type: 'boolean', default_value: true }),
        field('rewardItems', 'Reward items', { component: LotteryPrizeItemsField, required: true })
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['batch_edit'],
      list_filter: {
        name: textFilter(t('Name'), "entity.getName() matches ':value'"),
        enabled: booleanFilter(t('Enabled')),
        rewardType: choiceFilter(t('Reward type'), "entity.getItems().getType() == ':value'", [
          { value: 'physical', label: t('Physical item') },
          { value: 'coupon', label: t('Coupon') }
        ])
      },
      list_display: [
        field('id', 'ID'),
        field('name', 'Name'),
        field('itemDescriptions', 'Reward items', { component: LotteryPrizeItemsDisplay }),
        field('enabled', 'Enabled'),
        field('usageCount', 'Campaign usage'),
        field('createdAt', 'Created at')
      ]
    },
    detail: {
      detail_display: [
        field('id', 'ID'),
        field('uuid', 'UUID'),
        field('name', 'Name'),
        field('description', 'Description', { full_width: true }),
        field('enabled', 'Enabled'),
        field('itemDescriptions', 'Reward items', { component: LotteryPrizeItemsDisplay, full_width: true }),
        field('items', 'Configuration', { component: LotteryJsonDisplay, full_width: true }),
        field('createdAt', 'Created at'),
        field('updatedAt', 'Updated at')
      ]
    }
  }
}
