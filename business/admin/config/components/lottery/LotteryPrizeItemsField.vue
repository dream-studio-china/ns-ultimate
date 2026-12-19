<template>
  <div class="lottery-prize-items-field">
    <div class="lottery-prize-items-field__header">
      <strong>{{ $t('Reward items') }}</strong>
      <el-button size="small" type="primary" plain @click="addItem">{{ $t('Add reward item') }}</el-button>
    </div>
    <p class="lottery-prize-items-field__hint">{{ $t('Combination reward help') }}</p>
    <el-alert v-if="catalogError" :title="catalogError" type="warning" :closable="false" show-icon />
    <el-alert v-if="!items.length" :title="$t('At least one reward item is required')" type="warning" :closable="false" show-icon />

    <div v-for="(item, index) in items" :key="index" class="lottery-prize-item">
      <div class="lottery-prize-item__head">
        <strong>{{ $t('Reward item') }} {{ index + 1 }}</strong>
        <div>
          <el-button size="small" link type="primary" :disabled="index === 0" @click="moveItem(index, -1)">{{ $t('Move up') }}</el-button>
          <el-button size="small" link type="primary" :disabled="index === items.length - 1" @click="moveItem(index, 1)">{{ $t('Move down') }}</el-button>
          <el-button size="small" link type="danger" @click="removeItem(index)">{{ $t('Remove') }}</el-button>
        </div>
      </div>
      <div class="lottery-prize-item__grid">
        <label class="lottery-prize-item__field">
          <span>{{ $t('Reward type') }}</span>
          <el-select v-model="item.type" :placeholder="$t('Select reward type')" @change="onTypeChange(item)">
            <el-option :label="$t('Physical item')" value="physical" />
            <el-option :label="$t('Coupon')" value="coupon" />
          </el-select>
        </label>
        <template v-if="item.type === 'physical'">
          <label class="lottery-prize-item__field">
            <span>{{ $t('Item name') }}</span>
            <el-input v-model="item.config.name" maxlength="120" />
          </label>
          <label class="lottery-prize-item__field">
            <span>{{ $t('Quantity') }}</span>
            <el-input-number v-model="item.config.quantity" :min="1" :max="100" :controls="false" />
          </label>
          <label class="lottery-prize-item__field lottery-prize-item__field--wide">
            <span>{{ $t('Item description') }}</span>
            <el-input :model-value="item.config.description ?? ''" maxlength="500" @update:model-value="setDescription(item, $event)" />
          </label>
        </template>
        <template v-else>
          <label class="lottery-prize-item__field lottery-prize-item__field--wide">
            <span>{{ $t('Coupon activity') }}</span>
            <el-select v-model="item.config.couponActivityUuid" filterable :placeholder="$t('Select coupon activity')">
              <el-option v-for="activity in couponActivityOptions" :key="activity.uuid" :label="activity.label" :value="activity.uuid" />
            </el-select>
            <small v-if="!couponActivityOptions.length">{{ $t('No lottery-enabled coupon activities') }}</small>
          </label>
          <label class="lottery-prize-item__field">
            <span>{{ $t('Coupon quantity') }}</span>
            <el-input-number v-model="item.config.quantity" :min="1" :max="100" :controls="false" />
          </label>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import request from '@/utils/request'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import { fetchAllPages } from '../catalog/catalog-copy.mjs'

const props = defineProps({
  form: { type: Object, required: true },
  property: { type: String, required: true }
})

const activities = ref([])
const catalogError = ref('')

const items = computed(() => Array.isArray(props.form[props.property]) ? props.form[props.property] : [])

const couponActivityOptions = computed(() => {
  const options = activities.value
    .filter(activity => Array.isArray(activity.issuanceChannels) && activity.issuanceChannels.includes('lottery'))
    .map(activity => ({
      uuid: activity.uuid,
      label: `${activity.name} · ${activity.couponName || '-'}${activity.enabled ? '' : ` · ${t('Disabled')}`}`
    }))
  for (const item of items.value) {
    if (item.type === 'coupon' && item.config?.couponActivityUuid && !options.some(option => option.uuid === item.config.couponActivityUuid)) {
      options.push({ uuid: item.config.couponActivityUuid, label: `${item.config.couponActivityUuid} · ${t('Not configured for lottery')}` })
    }
  }
  return options
})

function ensureItems() {
  if (!Array.isArray(props.form[props.property])) {
    props.form[props.property] = []
  }
  return props.form[props.property]
}

function newItem(type) {
  return type === 'coupon'
    ? { type: 'coupon', config: { couponActivityUuid: '', quantity: 1 } }
    : { type: 'physical', config: { name: '', quantity: 1, description: null } }
}

function addItem() {
  ensureItems().push(newItem('physical'))
}

function removeItem(index) {
  ensureItems().splice(index, 1)
}

function moveItem(index, offset) {
  const target = index + offset
  const list = ensureItems()
  if (target < 0 || target >= list.length) return
  const [item] = list.splice(index, 1)
  list.splice(target, 0, item)
}

function onTypeChange(item) {
  item.config = newItem(item.type).config
}

function setDescription(item, value) {
  item.config.description = value === null || value === undefined || value === '' ? null : value
}

async function loadCatalog() {
  try {
    activities.value = await fetchAllPages(request.get, apiPath(API_PREFIX, 'manage/coupon-activities'), { '@order': 'entity.id|DESC' }, 100)
  } catch (cause) {
    catalogError.value = t(cause.response?.data?.message || cause.message || 'Failed to load coupon activities')
  }
}

onMounted(loadCatalog)
</script>

<style scoped>
.lottery-prize-items-field { width: 100%; display: flex; flex-direction: column; gap: 8px; }
.lottery-prize-items-field__header { display: flex; justify-content: space-between; align-items: center; }
.lottery-prize-items-field__hint { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; }
.lottery-prize-item { border: 1px solid var(--el-border-color-light); border-radius: 6px; padding: 12px; }
.lottery-prize-item__head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.lottery-prize-item__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px 12px; }
.lottery-prize-item__field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
.lottery-prize-item__field--wide { grid-column: 1 / -1; }
.lottery-prize-item__field :deep(.el-select), .lottery-prize-item__field :deep(.el-input-number), .lottery-prize-item__field :deep(.el-input) { width: 100%; }
.lottery-prize-item__field small { color: var(--el-text-color-secondary); }
</style>
