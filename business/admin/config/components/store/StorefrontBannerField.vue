<template>
  <div class="storefront-banner-field">
    <div class="storefront-banner-field__preview" :class="{ 'is-empty': !bannerUrl }">
      <el-image v-if="bannerUrl" :src="bannerUrl" fit="cover" class="storefront-banner-field__image" />
      <span v-else class="storefront-banner-field__placeholder">16:9</span>
    </div>

    <div class="storefront-banner-field__actions">
      <el-upload
        ref="upload"
        :action="uploadAction"
        :data="uploadData"
        :headers="uploadHeaders"
        :show-file-list="false"
        :disabled="uploading"
        accept="image/*"
        :before-upload="beforeUpload"
        :on-success="handleSuccess"
        :on-error="handleError"
      >
        <el-button size="small" type="primary" :loading="uploading">{{ $t('Upload') }}</el-button>
      </el-upload>
      <el-button
        v-if="bannerUrl"
        size="small"
        type="danger"
        plain
        :disabled="uploading"
        @click="clear"
      >{{ $t('Delete') }}</el-button>
    </div>

    <p class="storefront-banner-field__hint">{{ $t('Storefront banner ratio help') }}</p>

    <div class="storefront-banner-field__link">
      <span class="storefront-banner-field__label">{{ $t('Storefront banner link') }}</span>
      <el-input
        v-model="bannerLink"
        :placeholder="$t('Storefront banner link placeholder')"
        maxlength="500"
        clearable
      />
      <p v-if="linkInvalid" class="storefront-banner-field__error">{{ $t('Storefront banner link invalid') }}</p>
      <p v-else class="storefront-banner-field__hint">{{ $t('Storefront banner link help') }}</p>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref } from 'vue'
import { t } from '@/i18n'
import { createUiFeedback } from '@/easyadmin/ui/vue/feedback'
import { getUploadData, getUploadHeaders, getUploadUrl, getPictureUrl, resolveUploadPath } from '@/utils/upload'
import { isStorefrontBannerRatio, readImageDimensions } from './storefront-banner.mjs'

defineOptions({ inheritAttrs: false })
const props = defineProps({
  form: { type: Object, required: true },
  property: { type: String, required: true },
  field: { type: Object, default: () => ({}) }
})

const LINK_PATTERN = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i
const registerFieldValidator = inject('registerFieldValidator', null)

// Storefront banners are served from Qiniu so every deployment reads the same URL.
const uploadAction = getUploadUrl()
const uploadData = getUploadData('qiniu')
const uploadHeaders = getUploadHeaders()
const upload = ref(null)
const uploading = ref(false)

const bannerUrl = computed(() => {
  const value = props.form[props.property]
  return typeof value === 'string' && value.trim() ? getPictureUrl(value) : ''
})

const bannerLink = computed({
  get: () => typeof props.form.storefrontBannerLink === 'string' ? props.form.storefrontBannerLink : '',
  set: value => { props.form.storefrontBannerLink = value }
})

const linkInvalid = computed(() => {
  const value = bannerLink.value.trim()
  return Boolean(value) && !LINK_PATTERN.test(value)
})

async function beforeUpload(file) {
  if (!String(file?.type || '').startsWith('image/')) {
    createUiFeedback().error(t('Storefront banner ratio invalid'))
    return false
  }
  try {
    const { width, height } = await readImageDimensions(file)
    if (!isStorefrontBannerRatio(width, height)) {
      createUiFeedback().error(t('Storefront banner ratio invalid'))
      return false
    }
  } catch {
    createUiFeedback().error(t('Storefront banner ratio invalid'))
    return false
  }
  uploading.value = true
  return true
}

function handleSuccess(response) {
  uploading.value = false
  const path = resolveUploadPath(response)
  upload.value?.clearFiles()
  if (!path) {
    createUiFeedback().error(t('Storefront banner upload failed'))
    return
  }
  props.form[props.property] = path
}

function handleError(error) {
  uploading.value = false
  upload.value?.clearFiles()
  console.error('[storefront-banner] upload failed', error)
  createUiFeedback().error(t('Storefront banner upload failed'))
}

function clear() {
  props.form[props.property] = ''
}

let releaseValidator
onMounted(() => {
  releaseValidator = registerFieldValidator?.(props.property, (_rule, _value, callback) => {
    callback(linkInvalid.value ? new Error(t('Storefront banner link invalid')) : undefined)
  }, 'change')
})
onBeforeUnmount(() => releaseValidator?.())
</script>

<style scoped>
.storefront-banner-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  max-width: 420px;
}

.storefront-banner-field__preview {
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--el-fill-color-light);
  border: 1px dashed var(--el-border-color);
  border-radius: 8px;
}

.storefront-banner-field__image {
  width: 100%;
  height: 100%;
}

.storefront-banner-field__placeholder {
  color: var(--el-text-color-placeholder);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.08em;
}

.storefront-banner-field__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.storefront-banner-field__link {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 4px;
}

.storefront-banner-field__label {
  color: var(--el-text-color-regular);
  font-size: 13px;
}

.storefront-banner-field__hint {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.storefront-banner-field__error {
  margin: 0;
  color: var(--el-color-danger);
  font-size: 12px;
}
</style>
