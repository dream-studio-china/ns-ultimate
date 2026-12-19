import { defineComponent, h } from 'vue'
import { t } from '@/i18n'

export default defineComponent({
  name: 'CouponClaimSource',
  props: {
    record: { type: Object, default: () => ({}) }
  },
  setup(props) {
    return () => {
      const source = props.record.source
      const label = source === 'admin'
        ? t('Admin issue')
        : (source === 'claim' ? t('Self claim') : (source === 'lottery' ? t('Lottery issue') : String(source || '-')))
      return h('span', label)
    }
  }
})
