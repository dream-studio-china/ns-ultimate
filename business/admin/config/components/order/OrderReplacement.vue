<template>
  <div class="order-replacement">
    <template v-if="relationship?.valid">
      <div class="order-replacement__summary">
        <el-tag type="warning" effect="plain">{{ $t('Replacement order') }}</el-tag>
        <span>{{ $t('The current order replaced another order') }}</span>
      </div>

      <el-descriptions :column="2" size="small" border>
        <el-descriptions-item :label="$t('Original order UUID')" :span="2">
          <code class="order-replacement__uuid">{{ relationship.replacedOrderUuid }}</code>
        </el-descriptions-item>
        <template v-if="originalOrder">
          <el-descriptions-item :label="$t('Original order status')">{{ statusText }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Original order amount')">{{ originalAmount }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Original order created at')" :span="2">{{ originalCreatedAt }}</el-descriptions-item>
        </template>
      </el-descriptions>

      <p v-if="loading" class="order-replacement__hint">{{ $t('Loading original order') }}</p>
      <p v-else-if="loadFailed" class="order-replacement__error">{{ $t('Original order details could not be loaded') }}</p>
    </template>
    <div v-else class="order-replacement__summary">
      <el-tag type="info" effect="plain">{{ $t('Regular order') }}</el-tag>
      <span>{{ relationship ? $t('Invalid replacement order link') : $t('The current order was not created by replacing another order') }}</span>
    </div>
  </div>
</template>

<script>
import request from '@/utils/request'
import { formatMoney } from './order-refund.mjs'
import { manageOrderPath, replacementOrderFromMetadata } from './order-replacement.mjs'

const STATUS_TRANSLATIONS = {
  draft: 'Draft',
  pending: 'Pending',
  confirmed: 'Confirmed',
  paid: 'Paid',
  fulfilled: 'Fulfilled',
  completed: 'Completed',
  cancelled: 'Cancelled',
  refunded: 'Refunded'
}

export default {
  name: 'OrderReplacement',
  props: {
    data: { type: [Object, String, Array], default: null },
    record: { type: Object, default: () => ({}) }
  },
  data() {
    return {
      originalOrder: null,
      loading: false,
      loadFailed: false,
      requestSequence: 0
    }
  },
  computed: {
    relationship() {
      return replacementOrderFromMetadata(this.record)
    },
    replacedOrderUuid() {
      return this.relationship?.valid ? this.relationship.replacedOrderUuid : ''
    },
    statusText() {
      const status = this.originalOrder?.status
      if (!status) return this.$t('Not recorded')
      const key = STATUS_TRANSLATIONS[status]
      return key ? this.$t(key) : status
    },
    originalAmount() {
      const amount = Number(this.originalOrder?.totalAmount)
      if (!Number.isFinite(amount)) return this.$t('Not recorded')
      return formatMoney(amount, this.originalOrder?.currency || 'CNY')
    },
    originalCreatedAt() {
      return this.formatDateTime(this.originalOrder?.createdAt)
    }
  },
  watch: {
    replacedOrderUuid: {
      immediate: true,
      handler(value) {
        this.loadOriginalOrder(value)
      }
    }
  },
  methods: {
    async loadOriginalOrder(orderUuid) {
      const sequence = ++this.requestSequence
      this.originalOrder = null
      this.loadFailed = false
      this.loading = false
      if (!orderUuid) return

      this.loading = true
      try {
        const response = await request.get(manageOrderPath(orderUuid))
        if (sequence === this.requestSequence) {
          this.originalOrder = response?.data && typeof response.data === 'object' ? response.data : null
          this.loadFailed = !this.originalOrder
        }
      } catch {
        if (sequence === this.requestSequence) this.loadFailed = true
      } finally {
        if (sequence === this.requestSequence) this.loading = false
      }
    },
    formatDateTime(value) {
      if (!value) return this.$t('Not recorded')
      const date = new Date(value)
      return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
    }
  }
}
</script>

<style scoped>
.order-replacement {
  display: grid;
  gap: 10px;
}

.order-replacement__summary {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.order-replacement__uuid {
  word-break: break-all;
}

.order-replacement__hint,
.order-replacement__error {
  margin: 0;
  font-size: 12px;
}

.order-replacement__hint {
  color: var(--el-text-color-secondary);
}

.order-replacement__error {
  color: var(--el-color-danger);
}
</style>
