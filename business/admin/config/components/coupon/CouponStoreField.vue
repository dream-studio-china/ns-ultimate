<template>
  <div class="coupon-store-field">
    <el-select
      :model-value="selected"
      filterable
      clearable
      :loading="loading"
      :placeholder="$t('Select store')"
      @update:model-value="update"
    >
      <el-option :label="$t('Global')" value="" />
      <el-option v-for="option in options" :key="option.value" :value="option.value" :label="option.label" />
    </el-select>
    <p v-if="error" class="coupon-store-field__error" role="alert">{{ error }}</p>
  </div>
</template>

<script>
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'

const storeEndpoint = apiPath(API_PREFIX, 'manage/stores')

export default {
  name: 'CouponStoreField',
  props: {
    form: { type: Object, required: true },
    property: { type: String, required: true }
  },
  data() {
    return { stores: [], loading: false, error: '' }
  },
  computed: {
    selected() {
      return typeof this.form[this.property] === 'string' ? this.form[this.property] : ''
    },
    options() {
      const options = this.stores
        .filter(store => typeof store?.code === 'string' && store.code.trim())
        .map(store => ({
          value: store.code.trim(),
          label: `${store.name || store.code} (${store.code.trim()})`
        }))
      const code = this.selected.trim()
      if (code && !options.some(option => option.value === code)) {
        options.unshift({ value: code, label: code })
      }
      return options.sort((left, right) => left.label.localeCompare(right.label))
    }
  },
  created() {
    this.loadStores()
  },
  methods: {
    update(value) {
      this.form[this.property] = typeof value === 'string' ? value.trim() : ''
    },
    async loadStores() {
      this.loading = true
      this.error = ''
      try {
        this.stores = await fetchAllPages(request.get, storeEndpoint, { '@order': 'entity.name|ASC' })
      } catch (cause) {
        this.error = t(cause.response?.data?.message || cause.message || 'Failed to load stores')
      } finally {
        this.loading = false
      }
    }
  }
}
</script>

<style scoped>
.coupon-store-field { width: 100%; }
.coupon-store-field :deep(.el-select) { width: 100%; }
.coupon-store-field__error {
  margin: 6px 0 0;
  color: var(--el-color-danger);
  font-size: 12px;
}
</style>
