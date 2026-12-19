<template>
  <div class="lottery-stores-field">
    <el-select
      :model-value="selected"
      multiple
      filterable
      clearable
      collapse-tags
      collapse-tags-tooltip
      :loading="loading"
      :placeholder="$t('Select stores')"
      @update:model-value="update"
    >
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
  name: 'LotteryStoresField',
  props: {
    form: { type: Object, required: true },
    property: { type: String, required: true }
  },
  data() {
    return { stores: [], loading: false, error: '' }
  },
  computed: {
    selected() {
      return Array.isArray(this.form[this.property])
        ? this.form[this.property].filter(value => typeof value === 'string' && value)
        : []
    },
    options() {
      const options = this.stores
        .filter(store => typeof store?.uuid === 'string' && store.uuid)
        .map(store => ({
          value: store.uuid,
          label: `${store.name || store.code || store.uuid}${store.code ? ` (${store.code})` : ''}`
        }))
      for (const value of this.selected) {
        if (!options.some(option => option.value === value)) {
          options.push({ value, label: value })
        }
      }
      return options.sort((left, right) => left.label.localeCompare(right.label))
    }
  },
  created() {
    this.loadStores()
  },
  methods: {
    update(value) {
      this.form[this.property] = Array.isArray(value) ? [...new Set(value.filter(item => typeof item === 'string' && item))] : []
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
.lottery-stores-field { width: 100%; }
.lottery-stores-field :deep(.el-select) { width: 100%; }
.lottery-field-error { margin: 6px 0 0; color: var(--el-color-danger); font-size: 12px; }
</style>
