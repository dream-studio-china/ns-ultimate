// Browser-local report storage and local Markdown/JSON/CSV export helpers.
// Reports never contain API keys, raw auth tokens, raw API payloads or attachments.

import { getAnalysisModule } from './analysis-prompts.mjs'

export const SESSION_KEY_PREFIX = 'ns-ultimate-admin.ai-analysis.session.v1:'
export const REPORTS_KEY_PREFIX = 'ns-ultimate-admin.ai-analysis.reports.v1:'
export const MAX_SAVED_REPORTS = 20
export const MAX_REPORT_BYTES = 256 * 1024
export const MAX_TOTAL_REPORT_BYTES = 1536 * 1024
export const MAX_SESSION_BYTES = 512 * 1024

export const AI_ANALYSIS_DISCLAIMER = 'Based on a bounded read-only sample. Local metrics come from program calculations; AI output is advisory interpretation and is not an accounting, tax, audit, fraud or legal conclusion.'

const SENSITIVE_KEYS = new Set([
  'apikey', 'api_key', 'accesstoken', 'access_token', 'refreshtoken', 'refresh_token', 'token',
  'password', 'authorization', 'cookie', 'rawresponse', 'raw_response', 'rawpacket', 'raw_packet',
  '_userid', 'userid', 'customerref', 'outtradeno', 'transactionid'
])

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g

export function analysisAccountScope(token) {
  try {
    if (typeof token !== 'string' || token.length > 20000) return 'account:unavailable'
    const payloadPart = token.split('.')[1]
    if (!payloadPart || !/^[A-Za-z0-9_-]+$/.test(payloadPart)) return 'account:unavailable'
    const normalized = payloadPart.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const payload = JSON.parse(atob(padded))
    return typeof payload?.sub === 'string' && /^[1-9]\d{0,19}$/.test(payload.sub)
      ? `account:${payload.sub}`
      : 'account:unavailable'
  } catch {
    return 'account:unavailable'
  }
}

export function storageKeyFor(prefix, scope) {
  const safeScope = String(scope || 'account:unavailable').replace(/[^A-Za-z0-9:_-]/g, '_').slice(0, 80)
  return `${prefix}${safeScope}`
}

export function createSavedReportId(cryptoImpl = globalThis.crypto) {
  if (typeof cryptoImpl?.randomUUID === 'function') return cryptoImpl.randomUUID()
  return `report-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function byteLength(value) {
  return new TextEncoder().encode(value).byteLength
}

function findSensitiveKeys(value, path = '', found = []) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => findSensitiveKeys(entry, `${path}[${index}]`, found))
    return found
  }
  if (!value || typeof value !== 'object') return found
  for (const [key, entry] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) found.push(path ? `${path}.${key}` : key)
    findSensitiveKeys(entry, path ? `${path}.${key}` : key, found)
  }
  return found
}

export function assertNoSensitiveReportFields(value) {
  const found = findSensitiveKeys(value)
  if (found.length) throw new Error(`Sensitive report fields are not allowed: ${found.slice(0, 5).join(', ')}`)
  return true
}

export function createSavedReport({
  analysis,
  moduleIds = [],
  aiReports = {},
  provider = null,
  title,
  datasetMeta = null
} = {}) {
  if (!analysis) throw new Error('Analysis summary is required')
  const report = {
    version: 1,
    id: createSavedReportId(),
    createdAt: new Date().toISOString(),
    title: title || buildDefaultTitle(analysis.range),
    disclaimer: AI_ANALYSIS_DISCLAIMER,
    scope: {
      rangeStart: analysis.range?.start || null,
      rangeEnd: analysis.range?.end || null,
      timezone: analysis.range?.timezone || null,
      storeRef: datasetMeta?.storeRef || null,
      storeName: datasetMeta?.storeName || null
    },
    provider: provider ? { provider: provider.provider || null, label: provider.label || null, model: provider.model || null } : null,
    moduleIds: [...moduleIds],
    aiReports: sanitizeAiReports(aiReports),
    localSummary: boundedLocalSummary(analysis)
  }
  assertNoSensitiveReportFields(report)
  return report
}

function buildDefaultTitle(range) {
  return range?.start && range?.end ? `AI analysis ${range.start} – ${range.end}` : 'AI analysis'
}

function sanitizeAiReports(aiReports) {
  const result = {}
  if (!aiReports || typeof aiReports !== 'object') return result
  for (const [moduleId, report] of Object.entries(aiReports)) {
    if (!moduleId || moduleId.length > 64 || !report || typeof report !== 'object') continue
    result[moduleId] = {
      schema_version: 1,
      analysis_id: report.analysis_id || moduleId,
      conclusion: String(report.conclusion || report.headline || '').slice(0, 240),
      headline: String(report.headline || '').slice(0, 400),
      key_findings: (Array.isArray(report.key_findings) ? report.key_findings : []).slice(0, 8),
      risks: (Array.isArray(report.risks) ? report.risks : []).slice(0, 6),
      hypotheses: (Array.isArray(report.hypotheses) ? report.hypotheses : []).slice(0, 6),
      recommended_checks: (Array.isArray(report.recommended_checks) ? report.recommended_checks : []).slice(0, 8),
      data_gaps: (Array.isArray(report.data_gaps) ? report.data_gaps : []).slice(0, 8),
      disclaimer: String(report.disclaimer || '').slice(0, 400),
      citations: (Array.isArray(report.citations) ? report.citations : []).slice(0, 80),
      validation: report.validation || { unknown_evidence_removed: 0, warnings: [] }
    }
  }
  return result
}

function boundedLocalSummary(analysis) {
  return {
    generatedAt: analysis.generatedAt || null,
    loadedAt: analysis.loadedAt || null,
    timezone: analysis.timezone || null,
    range: analysis.range || null,
    coverage: analysis.coverage || null,
    metrics: analysis.meta?.metricsBounded ? analysis.metrics : compactMetrics(analysis.metrics),
    metricList: (analysis.metricList || []).slice(0, 240),
    metricDisplay: analysis.metricDisplay || {},
    moneyUnitNote: analysis.moneyUnitNote || null,
    currencies: (analysis.currencies || []).slice(0, 20),
    orderStatusCounts: analysis.orderStatusCounts || {},
    invoiceStatusCounts: analysis.invoiceStatusCounts || {},
    paymentMethodCounts: analysis.paymentMethodCounts || {},
    promotion: analysis.promotion || null,
    customerRepeat: analysis.customerRepeat || null,
    topItems: (analysis.topItems || []).slice(0, 12),
    pricingGroups: (analysis.pricingGroups || []).slice(0, 12),
    storeSummaries: (analysis.storeSummaries || []).slice(0, 30),
    daily: (analysis.daily || []).slice(-92),
    anomalies: (analysis.anomalies || []).slice(0, 80),
    anomalyCounts: analysis.anomalyCounts || {},
    severityCounts: analysis.severityCounts || {},
    anomaliesTruncated: analysis.anomaliesTruncated || 0,
    dataQuality: (analysis.dataQuality || []).slice(0, 40)
  }
}

function compactMetrics(metrics) {
  const result = {}
  for (const [key, value] of Object.entries(metrics || {}).slice(0, 240)) result[key] = value
  return result
}

export function serializeSavedReport(report) {
  assertNoSensitiveReportFields(report)
  return JSON.stringify(report)
}

export function validateSavedReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) return false
  if (report.version !== 1) return false
  if (typeof report.id !== 'string' || !report.id || report.id.length > 100) return false
  if (typeof report.createdAt !== 'string') return false
  if (!report.localSummary || typeof report.localSummary !== 'object') return false
  if (!report.scope || typeof report.scope !== 'object') return false
  if (!report.aiReports || typeof report.aiReports !== 'object' || Array.isArray(report.aiReports)) return false
  try {
    assertNoSensitiveReportFields(report)
  } catch {
    return false
  }
  return true
}

function readJson(storage, key) {
  try {
    const raw = storage?.getItem?.(key)
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function writeJson(storage, key, value) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false
    storage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function saveSessionState(storage, scope, state) {
  if (!state || typeof state !== 'object') return { ok: false, error: 'invalid_state' }
  try {
    assertNoSensitiveReportFields(state)
  } catch {
    return { ok: false, error: 'sensitive_fields' }
  }
  const serialized = JSON.stringify(state)
  if (byteLength(serialized) > MAX_SESSION_BYTES) return { ok: false, error: 'session_limit' }
  const ok = writeJson(storage, storageKeyFor(SESSION_KEY_PREFIX, scope), state)
  return ok ? { ok: true } : { ok: false, error: 'storage_unavailable' }
}

export function readSessionState(storage, scope) {
  const value = readJson(storage, storageKeyFor(SESSION_KEY_PREFIX, scope))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  try {
    assertNoSensitiveReportFields(value)
  } catch {
    return null
  }
  return value
}

export function clearSessionState(storage, scope) {
  try {
    storage?.removeItem?.(storageKeyFor(SESSION_KEY_PREFIX, scope))
    return true
  } catch {
    return false
  }
}

export function listSavedReports(storage, scope) {
  const value = readJson(storage, storageKeyFor(REPORTS_KEY_PREFIX, scope))
  if (!Array.isArray(value)) return []
  return value.filter(validateSavedReport).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

export function saveSavedReport(storage, scope, report) {
  if (!validateSavedReport(report)) return { ok: false, error: 'invalid_report' }
  const serialized = serializeSavedReport(report)
  if (byteLength(serialized) > MAX_REPORT_BYTES) return { ok: false, error: 'report_limit' }
  const current = listSavedReports(storage, scope)
  if (current.some(entry => entry.id === report.id)) return { ok: false, error: 'duplicate_report' }
  if (current.length >= MAX_SAVED_REPORTS) return { ok: false, error: 'storage_limit' }
  const next = [report, ...current]
  const totalBytes = next.reduce((sum, entry) => sum + byteLength(JSON.stringify(entry)), 0)
  if (totalBytes > MAX_TOTAL_REPORT_BYTES) return { ok: false, error: 'storage_limit' }
  const ok = writeJson(storage, storageKeyFor(REPORTS_KEY_PREFIX, scope), next)
  return ok ? { ok: true, report } : { ok: false, error: 'storage_unavailable' }
}

export function deleteSavedReport(storage, scope, id) {
  const current = listSavedReports(storage, scope)
  const next = current.filter(entry => entry.id !== id)
  if (next.length === current.length) return { ok: false, error: 'not_found' }
  const ok = writeJson(storage, storageKeyFor(REPORTS_KEY_PREFIX, scope), next)
  return ok ? { ok: true } : { ok: false, error: 'storage_unavailable' }
}

export function clearSavedReports(storage, scope) {
  try {
    storage?.removeItem?.(storageKeyFor(REPORTS_KEY_PREFIX, scope))
    return { ok: true }
  } catch {
    return { ok: false, error: 'storage_unavailable' }
  }
}

export function formatMinorAmount(minor, currency = 'CNY', locale = 'en') {
  if (!Number.isSafeInteger(minor)) return '—'
  const amount = minor / 100
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount)
  } catch {
    return `${currency} ${amount.toFixed(2)}`
  }
}

export function formatAnalysisTime(value, locale = 'en') {
  if (!value) return '—'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return String(value).slice(0, 40)
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
  } catch {
    return date.toISOString()
  }
}

function escapeMarkdown(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/[<>]/g, character => character === '<' ? '&lt;' : '&gt;').trim()
}

function markdownList(items, formatter) {
  if (!items?.length) return []
  return items.map(item => `- ${formatter(item)}`)
}

function evidenceText(evidence) {
  if (!Array.isArray(evidence) || evidence.length === 0) return ''
  return evidence.map(entry => entry.type === 'metric' ? `metric:${entry.key}` : `${entry.type}:${entry.id}`).join(', ')
}

function localizedCode(t, prefix, code) {
  const key = `${prefix}.${code}`
  const value = t(key)
  return value && value !== key ? value : code
}

export function buildMarkdownReport(report, options = {}) {
  const t = options.t || (key => key)
  const locale = options.locale || 'en'
  const lines = []
  lines.push(`# ${escapeMarkdown(report.title || buildDefaultTitle(report.scope))}`)
  lines.push('')
  lines.push(`- ${t('AI analysis generated at')}: ${formatAnalysisTime(report.createdAt, locale)}`)
  if (report.provider) lines.push(`- ${t('AI provider')}: ${escapeMarkdown(report.provider.label || report.provider.provider)} · ${escapeMarkdown(report.provider.model)}`)
  lines.push(`- ${t('Analysis range')}: ${escapeMarkdown(report.scope?.rangeStart)} – ${escapeMarkdown(report.scope?.rangeEnd)} (${escapeMarkdown(report.scope?.timezone || '—')})`)
  lines.push(`- ${t('Store scope')}: ${escapeMarkdown(report.scope?.storeName || t('All stores'))}`)
  lines.push('')
  lines.push(`> ${t('AI analysis disclaimer') || AI_ANALYSIS_DISCLAIMER}`)
  lines.push('')
  const summary = report.localSummary || {}
  const coverage = summary.coverage || {}
  const aiReports = Object.values(report.aiReports || {})
  const moduleLabel = ai => {
    const module = getAnalysisModule(ai.analysis_id)
    return module ? t(module.label) : ai.analysis_id
  }
  const conclusionOf = ai => ai.conclusion || ai.headline || ''

  if (aiReports.length) {
    lines.push(`## ${t('Analysis conclusions')}`)
    lines.push('')
    for (const ai of aiReports) {
      lines.push(`- **${escapeMarkdown(moduleLabel(ai))}**: ${escapeMarkdown(conclusionOf(ai))}`)
    }
    lines.push('')
    lines.push(`## ${t('Detailed analysis')}`)
    lines.push('')
    for (const ai of aiReports) {
      lines.push(`### ${escapeMarkdown(moduleLabel(ai))} (${escapeMarkdown(ai.analysis_id)})`)
      lines.push('')
      lines.push(`**${t('Conclusion')}:** ${escapeMarkdown(conclusionOf(ai))}`)
      lines.push('')
      if (ai.headline && ai.headline !== conclusionOf(ai)) {
        lines.push(`**${t('Summary')}:** ${escapeMarkdown(ai.headline)}`)
        lines.push('')
      }
      for (const finding of ai.key_findings || []) {
        const ev = evidenceText(finding.evidence)
        lines.push(`- [${kindLabelForReport(t, finding.kind)} · ${confidenceLabelForReport(t, finding.confidence)}] ${escapeMarkdown(finding.statement)}${ev ? ` — ${ev}` : ''}`)
      }
      for (const section of [['risks', 'Risks'], ['hypotheses', 'Hypotheses'], ['recommended_checks', 'Recommended checks']]) {
        const items = ai[section[0]] || []
        if (!items.length) continue
        lines.push('')
        lines.push(`**${t(section[1])}**`)
        lines.push('')
        lines.push(...markdownList(items, item => `${escapeMarkdown(item.statement)}${evidenceText(item.evidence) ? ` — ${evidenceText(item.evidence)}` : ''}`))
      }
      if (ai.data_gaps?.length) {
        lines.push('')
        lines.push(`**${t('Data gaps')}**`)
        lines.push('')
        lines.push(...markdownList(ai.data_gaps, item => escapeMarkdown(item)))
      }
      lines.push('')
      lines.push(`> ${escapeMarkdown(ai.disclaimer)}`)
      lines.push('')
    }
  }

  lines.push(`## ${t('Coverage and data quality')}`)
  lines.push('')
  lines.push(`- ${t('Orders in sample')}: ${coverage.orders?.loaded ?? 0}${coverage.orders?.truncated ? ` (${t('truncated')})` : ''}`)
  lines.push(`- ${t('Invoices in sample')}: ${coverage.invoices?.loaded ?? 0}${coverage.invoices?.truncated ? ` (${t('truncated')})` : ''}`)
  lines.push(`- ${t('Item detail orders loaded')}: ${coverage.items?.loadedOrders ?? 0} / ${coverage.items?.requestedOrders ?? 0}`)
  if (summary.dataQuality?.length) {
    for (const entry of summary.dataQuality) {
      lines.push(`- [${entry.severity}] ${localizedCode(t, 'aiQuality', entry.code)}: ${entry.count}`)
    }
  }
  lines.push('')
  lines.push(`## ${t('Local deterministic metrics')}`)
  lines.push('')
  for (const row of summary.metricList || []) {
    lines.push(`- \`${escapeMarkdown(row.key)}\`: ${row.display ? escapeMarkdown(row.display) : typeof row.value === 'number' ? row.value : escapeMarkdown(row.value)}`)
  }
  lines.push('')
  const anomalyList = summary.anomalies || []
  const severityCounts = summary.severityCounts || {}
  const highMedium = anomalyList.filter(anomaly => anomaly.severity === 'high' || anomaly.severity === 'medium')
  const lowTotal = Number(severityCounts.low) || anomalyList.filter(anomaly => anomaly.severity === 'low').length
  lines.push(`## ${t('Local anomaly checks')}`)
  lines.push('')
  if (!anomalyList.length && !lowTotal) {
    lines.push(`- ${t('No local anomalies in the sample.')}`)
  } else {
    for (const anomaly of highMedium) {
      const refs = [anomaly.orderId ? `order:${anomaly.orderId}` : '', anomaly.invoiceId ? `invoice:${anomaly.invoiceId}` : '', anomaly.label ? escapeMarkdown(anomaly.label) : ''].filter(Boolean).join(' · ')
      lines.push(`- [${t(`aiSeverity.${anomaly.severity}`) || anomaly.severity}] ${localizedCode(t, 'aiAnomaly', anomaly.code)}${refs ? ` (${refs})` : ''}`)
    }
    if (lowTotal > 0) {
      const highMediumCodes = new Set(highMedium.map(anomaly => anomaly.code))
      const grouped = Object.entries(summary.anomalyCounts || {})
        .filter(([code]) => !highMediumCodes.has(code))
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .slice(0, 12)
      lines.push(`- [${t('aiSeverity.low') || 'low'}] ${t('Local anomaly checks')}: ${lowTotal}${grouped.length ? ` — ${grouped.map(([code, count]) => `${localizedCode(t, 'aiAnomaly', code)} (${count})`).join('; ')}` : ''}`)
    }
  }
  lines.push('')
  return lines.join('\n')
}

function kindLabelForReport(t, kind) {
  const key = `aiKind.${kind || 'observation'}`
  const label = t(key)
  return label && label !== key ? label : (kind || 'observation')
}

function confidenceLabelForReport(t, confidence) {
  const key = `aiConfidence.${confidence || 'low'}`
  const label = t(key)
  return label && label !== key ? label : (confidence || 'low')
}

export function buildJsonReport(report, options = {}) {
  const output = {
    schema_version: 1,
    generated_at: report.createdAt,
    title: report.title,
    scope: report.scope,
    provider: report.provider,
    disclaimer: options.disclaimer || AI_ANALYSIS_DISCLAIMER,
    money_unit_note: report.localSummary?.moneyUnitNote || null,
    local_summary: report.localSummary,
    ai_reports: Object.values(report.aiReports || {})
  }
  return JSON.stringify(output, null, 2)
}

export function csvCell(value) {
  if (value === null || value === undefined) return ''
  let text = typeof value === 'number' || typeof value === 'boolean' ? String(value) : String(value)
  text = text.replace(/\u0000/g, '').replace(CONTROL_CHARS, ' ')
  if (typeof value !== 'number' && typeof value !== 'boolean' && /^\s*[=+\-@\t\r]/.test(text)) text = `'${text}`
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`
  return text
}

export function buildCsvReport(report, options = {}) {
  const t = options.t || (key => key)
  const rows = [['section', 'analysis_id', 'code_or_key', 'value_or_statement', 'severity_or_confidence', 'evidence_or_refs']]
  const summary = report.localSummary || {}
  for (const row of summary.metricList || []) {
    rows.push(['local_metric', '', row.key, row.display ?? row.value, '', ''])
  }
  for (const anomaly of summary.anomalies || []) {
    const refs = [anomaly.orderId ? `order:${anomaly.orderId}` : '', anomaly.invoiceId ? `invoice:${anomaly.invoiceId}` : '', anomaly.itemRef || ''].filter(Boolean).join(' ')
    rows.push(['anomaly', '', anomaly.code, `${localizedCode(t, 'aiAnomaly', anomaly.code)}${anomaly.label ? ` · ${anomaly.label}` : ''}`, anomaly.severity, refs])
  }
  for (const quality of summary.dataQuality || []) {
    rows.push(['data_quality', '', quality.code, localizedCode(t, 'aiQuality', quality.code), quality.severity, String(quality.count)])
  }
  for (const ai of Object.values(report.aiReports || {})) {
    rows.push(['ai_conclusion', ai.analysis_id, '', ai.conclusion || ai.headline || '', '', ''])
    for (const finding of ai.key_findings || []) {
      rows.push(['ai_finding', ai.analysis_id, finding.kind || 'observation', finding.statement, finding.confidence || 'low', evidenceText(finding.evidence)])
    }
    for (const item of ai.risks || []) rows.push(['ai_risk', ai.analysis_id, '', item.statement, item.confidence || 'low', evidenceText(item.evidence)])
    for (const item of ai.hypotheses || []) rows.push(['ai_hypothesis', ai.analysis_id, '', item.statement, item.confidence || 'low', evidenceText(item.evidence)])
    for (const item of ai.recommended_checks || []) rows.push(['ai_recommended_check', ai.analysis_id, '', item.statement, '', evidenceText(item.evidence)])
    for (const item of ai.data_gaps || []) rows.push(['ai_data_gap', ai.analysis_id, '', item, '', ''])
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n')
}

export function safeReportFilename(prefix, scope, extension) {
  const start = String(scope?.rangeStart || 'range').replace(/[^0-9A-Za-z_-]/g, '')
  const end = String(scope?.rangeEnd || '').replace(/[^0-9A-Za-z_-]/g, '')
  const safePrefix = String(prefix || 'ai-analysis').replace(/[^0-9A-Za-z_-]/g, '-').slice(0, 60)
  return `${safePrefix}-${start}${end ? `_${end}` : ''}.${extension}`
}
