<template>
  <el-button type="primary" plain :icon="Check" @click="open">
    {{ $t('Redeem award') }}
  </el-button>
  <el-dialog
    v-model="visible"
    :title="$t('Redeem award')"
    width="min(760px, 96vw)"
    append-to-body
    align-center
    destroy-on-close
  >
    <div class="lottery-redemption">
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      <label class="lottery-redemption__field">
        <span>{{ $t('Store') }}</span>
        <el-select v-model="storeUuid" filterable :loading="loadingStores" :placeholder="$t('Select store')" @change="resetLookup">
          <el-option v-for="store in stores" :key="store.uuid" :value="store.uuid" :label="storeLabel(store)" />
        </el-select>
      </label>
      <label class="lottery-redemption__field">
        <span>{{ $t('Redemption code') }}</span>
        <div class="lottery-redemption__code">
          <el-input
            v-model="code"
            clearable
            maxlength="64"
            :placeholder="$t('Enter redemption code')"
            @input="resetLookup"
            @keyup.enter="lookup"
          />
          <el-button type="primary" :loading="busy === 'lookup'" :disabled="!canLookup || !!busy" @click="lookup">
            {{ $t('Lookup code') }}
          </el-button>
        </div>
      </label>
      <p v-if="!result && !loadingStores" class="lottery-redemption__hint">{{ $t('Redemption lookup help') }}</p>
      <template v-if="result">
        <el-descriptions :column="2" border>
          <el-descriptions-item :label="$t('Campaign')">{{ result.campaignName || '-' }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Prize')">{{ result.prizeName || '-' }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Status')">{{ awardStatusLabel(result.status) }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Expires at')">{{ formatDate(result.expiresAt) }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Store')">{{ result.storeName || '-' }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Redemption')">{{ redemptionSummary }}</el-descriptions-item>
        </el-descriptions>
        <el-alert v-if="result.canRedeem" :title="$t('Award is redeemable')" type="success" :closable="false" show-icon />
        <el-alert v-else :title="reasonLabel(result.reason)" type="warning" :closable="false" show-icon />
        <div class="lottery-redemption__items">
          <strong>{{ $t('Reward items') }}</strong>
          <ul>
            <li v-for="(item, index) in itemRows" :key="index">
              <span>{{ item.description }}</span>
              <small>{{ itemStatusLabel(item.status) }}</small>
            </li>
          </ul>
        </div>
        <label v-if="result.canRedeem" class="lottery-redemption__field">
          <span>{{ $t('Note') }}</span>
          <el-input
            v-model="note"
            type="textarea"
            :rows="2"
            maxlength="500"
            show-word-limit
            :placeholder="$t('Optional note')"
          />
        </label>
      </template>
    </div>
    <template #footer>
      <el-button :disabled="!!busy" @click="visible = false">{{ $t('Close') }}</el-button>
      <el-button type="primary" :loading="busy === 'confirm'" :disabled="!canConfirm || !!busy" @click="confirm">
        {{ $t('Confirm redemption') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import { Check } from '@element-plus/icons-vue'
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import { createUiFeedback } from '@/easyadmin/ui/vue/feedback'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'

const props = defineProps({
  refresh: { type: Function, default: () => {} }
})

const visible = ref(false)
const loadingStores = ref(false)
const busy = ref('')
const error = ref('')
const stores = ref([])
const storeUuid = ref('')
const code = ref('')
const note = ref('')
const result = ref(null)
const commandUuid = ref('')

const newCommandId = () => {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const canLookup = computed(() => Boolean(storeUuid.value && code.value.trim()))
const canConfirm = computed(() => Boolean(result.value?.canRedeem && storeUuid.value && code.value.trim() && commandUuid.value))
const itemRows = computed(() => Array.isArray(result.value?.items) ? result.value.items : [])
const redemptionSummary = computed(() => {
  const redemption = result.value?.redemption
  if (!redemption) return '-'
  return `${redemption.storeName || redemption.storeUuid || '-'} · ${formatDate(redemption.redeemedAt)}`
})

const storeLabel = store => `${store.name || store.code || store.uuid}${store.code ? ` (${store.code})` : ''}${store.status && store.status !== 'active' ? ` · ${t('Disabled')}` : ''}`
const awardStatusLabel = value => ({
  completed: t('Completed'),
  pending_redemption: t('Pending redemption'),
  redeemed: t('Redeemed'),
  expired: t('Expired')
}[value] || value || '-')
const itemStatusLabel = value => ({
  pending: t('Pending'),
  granted: t('Granted'),
  redeemed: t('Redeemed')
}[value] || value || '-')
const reasonLabel = reason => reason ? t(reason) : t('Award cannot be redeemed')
const formatDate = value => {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function resetLookup() {
  result.value = null
  error.value = ''
  commandUuid.value = newCommandId()
}

async function loadStores() {
  loadingStores.value = true
  try {
    stores.value = await fetchAllPages(request.get, apiPath(API_PREFIX, 'manage/stores'), { '@order': 'entity.name|ASC' }, 100)
    if (!stores.value.some(store => store.uuid === storeUuid.value)) storeUuid.value = ''
    if (!storeUuid.value && stores.value.length === 1) storeUuid.value = stores.value[0].uuid
  } catch (cause) {
    error.value = t(cause.response?.data?.message || cause.message || 'Failed to load stores')
  } finally {
    loadingStores.value = false
  }
}

async function open() {
  visible.value = true
  error.value = ''
  result.value = null
  code.value = ''
  note.value = ''
  commandUuid.value = newCommandId()
  await loadStores()
}

async function lookup() {
  if (!canLookup.value || busy.value) return
  busy.value = 'lookup'
  error.value = ''
  try {
    const response = await request.post('/api/v1/manage/lottery-redemptions/lookup', {
      storeUuid: storeUuid.value,
      code: code.value.trim()
    })
    result.value = response.data
  } catch (cause) {
    result.value = null
    error.value = t(cause.response?.data?.message || cause.response?.data?.error || cause.message || 'Failed to lookup redemption code')
  } finally {
    busy.value = ''
  }
}

async function confirm() {
  if (!canConfirm.value || busy.value) return
  busy.value = 'confirm'
  error.value = ''
  try {
    const body = {
      storeUuid: storeUuid.value,
      code: code.value.trim(),
      commandUuid: commandUuid.value
    }
    const trimmedNote = note.value.trim()
    if (trimmedNote) body.note = trimmedNote
    await request.post('/api/v1/manage/lottery-redemptions/confirm', body)
    createUiFeedback().success(t('Award redeemed'))
    visible.value = false
    props.refresh()
    commandUuid.value = newCommandId()
  } catch (cause) {
    error.value = t(cause.response?.data?.message || cause.response?.data?.error || cause.message || 'Failed to redeem award')
  } finally {
    busy.value = ''
  }
}
</script>

<style scoped>
.lottery-redemption { display: flex; flex-direction: column; gap: 12px; max-height: 68vh; overflow: auto; }
.lottery-redemption__field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.lottery-redemption__field :deep(.el-select),
.lottery-redemption__field :deep(.el-input) { width: 100%; }
.lottery-redemption__code { display: flex; gap: 8px; }
.lottery-redemption__hint { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; }
.lottery-redemption__items ul { margin: 8px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
.lottery-redemption__items li { display: flex; justify-content: space-between; gap: 12px; }
.lottery-redemption__items small { color: var(--el-text-color-secondary); }
</style>
