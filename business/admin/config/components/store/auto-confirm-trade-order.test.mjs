import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

test('store settings schema exposes the business auto-confirm order policy option', () => {
  const schema = JSON.parse(read('../../overrides/store/StoreSettings.json'))

  assert.equal(schema.additionalProperties, true)
  const policy = schema.properties.orderPolicy
  assert.equal(policy.type, 'object')
  assert.equal(policy.additionalProperties, false)
  assert.equal(policy.properties.autoConfirmTradeOrder.type, 'boolean')
  assert.equal(policy.properties.autoConfirmTradeOrder.default, false)
  assert.equal(policy.properties.autoConfirmTradeOrder.title, 'Auto-confirm Trade order')
  assert.equal(policy.properties.autoConfirmTradeOrder.description, 'Auto-confirm Trade order help')

  // The core-owned `order` block stays closed: the new option is business-owned.
  assert.equal(schema.properties.order.additionalProperties, false)
  assert.equal('autoConfirmTradeOrder' in schema.properties.order.properties, false)
})

test('store settings labels are localized for every admin locale', () => {
  for (const locale of ['en', 'zh', 'zh-Hant', 'ja']) {
    const source = read(`../../../i18n/${locale}.js`)
    assert.match(source, /['"]Order policy['"]:/, `${locale} must translate the policy title`)
    assert.match(source, /['"]Order policy help['"]:/, `${locale} must translate the policy help`)
    assert.match(source, /['"]Auto-confirm Trade order['"]:/, `${locale} must translate the option title`)
    assert.match(source, /['"]Auto-confirm Trade order help['"]:/, `${locale} must translate the option help`)
  }
})

test('assistant store settings guide documents the auto-confirm option', () => {
  const article = read('../../../../../apps/admin-agent/adapters/ns-ultimate/admin/knowledge/store-settings.mjs')
  assert.match(article, /orderPolicy\.autoConfirmTradeOrder/)
})
