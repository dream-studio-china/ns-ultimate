import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import CouponClaimSource from '../../components/coupon/CouponClaimSource.js'

const field = (property, label, extra = {}) => ({ property, label: t(label), ...extra })

export default {
  CouponActivityClaim: {
    entity: { name: 'CouponActivityClaim', prefix: '/api/v1/manage', plural: 'coupon-activity-claims' },
    form: {
      fields: [
        field('uuid', 'UUID'),
        field('activityUuid', 'Activity UUID'),
        field('activityName', 'Activity'),
        field('userUuid', 'User UUID'),
        field('username', 'Username'),
        field('ipAddress', 'IP address'),
        field('userCouponUuid', 'User coupon UUID'),
        field('source', 'Source'),
        field('claimedAt', 'Claimed at')
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['new', 'edit', 'delete', 'batch_edit', 'batch_delete', 'export'],
      list_display: [
        field('id', 'ID'),
        field('activityName', 'Activity'),
        field('username', 'Username'),
        field('source', 'Source', { component: CouponClaimSource }),
        field('ipAddress', 'IP address'),
        field('userCouponUuid', 'User coupon UUID'),
        field('claimedAt', 'Claimed at')
      ]
    },
    detail: {
      detail_display: [
        field('id', 'ID'),
        field('uuid', 'UUID'),
        field('activityUuid', 'Activity UUID'),
        field('activityName', 'Activity'),
        field('userUuid', 'User UUID'),
        field('username', 'Username'),
        field('ipAddress', 'IP address'),
        field('userCouponUuid', 'User coupon UUID'),
        field('source', 'Source', { component: CouponClaimSource }),
        field('claimedAt', 'Claimed at')
      ]
    }
  }
}
