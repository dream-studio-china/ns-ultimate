import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, existsSync } from 'node:fs'
import { lotteryMessages } from '../../business/admin/i18n/lottery.js'
import { awardStatusExpression } from '../../business/admin/config/components/lottery/lottery-filter-expressions.mjs'
import { formatProbability, probabilityPreview } from '../../business/admin/config/components/lottery/lottery-preview.mjs'
import en from '../../business/admin/i18n/en.js'
import zh from '../../business/admin/i18n/zh.js'
import zhHant from '../../business/admin/i18n/zh-Hant.js'
import ja from '../../business/admin/i18n/ja.js'

const root = new URL('../../business/admin/', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')

test('lottery admin uses standard collection routes like coupon management', () => {
  const router = read('router.js')
  for (const [entity, label] of [
    ['LotteryCampaign', 'Lottery campaigns'],
    ['LotteryPrize', 'Prize library'],
    ['LotteryCampaignPrize', 'Campaign prizes'],
    ['LotteryDraw', 'Lottery draws'],
    ['LotteryAward', 'Lottery awards'],
    ['LotteryRedemption', 'Lottery redemptions']
  ]) {
    assert.match(router, new RegExp(`\\.\\.\\.r\\('${entity}', t\\('${label}'\\)\\)`))
  }
  assert.doesNotMatch(router, /features\/lottery/)
  assert.equal(existsSync(new URL('./config/features/lottery', root)), false)
  const config = readFileSync(new URL('./config.ts', import.meta.url), 'utf8')
  assert.match(config, /moveRouteAfter\(routes, 'LotteryManagement', 'CouponManagement'\)/)
})

test('lottery admin action buttons use explicit Element Plus icons', () => {
  const summary = read('config/components/lottery/LotteryCampaignSummaryAction.vue')
  const preview = read('config/components/lottery/LotteryProbabilityPreviewAction.vue')
  const redemption = read('config/components/lottery/LotteryRedemptionAction.vue')
  assert.match(summary, /import \{ DataAnalysis \} from '@element-plus\/icons-vue'/)
  assert.match(summary, /:icon="DataAnalysis"/)
  assert.match(preview, /import \{ PieChart \} from '@element-plus\/icons-vue'/)
  assert.match(preview, /:icon="PieChart"/)
  assert.match(redemption, /import \{ Check \} from '@element-plus\/icons-vue'/)
  assert.match(redemption, /:icon="Check"/)
})

test('lottery collections use standard entity prefixes and plurals', () => {
  const entities = [
    ['LotteryCampaign', 'lottery-campaigns'],
    ['LotteryPrize', 'lottery-prizes'],
    ['LotteryCampaignPrize', 'lottery-campaign-prizes'],
    ['LotteryDraw', 'lottery-draws'],
    ['LotteryAward', 'lottery-awards'],
    ['LotteryRedemption', 'lottery-redemptions']
  ]
  for (const [entity, plural] of entities) {
    const source = read(`config/collections/lottery/${entity}.js`)
    assert.match(source, new RegExp(`entity: \\{ name: '${entity}', prefix: '/api/v1/manage', plural: '${plural}' \\}`))
  }
  const prize = read('config/collections/lottery/LotteryPrize.js')
  assert.match(prize, /LotteryPrizeItemsField/)
  assert.match(prize, /LotteryPrizeItemsDisplay/)
  assert.match(prize, /field\('rewardItems', 'Reward items'/)
  assert.doesNotMatch(prize, /field\('items', 'Reward items'/)
  assert.match(prize, /LotteryJsonDisplay/)
  const campaignPrize = read('config/collections/lottery/LotteryCampaignPrize.js')
  assert.match(campaignPrize, /campaignId/)
  assert.match(campaignPrize, /prizeId/)
  for (const file of ['LotteryCampaign.js', 'LotteryPrize.js', 'LotteryCampaignPrize.js', 'LotteryDraw.js', 'LotteryAward.js', 'LotteryRedemption.js']) {
    assert.match(read(`config/collections/lottery/${file}`), /list_filter: \{/)
  }
  for (const readOnly of ['LotteryDraw.js', 'LotteryAward.js', 'LotteryRedemption.js']) {
    assert.match(read(`config/collections/lottery/${readOnly}`), /disabled_actions: readOnly/)
  }
  assert.match(read('config/collections/lottery/LotteryAward.js'), /LotteryRedemptionAction/)
  assert.match(read('config/collections/lottery/LotteryRedemption.js'), /LotteryRedemptionAction/)
})

test('configured probability preview covers fixed and weighted formulas', () => {
  const fixed = probabilityPreview({ probabilityMode: 'fixed' }, [
    { displayName: 'First', weight: 500000 },
    { displayName: 'Second', weight: 250000 }
  ])
  assert.equal(fixed.mode, 'fixed')
  assert.equal(fixed.totalWeight, 1000000)
  assert.deepEqual(fixed.rows.map(row => row.probability), [0.5, 0.25])
  assert.equal(fixed.noPrizeProbability, 0.25)
  assert.equal(formatProbability(fixed.rows[0].probability), '50%')
  assert.equal(formatProbability(fixed.noPrizeProbability), '25%')

  const weighted = probabilityPreview({ probabilityMode: 'weighted', noPrizeWeight: 5 }, [
    { displayName: 'First', weight: 2 },
    { displayName: 'Second', weight: 3 }
  ])
  assert.equal(weighted.mode, 'weighted')
  assert.equal(weighted.totalWeight, 10)
  assert.deepEqual(weighted.rows.map(row => row.probability), [0.2, 0.3])
  assert.equal(weighted.noPrizeProbability, 0.5)
  assert.equal(formatProbability(0.000001), '0.0001%')
  assert.equal(formatProbability(0), '0%')

  const empty = probabilityPreview({ probabilityMode: 'weighted', noPrizeWeight: 0 }, [])
  assert.equal(empty.noPrizeProbability, 0)
  assert.deepEqual(empty.rows, [])
})

test('award status filter derives all statuses from one UTC timestamp', () => {
  const expression = awardStatusExpression(new Date('2026-12-19T08:09:10Z'))
  assert.match(expression, /getHasPhysical\(\) == 0 && ':value' == 'completed'/)
  assert.match(expression, /getRedeemedAt\(\) && ':value' == 'redeemed'/)
  assert.match(expression, /getExpiresAt\(\) >= '2026-12-19 08:09:10'/)
  assert.match(expression, /getExpiresAt\(\) < '2026-12-19 08:09:10'/)
  assert.equal((expression.match(/:value/g) || []).length, 4)
})

test('lottery collection and component labels exist in every business locale', () => {
  const keys = new Set()
  for (const file of ['LotteryCampaign.js', 'LotteryPrize.js', 'LotteryCampaignPrize.js', 'LotteryDraw.js', 'LotteryAward.js', 'LotteryRedemption.js']) {
    const source = read(`config/collections/lottery/${file}`)
    for (const match of source.matchAll(/field\('[A-Za-z0-9_]+',\s*'([^']+)'/g)) keys.add(match[1])
    for (const match of source.matchAll(/\bt\('([^']+)'\)/g)) keys.add(match[1])
  }
  for (const file of ['lottery-filters.mjs', 'LotteryPrizeItemsField.vue', 'LotteryStoreField.vue', 'LotteryStoresField.vue', 'LotteryTimezoneField.vue', 'LotteryCampaignSelectField.vue', 'LotteryPrizeSelectField.vue', 'LotteryGrantsDisplay.vue', 'LotteryItemSnapshotDisplay.vue', 'LotteryCampaignSummaryAction.vue', 'LotteryProbabilityPreviewAction.vue', 'LotteryRedemptionAction.vue']) {
    const source = read(`config/components/lottery/${file}`)
    for (const match of source.matchAll(/(?:\$t|\bt)\(['"]([^'"]+)['"]/g)) keys.add(match[1])
  }
  keys.add('Lottery management')
  for (const [locale, messages] of Object.entries({ en, zh, 'zh-Hant': zhHant, ja })) {
    for (const key of keys) {
      assert.equal(typeof messages[key], 'string', `${locale} missing ${key}`)
      assert.ok(messages[key].length > 0, `${locale} empty ${key}`)
    }
    const featureMessages = lotteryMessages(locale)
    for (const key of keys) {
      assert.equal(typeof featureMessages[key], 'string', `${locale} feature overlay missing ${key}`)
    }
  }
})
