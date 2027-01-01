import assert from 'node:assert/strict'
import test from 'node:test'
import {
  huifuAllowedMethodsForMerchant,
  huifuDefaultMethod,
  huifuPaymentMethodOptions,
  normalizeHuifuPaymentMethods,
  sameHuifuPaymentMethods
} from './huifu-payment-methods.mjs'

test('normalizes Huifu payment methods into unique supported values', () => {
  assert.deepEqual(
    normalizeHuifuPaymentMethods(['native', 'jspay', 'native', 'unknown', 1]),
    ['native', 'jspay']
  )
  assert.deepEqual(normalizeHuifuPaymentMethods('jspay'), [])
})

test('limits options to merchant capabilities while preserving full fallback', () => {
  assert.deepEqual(
    huifuPaymentMethodOptions(['native', 'alipay']).map(option => option.value),
    ['native', 'alipay']
  )
  assert.deepEqual(
    huifuPaymentMethodOptions(undefined).map(option => option.value),
    ['jspay', 'native', 'alipay', 'quickpay']
  )
})

test('keeps valid store selections and replaces them when the merchant changes', () => {
  assert.deepEqual(
    huifuAllowedMethodsForMerchant(['jspay', 'native', 'alipay'], ['jspay', 'native']),
    ['jspay', 'native']
  )
  assert.deepEqual(
    huifuAllowedMethodsForMerchant(['jspay'], ['native', 'alipay'], true),
    ['native', 'alipay']
  )
  assert.deepEqual(
    huifuAllowedMethodsForMerchant([], ['native', 'alipay']),
    ['native', 'alipay']
  )
  assert.deepEqual(
    huifuAllowedMethodsForMerchant(['native'], []),
    ['native']
  )
})

test('keeps the default method inside the allowed selection', () => {
  assert.equal(huifuDefaultMethod('alipay', ['alipay', 'native']), 'alipay')
  assert.equal(huifuDefaultMethod('quickpay', ['alipay', 'native']), 'alipay')
  assert.equal(huifuDefaultMethod('jspay', []), '')
})

test('compares normalized Huifu payment method selections', () => {
  assert.equal(sameHuifuPaymentMethods(['native', 'jspay'], ['native', 'jspay']), true)
  assert.equal(sameHuifuPaymentMethods(['native', 'jspay'], ['jspay', 'native']), false)
})
