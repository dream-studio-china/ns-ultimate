import { defineComponent, h } from 'vue'
import { t } from '@/i18n'

export default defineComponent({
  name: 'CouponIssuanceChannels',
  props: {
    record: { type: Object, default: () => ({}) }
  },
  setup(props) {
    return () => {
      const channels = Array.isArray(props.record.issuanceChannels) ? props.record.issuanceChannels : ['self_claim', 'admin']
      const labels = channels.map(channel => channel === 'admin' ? t('Admin issue') : (channel === 'self_claim' ? t('Self claim') : (channel === 'lottery' ? t('Lottery issue') : channel)))
      return h('span', labels.join(', ') || '-')
    }
  }
})
