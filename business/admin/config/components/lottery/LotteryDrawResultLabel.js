import { defineComponent, h } from 'vue'
import { t } from '@/i18n'

export default defineComponent({
  name: 'LotteryDrawResultLabel',
  props: {
    data: { type: String, default: '' },
    record: { type: Object, default: () => ({}) }
  },
  setup(props) {
    return () => h('span', props.data === 'prize' ? t('Prize') : (props.data === 'no_prize' ? t('No prize') : (props.data || '-')))
  }
})
