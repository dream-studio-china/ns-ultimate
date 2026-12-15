<template>
  <el-dialog v-model="open" class="audit-record-dialog" align-center append-to-body destroy-on-close
    :title="title" width="min(1040px, 94vw)">
    <detail-admin v-if="open && id" :id="id" :key="id" :entity-conf="entity" :fields="fields"
      :title="title" :editable="false">
      <template #actions />
    </detail-admin>
  </el-dialog>
</template>

<script setup>
import DetailAdmin from '@/easyadmin/ui/vue/DetailAdmin.vue'

const open = defineModel({ type: Boolean, default: false })
defineProps({
  entity: { type: [Object, String], required: true },
  fields: { type: [Array, String], default: () => [] },
  id: { type: [Number, String], default: '' },
  title: { type: String, default: '' }
})
</script>
