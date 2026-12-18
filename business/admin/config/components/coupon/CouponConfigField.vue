<template>
  <div class="coupon-config">
    <el-alert v-if="catalogError" :title="catalogError" type="warning" :closable="false" show-icon class="coupon-config__alert" />

    <template v-if="type === 'fixed_reduction'">
      <label class="coupon-config__field">
        <span>{{ $t('Amount (minor units)') }}</span>
        <el-input :model-value="numberText('amount')" inputmode="numeric" @update:model-value="setNumber('amount', $event)" />
      </label>
      <label class="coupon-config__field">
        <span>{{ $t('Minimum spend (minor units)') }}</span>
        <el-input :model-value="numberText('min_spend')" inputmode="numeric" @update:model-value="setNumber('min_spend', $event, 0)" />
      </label>
    </template>

    <template v-else-if="type === 'free_order'">
      <label class="coupon-config__field">
        <span>{{ $t('Maximum discount (minor units, optional)') }}</span>
        <el-input :model-value="numberText('max_discount')" inputmode="numeric" clearable @update:model-value="setNumber('max_discount', $event, null)" />
      </label>
      <label class="coupon-config__field">
        <span>{{ $t('Minimum spend (minor units)') }}</span>
        <el-input :model-value="numberText('min_spend')" inputmode="numeric" @update:model-value="setNumber('min_spend', $event, 0)" />
      </label>
    </template>

    <template v-else-if="type === 'second_half_price'">
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Product UUIDs') }}</span>
        <el-select
          :model-value="selectedUuids('product_uuids')"
          multiple
          filterable
          clearable
          collapse-tags
          collapse-tags-tooltip
          :loading="catalogLoading"
          :placeholder="$t('Select products')"
          @update:model-value="setUuids('product_uuids', $event)"
        >
          <el-option v-for="option in productOptions" :key="option.value" :value="option.value" :label="optionLabel(option)" />
        </el-select>
      </label>
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Specification UUIDs') }}</span>
        <el-select
          :model-value="selectedUuids('specification_uuids')"
          multiple
          filterable
          clearable
          collapse-tags
          collapse-tags-tooltip
          :loading="catalogLoading"
          :placeholder="$t('Select specifications')"
          @update:model-value="setUuids('specification_uuids', $event)"
        >
          <el-option v-for="option in specificationOptions" :key="option.value" :value="option.value" :label="optionLabel(option)" />
        </el-select>
      </label>
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Category UUIDs') }}</span>
        <el-select
          :model-value="selectedUuids('category_uuids')"
          multiple
          filterable
          clearable
          collapse-tags
          collapse-tags-tooltip
          :loading="catalogLoading"
          :placeholder="$t('Select categories')"
          @update:model-value="setUuids('category_uuids', $event)"
        >
          <el-option v-for="option in categoryOptions" :key="option.value" :value="option.value" :label="optionLabel(option)" />
        </el-select>
      </label>
      <p class="coupon-config__hint">{{ $t('Empty scope means all items') }}</p>
    </template>

    <template v-else-if="type === 'product_quantity'">
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Product UUIDs') }}</span>
        <el-select
          :model-value="selectedUuids('product_uuids')"
          multiple
          filterable
          clearable
          collapse-tags
          collapse-tags-tooltip
          :loading="catalogLoading"
          :placeholder="$t('Select products')"
          @update:model-value="setUuids('product_uuids', $event)"
        >
          <el-option v-for="option in productOptions" :key="option.value" :value="option.value" :label="optionLabel(option)" />
        </el-select>
      </label>
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Specification UUIDs') }}</span>
        <el-select
          :model-value="selectedUuids('specification_uuids')"
          multiple
          filterable
          clearable
          collapse-tags
          collapse-tags-tooltip
          :loading="catalogLoading"
          :placeholder="$t('Select specifications')"
          @update:model-value="setUuids('specification_uuids', $event)"
        >
          <el-option v-for="option in specificationOptions" :key="option.value" :value="option.value" :label="optionLabel(option)" />
        </el-select>
      </label>
      <label class="coupon-config__field">
        <span>{{ $t('Quantity') }}</span>
        <el-input :model-value="numberText('quantity')" inputmode="numeric" @update:model-value="setNumber('quantity', $event)" />
      </label>
    </template>

    <template v-else-if="type === 'category_voucher'">
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Category UUIDs') }}</span>
        <el-select
          :model-value="selectedUuids('category_uuids')"
          multiple
          filterable
          clearable
          collapse-tags
          collapse-tags-tooltip
          :loading="catalogLoading"
          :placeholder="$t('Select categories')"
          @update:model-value="setUuids('category_uuids', $event)"
        >
          <el-option v-for="option in categoryOptions" :key="option.value" :value="option.value" :label="optionLabel(option)" />
        </el-select>
      </label>
      <label class="coupon-config__field">
        <span>{{ $t('Amount (minor units)') }}</span>
        <el-input :model-value="numberText('amount')" inputmode="numeric" @update:model-value="setNumber('amount', $event)" />
      </label>
      <label class="coupon-config__field">
        <span>{{ $t('Minimum spend (minor units)') }}</span>
        <el-input :model-value="numberText('min_spend')" inputmode="numeric" @update:model-value="setNumber('min_spend', $event, 0)" />
      </label>
    </template>

    <p v-else class="coupon-config__hint">{{ $t('Select a coupon type first') }}</p>
  </div>
</template>

<script>
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'
import {
  categoryOptionsFromCatalog,
  productOptionsFromCatalog,
  specificationOptionsFromProducts,
  withSelectedFallbacks
} from './coupon-scope-options.mjs'

const productEndpoint = apiPath(API_PREFIX, 'manage/products')
const categoryEndpoint = apiPath(API_PREFIX, 'manage/product-categories')

export default {
  name: 'CouponConfigField',
  props: {
    form: { type: Object, required: true },
    property: { type: String, default: 'config' }
  },
  data() {
    return {
      catalogLoading: false,
      catalogError: '',
      catalogSequence: 0,
      productCatalog: [],
      specificationCatalog: [],
      categoryCatalog: []
    }
  },
  computed: {
    type() {
      return this.form.type || ''
    },
    config() {
      const value = this.form[this.property]
      if (value && typeof value === 'object' && !Array.isArray(value)) return value
      if (typeof value === 'string' && value.trim()) {
        try {
          const parsed = JSON.parse(value)
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
        } catch {
          return {}
        }
      }
      return {}
    },
    productOptions() {
      return withSelectedFallbacks(this.productCatalog, this.selectedUuids('product_uuids'))
    },
    specificationOptions() {
      return withSelectedFallbacks(this.specificationCatalog, this.selectedUuids('specification_uuids'))
    },
    categoryOptions() {
      return withSelectedFallbacks(this.categoryCatalog, this.selectedUuids('category_uuids'))
    }
  },
  watch: {
    type(next, previous) {
      if (next === previous) return
      const current = this.form[this.property]
      const hasValues = current && typeof current === 'object' && !Array.isArray(current) && Object.keys(current).length > 0
      if (!previous && hasValues) return
      if (!previous || next !== previous) this.form[this.property] = this.defaultConfig(next)
    }
  },
  created() {
    if (!this.form[this.property] || typeof this.form[this.property] !== 'object' || Array.isArray(this.form[this.property])) {
      this.form[this.property] = this.defaultConfig(this.type)
    }
    this.loadCatalog()
  },
  methods: {
    defaultConfig(type) {
      if (type === 'fixed_reduction') return { amount: 100, min_spend: 0 }
      if (type === 'free_order') return { max_discount: null, min_spend: 0 }
      if (type === 'second_half_price') return { scope: { product_uuids: [], specification_uuids: [], category_uuids: [] } }
      if (type === 'product_quantity') return { scope: { product_uuids: [], specification_uuids: [] }, quantity: 1 }
      if (type === 'category_voucher') return { scope: { category_uuids: [] }, amount: 100, min_spend: 0 }
      return {}
    },
    update(patch) {
      this.form[this.property] = { ...this.config, ...patch }
    },
    numberText(key) {
      const value = this.config[key]
      return value === null || value === undefined ? '' : String(value)
    },
    setNumber(key, raw, emptyValue = undefined) {
      const text = String(raw ?? '').trim()
      if (text === '') {
        const next = { ...this.config }
        if (emptyValue === undefined) delete next[key]
        else next[key] = emptyValue
        this.form[this.property] = next
        return
      }
      if (!/^\d+$/.test(text)) return
      this.update({ [key]: Number(text) })
    },
    scope() {
      const scope = this.config.scope
      return scope && typeof scope === 'object' && !Array.isArray(scope) ? scope : {}
    },
    selectedUuids(key) {
      const value = this.scope()[key]
      return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
    },
    setUuids(key, values) {
      const normalized = [...new Set((Array.isArray(values) ? values : [])
        .filter(value => typeof value === 'string' && value.trim())
        .map(value => value.trim().toLowerCase()))]
      this.update({ scope: { ...this.scope(), [key]: normalized } })
    },
    optionLabel(option) {
      const scope = option.unavailable ? t('Unavailable') : (option.storeCode || (option.isGlobal ? t('Global') : ''))
      return scope ? `${option.label} · ${scope}` : option.label
    },
    async loadCatalog() {
      const sequence = ++this.catalogSequence
      this.catalogLoading = true
      this.catalogError = ''
      try {
        const [products, categories] = await Promise.all([
          fetchAllPages(request.get, productEndpoint, { '@expands': 'specifications,store' }),
          fetchAllPages(request.get, categoryEndpoint, { '@expands': 'store', '@order': 'entity.sortOrder|ASC,entity.name|ASC' })
        ])
        if (sequence !== this.catalogSequence) return
        this.productCatalog = productOptionsFromCatalog(products)
        this.specificationCatalog = specificationOptionsFromProducts(products)
        this.categoryCatalog = categoryOptionsFromCatalog(categories)
      } catch (cause) {
        if (sequence !== this.catalogSequence) return
        this.catalogError = t(cause.response?.data?.message || cause.message || 'Failed to load coupon options')
      } finally {
        if (sequence === this.catalogSequence) this.catalogLoading = false
      }
    }
  }
}
</script>

<style scoped>
.coupon-config {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
  width: 100%;
}
.coupon-config__alert,
.coupon-config__field--wide,
.coupon-config__hint {
  grid-column: 1 / -1;
}
.coupon-config__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}
.coupon-config__field :deep(.el-select) {
  width: 100%;
}
.coupon-config__hint {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
</style>
