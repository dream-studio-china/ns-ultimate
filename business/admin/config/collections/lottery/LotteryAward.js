import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import LotteryRedemptionAction from '../../components/lottery/LotteryRedemptionAction.vue'
import { textFilter, dateFromFilter, dateToFilter, campaignSelectFilter, awardStatusFilter, redemptionScopeFilter } from '../../components/lottery/lottery-filters.mjs'
import LotteryAwardStatusLabel from '../../components/lottery/LotteryAwardStatusLabel.js'
import LotteryRedemptionScopeLabel from '../../components/lottery/LotteryRedemptionScopeLabel.js'
import LotteryGrantsDisplay from '../../components/lottery/LotteryGrantsDisplay.vue'

const field = (property, label, extra = {}) => {
  const { field_options: fieldOptions = {}, ...rest } = extra
  return {
    property,
    label: t(label),
    field_options: { label: t(label), ...fieldOptions },
    ...rest
  }
}

const readOnly = ['new', 'edit', 'delete', 'batch_edit', 'batch_delete', 'export']

const detailFields = [
  field('id', 'ID'),
  field('uuid', 'UUID'),
  field('campaignUuid', 'Campaign UUID'),
  field('campaignName', 'Campaign'),
  field('drawUuid', 'Draw UUID'),
  field('campaignPrizeUuid', 'Campaign prize UUID'),
  field('userUuid', 'User UUID'),
  field('username', 'User'),
  field('prizeName', 'Prize'),
  field('prizeDescription', 'Prize description', { full_width: true }),
  field('status', 'Status', { component: LotteryAwardStatusLabel }),
  field('redemptionScope', 'Redemption scope', { component: LotteryRedemptionScopeLabel }),
  field('selectedStoreUuids', 'Selected stores', { type: 'json', full_width: true }),
  field('issuerStoreUuid', 'Issuer store UUID'),
  field('hasPhysical', 'Has physical'),
  field('redemptionCode', 'Redemption code'),
  field('expiresAt', 'Expires at'),
  field('businessDate', 'Business date'),
  field('createdAt', 'Created at'),
  field('redeemedAt', 'Redeemed at'),
  field('grants', 'Reward grants', { component: LotteryGrantsDisplay, full_width: true }),
  field('snapshot', 'Prize snapshot', { type: 'json', full_width: true }),
  field('redemption', 'Redemption', { type: 'json', full_width: true })
]

export default {
  LotteryAward: {
    entity: { name: 'LotteryAward', prefix: '/api/v1/manage', plural: 'lottery-awards' },
    form: { fields: detailFields.map(item => ({ ...item })) },
    list: {
      query: orderByIdDesc,
      disabled_actions: readOnly,
      actions: [{ name: 'lottery-award-redeem', position: 'top', component: LotteryRedemptionAction }],
      list_filter: {
        campaignId: campaignSelectFilter(t('Campaign')),
        user: textFilter(t('User'), "entity.getUser().getUsername() matches ':value'"),
        prizeName: textFilter(t('Prize'), "entity.getPrizeName() matches ':value'"),
        status: awardStatusFilter(),
        redemptionScope: redemptionScopeFilter(),
        redemptionCode: textFilter(t('Redemption code'), "entity.getRedemptionCode() matches ':value'"),
        createdFrom: dateFromFilter(t('Created from'), 'entity.getCreatedAt()'),
        createdTo: dateToFilter(t('Created to'), 'entity.getCreatedAt()')
      },
      list_display: [
        field('id', 'ID'),
        field('campaignName', 'Campaign'),
        field('prizeName', 'Prize'),
        field('username', 'User'),
        field('status', 'Status', { component: LotteryAwardStatusLabel }),
        field('redemptionCode', 'Redemption code'),
        field('expiresAt', 'Expires at'),
        field('businessDate', 'Business date'),
        field('createdAt', 'Created at'),
        field('redeemedAt', 'Redeemed at')
      ]
    },
    detail: { detail_display: detailFields }
  }
}
