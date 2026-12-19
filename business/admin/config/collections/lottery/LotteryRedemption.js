import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import LotteryItemSnapshotDisplay from '../../components/lottery/LotteryItemSnapshotDisplay.vue'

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
  field('awardUuid', 'Award UUID'),
  field('campaignUuid', 'Campaign UUID'),
  field('campaignName', 'Campaign'),
  field('prizeName', 'Prize'),
  field('userUuid', 'User UUID'),
  field('username', 'User'),
  field('storeUuid', 'Store UUID'),
  field('storeName', 'Store'),
  field('actorUuid', 'Operator UUID'),
  field('actorUsername', 'Operator'),
  field('commandUuid', 'Command UUID'),
  field('note', 'Note', { full_width: true }),
  field('itemSnapshot', 'Redeemed items', { component: LotteryItemSnapshotDisplay, full_width: true }),
  field('redeemedAt', 'Redeemed at')
]

export default {
  LotteryRedemption: {
    entity: { name: 'LotteryRedemption', prefix: '/api/v1/manage', plural: 'lottery-redemptions' },
    form: { fields: detailFields.map(item => ({ ...item })) },
    list: {
      query: orderByIdDesc,
      disabled_actions: readOnly,
      list_display: [
        field('id', 'ID'),
        field('campaignName', 'Campaign'),
        field('prizeName', 'Prize'),
        field('username', 'User'),
        field('storeName', 'Store'),
        field('actorUsername', 'Operator'),
        field('commandUuid', 'Command UUID'),
        field('note', 'Note'),
        field('redeemedAt', 'Redeemed at')
      ]
    },
    detail: { detail_display: detailFields }
  }
}
