<template>
  <div class="order-metadata">
    <div class="order-metadata__mode">
      <span>{{ $t('Dining mode') }}</span>
      <OrderDiningMode :record="record" />
    </div>

    <el-table v-if="entries.length" :data="entries" size="small" border class="order-metadata__table">
      <el-table-column :label="$t('Metadata field')" min-width="220">
        <template #default="{ row }">
          <div class="order-metadata__label">{{ fieldPathLabel(row) }}</div>
          <code class="order-metadata__raw-key">{{ rawMetadataPath(row.segments) }}</code>
        </template>
      </el-table-column>
      <el-table-column :label="$t('Metadata value')" min-width="280">
        <template #default="{ row }"><span class="order-metadata__value">{{ displayValue(row) }}</span></template>
      </el-table-column>
    </el-table>
    <el-empty v-else :description="$t('No order metadata')" :image-size="72" />
  </div>
</template>

<script>
import OrderDiningMode from './OrderDiningMode.js'
import {
  metadataEntriesFromRecord,
  metadataFieldLabel,
  metadataValueTranslation,
  rawMetadataPath
} from './order-metadata.mjs'

export default {
  name: 'OrderMetadata',
  components: { OrderDiningMode },
  props: {
    data: { type: [Object, String, Array], default: null },
    record: { type: Object, default: () => ({}) }
  },
  computed: {
    entries() {
      return metadataEntriesFromRecord(this.record)
    }
  },
  methods: {
    rawMetadataPath,
    fieldPathLabel(row) {
      return row.segments.map(segment => {
        if (/^\d+$/.test(segment)) return this.$t('Item {0}', [Number(segment) + 1])
        const label = metadataFieldLabel(segment)
        return label === segment ? segment : this.$t(label)
      }).join(' / ')
    },
    displayValue(row) {
      if (Array.isArray(row.value)) {
        if (row.value.length === 0) return '[]'
        return row.value.map(value => this.valueText(value, row.segments.at(-1))).join('、')
      }
      if (row.value && typeof row.value === 'object') return '{}'
      return this.valueText(row.value, row.segments.at(-1))
    },
    valueText(value, key) {
      const translation = metadataValueTranslation(value, key)
      if (translation) return this.$t(translation)
      if (value === null || typeof value === 'undefined' || value === '') return this.$t('Not recorded')
      return String(value)
    }
  }
}
</script>

<style scoped>
.order-metadata {
  display: grid;
  gap: 12px;
}

.order-metadata__mode {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding: 10px 12px;
  background: var(--el-fill-color-light);
  border-radius: 6px;
}

.order-metadata__label {
  font-weight: 600;
}

.order-metadata__raw-key {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  word-break: break-all;
}

.order-metadata__value {
  word-break: break-word;
  white-space: pre-wrap;
}
</style>
