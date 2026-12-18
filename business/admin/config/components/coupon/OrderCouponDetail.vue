<template>
  <div class="order-coupon-detail">
    <template v-if="snapshot">
      <el-descriptions :column="2" border size="small">
        <el-descriptions-item :label="$t('Coupon')">{{ snapshot.couponName || '-' }}</el-descriptions-item>
        <el-descriptions-item :label="$t('Coupon amount')">{{ formatCouponMoney(snapshot) }}</el-descriptions-item>
        <el-descriptions-item :label="$t('Type')">{{ $t(couponTypeLabel(snapshot.type)) }}</el-descriptions-item>
        <el-descriptions-item :label="$t('User coupon UUID')">{{ snapshot.userCouponUuid }}</el-descriptions-item>
      </el-descriptions>
      <p class="order-coupon-detail__hint">
        {{ $t('Coupon snapshot hint') }}
        <template v-if="recordedAt"> · {{ $t('Recorded at') }} {{ recordedAt }}</template>
      </p>
    </template>
    <p v-else class="order-coupon-detail__empty">{{ $t('No coupon used') }}</p>
  </div>
</template>

<script>
import { couponTypeLabel, formatCouponMoney, formatCouponRecordedAt, orderCouponFromMetadata } from './order-coupon.mjs'

export default {
  name: 'OrderCouponDetail',
  props: {
    record: { type: Object, default: () => ({}) }
  },
  computed: {
    snapshot() {
      return orderCouponFromMetadata(this.record)
    },
    recordedAt() {
      return formatCouponRecordedAt(this.snapshot?.recordedAt)
    }
  },
  methods: { couponTypeLabel, formatCouponMoney }
}
</script>

<style scoped>
.order-coupon-detail__empty, .order-coupon-detail__hint { margin: 0; color: var(--el-text-color-secondary); }
.order-coupon-detail__hint { margin-top: 8px; font-size: 12px; }
</style>
