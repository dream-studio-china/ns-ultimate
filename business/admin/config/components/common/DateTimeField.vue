<template>
  <el-date-picker
    v-model="value"
    type="datetime"
    :placeholder="$t('Select date & time')"
    v-bind="field.type_options || {}"
    value-format="YYYY-MM-DD HH:mm:ss"
    format="YYYY-MM-DD HH:mm:ss"
    v-on="field.type_events || {}"
  />
</template>

<script setup>
import { computed } from 'vue'
import { normalizeDateTimeValue } from './datetime-value.mjs'

defineOptions({ inheritAttrs: false })

const props = defineProps({
  form: { type: Object, required: true },
  property: { type: String, required: true },
  field: { type: Object, default: () => ({}) }
})

const value = computed({
  get: () => normalizeDateTimeValue(props.form[props.property]),
  set: next => { props.form[props.property] = next }
})
</script>
