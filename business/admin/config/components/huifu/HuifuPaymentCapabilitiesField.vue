<template>
  <div class="huifu-payment-methods-field">
    <el-select
      :model-value="selected"
      multiple
      filterable
      :placeholder="$t('Please select')"
      @update:model-value="update"
    >
      <el-option
        v-for="option in options"
        :key="option.value"
        :label="$t(option.labelKey)"
        :value="option.value"
      />
    </el-select>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { huifuPaymentMethodOptions, normalizeHuifuPaymentMethods } from './huifu-payment-methods.mjs'

const props = defineProps({
  form: { type: Object, required: true },
  property: { type: String, required: true }
})

const options = huifuPaymentMethodOptions()
const selected = computed(() => normalizeHuifuPaymentMethods(props.form[props.property]))

function update(value) {
  props.form[props.property] = normalizeHuifuPaymentMethods(value)
}
</script>

<style scoped>
.huifu-payment-methods-field { width: 100%; }
.huifu-payment-methods-field :deep(.el-select) { width: 100%; }
</style>
