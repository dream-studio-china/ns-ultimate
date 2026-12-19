import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import LotteryDrawResultLabel from '../../components/lottery/LotteryDrawResultLabel.js'
import LotteryModeLabel from '../../components/lottery/LotteryModeLabel.js'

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
  field('campaignPrizeUuid', 'Campaign prize UUID'),
  field('prizeName', 'Prize'),
  field('userUuid', 'User UUID'),
  field('username', 'User'),
  field('storeUuid', 'Store UUID'),
  field('commandUuid', 'Command UUID'),
  field('result', 'Result', { component: LotteryDrawResultLabel }),
  field('probabilityMode', 'Probability mode', { component: LotteryModeLabel }),
  field('roll', 'Roll'),
  field('totalWeight', 'Total weight'),
  field('selectedWeight', 'Selected weight'),
  field('businessDate', 'Business date'),
  field('drawnAt', 'Drawn at'),
  field('award', 'Award', { type: 'json', full_width: true })
]

export default {
  LotteryDraw: {
    entity: { name: 'LotteryDraw', prefix: '/api/v1/manage', plural: 'lottery-draws' },
    form: { fields: detailFields.map(item => ({ ...item })) },
    list: {
      query: orderByIdDesc,
      disabled_actions: readOnly,
      list_display: [
        field('id', 'ID'),
        field('campaignName', 'Campaign'),
        field('prizeName', 'Prize'),
        field('username', 'User'),
        field('result', 'Result', { component: LotteryDrawResultLabel }),
        field('probabilityMode', 'Probability mode', { component: LotteryModeLabel }),
        field('roll', 'Roll'),
        field('totalWeight', 'Total weight'),
        field('selectedWeight', 'Selected weight'),
        field('storeUuid', 'Store UUID'),
        field('businessDate', 'Business date'),
        field('drawnAt', 'Drawn at')
      ]
    },
    detail: { detail_display: detailFields }
  }
}
