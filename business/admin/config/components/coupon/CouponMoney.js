import { defineComponent, h } from 'vue'

export default defineComponent({
  name: 'CouponMoney',
  props: {
    record: { type: Object, default: () => ({}) }
  },
  setup(props) {
    return () => {
      const amount = Number(props.record.discountAmount ?? 0)
      const currency = typeof props.record.currency === 'string' && props.record.currency ? props.record.currency : 'CNY'
      return h('span', Number.isFinite(amount) ? `${(amount / 100).toFixed(2)} ${currency}` : '—')
    }
  }
})
