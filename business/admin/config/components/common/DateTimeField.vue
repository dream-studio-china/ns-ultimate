<template>
  <el-date-picker
    v-model="form[property]"
    type="datetime"
    :placeholder="$t('Select date & time')"
    v-bind="field.type_options || {}"
    value-format="YYYY-MM-DD HH:mm:ss"
    format="YYYY-MM-DD HH:mm:ss"
    v-on="field.type_events || {}"
  />
</template>

<script setup>
defineOptions({ inheritAttrs: false })

defineProps({
  form: { type: Object, required: true },
  property: { type: String, required: true },
  field: { type: Object, default: () => ({}) }
})
</script>
