<template>
  <div class="coupon-config">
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
        <el-input :model-value="uuidsText('product_uuids')" type="textarea" :rows="2" :placeholder="$t('Comma or newline separated UUIDs')" @update:model-value="setUuids('product_uuids', $event)" />
      </label>
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Specification UUIDs') }}</span>
        <el-input :model-value="uuidsText('specification_uuids')" type="textarea" :rows="2" :placeholder="$t('Comma or newline separated UUIDs')" @update:model-value="setUuids('specification_uuids', $event)" />
      </label>
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Category UUIDs') }}</span>
        <el-input :model-value="uuidsText('category_uuids')" type="textarea" :rows="2" :placeholder="$t('Comma or newline separated UUIDs')" @update:model-value="setUuids('category_uuids', $event)" />
      </label>
      <p class="coupon-config__hint">{{ $t('Empty scope means all items') }}</p>
    </template>

    <template v-else-if="type === 'product_quantity'">
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Product UUIDs') }}</span>
        <el-input :model-value="uuidsText('product_uuids')" type="textarea" :rows="2" :placeholder="$t('Comma or newline separated UUIDs')" @update:model-value="setUuids('product_uuids', $event)" />
      </label>
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Specification UUIDs') }}</span>
        <el-input :model-value="uuidsText('specification_uuids')" type="textarea" :rows="2" :placeholder="$t('Comma or newline separated UUIDs')" @update:model-value="setUuids('specification_uuids', $event)" />
      </label>
      <label class="coupon-config__field">
        <span>{{ $t('Quantity') }}</span>
        <el-input :model-value="numberText('quantity')" inputmode="numeric" @update:model-value="setNumber('quantity', $event)" />
      </label>
    </template>

    <template v-else-if="type === 'category_voucher'">
      <label class="coupon-config__field coupon-config__field--wide">
        <span>{{ $t('Category UUIDs') }}</span>
        <el-input :model-value="uuidsText('category_uuids')" type="textarea" :rows="2" :placeholder="$t('Comma or newline separated UUIDs')" @update:model-value="setUuids('category_uuids', $event)" />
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
const SCOPE_KEYS = ['product_uuids', 'specification_uuids', 'category_uuids']

export default {
  name: 'CouponConfigField',
  props: {
    form: { type: Object, required: true },
    property: { type: String, default: 'config' }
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
    uuidsText(key) {
      const value = this.scope()[key]
      return Array.isArray(value) ? value.join('\n') : ''
    },
    setUuids(key, raw) {
      const values = String(raw ?? '')
        .split(/[\s,]+/)
        .map(value => value.trim().toLowerCase())
        .filter(Boolean)
      this.update({ scope: { ...this.scope(), [key]: [...new Set(values)] } })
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
.coupon-config__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}
.coupon-config__field--wide {
  grid-column: 1 / -1;
}
.coupon-config__hint {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
</style>
