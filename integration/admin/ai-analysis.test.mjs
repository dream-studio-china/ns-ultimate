import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { aiAnalysisMessages } from '../../business/admin/i18n/ai-analysis.js'
import { ANALYSIS_MODULES, P0_MODULE_IDS } from '../../business/admin/config/features/ai-analysis/analysis-prompts.mjs'
import { ANALYSIS_ENDPOINTS } from '../../business/admin/config/features/ai-analysis/analysis-data.mjs'
import { AI_PREFS_KEY, readAiConfiguration } from '../../business/admin/config/features/ai-analysis/analysis-provider.mjs'
import { PREFS_KEY } from '../../apps/admin-agent/src/preferences.js'

const root = new URL('../../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const feature = path => `business/admin/config/features/ai-analysis/${path}`

test('admin AI analysis route is explicitly registered with admin roles and lazy page', () => {
  const router = read('business/admin/router.js')
  assert.match(router, /path: '\/ai-analysis'/)
  assert.match(router, /name: 'AiAnalysis'/)
  assert.match(router, /config\/features\/ai-analysis\/AiAnalysis\.vue/)
  assert.match(router, /roles: \['ROLE_ADMIN', 'ROLE_SUPER_ADMIN'\]/)
  assert.match(router, /t\('AI business analysis'\)/)
  assert.match(read('integration/admin/config.ts'), /moveRouteAfter\(routes, 'AiAnalysisManage', 'Finance'\)/)
})

test('AI analysis page and modules are GET-only and reuse the existing assistant provider', () => {
  const vue = read(feature('AiAnalysis.vue'))
  assert.match(vue, /readAiConfiguration/)
  assert.match(vue, /runAnalysisRequest/)
  assert.doesNotMatch(vue, /request\.(post|put|patch|delete)\b/)
  assert.doesNotMatch(vue, /fetch\(/)
  assert.doesNotMatch(vue, /v-html/)
  assert.doesNotMatch(vue, /type="password"/)
  assert.match(vue, /Data sent confirmation checkbox/)
  assert.match(vue, /buildMarkdownReport/)
  assert.match(vue, /buildJsonReport/)
  assert.match(vue, /buildCsvReport/)
  for (const file of ['analysis-data.mjs', 'analysis-metrics.mjs', 'analysis-packet.mjs', 'analysis-provider.mjs', 'analysis-prompts.mjs', 'analysis-schema.mjs', 'analysis-reports.mjs', 'analysis-units.mjs', 'analysis-knowledge.mjs']) {
    const source = read(feature(file))
    assert.doesNotMatch(source, /request\.(post|put|patch|delete)\b/, file)
    assert.doesNotMatch(source, /\.(post|put|patch|delete)\(\s*['"`]\/api\//, file)
  }
  assert.equal(ANALYSIS_ENDPOINTS.orders, '/api/v1/manage/orders')
  assert.equal(ANALYSIS_ENDPOINTS.invoices, '/api/v1/manage/invoices')
  assert.equal(ANALYSIS_ENDPOINTS.stores, '/api/v1/manage/stores')
  assert.equal(ANALYSIS_ENDPOINTS.orderItems('123'), '/api/v1/manage/orders/123/items')
})

test('AI analysis provider reuses the exact admin-agent preference key and has no second key store', () => {
  const provider = read(feature('analysis-provider.mjs'))
  assert.match(provider, /apps\/admin-agent\/src\/preferences\.js/)
  assert.match(provider, /apps\/admin-agent\/src\/provider\.js/)
  assert.match(provider, /providerUsesApiKey/)
  assert.equal(AI_PREFS_KEY, PREFS_KEY)
  assert.equal(AI_PREFS_KEY, 'ns-ultimate-agent.preferences.v1')
  const reports = read(feature('analysis-reports.mjs'))
  assert.doesNotMatch(reports, /ns-ultimate-agent\.preferences/)
  assert.match(reports, /ns-ultimate-admin\.ai-analysis\.session\.v1:/)
  assert.match(reports, /ns-ultimate-admin\.ai-analysis\.reports\.v1:/)
  const config = readAiConfiguration({
    getItem: key => key === AI_PREFS_KEY ? JSON.stringify({ provider: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'llama3', apiKey: '', docsUrl: '/api/doc.json', visionEnabled: false }) : null
  })
  assert.equal(config.configured, true)
  assert.equal(config.usesApiKey, false)
})

test('all P0 and P1 analysis labels and descriptions are localized in all business locales', () => {
  for (const locale of ['en', 'zh', 'zh-Hant', 'ja']) {
    const messages = aiAnalysisMessages(locale)
    for (const module of ANALYSIS_MODULES) {
      assert.equal(typeof messages[module.label], 'string', module.label)
      assert.notEqual(messages[module.label], '', module.label)
      assert.equal(typeof messages[module.description], 'string', module.description)
      assert.notEqual(messages[module.description], '', module.description)
    }
    for (const key of [
      'AI business analysis',
      'Read-only analysis',
      'Confirm what will be sent',
      'Run AI analysis',
      'Coverage and local facts',
      'AI analysis reports',
      'Local anomaly checks',
      'Download Markdown',
      'Download JSON',
      'Download CSV',
      'Saved reports',
      'AI analysis disclaimer'
    ]) {
      assert.equal(typeof messages[key], 'string', key)
      assert.notEqual(messages[key], '', key)
    }
  }
  const overlay = read('integration/admin/i18n.js')
  assert.match(overlay, /aiAnalysisMessages/)
  assert.match(overlay, /featureMessages/)
  assert.equal(P0_MODULE_IDS.length, 14)
  assert.equal(ANALYSIS_MODULES.length, 20)
})

test('analysis modules cover all required P0 projects and P1 extras', () => {
  const ids = ANALYSIS_MODULES.map(module => module.id)
  for (const id of ['executive_brief', 'daily_brief', 'order_structure', 'product_sales', 'cost_profit_alerts', 'pricing_consistency', 'promotion_review', 'payment_health', 'refund_cancel', 'anomaly_audit', 'store_comparison', 'data_quality', 'qa', 'action_plan']) {
    assert.ok(ids.includes(id), id)
  }
  for (const id of ['period_compare', 'store_diagnosis', 'customer_repeat', 'menu_engineering', 'campaign_postmortem', 'supplier_invoice_review']) {
    assert.ok(ids.includes(id), id)
  }
})
