import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import CouponConfigField from '../../components/coupon/CouponConfigField.vue'
import CouponIssueAction from '../../components/coupon/CouponIssueAction.vue'
import CouponStoreField from '../../components/coupon/CouponStoreField.vue'

const typeOptions = [
  { value: 'fixed_reduction', label: t('Fixed reduction') },
  { value: 'free_order', label: t('Free order') },
  { value: 'second_half_price', label: t('Second unit half price') },
  { value: 'product_quantity', label: t('Product quantity') },
  { value: 'category_voucher', label: t('Category voucher') }
]

export default {
  Coupon: {
    entity: { name: 'Coupon', prefix: '/api/v1/manage', plural: 'coupons' },
    form: {
      fields: [
        { property: 'name', required: true },
        { property: 'description', type: 'text', required: false },
        { property: 'type', type: 'select', required: true, type_options: { options: typeOptions } },
        { property: 'config', component: CouponConfigField, required: true, label: t('Configuration') },
        { property: 'storeCode', component: CouponStoreField, required: false, help: t('Coupon store code help') },
        { property: 'enabled', type: 'boolean', default_value: false },
        { property: 'validDays', type: 'integer', required: false, help: t('Coupon valid days help') },
        { property: 'validUntil', type: 'datetime', required: false, help: t('Coupon valid until help') }
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['batch_edit'],
      actions: [{ name: 'coupon-issue', position: 'list', component: CouponIssueAction }],
      list_filter: {
        name: t('Name'),
        storeCode: t('Store code'),
        type: { __label: t('Type'), fixed_reduction: t('Fixed reduction'), free_order: t('Free order'), second_half_price: t('Second unit half price'), product_quantity: t('Product quantity'), category_voucher: t('Category voucher') }
      },
      list_display: ['id', 'name', 'type', 'storeCode', 'enabled', 'validDays', 'validUntil', 'createdAt']
    },
    detail: {
      detail_display: [
        'id', 'uuid', 'name', 'description', 'type',
        { property: 'config', type: 'json', full_width: true },
        { property: 'typeDescription', type: 'json', full_width: true },
        'storeCode', 'enabled', 'validDays', 'validUntil', 'createdAt', 'updatedAt'
      ]
    }
  }
}
