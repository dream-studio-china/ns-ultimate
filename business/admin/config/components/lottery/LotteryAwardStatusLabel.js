import { defineComponent, h } from 'vue'
import { t } from '@/i18n'

const LABELS = {
  completed: 'Completed',
  pending_redemption: 'Pending redemption',
  redeemed: 'Redeemed',
  expired: 'Expired'
}

export default defineComponent({
  name: 'LotteryAwardStatusLabel',
  props: {
    data: { type: String, default: '' },
    record: { type: Object, default: () => ({}) }
  },
  setup(props) {
    return () => {
      const value = props.data
      return h('span', LABELS[value] ? t(LABELS[value]) : (value || '-'))
    }
  }
})
