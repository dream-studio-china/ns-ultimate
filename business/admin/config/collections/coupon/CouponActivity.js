import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import DateTimeField from '../../components/common/DateTimeField.vue'
import CouponActivityIssueAction from '../../components/coupon/CouponActivityIssueAction.vue'
import CouponActivityQrAction from '../../components/coupon/CouponActivityQrAction.vue'
import CouponSelectField from '../../components/coupon/CouponSelectField.vue'
import CouponIssuanceChannelsField from '../../components/coupon/CouponIssuanceChannelsField.vue'
import CouponIssuanceChannels from '../../components/coupon/CouponIssuanceChannels.js'
import { enabledFilter, inputFilter } from '../../components/coupon/coupon-filters.mjs'

const field = (property, label, extra = {}) => ({ property, label: t(label), ...extra })
const dateTimeField = typeof DateTimeField === 'undefined' ? undefined : DateTimeField

export default {
  CouponActivity: {
    entity: { name: 'CouponActivity', prefix: '/api/v1/manage', plural: 'coupon-activities' },
    form: {
      fields: [
        field('name', 'Name', { required: true }),
        field('description', 'Description', { type: 'text', required: false }),
        field('couponId', 'Coupon', { component: CouponSelectField, required: true }),
        field('enabled', 'Enabled', { type: 'boolean', default_value: false }),
        field('startTime', 'Start time', { type: 'datetime', component: dateTimeField, required: false, help: t('Coupon activity time help') }),
        field('endTime', 'End time', { type: 'datetime', component: dateTimeField, required: false, help: t('Coupon activity time help') }),
        field('totalLimit', 'Total limit', { type: 'integer', required: false, help: t('Coupon activity limit help') }),
        field('perUserLimit', 'Per-user limit', { type: 'integer', required: false, help: t('Coupon activity limit help') }),
        field('perIpLimit', 'Per-IP limit', { type: 'integer', required: false, help: t('Coupon activity limit help') }),
        field('issuanceChannels', 'Issuance channels', { component: CouponIssuanceChannelsField, required: false })
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['batch_edit'],
      actions: [
        { name: 'coupon-activity-issue', position: 'list', component: CouponActivityIssueAction },
        { name: 'coupon-activity-qr', position: 'list', component: CouponActivityQrAction }
      ],
      list_filter: {
        name: t('Name'),
        couponName: inputFilter(t('Coupon name'), "entity.getCoupon().getName() matches ':value'"),
        enabled: enabledFilter(t)
      },
      list_display: [
        field('id', 'ID'),
        field('name', 'Name'),
        field('couponName', 'Coupon name'),
        field('enabled', 'Enabled'),
        field('startTime', 'Start time'),
        field('endTime', 'End time'),
        field('totalLimit', 'Total limit'),
        field('perUserLimit', 'Per-user limit'),
        field('perIpLimit', 'Per-IP limit'),
        field('issuanceChannels', 'Issuance channels', { component: CouponIssuanceChannels }),
        field('claimedCount', 'Claimed count'),
        field('remaining', 'Remaining'),
        field('createdAt', 'Created at')
      ]
    },
    detail: {
      detail_display: [
        field('id', 'ID'),
        field('uuid', 'UUID'),
        field('name', 'Name'),
        field('description', 'Description'),
        field('couponId', 'Coupon'),
        field('couponUuid', 'Coupon UUID'),
        field('couponName', 'Coupon name'),
        field('couponType', 'Type'),
        field('storeCode', 'Store code'),
        field('enabled', 'Enabled'),
        field('startTime', 'Start time'),
        field('endTime', 'End time'),
        field('totalLimit', 'Total limit'),
        field('perUserLimit', 'Per-user limit'),
        field('perIpLimit', 'Per-IP limit'),
        field('issuanceChannels', 'Issuance channels', { component: CouponIssuanceChannels }),
        field('claimedCount', 'Claimed count'),
        field('remaining', 'Remaining'),
        field('createdAt', 'Created at'),
        field('updatedAt', 'Updated at')
      ]
    }
  }
}
