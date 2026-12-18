import Order from '../../../../../core/crud-admin/src/configs/collections/trade/Order.js'
import { createOrderDiningModeField } from '../../components/order/OrderDiningMode.js'
import { createOrderPromotionsDetailField, createOrderPromotionsField } from '../../components/order/OrderPromotions.js'
import { createOrderCouponDetailField, createOrderCouponField } from '../../components/coupon/OrderCoupon.js'
import OrderRefundAction from '../../components/order/OrderRefundAction.vue'
import { createOrderPaymentStatusField } from '../../components/order/OrderPaymentStatus.js'
import { t } from '@/i18n'

const config = Order.Order
const diningModeField = createOrderDiningModeField()
const promotionsField = createOrderPromotionsField()
const promotionsDetailField = createOrderPromotionsDetailField()
const couponField = createOrderCouponField()
const couponDetailField = createOrderCouponDetailField()

export default {
  ...config,
  list: {
    ...config.list,
    actions: [
      ...(config.list.actions || []),
      { name: 'order-refund', position: 'list', component: OrderRefundAction }
    ],
    list_display: [
      ...config.list.list_display.slice(0, 5),
      promotionsField,
      couponField,
      diningModeField,
      ...config.list.list_display.slice(5),
      createOrderPaymentStatusField()
    ]
  },
  detail: {
    ...config.detail,
    detail_display: [
      ...config.detail.detail_display.slice(0, 6),
      diningModeField,
      promotionsDetailField,
      couponDetailField,
      ...config.detail.detail_display.slice(6),
      createOrderPaymentStatusField(),
      { property: 'refundDetails', label: t('Refund details'), component: OrderRefundAction, full_width: true }
    ]
  }
}
