<template>
  <div class="huifu-default-method-field">
    <el-select
      :model-value="selected"
      :disabled="!allowedMethods.length"
      :placeholder="allowedMethods.length ? $t('Please select') : $t('Select allowed payment methods first')"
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
import { computed, watch } from 'vue'
import {
  huifuDefaultMethod,
  huifuPaymentMethodOptions,
  normalizeHuifuPaymentMethods
} from './huifu-payment-methods.mjs'

const props = defineProps({
  form: { type: Object, required: true },
  property: { type: String, required: true }
})

const allowedMethods = computed(() => normalizeHuifuPaymentMethods(props.form.allowedMethods))
const options = computed(() => huifuPaymentMethodOptions(allowedMethods.value))
const selected = computed(() => huifuDefaultMethod(props.form[props.property], allowedMethods.value))

watch([allowedMethods, () => props.form[props.property]], ([allowed, current]) => {
  const normalized = huifuDefaultMethod(current, allowed)
  if (props.form[props.property] !== normalized) props.form[props.property] = normalized
}, { immediate: true })

function update(value) {
  props.form[props.property] = typeof value === 'string' ? value : ''
}
</script>

<style scoped>
.huifu-default-method-field { width: 100%; }
.huifu-default-method-field :deep(.el-select) { width: 100%; }
</style>
