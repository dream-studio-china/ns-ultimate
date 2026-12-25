import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_COUPON_CLAIM_BASE_URL,
  couponActivityQrFileName,
  couponClaimUrl
} from './coupon-activity-qr.mjs'

test('builds a direct coupon claim URL from the activity UUID', () => {
  assert.equal(
    couponClaimUrl({
      id: 42,
      uuid: '00000000-0000-4000-8000-000000000042'
    }, DEFAULT_COUPON_CLAIM_BASE_URL),
    'https://ns-ultimate.wscoffee.com.cn/h5/coupon/index.html?activity=00000000-0000-4000-8000-000000000042'
  )
})

test('falls back to the numeric activity id when UUID is absent', () => {
  assert.equal(
    couponClaimUrl({ id: 42 }, DEFAULT_COUPON_CLAIM_BASE_URL),
    'https://ns-ultimate.wscoffee.com.cn/h5/coupon/index.html?activity=42'
  )
})

test('encodes activity identifiers in the claim URL', () => {
  assert.equal(
    couponClaimUrl({ uuid: 'activity&A=B' }, 'https://example.test'),
    'https://example.test/h5/coupon/index.html?activity=activity%26A%3DB'
  )
})

test('rejects an activity without UUID or id', () => {
  assert.throws(() => couponClaimUrl({ name: 'Missing identifier' }), /identifier is required/)
})

test('builds a safe localized PNG file name', () => {
  assert.equal(
    couponActivityQrFileName({ uuid: 'abc', name: 'Spring/Campaign' }, 'claim-qr'),
    'claim-qr-Spring_Campaign.png'
  )
  assert.equal(
    couponActivityQrFileName({ uuid: 'abc', name: 'CON' }, 'claim-qr'),
    'claim-qr-_CON.png'
  )
  assert.equal(
    couponActivityQrFileName({ uuid: 'abc', name: '' }, 'claim-qr'),
    'claim-qr-abc.png'
  )
})
