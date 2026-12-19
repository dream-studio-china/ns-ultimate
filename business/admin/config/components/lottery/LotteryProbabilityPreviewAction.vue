<template>
  <el-button type="primary" plain :icon="PieChart" @click="open">
    {{ $t('Probability preview') }}
  </el-button>
  <el-dialog
    v-model="visible"
    :title="$t('Probability preview')"
    width="min(760px, 96vw)"
    append-to-body
    align-center
    destroy-on-close
  >
    <div class="lottery-preview">
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      <label v-if="!fixedCampaignId" class="lottery-preview__select">
        <span>{{ $t('Campaign') }}</span>
        <el-select v-model="campaignId" filterable :loading="loadingCampaigns" @change="loadPreview">
          <el-option v-for="campaign in campaigns" :key="campaign.id" :value="campaign.id" :label="campaignLabel(campaign)" />
        </el-select>
      </label>
      <el-alert :title="$t('Probability preview help')" type="info" :closable="false" show-icon />
      <p v-if="loading" role="status">{{ $t('Loading') }}</p>
      <template v-else-if="preview">
        <el-descriptions :column="2" border>
          <el-descriptions-item :label="$t('Probability mode')">
            {{ preview.mode === 'weighted' ? $t('Weighted probability') : $t('Fixed probability') }}
          </el-descriptions-item>
          <el-descriptions-item :label="$t('Total weight')">{{ preview.totalWeight }}</el-descriptions-item>
        </el-descriptions>
        <el-table :data="preview.rows" size="small" border style="margin-top: 12px">
          <el-table-column :label="$t('Prize')" min-width="180">
            <template #default="{ row }">{{ row.prize.displayName || row.prize.prizeName || '-' }}</template>
          </el-table-column>
          <el-table-column :label="$t('Enabled')" width="90">
            <template #default="{ row }">{{ row.prize.enabled === false ? $t('No') : $t('Yes') }}</template>
          </el-table-column>
          <el-table-column prop="weight" :label="$t('Weight')" width="100" />
          <el-table-column :label="$t('Configured probability')" width="170">
            <template #default="{ row }">{{ formatProbability(row.probability) }}</template>
          </el-table-column>
        </el-table>
        <el-descriptions :column="1" border style="margin-top: 12px">
          <el-descriptions-item :label="$t('No-prize weight')">{{ preview.noPrizeWeight }}</el-descriptions-item>
          <el-descriptions-item :label="$t('No-prize probability')">{{ formatProbability(preview.noPrizeProbability) }}</el-descriptions-item>
        </el-descriptions>
      </template>
      <p v-else-if="!loading" class="lottery-preview__empty">{{ $t('No data') }}</p>
    </div>
    <template #footer>
      <el-button @click="visible = false">{{ $t('Close') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { PieChart } from '@element-plus/icons-vue'
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'
import { formatProbability, probabilityPreview } from './lottery-preview.mjs'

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
const preview = ref(null)
const fixedCampaignId = computed(() => props.record?.id ?? null)

const campaignLabel = campaign => `${campaign.name}${campaign.storeName ? ` · ${campaign.storeName}` : ` · ${t('Global')}`}${campaign.enabled === false ? ` · ${t('Disabled')}` : ''}`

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

async function loadPreview() {
  const id = fixedCampaignId.value ?? campaignId.value
  if (!id) {
    preview.value = null
    return
  }
  loading.value = true
  error.value = ''
  try {
    const response = await request.get(apiPath(API_PREFIX, `manage/lottery-campaigns/${id}`))
    const campaign = response.data
    preview.value = probabilityPreview(campaign, campaign?.prizes)
  } catch (cause) {
    error.value = t(cause.response?.data?.message || cause.message || 'Failed to load campaign')
    preview.value = null
  } finally {
    loading.value = false
  }
}

async function open() {
  visible.value = true
  error.value = ''
  preview.value = null
  if (!fixedCampaignId.value) {
    await loadCampaigns()
  }
  await loadPreview()
}

onMounted(() => {
  if (fixedCampaignId.value) loadPreview()
})
</script>

<style scoped>
.lottery-preview { display: flex; flex-direction: column; gap: 12px; max-height: 68vh; overflow: auto; }
.lottery-preview__select { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.lottery-preview__select :deep(.el-select) { width: 100%; }
.lottery-preview__empty { margin: 0; color: var(--el-text-color-secondary); }
</style>
