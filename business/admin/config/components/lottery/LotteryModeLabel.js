import { defineComponent, h } from 'vue'
import { t } from '@/i18n'

export default defineComponent({
  name: 'LotteryModeLabel',
  props: {
    data: { type: String, default: '' },
    record: { type: Object, default: () => ({}) }
  },
  setup(props) {
    return () => {
      const value = props.data
      const label = value === 'weighted' ? t('Weighted probability') : (value === 'fixed' ? t('Fixed probability') : (value || '-'))
      return h('span', label)
    }
  }
})
