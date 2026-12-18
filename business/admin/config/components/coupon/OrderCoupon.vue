<template>
  <span v-if="snapshot" class="order-coupon" :title="tooltip">
    <el-tag size="small" effect="plain" type="success">
      {{ snapshot.couponName || $t('Coupon') }} · {{ formatCouponMoney(snapshot) }}
    </el-tag>
  </span>
  <span v-else class="order-coupon__empty">{{ $t('No coupon used') }}</span>
</template>

<script>
import { couponTypeLabel, formatCouponMoney, orderCouponFromMetadata } from './order-coupon.mjs'

export default {
  name: 'OrderCoupon',
  props: {
    record: { type: Object, default: () => ({}) }
  },
  computed: {
    snapshot() {
      return orderCouponFromMetadata(this.record)
    },
    tooltip() {
      const snapshot = this.snapshot
      if (!snapshot) return ''
      return `${this.$t('Coupon')}: ${snapshot.couponName || snapshot.userCouponUuid}\n${couponTypeLabel(snapshot.type)}`
    }
  },
  methods: { formatCouponMoney }
}
</script>

<style scoped>
.order-coupon { display: inline-flex; align-items: center; }
.order-coupon__empty { color: var(--el-text-color-secondary); }
</style>
