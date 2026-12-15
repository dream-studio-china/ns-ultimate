<template>
  <section class="print-audit">
    <header class="audit-hero">
      <el-icon class="hero-icon" aria-hidden="true"><Printer /></el-icon>
      <div>
        <h1>{{ $t('Print reconciliation') }}</h1>
        <p>{{ $t('Compare Trade orders, rule outputs and printer jobs in one place.') }}</p>
      </div>
      <span class="read-only">{{ $t('Read-only') }}</span>
    </header>

    <form class="audit-panel filters" @submit.prevent="load(true)">
      <div class="filter">
        <label id="audit-store-label">{{ $t('Store') }}</label>
        <el-select v-model="filters.store" aria-labelledby="audit-store-label" filterable remote clearable popper-class="print-audit-popper"
          :placeholder="$t('All stores')" :remote-method="loadStores" :loading="storesLoading" @visible-change="openStores">
          <el-option v-for="store in storeOptions" :key="store.uuid" :label="store.name" :value="store.uuid">
            <span>{{ store.name }}</span> <small>{{ store.code }}</small>
          </el-option>
        </el-select>
      </div>
      <label class="filter">
        <span>{{ $t('Printer type') }}</span>
        <select v-model="filters.kind">
          <option value="">{{ $t('All print types') }}</option>
          <option v-for="(label, kind) in kindLabels" :key="kind" :value="kind">{{ $t(label) }}</option>
        </select>
      </label>
      <label class="filter">
        <span>{{ $t('From date') }}</span>
        <input v-model="filters.from" type="date" :max="filters.to || undefined" required>
      </label>
      <label class="filter">
        <span>{{ $t('To date') }}</span>
        <input v-model="filters.to" type="date" :min="filters.from || undefined" required>
      </label>
      <el-button type="primary" native-type="submit" :loading="loading">{{ $t('Check orders') }}</el-button>
    </form>
    <p v-if="storesError" class="audit-note" role="alert">{{ $t('Unable to load the store list.') }}</p>

    <div v-if="error" class="audit-panel audit-error" role="alert">
      {{ $t(error) }} <el-button text @click="load()">{{ $t('Retry') }}</el-button>
    </div>
    <template v-else>
      <div v-loading="loading" class="audit-results">
        <nav class="audit-stats" :aria-label="$t('Reconciliation results')">
          <button v-for="status in statuses" :key="status.key" type="button" class="stat"
            :data-tone="status.key" :aria-pressed="activeStatus === status.key" @click="selectStatus(status.key)">
            <span class="stat-label"><span class="stat-icon" aria-hidden="true">{{ status.mark }}</span>{{ $t(status.label) }}</span>
            <strong>{{ counts[status.key] }}</strong>
          </button>
        </nav>

        <section class="audit-panel order-list">
          <header class="list-heading">
            <div>
              <h2>{{ $t('Reconciliation results') }}</h2>
              <p>{{ $t('Order creation date') }} · {{ applied.from || '—' }} – {{ applied.to || '—' }} <span v-if="timeZone">({{ timeZone }})</span></p>
            </div>
            <el-button :loading="loading" @click="load()">{{ $t('Reload results') }}</el-button>
          </header>
          <p class="audit-note">{{ $t('Counts are job copies, not physical pages. Only provider-confirmed jobs count as printed.') }}</p>
          <p v-if="applied.kind" class="audit-note">{{ $t('Records without a known print type appear only under All print types.') }}</p>
          <div v-if="visible.length" class="table-scroll">
            <table class="audit-table">
              <thead><tr>
                <th scope="col">{{ $t('Trade order') }}</th>
                <th scope="col">{{ $t('Store') }}</th>
                <th scope="col">{{ $t('Print result') }}</th>
                <th scope="col" class="numeric">{{ $t('Recorded expected') }}</th>
                <th scope="col" class="numeric">{{ $t('Confirmed copies') }}</th>
                <th scope="col">{{ $t('Discrepancies') }}</th>
              </tr></thead>
              <tbody>
                <tr v-for="row in pageRows" :key="row.order.uuid" :data-tone="row.audit.status">
                  <th scope="row">
                    <button type="button" class="order-link" @click="openDetail(row.order)">#{{ row.order.id }} <span aria-hidden="true">↗</span></button>
                    <time class="muted" :datetime="row.order.createdAt">{{ date(row.order.createdAt) }}</time>
                  </th>
                  <td>{{ row.order.storeName || row.order.storeUuid }}<small class="muted">{{ row.audit.kinds.map(kindLabel).join(' · ') || '—' }}</small></td>
                  <td><span class="result-badge" :data-tone="row.audit.status">{{ statusInfo[row.audit.status].mark }} {{ $t(statusInfo[row.audit.status].label) }}</span></td>
                  <td class="numeric">{{ row.audit.expected }}</td>
                  <td class="numeric">{{ row.audit.confirmed }}</td>
                  <td>
                    <div class="delta-line">
                      <span v-if="row.audit.missing" class="result-badge" data-tone="missing">{{ $t('{0} short', row.audit.missing) }}</span>
                      <span v-if="row.audit.extra" class="result-badge" data-tone="extra">{{ $t('{0} extra', row.audit.extra) }}</span>
                      <span v-if="row.audit.pending" class="result-badge" data-tone="review">{{ $t('{0} unconfirmed', row.audit.pending) }}</span>
                    </div>
                    <small v-if="row.audit.issues.length" class="muted">{{ row.audit.issues.map(issueLabel).join(' · ') }}</small>
                    <span v-else-if="!row.audit.missing && !row.audit.extra && !row.audit.pending">—</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <el-empty v-else-if="!loading" :description="$t('No orders match these filters.')"/>
          <p v-if="!loading && !visible.length && applied.kind" class="audit-note empty-hint">
            {{ $t('Only order-linked printer jobs are reconciled. Test jobs from Printer jobs or demo seeds are not included.') }}
          </p>
          <nav v-if="visible.length > pageSize" class="audit-pager" :aria-label="$t('Reconciliation results')">
            <el-button :disabled="page <= 1" @click="page--">{{ $t('Previous') }}</el-button>
            <span aria-live="polite">{{ page }} / {{ pageCount }}</span>
            <el-button :disabled="page >= pageCount" @click="page++">{{ $t('Next') }}</el-button>
          </nav>
        </section>
        <p class="audit-note methodology">{{ $t('Historical requests are the baseline. Current rules can flag a suspected gap but cannot prove what should have printed in the past.') }}</p>
      </div>
    </template>

    <el-dialog v-model="detailOpen" class="print-audit-dialog" align-center :title="$t('Print trace for order #{0}', selected?.id)" width="min(1140px, 96vw)" destroy-on-close @close="clearDetail">
      <el-skeleton v-if="detailLoading" :rows="5" animated />
      <p v-else-if="detailError" class="detail-error" role="alert">
        {{ $t(detailError) }} <el-button text @click="openDetail(selected)">{{ $t('Retry') }}</el-button>
      </p>
      <order-print-trace v-else-if="detail" :record="detail" :format-date="date" />
    </el-dialog>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { Printer } from '@element-plus/icons-vue'
import { getLocale, t } from '@/i18n'
import request from '@/utils/request'
import OrderPrintTrace from './OrderPrintTrace.vue'
import { issueLabels, kindLabels, sortRows, statuses, statusInfo, summarize } from './order-print-audit.mjs'
import './order-print-audit.css'

const endpoint = '/api/v1/manage/printer/order-audit'
const filters = reactive({ store: '', kind: '', from: '', to: '' })
const applied = ref({ ...filters })
const storeOptions = ref([])
const storesLoading = ref(false)
const storesError = ref(false)
const rows = ref([])
const error = ref('')
const loading = ref(false)
const timeZone = ref('')
const activeStatus = ref('all')
const page = ref(1)
const pageSize = 20
const counts = computed(() => summarize(rows.value))
const visible = computed(() => sortRows(rows.value, activeStatus.value))
const pageCount = computed(() => Math.max(1, Math.ceil(visible.value.length / pageSize)))
const pageRows = computed(() => visible.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const detailOpen = ref(false)
const detailLoading = ref(false)
const detailError = ref('')
const detail = ref(null)
const selected = ref(null)
let overviewVersion = 0
let detailVersion = 0
let storeVersion = 0

const kindLabel = kind => t(kindLabels[kind] || kind)
const issueLabel = issue => t(issueLabels[issue] || issue)
const date = value => new Intl.DateTimeFormat(getLocale(), {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  timeZone: timeZone.value || undefined
}).format(new Date(value))

async function load(apply = false) {
  const version = ++overviewVersion
  if (apply) {
    applied.value = { ...filters }
    selectStatus('all')
  }
  const params = Object.fromEntries(Object.entries(applied.value).filter(([, value]) => value))
  loading.value = true
  error.value = ''
  try {
    const { data } = await request.get(endpoint, { params })
    if (version !== overviewVersion) return
    rows.value = data.items
    timeZone.value = data.timeZone
    applied.value = { ...applied.value, from: data.from, to: data.to }
    if (!filters.from) filters.from = data.from
    if (!filters.to) filters.to = data.to
    page.value = Math.min(page.value, pageCount.value)
  } catch (cause) {
    if (version !== overviewVersion) return
    const code = cause.response?.data?.error
    error.value = {
      range_too_broad: 'Too many records. Choose one store or a shorter date range.',
      invalid_range: 'Choose a valid date range of at most 31 days.',
      invalid_filters: 'Check the selected filters.'
    }[code] || 'Unable to load print reconciliation.'
  } finally {
    if (version === overviewVersion) loading.value = false
  }
}

async function loadStores(q = '') {
  const version = ++storeVersion
  storesLoading.value = true
  storesError.value = false
  try {
    const { data } = await request.get(`${endpoint}/stores`, { params: { q } })
    if (version === storeVersion) {
      const selectedStore = storeOptions.value.find(store => store.uuid === filters.store)
      storeOptions.value = selectedStore && !data.items.some(store => store.uuid === selectedStore.uuid)
        ? [selectedStore, ...data.items] : data.items
    }
  } catch {
    if (version === storeVersion) storesError.value = true
  } finally {
    if (version === storeVersion) storesLoading.value = false
  }
}

function openStores(open) { if (open) loadStores() }
function selectStatus(status) { activeStatus.value = status; page.value = 1 }

async function openDetail(order) {
  const version = ++detailVersion
  detailOpen.value = true
  detailLoading.value = true
  detailError.value = ''
  detail.value = null
  selected.value = order
  try {
    const { data } = await request.get(`${endpoint}/${order.uuid}`, { params: { kind: applied.value.kind } })
    if (version === detailVersion) detail.value = data
  } catch {
    if (version === detailVersion) detailError.value = 'Unable to load the print trace.'
  } finally {
    if (version === detailVersion) detailLoading.value = false
  }
}

function clearDetail() {
  ++detailVersion
  detail.value = null
  selected.value = null
  detailLoading.value = false
}

onMounted(() => load())
</script>
