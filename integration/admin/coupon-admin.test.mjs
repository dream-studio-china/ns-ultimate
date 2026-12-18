import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  couponTypeLabel,
  formatCouponMoney,
  formatCouponRecordedAt,
  orderCouponFromMetadata
} from '../../business/admin/config/components/coupon/order-coupon.mjs'
import en from '../../business/admin/i18n/en.js'
import zh from '../../business/admin/i18n/zh.js'
import zhHant from '../../business/admin/i18n/zh-Hant.js'
import ja from '../../business/admin/i18n/ja.js'

const recordedAt = '2026-12-18T10:30:00+08:00'

test('reads the coupon display snapshot and distinguishes missing or malformed data', () => {
  assert.deepEqual(orderCouponFromMetadata({
    metadata: {
      _coupon: {
        userCouponUuid: '11111111-1111-4111-8111-111111111111',
        couponName: 'Five off',
        type: 'fixed_reduction',
        discountAmount: 500,
        currency: 'CNY',
        recordedAt
      }
    }
  }), {
    userCouponUuid: '11111111-1111-4111-8111-111111111111',
    couponName: 'Five off',
    type: 'fixed_reduction',
    discountAmount: 500,
    currency: 'CNY',
    recordedAt
  })
  assert.equal(orderCouponFromMetadata({ metadata: { custom: true } }), null)
  assert.equal(orderCouponFromMetadata(null), null)
  assert.equal(orderCouponFromMetadata({ metadata: JSON.stringify({ _coupon: {
    userCouponUuid: '11111111-1111-4111-8111-111111111111', discountAmount: 1 // missing currency
  } }) }), null)
  assert.equal(orderCouponFromMetadata({ __metadata: { _coupon: { userCouponUuid: 'x', discountAmount: -1, currency: 'CNY' } } }), null)
})

test('formats coupon money, type labels, and recorded time', () => {
  assert.equal(formatCouponMoney({ discountAmount: 500, currency: 'CNY' }), '5.00 CNY')
  assert.equal(formatCouponMoney(null), '')
  assert.equal(couponTypeLabel('second_half_price'), 'Second unit half price')
  assert.equal(couponTypeLabel('custom'), 'custom')
  assert.equal(couponTypeLabel(null), '')
  assert.equal(formatCouponRecordedAt(recordedAt), new Date(recordedAt).toLocaleString())
  assert.equal(formatCouponRecordedAt('invalid'), '')
  assert.equal(formatCouponRecordedAt(null), '')
})

test('admin collections and routes expose definition, user coupon, and redemption management', () => {
  const coupon = readFileSync(new URL('../../business/admin/config/collections/coupon/Coupon.js', import.meta.url), 'utf8')
  assert.match(coupon, /CouponConfigField/)
  assert.match(coupon, /CouponIssueAction/)
  assert.match(coupon, /plural: 'coupons'/)
  const userCoupon = readFileSync(new URL('../../business/admin/config/collections/coupon/UserCoupon.js', import.meta.url), 'utf8')
  assert.match(userCoupon, /UserCouponVoidAction/)
  assert.match(userCoupon, /plural: 'user-coupons'/)
  const redemption = readFileSync(new URL('../../business/admin/config/collections/coupon/CouponRedemption.js', import.meta.url), 'utf8')
  assert.match(redemption, /CouponMoney/)
  assert.match(redemption, /plural: 'coupon-redemptions'/)

  const router = readFileSync(new URL('../../business/admin/router.js', import.meta.url), 'utf8')
  assert.match(router, /name: 'CouponManagement'/)
  assert.match(router, /title: t\('Coupon management'\),\s*icon: 'coupon'/)
  assert.match(readFileSync(new URL('./config.ts', import.meta.url), 'utf8'), /moveRouteAfter\(routes, 'CouponManagement', 'PromotionManage'\)/)
  assert.match(readFileSync(new URL('../../business/admin/install-menu-icons.js', import.meta.url), 'utf8'), /\['coupon', couponIcon\]/)
  assert.match(readFileSync(new URL('./menu-icons.css', import.meta.url), 'utf8'), /href="#icon-coupon"/)
  assert.match(router, /r\('Coupon', t\('Coupons'\)\)/)
  assert.match(router, /r\('UserCoupon', t\('User coupons'\)\)/)
  assert.match(router, /r\('CouponRedemption', t\('Coupon redemptions'\)\)/)

  const order = readFileSync(new URL('../../business/admin/config/overrides/trade/order.js', import.meta.url), 'utf8')
  assert.match(order, /createOrderCouponField/)
  assert.match(order, /createOrderCouponDetailField/)
  assert.match(order, /couponField/)
  assert.match(order, /couponDetailField/)
})

test('all locales include the coupon administrator labels', () => {
  const keys = [
    'Coupon management', 'Coupons', 'User coupons', 'Coupon redemptions',
    'Issue coupon', 'Void user coupon', 'Coupon details', 'No coupon used',
    'Fixed reduction', 'Free order', 'Second unit half price', 'Product quantity',
    'Category voucher', 'Coupon issued to {0} user(s)', 'Coupon snapshot hint'
  ]
  for (const messages of [en, zh, zhHant, ja]) {
    for (const key of keys) {
      assert.equal(typeof messages[key], 'string', key)
      assert.ok(messages[key].length > 0, key)
    }
  }
  assert.equal(zh['Coupon management'], '优惠券管理')
  assert.equal(en['Issue coupon'], 'Issue coupon')
})
