<template>
  <span v-if="record.id">
    <el-button type="primary" size="small" plain icon="el-icon-plus" @click="open">{{ $t('Issue') }}</el-button>
    <el-dialog v-model="visible" :title="$t('Issue coupon')" width="min(520px, 94vw)" append-to-body align-center destroy-on-close>
      <div class="coupon-issue">
        <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
        <p class="coupon-issue__hint">{{ $t('Issue coupon help') }}</p>
        <el-input v-model="userUuids" type="textarea" :rows="6" :placeholder="$t('Comma or newline separated UUIDs')" />
      </div>
      <template #footer>
        <el-button :disabled="submitting" @click="visible = false">{{ $t('Cancel') }}</el-button>
        <el-button type="primary" :loading="submitting" :disabled="!uuids.length || uuids.length > 100" @click="submit">{{ $t('Issue coupon') }}</el-button>
      </template>
    </el-dialog>
  </span>
</template>

<script>
import { createUiFeedback } from '@/easyadmin/ui/vue/feedback'
import { t } from '@/i18n'
import request from '@/utils/request'

export default {
  name: 'CouponIssueAction',
  props: {
    record: { type: Object, default: () => ({}) },
    refresh: { type: Function, default: () => {} }
  },
  data() {
    return { visible: false, submitting: false, error: '', userUuids: '' }
  },
  computed: {
    uuids() {
      return [...new Set(this.userUuids.split(/[\s,]+/).map(value => value.trim().toLowerCase()).filter(Boolean))]
    }
  },
  methods: {
    open() {
      this.error = ''
      this.userUuids = ''
      this.visible = true
    },
    async submit() {
      if (this.submitting || !this.record.id || !this.uuids.length || this.uuids.length > 100) return
      this.submitting = true
      this.error = ''
      try {
        await request.post(`/api/v1/manage/coupons/${this.record.id}/issue`, { userUuids: this.uuids })
        createUiFeedback().success(t('Coupon issued to {0} user(s)', { count: this.uuids.length }))
        this.visible = false
        this.refresh()
      } catch (cause) {
        this.error = cause.response?.data?.message || cause.message || t('Coupon issue failed')
      } finally {
        this.submitting = false
      }
    }
  }
}
</script>

<style scoped>
.coupon-issue { display: flex; flex-direction: column; gap: 10px; }
.coupon-issue__hint { margin: 0; color: var(--el-text-color-secondary); }
</style>
