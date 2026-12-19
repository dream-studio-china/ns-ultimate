<template>
  <div class="lottery-store-field">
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
    <p v-if="error" class="lottery-field-error" role="alert">{{ error }}</p>
  </div>
</template>

<script>
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'

export default {
  name: 'LotteryStoreField',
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
      return this.stores
        .filter(store => typeof store?.uuid === 'string' && store.uuid)
        .map(store => ({
          value: store.uuid,
          label: `${store.name || store.code || store.uuid}${store.code ? ` (${store.code})` : ''}`
        }))
      if (this.selected && !options.some(option => option.value === this.selected)) {
        options.push({ value: this.selected, label: this.selected })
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
        this.stores = await fetchAllPages(request.get, apiPath(API_PREFIX, 'manage/stores'), { '@order': 'entity.name|ASC' }, 100)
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
.lottery-store-field { width: 100%; }
.lottery-store-field :deep(.el-select) { width: 100%; }
.lottery-field-error { margin: 6px 0 0; color: var(--el-color-danger); font-size: 12px; }
</style>
