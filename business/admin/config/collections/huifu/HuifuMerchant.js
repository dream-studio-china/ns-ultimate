import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import HuifuPaymentCapabilitiesField from '../../components/huifu/HuifuPaymentCapabilitiesField.vue'

export default {
  HuifuMerchant: {
    entity: { name: 'HuifuMerchant', plural: 'huifu-merchants' },
    form: { fields: [
      { property: 'name', required: true },
      { property: 'huifuId', required: true, hidden: 'update', field_options: { label: t('Huifu ID') } },
      { property: 'providerUuid', required: true, hidden: 'update', relation: { entity: 'HuifuProviderProfile', valueKey: 'uuid' },
        field_options: { label: t('Provider profile') } },
      { property: 'capabilities', component: HuifuPaymentCapabilitiesField, required: true, default_value: ['jspay'],
        rules: [{ type: 'array', required: true, min: 1, message: t('Select at least one payment method'), trigger: 'change' }],
        field_options: { label: t('Payment capabilities') }, help: t('Huifu capabilities help') },
      { property: 'enabled', type: 'boolean', required: false, default_value: true }
    ] },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['delete'],
      list_filter: { name: t('Name'), huifuId: t('Huifu ID') },
      list_display: ['id', 'name', 'huifuId', 'providerUuid', 'capabilities', 'enabled']
    },
    detail: { detail_display: ['id', 'uuid', 'name', 'huifuId', 'providerUuid', 'capabilities', 'enabled', 'createdAt', 'updatedAt'] }
  }
}
