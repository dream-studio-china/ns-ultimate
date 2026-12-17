<template>
  <div class="ai-bars" role="list">
    <div v-for="(item, index) in normalized" :key="item.key ?? index" class="ai-bars__row" role="listitem">
      <span class="ai-bars__label" :title="item.label">{{ item.label }}</span>
      <div class="ai-bars__track" aria-hidden="true">
        <span class="ai-bars__fill" :style="{ width: `${item.width}%`, background: item.color }" />
      </div>
      <strong class="ai-bars__value">{{ item.display ?? item.value }}</strong>
    </div>
    <p v-if="!normalized.length" class="ai-bars__empty">{{ emptyText }}</p>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  items: { type: Array, default: () => [] },
  emptyText: { type: String, default: '—' }
})

const PALETTE = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6', '#64748b', '#ec4899']

const normalized = computed(() => {
  const rows = props.items.map((item, index) => ({
    key: item.key ?? `${index}`,
    label: item.label ?? '',
    value: Number.isFinite(Number(item.value)) ? Math.max(0, Number(item.value)) : 0,
    display: item.display,
    color: item.color || PALETTE[index % PALETTE.length]
  }))
  const max = Math.max(1, ...rows.map(row => row.value))
  return rows.map(row => ({ ...row, width: Math.max(0, Math.round((row.value / max) * 100)) }))
})
</script>

<style scoped>
.ai-bars { display: flex; flex-direction: column; gap: 8px; }
.ai-bars__row { display: grid; grid-template-columns: minmax(70px, 150px) minmax(80px, 1fr) auto; align-items: center; gap: 9px; font-size: 12px; }
.ai-bars__label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--el-text-color-regular, #475467); }
.ai-bars__track { height: 9px; border-radius: 999px; background: var(--el-fill-color-light, #edf1f7); overflow: hidden; }
.ai-bars__fill { display: block; height: 100%; min-width: 2px; border-radius: inherit; transition: width .25s ease; }
.ai-bars__value { font-size: 12px; color: var(--el-text-color-primary, #19243a); white-space: nowrap; }
.ai-bars__empty { margin: 0; font-size: 12px; color: var(--el-text-color-secondary, #667588); }
</style>
