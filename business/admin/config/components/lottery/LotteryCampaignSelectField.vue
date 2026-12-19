<template>
  <div class="lottery-campaign-select-field">
    <el-select
      :model-value="selected"
      filterable
      clearable
      :loading="loading"
      :placeholder="$t('Select campaign')"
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
  name: 'LotteryCampaignSelectField',
  props: {
    form: { type: Object, required: true },
    property: { type: String, required: true }
  },
  data() {
    return { campaigns: [], loading: false, error: '' }
  },
  computed: {
    selected() {
      const value = this.form[this.property]
      return value === null || value === undefined || value === '' ? '' : Number(value)
    },
    options() {
      const options = this.campaigns
        .filter(campaign => campaign?.id !== null && campaign?.id !== undefined)
        .map(campaign => ({
          value: Number(campaign.id),
          label: `${campaign.name}${campaign.storeName ? ` · ${campaign.storeName}` : ` · ${t('Global')}`}${campaign.enabled === false ? ` · ${t('Disabled')}` : ''}`
        }))
        .sort((left, right) => left.label.localeCompare(right.label))
      if (this.selected !== '' && !options.some(option => option.value === this.selected)) {
        options.push({ value: this.selected, label: `#${this.selected}` })
      }
      return options
    }
  },
  created() {
    this.loadOptions()
  },
  methods: {
    update(value) {
      this.form[this.property] = value === '' || value === undefined || value === null ? null : Number(value)
    },
    async loadOptions() {
      this.loading = true
      this.error = ''
      try {
        this.campaigns = await fetchAllPages(request.get, apiPath(API_PREFIX, 'manage/lottery-campaigns'), { '@order': 'entity.id|DESC' }, 100)
      } catch (cause) {
        this.error = t(cause.response?.data?.message || cause.message || 'Failed to load campaigns')
      } finally {
        this.loading = false
      }
    }
  }
}
</script>

<style scoped>
.lottery-campaign-select-field { width: 100%; }
.lottery-campaign-select-field :deep(.el-select) { width: 100%; }
.lottery-field-error { margin: 6px 0 0; color: var(--el-color-danger); font-size: 12px; }
</style>
