<template>
  <span v-if="record.id" class="user-coupon-actions">
    <el-button v-if="canVoid" type="danger" size="small" plain icon="el-icon-delete" @click="openVoid">{{ $t('Void') }}</el-button>
    <el-button v-if="canTransfer" type="primary" size="small" plain icon="el-icon-s-promotion" @click="openTransfer">{{ $t('Transfer') }}</el-button>
    <el-button v-if="record.canDelete === true" type="danger" size="small" plain icon="el-icon-delete" :loading="deleting" @click="remove">{{ $t('Delete') }}</el-button>

    <el-dialog v-model="voidVisible" :title="$t('Void user coupon')" width="min(480px, 94vw)" append-to-body align-center destroy-on-close>
      <div class="user-coupon-dialog">
        <el-alert v-if="voidError" :title="voidError" type="error" :closable="false" show-icon />
        <p>{{ $t('Confirm void user coupon') }}</p>
        <el-input v-model="voidReason" type="textarea" :rows="3" maxlength="500" show-word-limit :placeholder="$t('Void reason (optional)')" />
      </div>
      <template #footer>
        <el-button :disabled="submitting" @click="voidVisible = false">{{ $t('Cancel') }}</el-button>
        <el-button type="danger" :loading="submitting" @click="submitVoid">{{ $t('Void') }}</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="transferVisible" :title="$t('Transfer coupon')" width="min(520px, 94vw)" append-to-body align-center destroy-on-close>
      <div class="user-coupon-dialog">
        <el-alert v-if="transferError" :title="transferError" type="error" :closable="false" show-icon />
        <p>{{ $t('Transfer coupon help') }}</p>
        <label class="user-coupon-dialog__field">
          <span>{{ $t('Target user') }}</span>
          <CouponUserSelect
            v-if="transferVisible"
            v-model="targetUserUuid"
            :multiple="false"
            :exclude-uuids="record.userUuid ? [record.userUuid] : []"
          />
        </label>
        <label class="user-coupon-dialog__field">
          <span>{{ $t('Transfer reason (optional)') }}</span>
          <el-input v-model="transferReason" type="textarea" :rows="3" maxlength="500" show-word-limit />
        </label>
      </div>
      <template #footer>
        <el-button :disabled="submitting" @click="transferVisible = false">{{ $t('Cancel') }}</el-button>
        <el-button type="primary" :loading="submitting" :disabled="!targetUserUuid" @click="submitTransfer">{{ $t('Transfer') }}</el-button>
      </template>
    </el-dialog>
  </span>
</template>

<script>
import { createUiFeedback } from '@/easyadmin/ui/vue/feedback'
import { t } from '@/i18n'
import request from '@/utils/request'
import CouponUserSelect from './CouponUserSelect.vue'

export default {
  name: 'UserCouponActions',
  components: { CouponUserSelect },
  props: {
    record: { type: Object, default: () => ({}) },
    refresh: { type: Function, default: () => {} }
  },
  data() {
    return {
      submitting: false,
      deleting: false,
      voidVisible: false,
      voidError: '',
      voidReason: '',
      transferVisible: false,
      transferError: '',
      targetUserUuid: '',
      transferReason: ''
    }
  },
  computed: {
    storedStatus() {
      return this.record.storedStatus ?? this.record.status
    },
    canVoid() {
      return this.storedStatus === 'available' || this.storedStatus === 'locked'
    },
    canTransfer() {
      return this.record.status === 'available'
    }
  },
  methods: {
    openVoid() {
      this.voidError = ''
      this.voidReason = ''
      this.voidVisible = true
    },
    openTransfer() {
      this.transferError = ''
      this.targetUserUuid = ''
      this.transferReason = ''
      this.transferVisible = true
    },
    async submitVoid() {
      if (this.submitting || !this.record.id) return
      this.submitting = true
      this.voidError = ''
      try {
        const body = this.voidReason.trim() ? { reason: this.voidReason.trim() } : {}
        await request.post(`/api/v1/manage/user-coupons/${this.record.id}/void`, body)
        createUiFeedback().success(t('User coupon voided'))
        this.voidVisible = false
        this.refresh()
      } catch (cause) {
        this.voidError = t(cause.response?.data?.message || cause.message || 'User coupon void failed')
      } finally {
        this.submitting = false
      }
    },
    async submitTransfer() {
      if (this.submitting || !this.record.id || !this.targetUserUuid) return
      this.submitting = true
      this.transferError = ''
      try {
        await request.post(`/api/v1/manage/user-coupons/${this.record.id}/transfer`, {
          userUuid: this.targetUserUuid,
          ...(this.transferReason.trim() ? { reason: this.transferReason.trim() } : {})
        })
        createUiFeedback().success(t('User coupon transferred'))
        this.transferVisible = false
        this.refresh()
      } catch (cause) {
        this.transferError = t(cause.response?.data?.message || cause.message || 'User coupon transfer failed')
      } finally {
        this.submitting = false
      }
    },
    async remove() {
      if (this.deleting || !this.record.id || !window.confirm(t('Confirm delete user coupon'))) return
      this.deleting = true
      try {
        await request.delete(`/api/v1/manage/user-coupons/${this.record.id}`)
        createUiFeedback().success(t('User coupon deleted'))
        this.refresh()
      } catch (cause) {
        createUiFeedback().error(t(cause.response?.data?.message || cause.message || 'User coupon delete failed'))
      } finally {
        this.deleting = false
      }
    }
  }
}
</script>

<style scoped>
.user-coupon-actions { display: inline-flex; flex-wrap: wrap; gap: 6px; }
.user-coupon-dialog { display: flex; flex-direction: column; gap: 12px; }
.user-coupon-dialog__field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
</style>
