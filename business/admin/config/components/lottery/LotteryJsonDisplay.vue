<template>
  <pre v-if="hasValue" class="lottery-json-display">{{ formatted }}</pre>
  <span v-else>-</span>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  data: { type: [Array, Object, String, Number, Boolean], default: null },
  record: { type: Object, default: () => ({}) }
})

const formatted = computed(() => {
  const value = props.data
  if (value === null || value === undefined || value === '') return ''
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    return JSON.stringify(parsed, null, 2)
  } catch {
    return typeof value === 'string' ? value : JSON.stringify(value)
  }
})
const hasValue = computed(() => formatted.value !== '')
</script>

<style scoped>
.lottery-json-display {
  width: 100%;
  margin: 0;
  padding: 12px;
  overflow-x: auto;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
