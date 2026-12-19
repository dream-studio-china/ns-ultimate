<template>
  <el-button type="primary" plain :icon="DataAnalysis" @click="open">
    {{ $t('Campaign statistics') }}
  </el-button>
  <el-dialog
    v-model="visible"
    :title="$t('Campaign statistics')"
    width="min(960px, 96vw)"
    append-to-body
    align-center
    destroy-on-close
  >
    <div class="lottery-summary">
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      <label v-if="!fixedCampaignId" class="lottery-summary__select">
        <span>{{ $t('Campaign') }}</span>
        <el-select v-model="campaignId" filterable :loading="loadingCampaigns" @change="loadSummary">
          <el-option v-for="campaign in campaigns" :key="campaign.id" :value="campaign.id" :label="campaignLabel(campaign)" />
        </el-select>
      </label>
      <p v-if="loading" role="status">{{ $t('Loading') }}</p>
      <template v-else-if="summary">
        <el-descriptions :column="3" border>
          <el-descriptions-item :label="$t('Business date')">{{ summary.businessDate || '-' }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Draws')">{{ summary.draws }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Prize draws')">{{ summary.prizeDraws }}</el-descriptions-item>
          <el-descriptions-item :label="$t('No-prize draws')">{{ summary.noPrizeDraws }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Awards')">{{ summary.awards }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Redeemed')">{{ summary.redeemed }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Pending redemption')">{{ summary.pendingRedemption }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Expired')">{{ summary.expired }}</el-descriptions-item>
          <el-descriptions-item :label="$t('Online only awards')">{{ summary.onlineOnly }}</el-descriptions-item>
        </el-descriptions>
        <el-table :data="summary.perPrize || []" size="small" border style="margin-top: 14px">
          <el-table-column prop="displayName" :label="$t('Prize')" min-width="150" />
          <el-table-column prop="weight" :label="$t('Weight')" width="100" />
          <el-table-column :label="$t('Awarded / total')" min-width="120">
            <template #default="{ row }">{{ awardedTotal(row) }}</template>
          </el-table-column>
          <el-table-column :label="$t('Remaining')" width="100">
            <template #default="{ row }">{{ row.remaining ?? '-' }}</template>
          </el-table-column>
          <el-table-column :label="$t('Daily awarded / limit')" min-width="140">
            <template #default="{ row }">{{ dailyAwarded(row) }}</template>
          </el-table-column>
          <el-table-column :label="$t('Per-user total limit')" width="140">
            <template #default="{ row }">{{ row.perUserTotalLimit ?? '-' }}</template>
          </el-table-column>
          <el-table-column :label="$t('Per-user daily limit')" width="140">
            <template #default="{ row }">{{ row.perUserDailyLimit ?? '-' }}</template>
          </el-table-column>
        </el-table>
      </template>
      <p v-else-if="!loading" class="lottery-summary__empty">{{ $t('No data') }}</p>
    </div>
    <template #footer>
      <el-button @click="visible = false">{{ $t('Close') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { DataAnalysis } from '@element-plus/icons-vue'
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'

const props = defineProps({
  record: { type: Object, default: () => ({}) },
  refresh: { type: Function, default: () => {} }
})

const visible = ref(false)
const loading = ref(false)
const loadingCampaigns = ref(false)
const error = ref('')
const campaigns = ref([])
const campaignId = ref(null)
const summary = ref(null)
const fixedCampaignId = computed(() => props.record?.id ?? null)

const campaignLabel = campaign => `${campaign.name}${campaign.storeName ? ` · ${campaign.storeName}` : ` · ${t('Global')}`}${campaign.enabled === false ? ` · ${t('Disabled')}` : ''}`
const awardedTotal = row => `${row.awardedCount ?? 0} / ${row.totalLimit ?? '∞'}`
const dailyAwarded = row => `${row.dailyAwardedCount ?? 0} / ${row.dailyLimit ?? '∞'}`

async function loadCampaigns() {
  loadingCampaigns.value = true
  try {
    campaigns.value = await fetchAllPages(request.get, apiPath(API_PREFIX, 'manage/lottery-campaigns'), { '@order': 'entity.id|DESC' }, 100)
    if (!campaignId.value && campaigns.value.length) campaignId.value = campaigns.value[0].id
  } catch (cause) {
    error.value = t(cause.response?.data?.message || cause.message || 'Failed to load campaigns')
  } finally {
    loadingCampaigns.value = false
  }
}

async function loadSummary() {
  const id = fixedCampaignId.value ?? campaignId.value
  if (!id) {
    summary.value = null
    return
  }
  loading.value = true
  error.value = ''
  try {
    const response = await request.get(apiPath(API_PREFIX, `manage/lottery-campaigns/${id}/summary`))
    summary.value = response.data
  } catch (cause) {
    error.value = t(cause.response?.data?.message || cause.message || 'Failed to load statistics')
    summary.value = null
  } finally {
    loading.value = false
  }
}

async function open() {
  visible.value = true
  error.value = ''
  summary.value = null
  if (!fixedCampaignId.value) {
    await loadCampaigns()
  }
  await loadSummary()
}

onMounted(() => {
  if (fixedCampaignId.value) loadSummary()
})
</script>

<style scoped>
.lottery-summary { display: flex; flex-direction: column; gap: 12px; max-height: 68vh; overflow: auto; }
.lottery-summary__select { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.lottery-summary__select :deep(.el-select) { width: 100%; }
.lottery-summary__empty { margin: 0; color: var(--el-text-color-secondary); }
</style>
