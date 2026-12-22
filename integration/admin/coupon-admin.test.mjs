import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import {
  couponTypeOptions,
  couponTypeFilter,
  enabledFilter,
  inputFilter,
  selectFilter
} from '../../business/admin/config/components/coupon/coupon-filters.mjs'
import {
  couponTypeLabel,
  formatCouponMoney,
  formatCouponRecordedAt,
  orderCouponFromMetadata
} from '../../business/admin/config/components/coupon/order-coupon.mjs'
import {
  categoryOptionsFromCatalog,
  productOptionsFromCatalog,
  specificationOptionsFromProducts,
  withSelectedFallbacks
} from '../../business/admin/config/components/coupon/coupon-scope-options.mjs'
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

test('builds filterable coupon scope options from catalog records', () => {
  const products = [
    {
      uuid: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      name: 'Coffee',
      store: { code: 'S1' },
      specifications: [
        { uuid: 'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB', name: 'Large' },
        { uuid: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Small' },
        { uuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Duplicate' }
      ]
    },
    { uuid: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Tea', store: null, specifications: [] },
    { uuid: '', name: 'Invalid' }
  ]
  assert.deepEqual(productOptionsFromCatalog(products), [
    { value: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', label: 'Coffee', isGlobal: false, storeCode: 'S1' },
    { value: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', label: 'Tea', isGlobal: true, storeCode: '' }
  ])
  assert.deepEqual(specificationOptionsFromProducts(products), [
    { value: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', label: 'Coffee / Large', isGlobal: false, storeCode: 'S1' },
    { value: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', label: 'Coffee / Small', isGlobal: false, storeCode: 'S1' }
  ])

  const root = { uuid: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', id: 1, name: 'Drinks', store: { code: 'S1' }, parent: null }
  const child = { uuid: 'ffffffff-ffff-4fff-8fff-ffffffffffff', id: 2, name: 'Coffee', store: { code: 'S1' }, parent: root.uuid }
  const grandchild = { uuid: '99999999-9999-4999-8999-999999999999', id: 3, name: 'Latte', store: { code: 'S1' }, parent: { uuid: root.uuid } }
  assert.deepEqual(categoryOptionsFromCatalog([grandchild, child, root]), [
    { value: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', label: 'Drinks', isGlobal: false, storeCode: 'S1' },
    { value: 'ffffffff-ffff-4fff-8fff-ffffffffffff', label: 'Drinks / Coffee', isGlobal: false, storeCode: 'S1' },
    { value: '99999999-9999-4999-8999-999999999999', label: 'Drinks / Latte', isGlobal: false, storeCode: 'S1' }
  ])

  const fallback = withSelectedFallbacks(
    [{ value: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', label: 'Coffee' }],
    ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'missing-uuid']
  )
  assert.equal(fallback.length, 2)
  assert.deepEqual(fallback[1], { value: 'missing-uuid', label: 'missing-uuid', unavailable: true, isGlobal: false, storeCode: '' })
})

function loadCouponCollection(name) {
  const source = readFileSync(
    new URL(`../../business/admin/config/collections/coupon/${name}.js`, import.meta.url),
    'utf8'
  ).replace(/^import .*$/gm, '').replace('export default', 'globalThis.config =')
  const context = {
    t: key => en[key] ?? key,
    orderByIdDesc: { '@order': 'entity.id|DESC' },
    couponTypeOptions,
    couponTypeFilter,
    enabledFilter,
    inputFilter,
    selectFilter,
    CouponConfigField: {},
    CouponStoreField: {},
    CouponActivityIssueAction: {},
    CouponActivityQrAction: {},
    CouponSelectField: {},
    CouponIssuanceChannelsField: {},
    CouponIssuanceChannels: {},
    CouponClaimSource: {},
    UserCouponActions: {},
    CouponMoney: {}
  }
  runInNewContext(source, context)
  return context.config[name]
}

test('coupon management lists expose matching filters', () => {
  const coupon = loadCouponCollection('Coupon')
  assert.deepEqual(Array.from(Object.keys(coupon.list.list_filter)), ['name', 'storeCode', 'type', 'enabled'])
  assert.deepEqual(
    Array.from(coupon.list.list_filter.type.data, option => [option.value, option.label]),
    couponTypeOptions(key => en[key] ?? key).map(option => [option.value, option.label])
  )
  assert.equal(coupon.list.list_filter.type.expression, "entity.getType() == ':value'")
  assert.deepEqual(Array.from(coupon.list.list_filter.enabled.data, option => option.value), ['true', 'false'])
  assert.equal(coupon.list.list_filter.enabled.expression, 'entity.getEnabled() == :value')

  const activity = loadCouponCollection('CouponActivity')
  assert.deepEqual(Array.from(Object.keys(activity.list.list_filter)), ['name', 'couponName', 'enabled'])
  assert.equal(activity.list.list_filter.couponName.expression, "entity.getCoupon().getName() matches ':value'")
  assert.deepEqual(Array.from(activity.list.list_filter.enabled.data, option => option.value), ['true', 'false'])

  const claim = loadCouponCollection('CouponActivityClaim')
  assert.deepEqual(Array.from(Object.keys(claim.list.list_filter)), ['activityName', 'username', 'source', 'ipAddress', 'userCouponUuid'])
  assert.equal(claim.list.list_filter.activityName.expression, "entity.getActivity().getName() matches ':value'")
  assert.equal(claim.list.list_filter.username.expression, "entity.getUser().getUsername() matches ':value'")
  assert.deepEqual(Array.from(claim.list.list_filter.source.data, option => option.value), ['claim', 'admin'])
  assert.equal(claim.list.list_filter.source.expression, "entity.getSource() == ':value'")
  assert.equal(claim.list.list_filter.ipAddress.expression, "entity.getIpAddress() matches ':value'")
  assert.equal(claim.list.list_filter.userCouponUuid.expression, "entity.getUserCouponUuid() matches ':value'")

  const userCoupon = loadCouponCollection('UserCoupon')
  assert.deepEqual(Array.from(Object.keys(userCoupon.list.list_filter)), ['uuid', 'couponName', 'username', 'type', 'storeCode', 'status'])
  assert.equal(userCoupon.list.list_filter.couponName.expression, "entity.getCoupon().getName() matches ':value'")
  assert.equal(userCoupon.list.list_filter.username.expression, "entity.getUser().getUsername() matches ':value'")
  assert.equal(userCoupon.list.list_filter.type.expression, "entity.getType() == ':value'")
  assert.deepEqual(Array.from(userCoupon.list.list_filter.status.data, option => option.value), [
    'available', 'locked', 'redeemed', 'void', 'expired'
  ])
  assert.match(userCoupon.list.list_filter.status.expression, /entity\.getStatus\(\) == ':value'/)
  assert.match(userCoupon.list.list_filter.status.expression, /datetime\.get\("now"\)/)

  const redemption = loadCouponCollection('CouponRedemption')
  assert.deepEqual(Array.from(Object.keys(redemption.list.list_filter)), ['couponName', 'type', 'orderUuid', 'userCouponUuid', 'status'])
  assert.equal(redemption.list.list_filter.type.expression, "entity.getType() == ':value'")
  assert.equal(redemption.list.list_filter.userCouponUuid.expression, "entity.getUserCoupon().getUuid() matches ':value'")
  assert.deepEqual(Array.from(redemption.list.list_filter.status.data, option => option.value), [
    'locked', 'redeemed', 'released', 'refunded'
  ])
})

test('admin collections and routes expose definition, user coupon, and redemption management', () => {
  const coupon = readFileSync(new URL('../../business/admin/config/collections/coupon/Coupon.js', import.meta.url), 'utf8')
  assert.match(coupon, /CouponConfigField/)
  assert.match(coupon, /CouponStoreField/)
  assert.match(coupon, /plural: 'coupons'/)
  assert.doesNotMatch(coupon, /CouponIssueAction|CouponBatchIssueAction/)
  const activity = readFileSync(new URL('../../business/admin/config/collections/coupon/CouponActivity.js', import.meta.url), 'utf8')
  assert.match(activity, /CouponSelectField/)
  assert.match(activity, /CouponActivityIssueAction/)
  assert.match(activity, /CouponActivityQrAction/)
  assert.match(activity, /plural: 'coupon-activities'/)
  const activityClaim = readFileSync(new URL('../../business/admin/config/collections/coupon/CouponActivityClaim.js', import.meta.url), 'utf8')
  assert.match(activityClaim, /plural: 'coupon-activity-claims'/)
  const userCoupon = readFileSync(new URL('../../business/admin/config/collections/coupon/UserCoupon.js', import.meta.url), 'utf8')
  assert.match(userCoupon, /UserCouponActions/)
  assert.match(userCoupon, /plural: 'user-coupons'/)
  const userActions = readFileSync(new URL('../../business/admin/config/components/coupon/UserCouponActions.vue', import.meta.url), 'utf8')
  assert.match(userActions, /\/transfer/)
  assert.match(userActions, /request\.delete/)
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
  assert.match(router, /r\('CouponActivity', t\('Coupon activities'\)\)/)
  assert.match(router, /r\('CouponActivityClaim', t\('Coupon activity claims'\)\)/)
  assert.match(router, /r\('UserCoupon', t\('User coupons'\)\)/)
  assert.match(router, /r\('CouponRedemption', t\('Coupon redemptions'\)\)/)

  const order = readFileSync(new URL('../../business/admin/config/overrides/trade/order.js', import.meta.url), 'utf8')
  assert.match(order, /createOrderCouponField/)
  assert.match(order, /createOrderCouponDetailField/)
  assert.match(order, /couponField/)
  assert.match(order, /couponDetailField/)
})

test('all locales include the coupon administrator labels', () => {
  const collectionFiles = ['Coupon', 'CouponActivity', 'CouponActivityClaim', 'UserCoupon', 'CouponRedemption'].map(name => readFileSync(
    new URL(`../../business/admin/config/collections/coupon/${name}.js`, import.meta.url), 'utf8'
  ))
  const collectionLabels = collectionFiles.flatMap(source => Array.from(
    source.matchAll(/field\('[A-Za-z0-9]+',\s*'([^']+)'/g), match => match[1]
  ))
  const keys = [
    'Coupon management', 'Coupons', 'User coupons', 'Coupon redemptions',
    'Issue coupon', 'Void user coupon', 'Coupon details', 'No coupon used',
    'Fixed reduction', 'Free order', 'Second unit half price', 'Product quantity',
    'Category voucher', 'Coupon issued to {0} user(s)', 'Coupon snapshot hint',
    'Select products', 'Select specifications', 'Select categories', 'Unavailable',
    'Failed to load coupon options',
    'coupon_not_found', 'coupon_not_owned', 'coupon_not_available', 'coupon_expired',
    'coupon_not_yet_valid', 'coupon_store_mismatch', 'coupon_scope_not_matched',
    'coupon_min_spend_not_met', 'coupon_invalid_selection', 'coupon_user_required',
    'coupon_currency_mismatch', 'coupon_invalid_snapshot', 'coupon_not_applicable',
    'coupon_definition_disabled', 'coupon_definition_expired', 'coupon_already_redeemed',
    'coupon_locked_by_order', 'coupon_has_issued_instances', 'coupon_not_locked', 'coupon_redemption_not_locked',
    'coupon_activity_disabled', 'coupon_activity_not_started', 'coupon_activity_ended',
    'coupon_activity_total_limit_reached', 'coupon_activity_user_limit_reached',
    'coupon_activity_ip_limit_reached', 'coupon_activity_has_claims', 'coupon_has_activities',
    'user_coupon_not_deletable', 'coupon_transfer_same_user', 'coupon_transfer_unavailable',
    'coupon_activity_not_found', 'coupon_activity_coupon_missing',
    'Source', 'Admin issue', 'Self claim', 'Activity issue help',
    'Disabled',
    'Status available', 'Status locked', 'Status redeemed', 'Status void', 'Status expired',
    'Status released', 'Status refunded',
    ...collectionLabels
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
