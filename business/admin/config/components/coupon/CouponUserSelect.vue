<template>
  <div class="coupon-user-select">
    <el-select
      :model-value="normalized"
      :multiple="multiple"
      filterable
      clearable
      collapse-tags
      collapse-tags-tooltip
      :loading="loading"
      :placeholder="placeholder || $t('Select users')"
      @update:model-value="update"
    >
      <el-option v-for="option in options" :key="option.value" :value="option.value" :label="option.label" />
    </el-select>
    <p v-if="error" class="coupon-user-select__error" role="alert">{{ error }}</p>
  </div>
</template>

<script>
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'

const usersEndpoint = apiPath(API_PREFIX, 'manage/users')

export default {
  name: 'CouponUserSelect',
  props: {
    modelValue: { type: [Array, String], default: () => [] },
    multiple: { type: Boolean, default: true },
    excludeUuids: { type: Array, default: () => [] },
    placeholder: { type: String, default: '' }
  },
  emits: ['update:modelValue'],
  data() {
    return { users: [], loading: false, error: '' }
  },
  computed: {
    normalized() {
      if (this.multiple) return Array.isArray(this.modelValue) ? this.modelValue : []
      return typeof this.modelValue === 'string' ? this.modelValue : ''
    },
    excluded() {
      return new Set((Array.isArray(this.excludeUuids) ? this.excludeUuids : []).map(value => String(value).toLowerCase()))
    },
    options() {
      const options = this.users
        .filter(user => typeof user?.uuid === 'string' && user.uuid)
        .map(user => {
          const name = String(user.username || user.__toString || user.email || user.uuid).trim()
          return Object.freeze({
            value: user.uuid.toLowerCase(),
            label: `${name} · ${user.uuid.toLowerCase()}`
          })
        })
        .filter(option => !this.excluded.has(option.value))
        .sort((left, right) => left.label.localeCompare(right.label))
      const selected = Array.isArray(this.normalized) ? this.normalized : (this.normalized ? [this.normalized] : [])
      const known = new Set(options.map(option => option.value))
      for (const value of selected) {
        if (typeof value === 'string' && value && !known.has(value.toLowerCase()) && !this.excluded.has(value.toLowerCase())) {
          options.push(Object.freeze({ value: value.toLowerCase(), label: value.toLowerCase() }))
        }
      }
      return options
    }
  },
  created() {
    this.loadUsers()
  },
  methods: {
    update(value) {
      this.$emit('update:modelValue', value ?? (this.multiple ? [] : ''))
    },
    async loadUsers() {
      this.loading = true
      this.error = ''
      try {
        const users = await fetchAllPages(request.get, usersEndpoint, { '@display': 'reduce', '@order': 'entity.username|ASC' })
        this.users = Array.isArray(users) ? users : []
      } catch (cause) {
        this.error = t(cause.response?.data?.message || cause.message || 'Failed to load users')
      } finally {
        this.loading = false
      }
    }
  }
}
</script>

<style scoped>
.coupon-user-select { width: 100%; }
.coupon-user-select :deep(.el-select) { width: 100%; }
.coupon-user-select__error {
  margin: 6px 0 0;
  color: var(--el-color-danger);
  font-size: 12px;
}
</style>
