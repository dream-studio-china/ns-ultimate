import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import en from '../../../i18n/en.js'
import zh from '../../../i18n/zh.js'
import zhHant from '../../../i18n/zh-Hant.js'
import ja from '../../../i18n/ja.js'
import {
  manageOrderPath,
  replacementOrderFromMetadata
} from './order-replacement.mjs'

const originalUuid = '29c905ad-79e3-4e45-8258-49e876973e65'

test('reads the replaced order UUID from supported Order metadata shapes', () => {
  assert.deepEqual(replacementOrderFromMetadata({
    metadata: { replacedOrderUuid: originalUuid }
  }), { replacedOrderUuid: originalUuid, valid: true })
  assert.deepEqual(replacementOrderFromMetadata({
    metadata: JSON.stringify({ replacedOrderUuid: originalUuid })
  }), { replacedOrderUuid: originalUuid, valid: true })
  assert.deepEqual(replacementOrderFromMetadata({
    __metadata: { metadata: { replacedOrderUuid: originalUuid } }
  }), { replacedOrderUuid: originalUuid, valid: true })
})

test('distinguishes an ordinary order from a malformed replacement marker', () => {
  assert.equal(replacementOrderFromMetadata({ metadata: {} }), null)
  assert.equal(replacementOrderFromMetadata({ metadata: [] }), null)
  assert.equal(replacementOrderFromMetadata(null), null)
  assert.deepEqual(replacementOrderFromMetadata({
    metadata: { replacedOrderUuid: 'not-an-order-uuid' }
  }), { replacedOrderUuid: 'not-an-order-uuid', valid: false })
})

test('builds only valid manage order paths', () => {
  assert.equal(manageOrderPath(originalUuid), `/api/v1/manage/orders/${originalUuid}`)
  assert.throws(() => manageOrderPath('not-an-order-uuid'), /valid order UUID/)
  assert.throws(() => manageOrderPath(null), /valid order UUID/)
})

test('order detail wires the read-only replacement relationship field', () => {
  const config = readFileSync(new URL('../../overrides/trade/order.js', import.meta.url), 'utf8')
  assert.match(config, /import OrderReplacement from .*OrderReplacement\.vue/)
  assert.match(config, /property: 'replacementDetails'.*component: OrderReplacement.*full_width: true/)

  const component = readFileSync(new URL('./OrderReplacement.vue', import.meta.url), 'utf8')
  assert.match(component, /manageOrderPath\(orderUuid\)/)
  assert.match(component, /relationship\.replacedOrderUuid/)
  assert.match(component, /\$t\('Original order status'\)/)
  assert.match(component, /\$t\('Original order amount'\)/)
  assert.match(component, /\$t\('Original order created at'\)/)
})

test('replacement relationship labels exist in every business locale', () => {
  for (const messages of [en, zh, zhHant, ja]) {
    for (const key of [
      'Order relationship',
      'Replacement order',
      'Regular order',
      'The current order replaced another order',
      'The current order was not created by replacing another order',
      'Original order UUID',
      'Original order status',
      'Original order amount',
      'Original order created at',
      'Loading original order',
      'Original order details could not be loaded',
      'Invalid replacement order link'
    ]) {
      assert.equal(typeof messages[key], 'string', key)
      assert.notEqual(messages[key], '', key)
    }
  }
})
