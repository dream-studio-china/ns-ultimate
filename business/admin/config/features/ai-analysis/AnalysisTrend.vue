<template>
  <div class="ai-trend">
    <ul v-if="series.length" class="ai-trend__legend">
      <li v-for="line in series" :key="line.key">
        <i :style="{ background: line.color }" aria-hidden="true" />{{ line.label }}
      </li>
    </ul>
    <svg class="ai-trend__svg" :viewBox="`0 0 ${width} ${height}`" role="img" :aria-label="ariaLabel">
      <line
        v-for="tick in gridTicks"
        :key="tick.y"
        x1="34"
        :x2="width - 12"
        :y1="tick.y"
        :y2="tick.y"
        class="ai-trend__grid"
      />
      <text v-for="tick in gridTicks" :key="'label-' + tick.y" x="0" :y="tick.y + 4" class="ai-trend__axis">{{ tick.label }}</text>
      <path v-for="line in paths" :key="'area-' + line.key" :d="line.area" :fill="line.color" opacity="0.08" />
      <polyline
        v-for="line in paths"
        :key="line.key"
        fill="none"
        :stroke="line.color"
        stroke-width="2.2"
        stroke-linejoin="round"
        stroke-linecap="round"
        :points="line.points"
      />
      <circle
        v-for="point in dots"
        :key="point.key"
        :cx="point.x"
        :cy="point.y"
        r="2.8"
        :fill="point.color"
        class="ai-trend__dot"
      />
      <text
        v-for="label in xLabels"
        :key="label.key"
        :x="label.x"
        :y="height - 3"
        :text-anchor="label.anchor"
        class="ai-trend__axis"
      >{{ label.text }}</text>
    </svg>
    <p v-if="!hasData" class="ai-trend__empty">{{ emptyText }}</p>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  labels: { type: Array, default: () => [] },
  series: { type: Array, default: () => [] },
  ariaLabel: { type: String, default: '' },
  emptyText: { type: String, default: '—' }
})

const PALETTE = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6']
const width = 640
const height = 170
const left = 34
const right = 12
const top = 12
const bottom = 24
const plotWidth = computed(() => width - left - right)
const plotHeight = computed(() => height - top - bottom)

const lines = computed(() => props.series.map((line, index) => ({
  key: line.key ?? `${index}`,
  label: line.label ?? '',
  color: line.color || PALETTE[index % PALETTE.length],
  values: Array.isArray(line.values) ? line.values.map(value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0) : []
})))
const series = computed(() => lines.value)
const maxValue = computed(() => {
  const values = lines.value.flatMap(line => line.values)
  const max = Math.max(0, ...values)
  return max <= 0 ? 1 : max
})
const hasData = computed(() => lines.value.some(line => line.values.some(value => value > 0)))

function xFor(index, count) {
  if (count <= 1) return left + plotWidth.value / 2
  return left + (index / (count - 1)) * plotWidth.value
}
function yFor(value) {
  return top + plotHeight.value - (value / maxValue.value) * plotHeight.value
}

const paths = computed(() => lines.value.map(line => {
  const count = Math.max(props.labels.length, line.values.length)
  const coordinates = line.values.map((value, index) => ({ x: xFor(index, count), y: yFor(value) }))
  const points = coordinates.map(point => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')
  const baseline = (top + plotHeight.value).toFixed(1)
  const area = coordinates.length
    ? `M ${coordinates[0].x.toFixed(1)} ${baseline} ${coordinates.map(point => `L ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ')} L ${coordinates[coordinates.length - 1].x.toFixed(1)} ${baseline} Z`
    : ''
  return { key: line.key, color: line.color, points, area }
}))
const dots = computed(() => {
  const result = []
  for (const line of lines.value) {
    const count = Math.max(props.labels.length, line.values.length)
    line.values.forEach((value, index) => {
      result.push({ key: `${line.key}-${index}`, x: xFor(index, count), y: yFor(value), color: line.color })
    })
  }
  return result
})
const gridTicks = computed(() => {
  const ticks = []
  const steps = 3
  for (let index = 0; index <= steps; index += 1) {
    const ratio = index / steps
    ticks.push({
      y: top + plotHeight.value * ratio,
      label: Number.isInteger(maxValue.value) ? String(Math.round(maxValue.value * (1 - ratio))) : (maxValue.value * (1 - ratio)).toFixed(1)
    })
  }
  return ticks
})
const xLabels = computed(() => {
  const labels = props.labels
  if (!labels.length) return []
  const count = Math.max(labels.length, ...lines.value.map(line => line.values.length))
  const indices = labels.length <= 3 ? labels.map((_, index) => index) : [0, Math.floor((labels.length - 1) / 2), labels.length - 1]
  return indices.map((index, position) => ({
    key: `${index}-${position}`,
    x: xFor(index, count),
    text: labels[index],
    anchor: position === 0 ? 'start' : position === indices.length - 1 ? 'end' : 'middle'
  }))
})
</script>

<style scoped>
.ai-trend { position: relative; }
.ai-trend__legend { display: flex; flex-wrap: wrap; gap: 10px; margin: 0 0 4px; padding: 0; list-style: none; font-size: 11px; color: var(--el-text-color-secondary, #667588); }
.ai-trend__legend li { display: inline-flex; align-items: center; gap: 5px; }
.ai-trend__legend i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.ai-trend__svg { width: 100%; height: auto; display: block; overflow: visible; }
.ai-trend__grid { stroke: var(--el-border-color-lighter, #e8edf4); stroke-dasharray: 3 5; stroke-width: 1; }
.ai-trend__axis { fill: var(--el-text-color-secondary, #667588); font-size: 10px; }
.ai-trend__dot { stroke: #fff; stroke-width: 1.2; }
.ai-trend__empty { margin: 4px 0 0; font-size: 11px; color: var(--el-text-color-secondary, #667588); }
</style>
