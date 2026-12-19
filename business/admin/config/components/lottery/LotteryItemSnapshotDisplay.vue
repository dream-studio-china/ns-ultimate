<template>
  <div class="lottery-snapshot-display">
    <el-table v-if="items.length" :data="items" size="small" border>
      <el-table-column prop="description" :label="$t('Reward')" min-width="180" />
      <el-table-column prop="quantity" :label="$t('Quantity')" width="90" />
    </el-table>
    <span v-else>-</span>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  data: { type: Array, default: () => [] },
  record: { type: Object, default: () => ({}) }
})

const items = computed(() => Array.isArray(props.data) ? props.data : [])
</script>

<style scoped>
.lottery-snapshot-display { width: 100%; }
</style>
