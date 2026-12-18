<template>
  <div v-loading="loading" class="store-order-metadata">
    <OrderMetadata v-if="order" :record="order" />
    <p v-else-if="failed" class="store-order-metadata__error">{{ $t('Order metadata could not be loaded') }}</p>
    <p v-else-if="!loading" class="store-order-metadata__empty">{{ $t('No linked trade order') }}</p>
  </div>
</template>

<script>
import request from '@/utils/request'
import OrderMetadata from './OrderMetadata.vue'
import { manageOrderPath } from './order-replacement.mjs'

export default {
  name: 'StoreOrderMetadata',
  components: { OrderMetadata },
  props: {
    data: { type: [String, Number], default: '' },
    record: { type: Object, default: () => ({}) }
  },
  data() {
    return { order: null, loading: false, failed: false, requestSequence: 0 }
  },
  computed: {
    tradeOrderUuid() {
      return typeof this.record.tradeOrderUuid === 'string' ? this.record.tradeOrderUuid : ''
    }
  },
  watch: {
    tradeOrderUuid: {
      immediate: true,
      handler(value) {
        this.loadOrder(value)
      }
    }
  },
  methods: {
    async loadOrder(orderUuid) {
      const sequence = ++this.requestSequence
      this.order = null
      this.failed = false
      this.loading = false
      if (!orderUuid) return

      this.loading = true
      try {
        const response = await request.get(manageOrderPath(orderUuid))
        if (sequence === this.requestSequence) {
          this.order = response?.data && typeof response.data === 'object' ? response.data : null
          this.failed = !this.order
        }
      } catch {
        if (sequence === this.requestSequence) this.failed = true
      } finally {
        if (sequence === this.requestSequence) this.loading = false
      }
    }
  }
}
</script>

<style scoped>
.store-order-metadata {
  min-height: 40px;
}

.store-order-metadata__empty,
.store-order-metadata__error {
  margin: 0;
  color: var(--el-text-color-secondary);
}

.store-order-metadata__error {
  color: var(--el-color-danger);
}
</style>
