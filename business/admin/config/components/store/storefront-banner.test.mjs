import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { STOREFRONT_BANNER_ASPECT_RATIO, isStorefrontBannerRatio } from './storefront-banner.mjs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

test('storefront banner accepts 16:9 image dimensions', () => {
  assert.equal(STOREFRONT_BANNER_ASPECT_RATIO, 16 / 9)
  for (const [width, height] of [[1920, 1080], [1280, 720], [800, 450], [320, 180]]) {
    assert.equal(isStorefrontBannerRatio(width, height), true, `${width}x${height}`)
  }
  // Slight rounding from scaled exports stays accepted.
  assert.equal(isStorefrontBannerRatio(1921, 1080), true)
})

test('storefront banner rejects non 16:9 and invalid dimensions', () => {
  for (const [width, height] of [[1024, 768], [1080, 1080], [1920, 1200], [1080, 1920], [0, 0], [-16, -9], [NaN, 1080], [1920, 0]]) {
    assert.equal(isStorefrontBannerRatio(width, height), false, `${width}x${height}`)
  }
})

test('store settings schema and store form expose the per-store storefront banner', () => {
  const schema = JSON.parse(read('../../overrides/store/StoreSettings.json'))
  assert.equal(schema.properties.storefrontBanner.type, 'string')
  assert.equal(schema.properties.storefrontBanner.title, 'Storefront banner')
  assert.equal(schema.properties.storefrontBannerLink.type, 'string')
  assert.equal(schema.properties.storefrontBannerLink.title, 'Storefront banner link')

  const store = read('../../overrides/store/store.js')
  assert.match(store, /import StorefrontBannerField from '\.\.\/\.\.\/components\/store\/StorefrontBannerField\.vue'/)
  assert.match(store, /property:\s*'storefrontBanner'[^\n]*component:\s*storefrontBannerField/)
  assert.match(store, /property:\s*'storefrontBannerLink',\s*hidden:\s*true/)

  const component = read('./StorefrontBannerField.vue')
  assert.match(component, /getUploadData\('qiniu'\)/)
  assert.match(component, /aspect-ratio:\s*16 \/ 9/)
  assert.match(component, /isStorefrontBannerRatio/)
  assert.match(component, /props\.form\[props\.property\] = path/)
  assert.match(component, /storefrontBannerLink/)
})
