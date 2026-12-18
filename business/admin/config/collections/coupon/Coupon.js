import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import CouponBatchIssueAction from '../../components/coupon/CouponBatchIssueAction.vue'
import CouponConfigField from '../../components/coupon/CouponConfigField.vue'
import CouponIssueAction from '../../components/coupon/CouponIssueAction.vue'
import CouponStoreField from '../../components/coupon/CouponStoreField.vue'

const field = (property, label, extra = {}) => ({ property, label: t(label), ...extra })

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
        field('name', 'Name', { required: true }),
        field('description', 'Description', { type: 'text', required: false }),
        field('type', 'Type', { type: 'select', required: true, type_options: { options: typeOptions } }),
        field('config', 'Configuration', { component: CouponConfigField, required: true }),
        field('storeCode', 'Store code', { component: CouponStoreField, required: false, help: t('Coupon store code help') }),
        field('enabled', 'Enabled', { type: 'boolean', default_value: false }),
        field('validDays', 'Valid days', { type: 'integer', required: false, help: t('Coupon valid days help') }),
        field('validUntil', 'Valid until', { type: 'datetime', required: false, help: t('Coupon valid until help') })
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['batch_edit'],
      actions: [
        { name: 'coupon-batch-issue', position: 'top', component: CouponBatchIssueAction },
        { name: 'coupon-issue', position: 'list', component: CouponIssueAction }
      ],
      list_filter: {
        name: t('Name'),
        storeCode: t('Store code'),
        type: {
          __label: t('Type'),
          fixed_reduction: t('Fixed reduction'),
          free_order: t('Free order'),
          second_half_price: t('Second unit half price'),
          product_quantity: t('Product quantity'),
          category_voucher: t('Category voucher')
        }
      },
      list_display: [
        field('id', 'ID'),
        field('name', 'Name'),
        field('type', 'Type'),
        field('storeCode', 'Store code'),
        field('enabled', 'Enabled'),
        field('validDays', 'Valid days'),
        field('validUntil', 'Valid until'),
        field('createdAt', 'Created at')
      ]
    },
    detail: {
      detail_display: [
        field('id', 'ID'),
        field('uuid', 'UUID'),
        field('name', 'Name'),
        field('description', 'Description'),
        field('type', 'Type'),
        field('config', 'Configuration', { type: 'json', full_width: true }),
        field('typeDescription', 'Coupon type details', { type: 'json', full_width: true }),
        field('storeCode', 'Store code'),
        field('enabled', 'Enabled'),
        field('validDays', 'Valid days'),
        field('validUntil', 'Valid until'),
        field('createdAt', 'Created at'),
        field('updatedAt', 'Updated at')
      ]
    }
  }
}
