<template>
  <div class="ai-donut">
    <svg class="ai-donut__svg" viewBox="0 0 120 120" role="img" :aria-label="ariaLabel">
      <circle class="ai-donut__track" cx="60" cy="60" :r="radius" fill="none" :stroke-width="strokeWidth" />
      <circle
        v-for="segment in arcSegments"
        :key="segment.key"
        class="ai-donut__segment"
        cx="60"
        cy="60"
        :r="radius"
        fill="none"
        :stroke="segment.color"
        :stroke-width="strokeWidth"
        :stroke-dasharray="segment.dasharray"
        :stroke-dashoffset="segment.dashoffset"
        transform="rotate(-90 60 60)"
      />
      <text x="60" y="56" text-anchor="middle" class="ai-donut__total">{{ totalDisplay }}</text>
      <text x="60" y="73" text-anchor="middle" class="ai-donut__caption">{{ centerLabel }}</text>
    </svg>
    <ul class="ai-donut__legend">
      <li v-for="segment in segments" :key="segment.key">
        <i :style="{ background: segment.color }" aria-hidden="true" />
        <span class="ai-donut__legend-label" :title="segment.label">{{ segment.label }}</span>
        <strong>{{ segment.display ?? segment.value }}</strong>
        <small v-if="total > 0">{{ percent(segment.value) }}%</small>
      </li>
      <li v-if="!segments.length" class="ai-donut__empty">{{ emptyText }}</li>
    </ul>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  segments: { type: Array, default: () => [] },
  centerLabel: { type: String, default: '' },
  ariaLabel: { type: String, default: '' },
  emptyText: { type: String, default: '—' },
  totalDisplay: { type: String, default: '' }
})

const PALETTE = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6', '#64748b', '#ec4899', '#f97316', '#06b6d4']
const radius = 42
const strokeWidth = 14
const circumference = 2 * Math.PI * radius

const normalized = computed(() => props.segments
  .map((segment, index) => ({
    key: segment.key ?? `${index}`,
    label: segment.label ?? '',
    value: Number.isFinite(Number(segment.value)) ? Math.max(0, Number(segment.value)) : 0,
    display: segment.display,
    color: segment.color || PALETTE[index % PALETTE.length]
  }))
  .filter(segment => segment.value > 0))

const total = computed(() => normalized.value.reduce((sum, segment) => sum + segment.value, 0))
const totalLabel = computed(() => props.totalDisplay || String(total.value))

const arcSegments = computed(() => {
  if (total.value <= 0) return []
  let cumulative = 0
  return normalized.value.map(segment => {
    const fraction = segment.value / total.value
    const length = fraction * circumference
    const dasharray = `${Math.max(0, length - 1.5)} ${circumference}`
    const dashoffset = -cumulative * circumference
    cumulative += fraction
    return { ...segment, dasharray, dashoffset }
  })
})

function percent(value) {
  if (total.value <= 0) return '0'
  return ((value / total.value) * 100).toFixed(value / total.value < 0.1 ? 1 : 0)
}
</script>

<style scoped>
.ai-donut { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.ai-donut__svg { width: 120px; height: 120px; flex: 0 0 120px; }
.ai-donut__track { stroke: var(--el-fill-color-light, #edf1f7); }
.ai-donut__segment { transition: stroke-dasharray .25s ease; }
.ai-donut__total { fill: var(--el-text-color-primary, #19243a); font-size: 16px; font-weight: 700; }
.ai-donut__caption { fill: var(--el-text-color-secondary, #667588); font-size: 8px; }
.ai-donut__legend { flex: 1 1 150px; min-width: 0; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 5px; }
.ai-donut__legend li { display: grid; grid-template-columns: 8px minmax(0, 1fr) auto auto; align-items: center; gap: 6px; font-size: 12px; }
.ai-donut__legend i { width: 8px; height: 8px; border-radius: 50%; }
.ai-donut__legend-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--el-text-color-regular, #475467); }
.ai-donut__legend strong { font-size: 12px; color: var(--el-text-color-primary, #19243a); }
.ai-donut__legend small { min-width: 34px; text-align: right; color: var(--el-text-color-secondary, #667588); font-size: 11px; }
.ai-donut__empty { display: block !important; color: var(--el-text-color-secondary, #667588); }
</style>
