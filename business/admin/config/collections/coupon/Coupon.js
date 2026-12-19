import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import DateTimeField from '../../components/common/DateTimeField.vue'
import CouponConfigField from '../../components/coupon/CouponConfigField.vue'
import CouponStoreField from '../../components/coupon/CouponStoreField.vue'
import { couponTypeFilter, couponTypeOptions, enabledFilter } from '../../components/coupon/coupon-filters.mjs'

const field = (property, label, extra = {}) => ({ property, label: t(label), ...extra })
const dateTimeField = typeof DateTimeField === 'undefined' ? undefined : DateTimeField

export default {
  Coupon: {
    entity: { name: 'Coupon', prefix: '/api/v1/manage', plural: 'coupons' },
    form: {
      fields: [
        field('name', 'Name', { required: true }),
        field('description', 'Description', { type: 'text', required: false }),
        field('type', 'Type', { type: 'select', required: true, type_options: { options: couponTypeOptions(t) } }),
        field('config', 'Configuration', { component: CouponConfigField, required: true }),
        field('storeCode', 'Store code', { component: CouponStoreField, required: false, help: t('Coupon store code help') }),
        field('enabled', 'Enabled', { type: 'boolean', default_value: false }),
        field('validDays', 'Valid days', { type: 'integer', required: false, help: t('Coupon valid days help') }),
        field('validUntil', 'Valid until', { type: 'datetime', component: dateTimeField, required: false, help: t('Coupon valid until help') })
      ]
    },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['batch_edit'],
      list_filter: {
        name: t('Name'),
        storeCode: t('Store code'),
        type: couponTypeFilter(t),
        enabled: enabledFilter(t)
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
