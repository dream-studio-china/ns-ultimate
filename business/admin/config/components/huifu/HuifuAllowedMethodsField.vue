<template>
  <div class="huifu-allowed-methods-field">
    <el-select
      :model-value="selected"
      multiple
      filterable
      :loading="loading"
      :disabled="loading"
      :placeholder="$t('Please select')"
      @update:model-value="update"
    >
      <el-option
        v-for="option in options"
        :key="option.value"
        :label="$t(option.labelKey)"
        :value="option.value"
      />
    </el-select>
    <p v-if="error" class="huifu-allowed-methods-field__error" role="alert">{{ error }}</p>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { API_PREFIX, apiPath } from '@/api/prefix'
import { t } from '@/i18n'
import request from '@/utils/request'
import { fetchAllPages, referenceUuid } from '../catalog/catalog-copy.mjs'
import {
  huifuAllowedMethodsForMerchant,
  huifuPaymentMethodOptions,
  normalizeHuifuPaymentMethods,
  sameHuifuPaymentMethods
} from './huifu-payment-methods.mjs'

const props = defineProps({
  form: { type: Object, required: true },
  property: { type: String, required: true }
})

const merchantsEndpoint = apiPath(API_PREFIX, 'manage/huifu-merchants')
const merchants = ref([])
const loading = ref(true)
const ready = ref(false)
const error = ref('')
const pendingMerchantChange = ref(false)

const merchantUuid = computed(() => referenceUuid(props.form.merchantUuid))
const selectedMerchant = computed(() => merchants.value.find(merchant => referenceUuid(merchant) === merchantUuid.value) ?? null)
const capabilities = computed(() => normalizeHuifuPaymentMethods(selectedMerchant.value?.capabilities))
const options = computed(() => huifuPaymentMethodOptions(
  ready.value && merchantUuid.value && selectedMerchant.value ? capabilities.value : undefined
))
const selected = computed(() => normalizeHuifuPaymentMethods(props.form[props.property]))

watch(merchantUuid, (next, previous) => {
  if (!ready.value) {
    if (next !== previous) pendingMerchantChange.value = true
    return
  }
  synchronize(next !== previous)
})

function synchronize(replace) {
  const current = normalizeHuifuPaymentMethods(props.form[props.property])
  const next = huifuAllowedMethodsForMerchant(current, capabilities.value, replace)
  if (!sameHuifuPaymentMethods(current, next)) props.form[props.property] = next
}

function update(value) {
  props.form[props.property] = normalizeHuifuPaymentMethods(value)
}

async function loadMerchants() {
  loading.value = true
  error.value = ''
  try {
    merchants.value = await fetchAllPages(request.get, merchantsEndpoint, { '@order': 'entity.name|ASC' }, 100)
  } catch (cause) {
    error.value = t(cause?.response?.data?.message || cause?.message || 'Failed to load Huifu merchant capabilities')
  } finally {
    ready.value = true
    loading.value = false
    synchronize(pendingMerchantChange.value)
    pendingMerchantChange.value = false
  }
}

loadMerchants()
</script>

<style scoped>
.huifu-allowed-methods-field { width: 100%; }
.huifu-allowed-methods-field :deep(.el-select) { width: 100%; }
.huifu-allowed-methods-field__error {
  margin: 6px 0 0;
  color: var(--el-color-danger);
  font-size: 12px;
}
</style>
