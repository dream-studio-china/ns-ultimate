<template>
  <span v-if="record.id || record.uuid" class="coupon-activity-qr-action">
    <el-button
      type="primary"
      size="small"
      plain
      icon="el-icon-view"
      @click="open"
    >{{ $t('Claim coupon QR code') }}</el-button>

    <el-dialog
      v-model="visible"
      :title="$t('Claim coupon QR code')"
      width="min(520px, 94vw)"
      append-to-body
      align-center
      destroy-on-close
      @closed="reset"
    >
      <div class="coupon-activity-qr">
        <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />

        <template v-else>
          <el-descriptions :column="1" border size="small">
            <el-descriptions-item :label="$t('Activity')">{{ record.name || '-' }}</el-descriptions-item>
            <el-descriptions-item :label="$t('Coupon')">{{ record.couponName || '-' }}</el-descriptions-item>
          </el-descriptions>

          <div v-loading="generating" class="coupon-activity-qr__preview">
            <img
              v-if="qrDataUrl"
              :src="qrDataUrl"
              :alt="$t('Claim coupon QR code')"
              class="coupon-activity-qr__image"
            />
          </div>

          <p class="coupon-activity-qr__hint">{{ $t('Scan coupon QR code help') }}</p>

          <div v-if="claimUrl" class="coupon-activity-qr__link">
            <span>{{ $t('Coupon claim link') }}</span>
            <el-input :model-value="claimUrl" readonly size="small" />
          </div>
        </template>
      </div>

      <template #footer>
        <el-button @click="visible = false">{{ $t('Close') }}</el-button>
        <el-button
          type="primary"
          icon="el-icon-download"
          :disabled="!qrDataUrl || generating"
          @click="download"
        >{{ $t('Download QR code') }}</el-button>
      </template>
    </el-dialog>
  </span>
</template>

<script>
import QRCode from 'qrcode'
import { saveAs } from 'file-saver'
import { t } from '@/i18n'
import {
  DEFAULT_COUPON_CLAIM_BASE_URL,
  couponActivityQrFileName,
  couponClaimUrl
} from './coupon-activity-qr.mjs'

const claimBaseUrl = import.meta.env.VITE_COUPON_CLAIM_BASE_URL
  || import.meta.env.VITE_CUSTOMER_ORDERING_BASE_URL
  || DEFAULT_COUPON_CLAIM_BASE_URL

export default {
  name: 'CouponActivityQrAction',
  props: {
    record: { type: Object, default: () => ({}) }
  },
  data() {
    return {
      visible: false,
      generating: false,
      claimUrl: '',
      qrDataUrl: '',
      error: ''
    }
  },
  methods: {
    reset() {
      this.generating = false
      this.claimUrl = ''
      this.qrDataUrl = ''
      this.error = ''
    },
    async open() {
      this.reset()
      this.visible = true
      this.generating = true
      try {
        this.claimUrl = couponClaimUrl(this.record, claimBaseUrl)
        this.qrDataUrl = await QRCode.toDataURL(this.claimUrl, {
          width: 360,
          margin: 2,
          errorCorrectionLevel: 'M',
          color: { dark: '#201813', light: '#ffffff' }
        })
      } catch (cause) {
        this.error = cause?.message === 'Coupon activity identifier is required'
          ? t('Coupon activity identifier is missing')
          : t(cause?.response?.data?.message || 'Failed to generate coupon QR code')
      } finally {
        this.generating = false
      }
    },
    download() {
      if (!this.qrDataUrl) return
      saveAs(this.qrDataUrl, couponActivityQrFileName(this.record, t('Claim coupon QR code')))
    }
  }
}
</script>

<style scoped>
.coupon-activity-qr { display: flex; flex-direction: column; gap: 14px; }
.coupon-activity-qr__preview { display: grid; place-items: center; min-height: 300px; }
.coupon-activity-qr__image { display: block; width: min(300px, 100%); height: auto; border-radius: 12px; }
.coupon-activity-qr__hint { margin: 0; color: var(--el-text-color-secondary); font-size: 13px; text-align: center; }
.coupon-activity-qr__link { display: grid; gap: 6px; color: var(--el-text-color-secondary); font-size: 12px; }
</style>
