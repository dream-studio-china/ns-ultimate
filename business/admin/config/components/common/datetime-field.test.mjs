import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const component = read('./DateTimeField.vue')

test('business datetime fields use an Element Plus-compatible value format', () => {
  assert.match(component, /value-format="YYYY-MM-DD HH:mm:ss"/)
  assert.match(component, /format="YYYY-MM-DD HH:mm:ss"/)
  assert.doesNotMatch(component, /yyyy-MM-dd/)
  assert.match(component, /normalizeDateTimeValue/)

  const consumers = [
    '../../overrides/promotion/promotion.js',
    '../../collections/coupon/CouponActivity.js',
    '../../collections/coupon/Coupon.js',
    '../../collections/lottery/LotteryCampaign.js',
    '../../collections/lottery/LotteryCampaignPrize.js'
  ]
  for (const path of consumers) {
    const source = read(path)
    assert.match(source, /components\/common\/DateTimeField\.vue/)
    assert.match(source, /component:\s*dateTimeField/)
  }
})

test('promotion, coupon and lottery schedules bind both boundaries to the business datetime field', () => {
  const consumers = [
    { path: '../../overrides/promotion/promotion.js', fields: ['startTime', 'endTime'] },
    { path: '../../collections/coupon/CouponActivity.js', fields: ['startTime', 'endTime'] },
    { path: '../../collections/coupon/Coupon.js', fields: ['validUntil'] },
    { path: '../../collections/lottery/LotteryCampaign.js', fields: ['startAt', 'endAt'] },
    { path: '../../collections/lottery/LotteryCampaignPrize.js', fields: ['availableFrom', 'availableUntil', 'redeemValidUntil'] }
  ]

  for (const { path, fields } of consumers) {
    const source = read(path)
    for (const property of fields) {
      const fieldPattern = new RegExp(
        `(?:property:\\s*'${property}'|field\\(\\s*'${property}')[^\\n]*component:\\s*dateTimeField`
      )
      assert.match(
        source,
        fieldPattern
      )
    }
  }
})
