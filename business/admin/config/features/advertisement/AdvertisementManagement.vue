<template>
  <section class="advertisement-admin">
    <header class="advertisement-admin__header">
      <div>
        <h1>{{ $t('Advertisement management') }}</h1>
        <p>{{ $t('Order page advertisements help') }}</p>
      </div>
      <div class="advertisement-admin__actions">
        <el-button :loading="loading" icon="el-icon-refresh" @click="load">{{ $t('Refresh') }}</el-button>
        <el-button type="primary" icon="el-icon-plus" @click="openCreate">{{ $t('New advertisement') }}</el-button>
      </div>
    </header>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon class="advertisement-admin__alert" />

    <div v-loading="loading" class="advertisement-admin__table-wrap">
      <el-table :data="rows" :empty-text="$t('No advertisements yet')" row-key="id">
        <el-table-column :label="$t('Image')" width="96">
          <template #default="{ row }">
            <el-image
              v-if="row.imageUrl"
              :src="imageSrc(row.imageUrl)"
              :preview-src-list="[imageSrc(row.imageUrl)]"
              fit="cover"
              preview-teleported
              class="advertisement-admin__image"
            />
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column prop="name" :label="$t('Advertisement name')" min-width="180" show-overflow-tooltip />
        <el-table-column :label="$t('Placement')" width="130">
          <template #default="{ row }">{{ $t(placementLabel(row.placement)) }}</template>
        </el-table-column>
        <el-table-column :label="$t('Store scope')" min-width="160" show-overflow-tooltip>
          <template #default="{ row }">{{ storeLabel(row.storeUuid) }}</template>
        </el-table-column>
        <el-table-column :label="$t('Link')" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">{{ linkLabel(row) }}</template>
        </el-table-column>
        <el-table-column :label="$t('Enabled')" width="100">
          <template #default="{ row }">
            <el-switch
              :model-value="row.enabled"
              :loading="busyId === row.id"
              @change="value => toggleEnabled(row, value)"
            />
          </template>
        </el-table-column>
        <el-table-column prop="sortOrder" :label="$t('Sort order')" width="110" />
        <el-table-column :label="$t('Actions')" width="190" fixed="right">
          <template #default="{ row }">
            <el-button size="small" icon="el-icon-edit" plain @click="openEdit(row)">{{ $t('Edit') }}</el-button>
            <el-popconfirm :title="$t('Delete this advertisement?')" @confirm="remove(row)">
              <template #reference>
                <el-button size="small" type="danger" icon="el-icon-delete" plain>{{ $t('Delete') }}</el-button>
              </template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? $t('Edit advertisement') : $t('New advertisement')"
      width="680px"
      align-center
      destroy-on-close
    >
      <el-form label-width="140px">
        <el-form-item :label="$t('Advertisement name')" required>
          <el-input v-model="form.name" maxlength="255" />
        </el-form-item>
        <el-form-item :label="$t('Placement')" required>
          <el-select v-model="form.placement">
            <el-option :label="$t('Order page')" value="order_page" />
          </el-select>
        </el-form-item>
        <el-form-item :label="$t('Store scope')">
          <el-select v-model="form.storeUuid" filterable clearable :placeholder="$t('All stores')">
            <el-option
              v-for="store in stores"
              :key="store.uuid"
              :label="store.label"
              :value="store.uuid"
            />
          </el-select>
        </el-form-item>
        <el-form-item :label="$t('Image')" required>
          <div class="advertisement-admin__upload">
            <el-upload
              :action="uploadUrl"
              :headers="uploadHeaders"
              :data="uploadData"
              name="file"
              accept="image/png,image/jpeg,image/webp"
              :show-file-list="false"
              :before-upload="beforeImageUpload"
              :on-success="imageUploaded"
              :on-error="imageUploadFailed"
            >
              <el-button :loading="uploading" type="primary" plain icon="el-icon-upload">
                {{ form.imageUrl ? $t('Replace image') : $t('Upload image') }}
              </el-button>
            </el-upload>
            <div v-if="form.imageUrl" class="advertisement-admin__preview">
              <el-image
                :src="imageSrc(form.imageUrl)"
                :preview-src-list="[imageSrc(form.imageUrl)]"
                fit="cover"
                preview-teleported
                class="advertisement-admin__preview-image"
              />
              <el-button text type="danger" @click="form.imageUrl = ''">{{ $t('Remove image') }}</el-button>
            </div>
          </div>
        </el-form-item>
        <el-form-item :label="$t('Link type')">
          <el-select v-model="form.linkType" @change="changeLinkType">
            <el-option
              v-for="option in linkTypeOptions"
              :key="option.value"
              :label="$t(option.label)"
              :value="option.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item v-if="form.linkType === 'coupon_activity'" :label="$t('Coupon activity')" required>
          <el-select v-model="form.targetUuid" filterable :placeholder="$t('Select a coupon activity')">
            <el-option
              v-for="item in couponActivities"
              :key="item.uuid"
              :label="item.label"
              :value="item.uuid"
            />
          </el-select>
        </el-form-item>
        <el-form-item v-if="form.linkType === 'lottery_campaign'" :label="$t('Lottery campaign')" required>
          <el-select v-model="form.targetUuid" filterable :placeholder="$t('Select a lottery campaign')">
            <el-option
              v-for="item in lotteryCampaigns"
              :key="item.uuid"
              :label="item.label"
              :value="item.uuid"
            />
          </el-select>
        </el-form-item>
        <el-form-item v-if="form.linkType === 'custom_url'" :label="$t('Custom URL')" required>
          <el-input v-model="form.customUrl" :placeholder="$t('Custom URL placeholder')" />
        </el-form-item>
        <el-form-item :label="$t('Enabled')">
          <el-switch v-model="form.enabled" />
        </el-form-item>
        <el-form-item :label="$t('Sort order')">
          <el-input-number v-model="form.sortOrder" :min="0" :step="1" step-strictly />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">{{ $t('Cancel') }}</el-button>
        <el-button type="primary" :loading="saving" @click="save">{{ $t('Save') }}</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import { t } from '@/i18n'
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { getUploadData, getUploadHeaders, getUploadUrl } from '@/utils/upload'
import SIP from '@/utils/simple-image-process'
import { createUiFeedback } from '@/easyadmin/ui/vue/feedback'
import {
  advertisementFormFromContent,
  advertisementPayloadWithEnabled,
  advertisementRows,
  buildAdvertisementPayload,
  emptyAdvertisementForm,
  validateAdvertisementForm
} from './advertisement-admin.mjs'

const contentsPath = apiPath(API_PREFIX, 'manage/contents')
const storesPath = apiPath(API_PREFIX, 'manage/stores')
const couponActivitiesPath = apiPath(API_PREFIX, 'manage/coupon-activities')
const lotteryCampaignsPath = apiPath(API_PREFIX, 'manage/lottery-campaigns')
const uploadUrl = getUploadUrl()
const uploadHeaders = getUploadHeaders()
const uploadData = getUploadData()
const linkTypeOptions = [
  { value: 'none', label: 'No link' },
  { value: 'coupon_activity', label: 'Coupon activity' },
  { value: 'lottery_campaign', label: 'Lottery campaign' },
  { value: 'custom_url', label: 'Custom URL' }
]

const rows = ref([])
const loading = ref(false)
const saving = ref(false)
const uploading = ref(false)
const busyId = ref(null)
const error = ref('')
const dialogVisible = ref(false)
const editingId = ref(null)
const existingMetadata = ref({})
const form = reactive(emptyAdvertisementForm())
const stores = ref([])
const couponActivities = ref([])
const lotteryCampaigns = ref([])

const placementLabel = placement => placement === 'order_page' ? 'Order page' : String(placement || '')

function imageSrc(url) {
  return SIP.getPicture(url)
}

function optionLabel(record) {
  return record?.name || record?.__toString || record?.code || record?.uuid || ''
}

function optionFromRecord(record) {
  const uuid = typeof record?.uuid === 'string' ? record.uuid : ''
  return { uuid, label: optionLabel(record) }
}

function storeLabel(storeUuid) {
  if (!storeUuid) return t('All stores')
  const store = stores.value.find(item => item.uuid === storeUuid)
  return store ? store.label : storeUuid
}

function targetLabel(targetUuid, options) {
  if (!targetUuid) return ''
  const target = options.find(item => item.uuid === targetUuid)
  return target ? target.label : targetUuid
}

function linkLabel(row) {
  if (!row.linkType || row.linkType === 'none') return t('No link')
  if (row.linkType === 'coupon_activity') {
    return `${t('Coupon activity')}: ${targetLabel(row.targetUuid, couponActivities.value)}`
  }
  if (row.linkType === 'lottery_campaign') {
    return `${t('Lottery campaign')}: ${targetLabel(row.targetUuid, lotteryCampaigns.value)}`
  }
  if (row.linkType === 'custom_url') return `${t('Custom URL')}: ${row.customUrl || ''}`
  return t('Unknown link type.')
}

async function loadContents() {
  const contents = []
  let page = 1
  let pages = 1
  do {
    const response = await request.get(contentsPath, {
      params: { page, limit: 100, '@order': 'entity.sortOrder|ASC, entity.id|ASC' }
    })
    const batch = Array.isArray(response?.data) ? response.data : []
    contents.push(...batch)
    const paginator = response?.paginator || {}
    pages = Math.max(1, Number(paginator.pages) || 1)
    if (!batch.length) break
    page++
  } while (page <= pages)
  return contents
}

async function loadOptionPages(path) {
  const options = []
  let page = 1
  let pages = 1
  do {
    const response = await request.get(path, { params: { page, limit: 100 } })
    const batch = Array.isArray(response?.data) ? response.data : []
    options.push(...batch.map(optionFromRecord).filter(option => option.uuid))
    const paginator = response?.paginator || {}
    pages = Math.max(1, Number(paginator.pages) || 1)
    if (!batch.length) break
    page++
  } while (page <= pages)
  return options
}

async function loadOptions() {
  const [storeOptions, activityOptions, campaignOptions] = await Promise.all([
    loadOptionPages(storesPath).catch(() => []),
    loadOptionPages(couponActivitiesPath).catch(() => []),
    loadOptionPages(lotteryCampaignsPath).catch(() => [])
  ])
  stores.value = storeOptions
  couponActivities.value = activityOptions
  lotteryCampaigns.value = campaignOptions
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const contents = await loadContents()
    rows.value = advertisementRows(contents)
  } catch (cause) {
    error.value = cause?.response?.data?.message || t('Failed to load advertisements')
  } finally {
    loading.value = false
  }
}

function resetForm(values = emptyAdvertisementForm()) {
  Object.assign(form, emptyAdvertisementForm(), values)
}

function openCreate() {
  editingId.value = null
  existingMetadata.value = {}
  resetForm()
  dialogVisible.value = true
  loadOptions()
}

function openEdit(row) {
  editingId.value = row.id
  existingMetadata.value = { ...(row.metadata || {}) }
  resetForm(advertisementFormFromContent({ title: row.name, sortOrder: row.sortOrder, metadata: row.metadata }))
  dialogVisible.value = true
  loadOptions()
}

function changeLinkType(type) {
  form.targetUuid = ''
  if (type !== 'custom_url') form.customUrl = ''
}

function beforeImageUpload(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    createUiFeedback().error(t('Only PNG, JPEG or WebP images up to 10MB are allowed.'))
    return false
  }
  uploading.value = true
  return true
}

function imageUploaded(response) {
  uploading.value = false
  const path = response?.data?.path || (typeof response?.data === 'string' ? response.data : '')
  if (!path) {
    createUiFeedback().error(t('Image upload failed.'))
    return
  }
  form.imageUrl = path
}

function imageUploadFailed() {
  uploading.value = false
  createUiFeedback().error(t('Image upload failed.'))
}

async function save() {
  const invalid = validateAdvertisementForm(form)
  if (invalid) {
    createUiFeedback().error(t(invalid))
    return
  }
  saving.value = true
  try {
    const payload = buildAdvertisementPayload(form, existingMetadata.value)
    if (editingId.value) {
      await request.put(`${contentsPath}/${editingId.value}`, payload)
    } else {
      await request.post(contentsPath, payload)
    }
    createUiFeedback().success(t('Advertisement saved'))
    dialogVisible.value = false
    await load()
  } catch (cause) {
    createUiFeedback().error(cause?.response?.data?.message || cause?.message || t('Failed to save advertisement'))
  } finally {
    saving.value = false
  }
}

async function toggleEnabled(row, enabled) {
  if (busyId.value) return
  busyId.value = row.id
  try {
    await request.put(`${contentsPath}/${row.id}`, advertisementPayloadWithEnabled(row, enabled))
    row.enabled = Boolean(enabled)
    createUiFeedback().success(t('Advertisement saved'))
  } catch (cause) {
    createUiFeedback().error(cause?.response?.data?.message || cause?.message || t('Failed to save advertisement'))
  } finally {
    busyId.value = null
  }
}

async function remove(row) {
  try {
    await request.delete(`${contentsPath}/${row.id}`)
    createUiFeedback().success(t('Advertisement deleted'))
    await load()
  } catch (cause) {
    createUiFeedback().error(cause?.response?.data?.message || cause?.message || t('Failed to delete advertisement'))
  }
}

onMounted(() => {
  loadOptions()
  load()
})
</script>

<style scoped>
.advertisement-admin { max-width: 1500px; margin: 0 auto; padding: 28px; color: var(--text-primary); }
.advertisement-admin__header { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; margin-bottom: 22px; }
.advertisement-admin__header h1 { margin: 0 0 8px; font-size: 24px; }
.advertisement-admin__header p { max-width: 760px; margin: 0; color: var(--text-secondary); font-size: 13px; line-height: 1.7; }
.advertisement-admin__actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.advertisement-admin__alert { margin-bottom: 16px; }
.advertisement-admin__table-wrap { padding: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
.advertisement-admin__image { width: 48px; height: 48px; border-radius: 6px; }
.advertisement-admin__upload { display: grid; gap: 10px; justify-items: start; }
.advertisement-admin__preview { display: flex; align-items: center; gap: 12px; }
.advertisement-admin__preview-image { width: 96px; height: 54px; border-radius: 6px; }
@media (max-width: 760px) {
  .advertisement-admin { padding: 18px 12px; }
  .advertisement-admin__header { flex-direction: column; }
  .advertisement-admin__actions { flex-wrap: wrap; }
}
</style>
