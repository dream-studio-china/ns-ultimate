<template>
  <span v-if="record.id">
    <el-button v-if="canVoid" type="danger" size="small" plain icon="el-icon-delete" @click="open">{{ $t('Void') }}</el-button>
    <el-dialog v-model="visible" :title="$t('Void user coupon')" width="min(480px, 94vw)" append-to-body align-center destroy-on-close>
      <div class="coupon-void">
        <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
        <p>{{ $t('Confirm void user coupon') }}</p>
        <el-input v-model="reason" type="textarea" :rows="3" maxlength="500" show-word-limit :placeholder="$t('Void reason (optional)')" />
      </div>
      <template #footer>
        <el-button :disabled="submitting" @click="visible = false">{{ $t('Cancel') }}</el-button>
        <el-button type="danger" :loading="submitting" @click="submit">{{ $t('Void') }}</el-button>
      </template>
    </el-dialog>
  </span>
</template>

<script>
import { createUiFeedback } from '@/easyadmin/ui/vue/feedback'
import { t } from '@/i18n'
import request from '@/utils/request'

export default {
  name: 'UserCouponVoidAction',
  props: {
    record: { type: Object, default: () => ({}) },
    refresh: { type: Function, default: () => {} }
  },
  data() {
    return { visible: false, submitting: false, error: '', reason: '' }
  },
  computed: {
    canVoid() {
      const status = this.record.storedStatus ?? this.record.status
      return status === 'available' || status === 'locked'
    }
  },
  methods: {
    open() {
      this.error = ''
      this.reason = ''
      this.visible = true
    },
    async submit() {
      if (this.submitting || !this.record.id) return
      this.submitting = true
      this.error = ''
      try {
        const body = this.reason.trim() ? { reason: this.reason.trim() } : {}
        await request.post(`/api/v1/manage/user-coupons/${this.record.id}/void`, body)
        createUiFeedback().success(t('User coupon voided'))
        this.visible = false
        this.refresh()
      } catch (cause) {
        this.error = cause.response?.data?.message || cause.message || t('User coupon void failed')
      } finally {
        this.submitting = false
      }
    }
  }
}
</script>

<style scoped>
.coupon-void { display: flex; flex-direction: column; gap: 10px; }
</style>
