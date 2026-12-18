import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import UserCouponActions from '../../components/coupon/UserCouponActions.vue'
import { couponTypeFilter, inputFilter, selectFilter } from '../../components/coupon/coupon-filters.mjs'

const field = (property, label, extra = {}) => ({ property, label: t(label), ...extra })

const statusExpression = [
  "(entity.getStatus() == ':value' && ':value' != 'available' && ':value' != 'expired')",
  "(':value' == 'available' && entity.getStatus() == 'available' && entity.getValidFrom() <= datetime.get(\"now\") && (!entity.getValidUntil() || entity.getValidUntil() >= datetime.get(\"now\")))",
  "(':value' == 'expired' && entity.getStatus() == 'available' && (entity.getValidFrom() > datetime.get(\"now\") || (entity.getValidUntil() && entity.getValidUntil() < datetime.get(\"now\"))))"
].join(' || ')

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
      actions: [{ name: 'user-coupon-actions', position: 'list', component: UserCouponActions }],
      list_filter: {
        uuid: t('UUID'),
        couponName: inputFilter(t('Coupon name'), "entity.getCoupon().getName() matches ':value'"),
        username: inputFilter(t('Username'), "entity.getUser().getUsername() matches ':value'"),
        type: couponTypeFilter(t),
        storeCode: t('Store code'),
        status: selectFilter(t('Status'), statusExpression, [
          { value: 'available', label: t('Status available') },
          { value: 'locked', label: t('Status locked') },
          { value: 'redeemed', label: t('Status redeemed') },
          { value: 'void', label: t('Status void') },
          { value: 'expired', label: t('Status expired') }
        ])
      },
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
