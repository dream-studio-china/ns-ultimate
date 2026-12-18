import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const componentSource = readFileSync(new URL('./PromotionDateTimeField.vue', import.meta.url), 'utf8')
const promotionConfigSource = readFileSync(new URL('../../overrides/promotion/promotion.js', import.meta.url), 'utf8')

test('promotion schedule fields use an Element Plus-compatible datetime value format', () => {
  assert.match(componentSource, /value-format="YYYY-MM-DD HH:mm:ss"/)
  assert.match(componentSource, /format="YYYY-MM-DD HH:mm:ss"/)
  assert.doesNotMatch(componentSource, /yyyy-MM-dd/)
  assert.match(promotionConfigSource, /component:\s*PromotionDateTimeField/)
  assert.equal((promotionConfigSource.match(/component:\s*PromotionDateTimeField/g) || []).length, 2)
})
