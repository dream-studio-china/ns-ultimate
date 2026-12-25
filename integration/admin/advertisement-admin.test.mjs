import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { advertisementMessages } from '../../business/admin/i18n/advertisement.js'
import {
  advertisementFormFromContent,
  advertisementPayloadWithEnabled,
  advertisementRows,
  buildAdvertisementPayload,
  emptyAdvertisementForm,
  validateAdvertisementForm
} from '../../business/admin/config/features/advertisement/advertisement-admin.mjs'

const uuidA = '11111111-1111-4111-8111-111111111111'
const uuidB = '22222222-2222-4222-8222-222222222222'

const content = (id, sortOrder, advertisement, extra = {}) => ({
  id,
  uuid: `content-${id}`,
  title: `Advertisement ${id}`,
  sortOrder,
  metadata: { advertisement },
  ...extra
})

test('advertisement rows keep only advertisement content and sort by sortOrder then id', () => {
  const rows = advertisementRows([
    content(3, 20, { placement: 'order_page', imageUrl: '/uploads/b.webp', linkType: 'none', enabled: true }),
    { id: 9, title: 'Normal content', metadata: { featured: true } },
    content(1, 10, { placement: 'order_page', imageUrl: '/uploads/a.webp', linkType: 'coupon_activity', targetUuid: uuidA, enabled: true }),
    content(2, 10, { placement: 'order_page', imageUrl: '/uploads/c.webp', linkType: 'custom_url', customUrl: '/promo', enabled: false, storeUuid: uuidB })
  ])

  assert.deepEqual(rows.map(row => row.id), [1, 2, 3])
  assert.equal(rows[0].name, 'Advertisement 1')
  assert.equal(rows[0].linkType, 'coupon_activity')
  assert.equal(rows[0].targetUuid, uuidA)
  assert.equal(rows[1].customUrl, '/promo')
  assert.equal(rows[1].storeUuid, uuidB)
  assert.equal(rows[2].enabled, true)
})

test('advertisement form validation mirrors the banner metadata contract', () => {
  const form = {
    ...emptyAdvertisementForm(),
    name: 'Order page banner',
    imageUrl: '/uploads/202612/banner.webp',
    enabled: true
  }
  assert.equal(validateAdvertisementForm(form), '')
  assert.equal(validateAdvertisementForm({ ...form, name: '   ' }), 'Advertisement name is required.')
  assert.equal(validateAdvertisementForm({ ...form, placement: 'home_page' }), 'Order page is currently the only placement.')
  assert.equal(validateAdvertisementForm({ ...form, imageUrl: '' }), 'Image is required.')
  assert.equal(validateAdvertisementForm({ ...form, imageUrl: 'javascript:alert(1)' }), 'Image must be an uploaded path or an http(s) URL.')
  assert.equal(validateAdvertisementForm({ ...form, storeUuid: 'store-a' }), 'Store must be a valid UUID.')
  assert.equal(validateAdvertisementForm({ ...form, linkType: 'unknown' }), 'Unknown link type.')
  assert.equal(validateAdvertisementForm({ ...form, linkType: 'coupon_activity', targetUuid: '' }), 'Select a target activity.')
  assert.equal(validateAdvertisementForm({ ...form, linkType: 'lottery_campaign', targetUuid: 'bad' }), 'Target activity must be a valid UUID.')
  assert.equal(validateAdvertisementForm({ ...form, linkType: 'custom_url', customUrl: '' }), 'Custom URL is required.')
  assert.equal(validateAdvertisementForm({ ...form, linkType: 'custom_url', customUrl: '//evil.example' }), 'Custom URL must be a safe /path or http(s) URL.')
  assert.equal(validateAdvertisementForm({ ...form, sortOrder: -1 }), 'Sort order must be a non-negative integer.')
  assert.equal(validateAdvertisementForm({
    ...form,
    storeUuid: uuidA,
    linkType: 'coupon_activity',
    targetUuid: uuidB,
    sortOrder: 5
  }), '')
  assert.equal(validateAdvertisementForm({
    ...form,
    linkType: 'custom_url',
    customUrl: 'https://example.test/promo'
  }), '')
})

test('advertisement payload maps flat form fields into Content metadata and preserves other metadata', () => {
  const payload = buildAdvertisementPayload({
    ...emptyAdvertisementForm(),
    name: '  Summer banner  ',
    storeUuid: uuidA,
    imageUrl: '/uploads/202612/summer.webp',
    linkType: 'coupon_activity',
    targetUuid: uuidB,
    customUrl: 'https://ignored.example',
    enabled: true,
    sortOrder: 3
  }, { featured: true })

  assert.deepEqual(payload, {
    title: 'Summer banner',
    sortOrder: 3,
    metadata: {
      featured: true,
      advertisement: {
        placement: 'order_page',
        storeUuid: uuidA,
        imageUrl: '/uploads/202612/summer.webp',
        linkType: 'coupon_activity',
        targetUuid: uuidB,
        customUrl: null,
        enabled: true
      }
    }
  })

  const row = advertisementRows([content(1, 4, {
    placement: 'order_page',
    storeUuid: null,
    imageUrl: '/uploads/202612/summer.webp',
    linkType: 'none',
    enabled: false
  })])[0]
  assert.deepEqual(advertisementPayloadWithEnabled(row, true).metadata.advertisement, {
    placement: 'order_page',
    storeUuid: null,
    imageUrl: '/uploads/202612/summer.webp',
    linkType: 'none',
    targetUuid: null,
    customUrl: null,
    enabled: true
  })
})

test('advertisement edit form restores content metadata fields', () => {
  const record = content(7, 12, {
    placement: 'order_page',
    storeUuid: uuidA,
    imageUrl: '/uploads/banner.png',
    linkType: 'lottery_campaign',
    targetUuid: uuidB,
    enabled: true
  })
  assert.deepEqual(advertisementFormFromContent(record), {
    name: 'Advertisement 7',
    placement: 'order_page',
    storeUuid: uuidA,
    imageUrl: '/uploads/banner.png',
    linkType: 'lottery_campaign',
    targetUuid: uuidB,
    customUrl: '',
    enabled: true,
    sortOrder: 12
  })
})

test('admin router exposes advertisement management under content management', () => {
  const source = readFileSync(new URL('../../business/admin/router.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace('export default', 'globalThis.routes =')
  const contentRoute = { path: '/content', name: 'ContentManage', children: [] }
  const context = {
    t: key => key,
    Layout: {},
    r: (name, title) => [{ name, meta: { title } }],
    OrderRefundRecords: {},
    coreRoutes: [
      { path: '/store', name: 'StoreManage', children: [] },
      { path: '/order', name: 'OrderManage', children: [] },
      { path: '/promotion', name: 'PromotionManage', children: [] },
      contentRoute
    ]
  }
  runInNewContext(source, context)
  const replacement = context.routes.replace.find(route => route.name === 'ContentManage')
  assert.ok(replacement)
  assert.equal(replacement.children.length, 1)
  assert.equal(replacement.children[0].name, 'AdvertisementManagement')
  assert.equal(replacement.children[0].path, 'advertisements')
  assert.equal(typeof replacement.children[0].component, 'function')
  assert.equal(contentRoute.children.length, 0)
})

test('advertisement management loads option lists through standard list endpoints', () => {
  const source = readFileSync(new URL('../../business/admin/config/features/advertisement/AdvertisementManagement.vue', import.meta.url), 'utf8')
  assert.match(source, /manage\/stores/)
  assert.match(source, /manage\/coupon-activities/)
  assert.match(source, /manage\/lottery-campaigns/)
  assert.doesNotMatch(source, /loadRelationRecords/)
  assert.doesNotMatch(source, /@display/)
})

test('advertisement management copy exists in every business locale', () => {
  const keys = [
    'Advertisement management',
    'Order page advertisements help',
    'New advertisement',
    'Edit advertisement',
    'Advertisement name',
    'Placement',
    'Order page',
    'Store scope',
    'All stores',
    'Image',
    'Upload image',
    'Replace image',
    'Remove image',
    'Link type',
    'No link',
    'Coupon activity',
    'Lottery campaign',
    'Custom URL',
    'Enabled',
    'Sort order',
    'Advertisement saved',
    'Advertisement deleted',
    'Failed to load advertisements',
    'Failed to save advertisement',
    'Failed to delete advertisement',
    'Advertisement name is required.',
    'Order page is currently the only placement.',
    'Image is required.',
    'Image must be an uploaded path or an http(s) URL.',
    'Store must be a valid UUID.',
    'Unknown link type.',
    'Select a target activity.',
    'Target activity must be a valid UUID.',
    'Custom URL is required.',
    'Custom URL must be a safe /path or http(s) URL.',
    'Sort order must be a non-negative integer.'
  ]
  for (const locale of ['en', 'zh', 'zh-Hant', 'ja']) {
    const messages = advertisementMessages(locale)
    for (const key of keys) {
      assert.equal(typeof messages[key], 'string', `${locale} missing ${key}`)
      assert.ok(messages[key].length > 0, `${locale} empty ${key}`)
    }
  }
})
