import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import en from '../../../i18n/en.js'
import zh from '../../../i18n/zh.js'
import zhHant from '../../../i18n/zh-Hant.js'
import ja from '../../../i18n/ja.js'
import {
  flattenOrderMetadata,
  metadataEntriesFromRecord,
  metadataFieldLabel,
  metadataValueTranslation,
  orderMetadataFromRecord,
  rawMetadataPath
} from './order-metadata.mjs'

const metadata = {
  diningModeUuid: 'dining-hotpot',
  diningModeName: 'Hotpot',
  counterSettlement: true,
  source: 'staff',
  _store: { uuid: 'store-1', name: 'Zhongshan Henglan' },
  custom: { labels: ['priority', 'vip'], empty: [] },
  _promotion: { applied: [{ promotionId: 3, phase: 'inner' }] }
}

test('reads order metadata from supported API shapes without adding record fields', () => {
  assert.deepEqual(orderMetadataFromRecord({ id: 7, metadata }), metadata)
  assert.deepEqual(orderMetadataFromRecord({ metadata: JSON.stringify(metadata) }), metadata)
  assert.deepEqual(orderMetadataFromRecord({ __metadata: { metadata } }), metadata)
  assert.equal(orderMetadataFromRecord({ id: 7, metadata: [] }), null)
  assert.equal(orderMetadataFromRecord(null), null)
})

test('flattens every nested metadata value while retaining unknown fields', () => {
  const entries = flattenOrderMetadata(metadata)
  const paths = entries.map(entry => rawMetadataPath(entry.segments))
  assert.deepEqual(paths, [
    'diningModeUuid',
    'diningModeName',
    'counterSettlement',
    'source',
    '_store.uuid',
    '_store.name',
    'custom.labels',
    'custom.empty',
    '_promotion.applied[0].promotionId',
    '_promotion.applied[0].phase'
  ])
  assert.deepEqual(entries.find(entry => rawMetadataPath(entry.segments) === 'custom.labels').value, ['priority', 'vip'])
  assert.deepEqual(entries.find(entry => rawMetadataPath(entry.segments) === 'custom.empty').value, [])
})

test('metadataEntriesFromRecord reads the metadata returned by the order API', () => {
  assert.equal(metadataEntriesFromRecord({ metadata }).length, 10)
})

test('maps known labels and values while preserving unmapped keys', () => {
  assert.equal(metadataFieldLabel('diningModeName'), 'metadata.diningModeName')
  assert.equal(metadataFieldLabel('custom'), 'custom')
  assert.equal(metadataValueTranslation(true), 'metadata.value.yes')
  assert.equal(metadataValueTranslation(false), 'metadata.value.no')
  assert.equal(metadataValueTranslation('staff', 'source'), 'metadata.value.staff')
  assert.equal(metadataValueTranslation('inner', 'phase'), 'Inner promotion phase')
  assert.equal(metadataValueTranslation('Hotpot', 'diningModeName'), null)
})

test('order and store-order details use the readable metadata component', () => {
  const orderConfig = readFileSync(new URL('../../overrides/trade/order.js', import.meta.url), 'utf8')
  assert.match(orderConfig, /import OrderMetadata from .*OrderMetadata\.vue/)
  assert.match(orderConfig, /property: 'orderMetadata'/)
  assert.match(orderConfig, /\.filter\(field => field !== 'metadata' && field\?\.property !== 'metadata'\)/)

  const storeOrderConfig = readFileSync(new URL('../../overrides/store/store-order.js', import.meta.url), 'utf8')
  assert.match(storeOrderConfig, /import StoreOrderMetadata from .*StoreOrderMetadata\.vue/)
  assert.match(storeOrderConfig, /typeof StoreOrderMetadata === 'undefined' \? null :/)
  assert.match(storeOrderConfig, /storeOrderMetadataField \? \[storeOrderMetadataField\] : \[\]/)

  const component = readFileSync(new URL('./OrderMetadata.vue', import.meta.url), 'utf8')
  assert.match(component, /<OrderDiningMode :record="record" \/>/)
  assert.match(component, /:data="entries"/)
  assert.match(component, /rawMetadataPath\(row\.segments\)/)
})

test('metadata UI labels exist in every business locale', () => {
  for (const messages of [en, zh, zhHant, ja]) {
    for (const key of [
      'Order metadata',
      'Metadata field',
      'Metadata value',
      'Item {0}',
      'No order metadata',
      'No linked trade order',
      'Order metadata could not be loaded',
      'metadata._store',
      'metadata._promotion',
      'metadata.diningModeUuid',
      'metadata.diningModeName',
      'metadata.counterSettlement',
      'metadata.source',
      'metadata.requireAcceptance',
      'metadata.requireVerification',
      'metadata.guests',
      'metadata.currency',
      'metadata.discountAmount',
      'metadata.originalAmount',
      'metadata.value.yes',
      'metadata.value.no',
      'metadata.value.staff',
      'metadata.value.cancelled',
      'metadata.value.wechat',
      'metadata.value.api'
    ]) {
      assert.equal(typeof messages[key], 'string', key)
      assert.notEqual(messages[key], '', key)
    }
  }
})
