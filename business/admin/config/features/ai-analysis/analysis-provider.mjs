// Thin adapter that reuses the existing admin assistant's saved provider settings and request implementation.
// This module never creates a second key store, never reads the admin auth token, and never adds tools.

import {
  DEFAULT_PREFS,
  PREFS_KEY,
  readPreferences
} from '../../../../../apps/admin-agent/src/preferences.js'
import { PROVIDER_PRESETS, providerUsesApiKey } from '../../../../../apps/admin-agent/src/provider-config.js'
import { askProvider, normalizeChatEndpoint } from '../../../../../apps/admin-agent/src/provider.js'
import { buildUserMessageContent, snapshotAttachmentsForSend } from '../../../../../apps/admin-agent/src/attachments.js'

export const AI_PREFS_KEY = PREFS_KEY
export const AI_PREFERENCE_DEFAULTS = DEFAULT_PREFS

export class AiAnalysisError extends Error {
  constructor(code, message) {
    super(message || code)
    this.name = 'AiAnalysisError'
    this.code = code
  }
}

export function providerLabel(provider) {
  return PROVIDER_PRESETS[provider]?.label || provider || 'Unknown provider'
}

/** Public configuration summary; never contains the API key or raw endpoint. */
export function readAiConfiguration(storage) {
  const prefs = readPreferences(storage)
  const provider = prefs.provider
  const label = providerLabel(provider)
  let endpointValid = true
  try {
    normalizeChatEndpoint(prefs.baseUrl)
  } catch {
    endpointValid = false
  }
  const usesApiKey = providerUsesApiKey(provider)
  const hasApiKey = Boolean(prefs.apiKey.trim())
  const model = typeof prefs.model === 'string' ? prefs.model.trim() : ''
  let issue = null
  if (!model) issue = 'missing_model'
  else if (!endpointValid) issue = 'invalid_endpoint'
  else if (usesApiKey && !hasApiKey) issue = 'missing_key'
  const configured = issue === null
  return {
    configured,
    issue,
    provider,
    providerLabel: label,
    model,
    usesApiKey,
    hasApiKey,
    visionEnabled: Boolean(prefs.visionEnabled),
    endpointValid
  }
}

function newSessionId(cryptoImpl = globalThis.crypto) {
  if (typeof cryptoImpl?.randomUUID === 'function') return cryptoImpl.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
    const random = Math.floor(Math.random() * 16)
    const value = character === 'x' ? random : (random & 0x3) | 0x8
    return value.toString(16)
  })
}

function classifyProviderError(error, signal) {
  if (signal?.aborted || error?.name === 'AbortError' || error?.code === 'ABORT_ERR') return 'ai_cancelled'
  if (error instanceof AiAnalysisError) return error.code
  const message = typeof error?.message === 'string' ? error.message : ''
  const statusMatch = /Provider request failed \((\d{3})\)/i.exec(message)
  if (statusMatch) {
    const status = Number(statusMatch[1])
    if (status === 401 || status === 403) return 'ai_auth_failed'
    if (status === 429) return 'ai_rate_limited'
    if (status >= 500) return 'ai_provider_unavailable'
    return 'ai_request_rejected'
  }
  if (/no text response/i.test(message)) return 'ai_empty_output'
  if (/size limit/i.test(message)) return 'ai_response_too_long'
  if (/Provider endpoints|chat endpoint|HTTPS|private LAN|invalid/i.test(message)) return 'ai_invalid_endpoint'
  if (error instanceof TypeError) return 'ai_network_failed'
  return 'ai_request_failed'
}

export async function runAnalysisRequest({
  prompt,
  storage,
  signal,
  onToken,
  fetchImpl = fetch,
  attachments = [],
  sessionId
} = {}) {
  if (!prompt || typeof prompt.system !== 'string' || typeof prompt.user !== 'string') {
    throw new AiAnalysisError('ai_invalid_prompt')
  }
  const prefs = readPreferences(storage)
  const config = readAiConfiguration(storage)
  if (!config.configured) throw new AiAnalysisError(`ai_${config.issue || 'not_configured'}`)
  const provider = prefs.provider
  let userContent = prompt.user
  if (Array.isArray(attachments) && attachments.length > 0) {
    try {
      userContent = buildUserMessageContent(prompt.user, snapshotAttachmentsForSend(attachments), { visionEnabled: Boolean(prefs.visionEnabled) })
    } catch {
      throw new AiAnalysisError('ai_attachment_not_sendable')
    }
  }
  const messages = [
    { role: 'system', content: prompt.system },
    { role: 'user', content: userContent }
  ]
  try {
    const response = await askProvider({
      baseUrl: prefs.baseUrl,
      model: prefs.model.trim(),
      apiKey: providerUsesApiKey(provider) ? prefs.apiKey : '',
      provider,
      sessionId: sessionId || newSessionId(),
      messages,
      signal,
      onToken,
      fetchImpl
    })
    if (!response?.content || !response.content.trim()) throw new AiAnalysisError('ai_empty_output')
    return {
      content: response.content,
      provider: {
        provider,
        label: config.providerLabel,
        model: config.model
      }
    }
  } catch (error) {
    if (error instanceof AiAnalysisError) throw error
    throw new AiAnalysisError(classifyProviderError(error, signal), typeof error?.message === 'string' ? error.message.slice(0, 300) : '')
  }
}
