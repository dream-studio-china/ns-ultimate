import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import UserCouponVoidAction from '../../components/coupon/UserCouponVoidAction.vue'

const field = (property, label, extra = {}) => ({ property, label: t(label), ...extra })

export default {
  UserCoupon: {
    entity: { name: 'UserCoupon', prefix: '/api/v1/manage', plural: 'user-coupons' },
    form: {
      fields: [
        field('uuid', 'UUID'),
        field('couponUuid', 'Coupon UUID'),
        field('couponName', 'Coupon name'),
        field('userUuid', 'User UUID'),
        field('username', 'Username'),
        field('type', 'Type'),
        field('config', 'Configuration', { type: 'json', full_width: true }),
        field('storeCode', 'Store code'),
        field('status', 'Status'),
        field('validFrom', 'Valid from'),
        field('validUntil', 'Valid until'),
        field('lockedOrderUuid', 'Locked order UUID'),
        field('lockedAt', 'Locked at'),
        field('redeemedAt', 'Redeemed at'),
        field('voidedAt', 'Voided at'),
        field('issuedAt', 'Issued at'),
        field('metadata', 'Metadata', { type: 'json', full_width: true })
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['new', 'edit', 'delete', 'batch_edit', 'batch_delete', 'export'],
      actions: [{ name: 'user-coupon-void', position: 'list', component: UserCouponVoidAction }],
      list_display: [
        field('id', 'ID'),
        field('uuid', 'UUID'),
        field('couponName', 'Coupon name'),
        field('username', 'Username'),
        field('type', 'Type'),
        field('storeCode', 'Store code'),
        field('status', 'Status'),
        field('validUntil', 'Valid until'),
        field('lockedOrderUuid', 'Locked order UUID'),
        field('issuedAt', 'Issued at')
      ]
    },
    detail: {
      detail_display: [
        field('id', 'ID'),
        field('uuid', 'UUID'),
        field('couponUuid', 'Coupon UUID'),
        field('couponName', 'Coupon name'),
        field('userUuid', 'User UUID'),
        field('username', 'Username'),
        field('type', 'Type'),
        field('config', 'Configuration', { type: 'json', full_width: true }),
        field('storeCode', 'Store code'),
        field('status', 'Status'),
        field('storedStatus', 'Stored status'),
        field('validFrom', 'Valid from'),
        field('validUntil', 'Valid until'),
        field('lockedOrderUuid', 'Locked order UUID'),
        field('lockedAt', 'Locked at'),
        field('redeemedAt', 'Redeemed at'),
        field('voidedAt', 'Voided at'),
        field('issuedAt', 'Issued at'),
        field('metadata', 'Metadata', { type: 'json', full_width: true })
      ]
    }
  }
}
