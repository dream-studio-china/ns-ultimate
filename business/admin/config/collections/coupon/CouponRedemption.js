import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import CouponMoney from '../../components/coupon/CouponMoney.js'

export default {
  CouponRedemption: {
    entity: { name: 'CouponRedemption', prefix: '/api/v1/manage', plural: 'coupon-redemptions' },
    form: {
      fields: [
        'uuid', 'couponName', 'type', 'userCouponUuid', 'orderUuid', 'status',
        { property: 'discountAmount', component: CouponMoney, label: t('Discount amount') },
        'currency',
        { property: 'config', type: 'json', full_width: true },
        'lockedAt', 'redeemedAt', 'releasedAt', 'refundedAt'
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['new', 'edit', 'delete', 'batch_edit', 'batch_delete', 'export'],
      list_display: [
        'id', 'couponName', 'type', 'orderUuid', 'userCouponUuid', 'status',
        { property: 'discountAmount', label: t('Discount amount'), component: CouponMoney },
        'lockedAt', 'redeemedAt'
      ]
    },
    detail: {
      detail_display: [
        'id', 'uuid', 'couponName', 'type', 'userCouponUuid', 'orderUuid', 'status',
        { property: 'discountAmount', label: t('Discount amount'), component: CouponMoney },
        'currency',
        { property: 'config', type: 'json', full_width: true },
        'lockedAt', 'redeemedAt', 'releasedAt', 'refundedAt'
      ]
    }
  }
}
