import { t } from '@/i18n'
import { orderByIdDesc } from '../../../../../core/crud-admin/src/configs/collections/helpers'
import HuifuAllowedMethodsField from '../../components/huifu/HuifuAllowedMethodsField.vue'
import HuifuDefaultMethodField from '../../components/huifu/HuifuDefaultMethodField.vue'

export default {
  StoreHuifuSetting: {
    entity: { name: 'StoreHuifuSetting', plural: 'store-huifu-settings' },
    form: { fields: [
      { property: 'storeUuid', required: true, hidden: 'update', relation: { entity: 'Store', valueKey: 'uuid' },
        field_options: { label: t('Store') } },
      { property: 'merchantUuid', required: false, relation: { entity: 'HuifuMerchant', valueKey: 'uuid' },
        field_options: { label: t('Merchant') } },
      { property: 'enabled', type: 'boolean', required: false, default_value: true },
      { property: 'allowedMethods', component: HuifuAllowedMethodsField, required: true, default_value: ['jspay'],
        rules: [{ type: 'array', required: true, min: 1, message: t('Select at least one payment method'), trigger: 'change' }],
        field_options: { label: t('Allowed payment methods') }, help: t('Huifu allowed methods help') },
      { property: 'defaultMethod', component: HuifuDefaultMethodField, type: 'select', required: true, default_value: 'jspay',
        field_options: { label: t('Default payment method') }, type_options: { options: [
          { value: 'jspay', label: t('WeChat JSAPI payment') },
          { value: 'native', label: t('WeChat QR payment') },
          { value: 'quickpay', label: t('Quick payment') },
          { value: 'alipay', label: t('Alipay QR payment') }
        ] } },
      { property: 'posEnabled', type: 'boolean', required: false, default_value: false, field_options: { label: t('POS enabled') } }
    ] },
    list: {
      query: orderByIdDesc,
      disabled_actions: ['delete'],
      list_filter: { storeUuid: t('Store') },
      list_display: ['id', 'storeUuid', 'merchantUuid', 'enabled', 'defaultMethod', 'posEnabled']
    },
    detail: { detail_display: ['id', 'uuid', 'storeUuid', 'merchantUuid', 'enabled', 'allowedMethods', 'defaultMethod', 'posEnabled', 'createdAt', 'updatedAt'] }
  }
}
