<template>
  <div class="lottery-grants-display">
    <el-table v-if="grants.length" :data="grants" size="small" border>
      <el-table-column prop="description" :label="$t('Reward')" min-width="170" />
      <el-table-column prop="type" :label="$t('Reward type')" width="110" />
      <el-table-column prop="quantity" :label="$t('Quantity')" width="90" />
      <el-table-column prop="status" :label="$t('Status')" width="110" />
      <el-table-column :label="$t('Reference')" min-width="220">
        <template #default="{ row }"><code v-if="row.reference">{{ JSON.stringify(row.reference) }}</code><span v-else>-</span></template>
      </el-table-column>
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

const grants = computed(() => Array.isArray(props.data) ? props.data : [])
</script>

<style scoped>
.lottery-grants-display { width: 100%; }
</style>
