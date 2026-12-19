import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import CouponMoney from '../../components/coupon/CouponMoney.js'
import { couponTypeFilter, inputFilter, selectFilter } from '../../components/coupon/coupon-filters.mjs'

const field = (property, label, extra = {}) => ({ property, label: t(label), ...extra })

export default {
  CouponRedemption: {
    entity: { name: 'CouponRedemption', prefix: '/api/v1/manage', plural: 'coupon-redemptions' },
    form: {
      fields: [
        field('uuid', 'UUID'),
        field('couponName', 'Coupon name'),
        field('type', 'Type'),
        field('userCouponUuid', 'User coupon UUID'),
        field('orderUuid', 'Order UUID'),
        field('status', 'Status'),
        field('discountAmount', 'Discount amount', { component: CouponMoney }),
        field('currency', 'Currency'),
        field('config', 'Configuration', { type: 'json', full_width: true }),
        field('lockedAt', 'Locked at'),
        field('redeemedAt', 'Redeemed at'),
        field('releasedAt', 'Released at'),
        field('refundedAt', 'Refunded at')
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['new', 'edit', 'delete', 'batch_edit', 'batch_delete', 'export'],
      list_filter: {
        couponName: t('Coupon name'),
        type: couponTypeFilter(t),
        orderUuid: t('Order UUID'),
        userCouponUuid: inputFilter(t('User coupon UUID'), "entity.getUserCoupon().getUuid() matches ':value'"),
        status: selectFilter(t('Status'), "entity.getStatus() == ':value'", [
          { value: 'locked', label: t('Status locked') },
          { value: 'redeemed', label: t('Status redeemed') },
          { value: 'released', label: t('Status released') },
          { value: 'refunded', label: t('Status refunded') }
        ])
      },
      list_display: [
        field('id', 'ID'),
        field('couponName', 'Coupon name'),
        field('type', 'Type'),
        field('orderUuid', 'Order UUID'),
        field('userCouponUuid', 'User coupon UUID'),
        field('status', 'Status'),
        field('discountAmount', 'Discount amount', { component: CouponMoney }),
        field('lockedAt', 'Locked at'),
        field('redeemedAt', 'Redeemed at')
      ]
    },
    detail: {
      detail_display: [
        field('id', 'ID'),
        field('uuid', 'UUID'),
        field('couponName', 'Coupon name'),
        field('type', 'Type'),
        field('userCouponUuid', 'User coupon UUID'),
        field('orderUuid', 'Order UUID'),
        field('status', 'Status'),
        field('discountAmount', 'Discount amount', { component: CouponMoney }),
        field('currency', 'Currency'),
        field('config', 'Configuration', { type: 'json', full_width: true }),
        field('lockedAt', 'Locked at'),
        field('redeemedAt', 'Redeemed at'),
        field('releasedAt', 'Released at'),
        field('refundedAt', 'Refunded at')
      ]
    }
  }
}
