<template>
  <div class="coupon-select-field">
    <el-select
      :model-value="selected"
      filterable
      clearable
      :loading="loading"
      :placeholder="$t('Select coupon')"
      @update:model-value="update"
    >
      <el-option
        v-for="option in options"
        :key="option.value"
        :value="option.value"
        :label="option.label"
      />
    </el-select>
    <p v-if="error" class="coupon-select-field__error" role="alert">{{ error }}</p>
  </div>
</template>

<script>
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'

const couponEndpoint = apiPath(API_PREFIX, 'manage/coupons')

export default {
  name: 'CouponSelectField',
  props: {
    form: { type: Object, required: true },
    property: { type: String, required: true }
  },
  data() {
    return { coupons: [], loading: false, error: '' }
  },
  computed: {
    selected() {
      const value = this.form[this.property]
      return value === null || value === undefined || value === '' ? '' : Number(value)
    },
    options() {
      const options = this.coupons
        .filter(coupon => coupon?.id !== null && coupon?.id !== undefined)
        .map(coupon => ({
          value: Number(coupon.id),
          label: `${coupon.name}${coupon.enabled === false ? ` · ${t('Disabled')}` : ''}`
        }))
        .sort((left, right) => left.label.localeCompare(right.label))
      if (this.selected !== '' && !options.some(option => option.value === this.selected)) {
        options.push({ value: this.selected, label: `#${this.selected}` })
      }
      return options
    }
  },
  created() {
    this.loadCoupons()
  },
  methods: {
    update(value) {
      this.form[this.property] = value === '' || value === undefined || value === null ? null : Number(value)
    },
    async loadCoupons() {
      this.loading = true
      this.error = ''
      try {
        this.coupons = await fetchAllPages(request.get, couponEndpoint, { '@order': 'entity.id|DESC' })
      } catch (cause) {
        this.error = t(cause.response?.data?.message || cause.message || 'Failed to load coupons')
      } finally {
        this.loading = false
      }
    }
  }
}
</script>

<style scoped>
.coupon-select-field { width: 100%; }
.coupon-select-field :deep(.el-select) { width: 100%; }
.coupon-select-field__error {
  margin: 6px 0 0;
  color: var(--el-color-danger);
  font-size: 12px;
}
</style>
