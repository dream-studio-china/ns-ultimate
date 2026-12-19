import { defineComponent, h } from 'vue'

export default defineComponent({
  name: 'LotteryPrizeItemsDisplay',
  props: {
    data: { type: Array, default: () => [] },
    record: { type: Object, default: () => ({}) }
  },
  setup(props) {
    return () => {
      const items = Array.isArray(props.data) ? props.data : []
      const labels = items.map(item => item?.display || (item?.label ? `${item.label} × ${item.quantity ?? 1}` : ''))
        .filter(Boolean)
      return h('span', labels.join(', ') || '-')
    }
  }
})
