import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import UserCouponVoidAction from '../../components/coupon/UserCouponVoidAction.vue'

export default {
  UserCoupon: {
    entity: { name: 'UserCoupon', prefix: '/api/v1/manage', plural: 'user-coupons' },
    form: {
      fields: [
        'uuid', 'couponUuid', 'couponName', 'userUuid', 'username', 'type',
        { property: 'config', type: 'json', full_width: true },
        'storeCode', 'status', 'validFrom', 'validUntil', 'lockedOrderUuid', 'lockedAt',
        'redeemedAt', 'voidedAt', 'issuedAt',
        { property: 'metadata', type: 'json', full_width: true }
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['new', 'edit', 'delete', 'batch_edit', 'batch_delete', 'export'],
      actions: [{ name: 'user-coupon-void', position: 'list', component: UserCouponVoidAction }],
      list_display: [
        'id', 'uuid', 'couponName', 'username', 'type', 'storeCode', 'status',
        'validUntil', 'lockedOrderUuid', 'issuedAt'
      ]
    },
    detail: {
      detail_display: [
        'id', 'uuid', 'couponUuid', 'couponName', 'userUuid', 'username', 'type',
        { property: 'config', type: 'json', full_width: true },
        'storeCode', 'status', 'storedStatus', 'validFrom', 'validUntil', 'lockedOrderUuid',
        'lockedAt', 'redeemedAt', 'voidedAt', 'issuedAt',
        { property: 'metadata', type: 'json', full_width: true }
      ]
    }
  }
}
