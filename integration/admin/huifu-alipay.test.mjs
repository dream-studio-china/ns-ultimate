import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

test('Alipay is an additive admin method with unchanged WeChat defaults and localized setup guidance', () => {
  const source = readFileSync(new URL('../../business/admin/config/collections/huifu/StoreHuifuSetting.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace('export default', 'globalThis.config =')
  const context = {
    t: key => key,
    orderByIdDesc: {},
    HuifuAllowedMethodsField: {},
    HuifuDefaultMethodField: {}
  }
  vm.runInNewContext(source, context)
  const fields = context.config.StoreHuifuSetting.form.fields
  const defaultMethod = fields.find(field => field.property === 'defaultMethod')
  const allowedMethods = fields.find(field => field.property === 'allowedMethods')
  assert.equal(defaultMethod.default_value, 'jspay')
  assert.equal(JSON.stringify(allowedMethods.default_value), '["jspay"]')
  assert.equal(allowedMethods.type, undefined)
  assert.deepEqual(allowedMethods.component, context.HuifuAllowedMethodsField)
  assert.deepEqual(defaultMethod.component, context.HuifuDefaultMethodField)
  assert.ok(defaultMethod.type_options.options.some(option => option.value === 'alipay' && option.label === 'Alipay QR payment'))

  const merchantSource = readFileSync(new URL('../../business/admin/config/collections/huifu/HuifuMerchant.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace('export default', 'globalThis.config =')
  const merchantContext = { t: key => key, orderByIdDesc: {}, HuifuPaymentCapabilitiesField: {} }
  vm.runInNewContext(merchantSource, merchantContext)
  const capabilities = merchantContext.config.HuifuMerchant.form.fields.find(field => field.property === 'capabilities')
  assert.equal(capabilities.type, undefined)
  assert.deepEqual(capabilities.component, merchantContext.HuifuPaymentCapabilitiesField)

  for (const locale of ['en', 'zh', 'zh-Hant', 'ja']) {
    const messages = readFileSync(new URL(`../../business/admin/i18n/${locale}.js`, import.meta.url), 'utf8')
      .replace(/^import .*$/gm, '').replace('export default', 'globalThis.messages =')
    const scope = { designerMessages: () => ({}) }
    vm.runInNewContext(messages, scope)
    assert.ok(scope.messages['Alipay QR payment'])
    assert.ok(scope.messages['Huifu capabilities help'].includes('alipay'))
    assert.ok(scope.messages['Huifu allowed methods help'].includes('alipay'))
  }
})
