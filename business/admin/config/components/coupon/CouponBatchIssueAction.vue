<template>
  <el-button type="primary" icon="el-icon-plus" plain @click="open">{{ $t('Batch issue coupons') }}</el-button>
  <el-dialog v-model="visible" :title="$t('Batch issue coupons')" width="min(580px, 94vw)" append-to-body align-center destroy-on-close>
    <div class="coupon-batch">
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      <label class="coupon-batch__field">
        <span>{{ $t('Coupon') }}</span>
        <el-select v-model="couponId" filterable clearable :loading="loadingCoupons" :placeholder="$t('Select coupon')">
          <el-option
            v-for="coupon in couponOptions"
            :key="coupon.id"
            :value="coupon.id"
            :label="coupon.enabled === false ? `${coupon.name} · ${$t('Disabled')}` : coupon.name"
            :disabled="coupon.enabled === false"
          />
        </el-select>
      </label>
      <label class="coupon-batch__field">
        <span>{{ $t('Users') }}</span>
        <CouponUserSelect v-model="userUuids" />
      </label>
      <p class="coupon-batch__hint">{{ $t('Selected users: {0} / {1}', [uuids.length, 100]) }}</p>
    </div>
    <template #footer>
      <el-button :disabled="submitting" @click="visible = false">{{ $t('Cancel') }}</el-button>
      <el-button type="primary" :loading="submitting" :disabled="!couponId || !uuids.length || uuids.length > 100" @click="submit">{{ $t('Batch issue coupons') }}</el-button>
    </template>
  </el-dialog>
</template>

<script>
import { createUiFeedback } from '@/easyadmin/ui/vue/feedback'
import { t } from '@/i18n'
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'
import CouponUserSelect from './CouponUserSelect.vue'

const couponEndpoint = apiPath(API_PREFIX, 'manage/coupons')

export default {
  name: 'CouponBatchIssueAction',
  components: { CouponUserSelect },
  props: { refresh: { type: Function, default: () => {} } },
  data() {
    return {
      visible: false,
      loadingCoupons: false,
      submitting: false,
      error: '',
      coupons: [],
      couponId: null,
      userUuids: []
    }
  },
  computed: {
    uuids() {
      return [...new Set((Array.isArray(this.userUuids) ? this.userUuids : [])
        .filter(value => typeof value === 'string' && value)
        .map(value => value.toLowerCase()))]
    },
    couponOptions() {
      return this.coupons
        .filter(coupon => coupon?.id !== null && coupon?.id !== undefined)
        .slice()
        .sort((left, right) => String(left.name).localeCompare(String(right.name)))
    }
  },
  methods: {
    async open() {
      this.visible = true
      this.error = ''
      this.couponId = null
      this.userUuids = []
      if (this.coupons.length) return
      this.loadingCoupons = true
      try {
        this.coupons = await fetchAllPages(request.get, couponEndpoint, { '@order': 'entity.id|DESC' })
      } catch (cause) {
        this.error = t(cause.response?.data?.message || cause.message || 'Failed to load coupons')
      } finally {
        this.loadingCoupons = false
      }
    },
    async submit() {
      if (this.submitting || !this.couponId || !this.uuids.length || this.uuids.length > 100) return
      this.submitting = true
      this.error = ''
      try {
        await request.post(`/api/v1/manage/coupons/${this.couponId}/issue`, { userUuids: this.uuids })
        createUiFeedback().success(t('Coupon issued to {0} user(s)', { count: this.uuids.length }))
        this.visible = false
        this.refresh()
      } catch (cause) {
        this.error = t(cause.response?.data?.message || cause.message || 'Coupon issue failed')
      } finally {
        this.submitting = false
      }
    }
  }
}
</script>

<style scoped>
.coupon-batch { display: flex; flex-direction: column; gap: 12px; }
.coupon-batch__field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.coupon-batch__field :deep(.el-select) { width: 100%; }
.coupon-batch__hint { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; }
</style>
