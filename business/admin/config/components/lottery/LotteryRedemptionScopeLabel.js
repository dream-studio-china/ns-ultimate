import { defineComponent, h } from 'vue'
import { t } from '@/i18n'

export default defineComponent({
  name: 'LotteryRedemptionScopeLabel',
  props: {
    data: { type: String, default: '' },
    record: { type: Object, default: () => ({}) }
  },
  setup(props) {
    return () => {
      const value = props.data
      const label = value === 'issuer_store'
        ? t('Campaign store only')
        : (value === 'selected_stores' ? t('Selected stores') : (value === 'any_store' ? t('Any active store') : (value || '-')))
      return h('span', label)
    }
  }
})
