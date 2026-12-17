// Strict, dependency-free validation of model analysis responses.

export const MAX_RESPONSE_CHARS = 20000
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g
const CONFIDENCE = new Set(['low', 'medium', 'high'])
const FINDING_KINDS = new Set(['observation', 'hypothesis', 'recommendation'])
const EVIDENCE_TYPES = new Set(['metric', 'order', 'invoice'])
const LIMITS = {
  conclusion: 240,
  headline: 400,
  statement: 600,
  disclaimer: 400,
  dataGap: 300,
  findings: 8,
  risks: 6,
  hypotheses: 6,
  recommendations: 8,
  dataGaps: 8,
  evidencePerItem: 6
}

export class AnalysisSchemaError extends Error {
  constructor(code, message) {
    super(message || code)
    this.name = 'AnalysisSchemaError'
    this.code = code
  }
}

function cleanText(value, max) {
  if (typeof value !== 'string') return ''
  return value.replace(CONTROL_CHARS, ' ').trim().slice(0, max)
}

function stripCodeFences(text) {
  let value = text.trim()
  if (value.startsWith('```')) {
    value = value.replace(/^```(?:json)?\s*/i, '')
    value = value.replace(/\s*```$/, '').trim()
  }
  return value
}

export function buildAllowedEvidence(packet) {
  const metricKeys = new Set(Object.keys(packet?.metrics || {}))
  const orderIds = new Set((packet?.orders || []).map(order => String(order.id)))
  const invoiceIds = new Set((packet?.invoices || []).map(invoice => String(invoice.id)))
  return { metricKeys, orderIds, invoiceIds }
}

function validateEvidence(rawEvidence, allowed, state) {
  if (!Array.isArray(rawEvidence)) throw new AnalysisSchemaError('invalid_evidence')
  if (rawEvidence.length > LIMITS.evidencePerItem) throw new AnalysisSchemaError('too_many_evidence')
  const accepted = []
  for (const entry of rawEvidence) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new AnalysisSchemaError('invalid_evidence')
    const type = entry.type
    if (!EVIDENCE_TYPES.has(type)) throw new AnalysisSchemaError('invalid_evidence_type')
    if (type === 'metric') {
      const key = typeof entry.key === 'string' ? entry.key.slice(0, 160) : ''
      if (!key || Object.keys(entry).some(name => !['type', 'key'].includes(name))) throw new AnalysisSchemaError('invalid_evidence')
      if (!allowed.metricKeys.has(key)) {
        state.unknownEvidence += 1
        continue
      }
      accepted.push({ type: 'metric', key })
    } else {
      const idValue = entry.id
      const id = typeof idValue === 'string' || typeof idValue === 'number' ? String(idValue).slice(0, 80) : ''
      if (!id || Object.keys(entry).some(name => !['type', 'id'].includes(name))) throw new AnalysisSchemaError('invalid_evidence')
      const set = type === 'order' ? allowed.orderIds : allowed.invoiceIds
      if (!set.has(id)) {
        state.unknownEvidence += 1
        continue
      }
      accepted.push({ type, id })
    }
  }
  return accepted
}

function validateEntryList(raw, options, allowed, state, { requireEvidence = false } = {}) {
  if (raw === undefined || raw === null) {
    if (options.optional) return []
    throw new AnalysisSchemaError('missing_list')
  }
  if (!Array.isArray(raw)) throw new AnalysisSchemaError('invalid_list')
  if (raw.length > options.max) throw new AnalysisSchemaError('too_many_items')
  const entries = []
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const statement = cleanText(entry, LIMITS.statement)
      if (!statement) throw new AnalysisSchemaError('empty_statement')
      if (requireEvidence) throw new AnalysisSchemaError('missing_evidence')
      entries.push({ statement, evidence: [], confidence: 'low', ...(options.withKind ? { kind: 'observation' } : {}) })
      continue
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new AnalysisSchemaError('invalid_item')
    const statement = cleanText(entry.statement, LIMITS.statement)
    if (!statement) throw new AnalysisSchemaError('empty_statement')
    const evidence = validateEvidence(entry.evidence ?? [], allowed, state)
    if (requireEvidence && evidence.length === 0 && (entry.evidence?.length || 0) > 0) {
      // All cited evidence was invalid and removed; keep the item but surface a warning.
      state.warnings.add('unknown_evidence_removed')
    }
    const confidence = entry.confidence === undefined ? 'low' : entry.confidence
    if (!CONFIDENCE.has(confidence)) throw new AnalysisSchemaError('invalid_confidence')
    if (options.withKind) {
      const kind = entry.kind === undefined ? 'observation' : entry.kind
      if (!FINDING_KINDS.has(kind)) throw new AnalysisSchemaError('invalid_finding_kind')
      entries.push({ statement, evidence, confidence, kind })
    } else {
      entries.push({ statement, evidence, confidence })
    }
  }
  return entries
}

export function validateAnalysisReport(value, moduleId, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AnalysisSchemaError('invalid_response')
  if (value.schema_version !== 1) throw new AnalysisSchemaError('invalid_schema_version')
  if (value.analysis_id !== moduleId) throw new AnalysisSchemaError('analysis_id_mismatch')
  const conclusion = cleanText(value.conclusion, LIMITS.conclusion)
  if (!conclusion) throw new AnalysisSchemaError('missing_conclusion')
  const headline = cleanText(value.headline, LIMITS.headline)
  if (!headline) throw new AnalysisSchemaError('missing_headline')
  const disclaimer = cleanText(value.disclaimer, LIMITS.disclaimer)
  if (!disclaimer) throw new AnalysisSchemaError('missing_disclaimer')
  const state = { unknownEvidence: 0, warnings: new Set() }
  const keyFindings = validateEntryList(value.key_findings, { max: LIMITS.findings, withKind: true, optional: false }, allowed, state, { requireEvidence: false })
  const risks = validateEntryList(value.risks, { max: LIMITS.risks, optional: true }, allowed, state)
  const hypotheses = validateEntryList(value.hypotheses, { max: LIMITS.hypotheses, optional: true }, allowed, state)
  const recommendedChecks = validateEntryList(value.recommended_checks, { max: LIMITS.recommendations, optional: true }, allowed, state)
  const rawGaps = value.data_gaps ?? []
  if (!Array.isArray(rawGaps) || rawGaps.length > LIMITS.dataGaps) throw new AnalysisSchemaError('invalid_data_gaps')
  const dataGaps = rawGaps.map(entry => {
    const text = typeof entry === 'string' ? cleanText(entry, LIMITS.dataGap) : cleanText(entry?.statement, LIMITS.dataGap)
    if (!text) throw new AnalysisSchemaError('invalid_data_gap')
    return text
  })
  if (state.unknownEvidence > 0) state.warnings.add('unknown_evidence_removed')
  const citations = collectCitations(keyFindings, risks, hypotheses, recommendedChecks)
  return {
    report: {
      schema_version: 1,
      analysis_id: moduleId,
      conclusion,
      headline,
      key_findings: keyFindings,
      risks,
      hypotheses,
      recommended_checks: recommendedChecks,
      data_gaps: dataGaps,
      disclaimer,
      citations,
      validation: {
        unknown_evidence_removed: state.unknownEvidence,
        warnings: [...state.warnings]
      }
    },
    warnings: [...state.warnings],
    unknownEvidenceRemoved: state.unknownEvidence
  }
}

function collectCitations(...lists) {
  const map = new Map()
  for (const list of lists) {
    for (const item of list) {
      for (const evidence of item.evidence || []) {
        const key = evidence.type === 'metric' ? `metric:${evidence.key}` : `${evidence.type}:${evidence.id}`
        if (!map.has(key)) map.set(key, evidence)
      }
    }
  }
  return [...map.values()]
}

export function parseAnalysisResponse(rawText, moduleId, allowed, options = {}) {
  if (typeof rawText !== 'string' || !rawText.trim()) return { ok: false, code: 'empty_response' }
  const maxChars = options.maxChars || MAX_RESPONSE_CHARS
  if (rawText.length > maxChars) return { ok: false, code: 'response_too_long', raw: rawText.slice(0, maxChars) }
  let parsed
  try {
    parsed = JSON.parse(stripCodeFences(rawText))
  } catch {
    return { ok: false, code: 'invalid_json', raw: rawText.slice(0, 12000) }
  }
  try {
    const result = validateAnalysisReport(parsed, moduleId, allowed)
    return { ok: true, ...result }
  } catch (error) {
    const code = error instanceof AnalysisSchemaError ? error.code : 'invalid_schema'
    return { ok: false, code, raw: rawText.slice(0, 12000) }
  }
}
