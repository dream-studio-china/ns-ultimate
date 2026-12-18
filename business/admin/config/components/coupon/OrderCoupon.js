import { t } from '@/i18n'
import OrderCoupon from './OrderCoupon.vue'
import OrderCouponDetail from './OrderCouponDetail.vue'

export function createOrderCouponField() {
  return {
    property: 'coupon',
    label: t('Coupon'),
    component: OrderCoupon,
    field_options: { sortable: false, minWidth: 180 }
  }
}

export function createOrderCouponDetailField() {
  return {
    property: 'couponDetails',
    label: t('Coupon details'),
    component: OrderCouponDetail,
    full_width: true
  }
}
