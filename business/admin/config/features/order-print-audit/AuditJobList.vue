<template>
  <ul v-if="jobs.length" class="audit-job-list">
    <li v-for="job in jobs" :key="job.uuid">
      <div class="audit-job-head">
        <button type="button" class="order-link" :title="job.uuid" @click="openJob(job)">
          {{ job.uuid.slice(0, 8) }} ↗
        </button>
        <span class="result-badge" :data-tone="job.status === 'printed' ? 'matched' : job.status === 'failed' ? 'missing' : 'review'">
          {{ $t(jobLabels[job.status] || job.status) }}
        </span>
      </div>
      <small class="muted">{{ job.deviceName }} · {{ $t('{0} copies', job.copies) }}</small>
      <small v-if="job.link === 'snapshot'" class="muted">{{ $t('Additional job matched by snapshot') }}</small>
      <small v-if="job.errorCode" class="muted"><code>{{ job.errorCode }}</code></small>
      <small v-if="job.providerOrderId" class="muted">{{ $t('Provider job ID') }}: <code>{{ job.providerOrderId }}</code></small>
      <time class="muted" :datetime="job.createdAt">{{ formatDate(job.createdAt) }}</time>
    </li>
  </ul>
  <audit-record-dialog v-model="jobOpen" :entity="jobConfig.entity" :fields="jobFields"
    :id="selectedJob" :title="$t('Printer job details')" />
</template>

<script setup>
import { ref } from 'vue'
import admin from '@/config'
import AuditRecordDialog from './AuditRecordDialog.vue'
import { jobLabels } from './order-print-audit.mjs'

defineProps({ jobs: { type: Array, required: true }, formatDate: { type: Function, required: true } })

const jobConfig = admin.entities.PrinterJob
const jobFields = jobConfig.detail?.detail_display || []
const jobOpen = ref(false)
const selectedJob = ref('')

function openJob(job) {
  selectedJob.value = job.uuid
  jobOpen.value = true
}
</script>
