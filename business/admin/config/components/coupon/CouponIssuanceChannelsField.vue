<template>
  <div class="coupon-channels-field">
    <el-checkbox-group :model-value="selected" @update:model-value="update">
      <el-checkbox value="self_claim">{{ $t('Self claim') }}</el-checkbox>
      <el-checkbox value="admin">{{ $t('Admin issue') }}</el-checkbox>
      <el-checkbox value="lottery">{{ $t('Lottery issue') }}</el-checkbox>
    </el-checkbox-group>
    <p class="coupon-channels-field__help">{{ $t('Coupon issuance channels help') }}</p>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  form: { type: Object, required: true },
  property: { type: String, required: true }
})
const channels = ['self_claim', 'admin', 'lottery']
const selected = computed(() => {
  const value = props.form[props.property]
  return Array.isArray(value) && value.length ? value : ['self_claim', 'admin']
})

function update(value) {
  props.form[props.property] = channels.filter(channel => value.includes(channel))
}
</script>

<style scoped>
.coupon-channels-field { width: 100%; }
.coupon-channels-field__help { margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: 12px; }
</style>
