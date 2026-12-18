import Order from '../../../../../core/crud-admin/src/configs/collections/trade/Order.js'
import { createOrderDiningModeField } from '../../components/order/OrderDiningMode.js'
import OrderMetadata from '../../components/order/OrderMetadata.vue'
import { createOrderPromotionsDetailField, createOrderPromotionsField } from '../../components/order/OrderPromotions.js'
import OrderRefundAction from '../../components/order/OrderRefundAction.vue'
import OrderReplacement from '../../components/order/OrderReplacement.vue'
import { createOrderPaymentStatusField } from '../../components/order/OrderPaymentStatus.js'
import { t } from '@/i18n'

const config = Order.Order
const diningModeField = createOrderDiningModeField()
const promotionsField = createOrderPromotionsField()
const promotionsDetailField = createOrderPromotionsDetailField()
const orderMetadataField = {
  property: 'orderMetadata',
  label: t('Order metadata'),
  component: OrderMetadata,
  full_width: true
}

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
      { property: 'replacementDetails', label: t('Order relationship'), component: OrderReplacement, full_width: true },
      orderMetadataField,
      ...config.detail.detail_display.slice(6).filter(field => field !== 'metadata' && field?.property !== 'metadata'),
      createOrderPaymentStatusField(),
      { property: 'refundDetails', label: t('Refund details'), component: OrderRefundAction, full_width: true }
    ]
  }
}
