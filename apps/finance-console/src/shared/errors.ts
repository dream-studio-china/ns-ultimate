import { ApiError } from '../api/client'
import { AiClientError } from '../api/ai-client'
import { LedgerDataIncompleteError } from '../api/finance'
import type { MessageKey } from '../i18n'

export interface ErrorInfo {
  key: MessageKey
  detail?: string
}

const aiCodeKeys: Record<string, MessageKey> = {
  ai_cancelled: 'aiCancelled',
  ai_timeout: 'aiTimeoutError',
  ai_empty_output: 'aiEmptyOutputError',
  ai_network_cors: 'aiNetworkCorsError',
  ai_auth: 'aiAuthError',
  ai_models_unavailable: 'aiModelsUnavailableError',
  ai_rate_limited: 'aiRateLimitedError',
  ai_provider_unavailable: 'aiProviderUnavailableError',
  ai_request_failed: 'aiRequestFailedError',
  ai_invalid_model_list: 'aiInvalidModelListError',
  ai_invalid_response: 'aiInvalidResponseError',
  ai_image_unsupported: 'aiImageNotSupported',
  ai_missing_key: 'aiTokenMissing',
  ai_missing_model: 'aiModelMissing',
}

const serverKeys: Record<string, MessageKey> = {
  finance_access_required: 'noPermission',
  stale_draft: 'conflict',
  command_key_conflict: 'conflict',
  invalid_journal_metadata: 'err_metadata_too_large',
  invalid_attachments: 'err_attachment_invalid',
  invalid_attachment: 'err_attachment_invalid',
  invalid_lines: 'invalidInput',
  invalid_amount: 'invalidInput',
  invalid_date: 'invalidInput',
  invalid_range: 'dateRangeInvalid',
  invalid_accounting_date: 'dateRangeInvalid',
  period_not_open: 'settle_payment_period_not_open',
  account_not_postable: 'mappingNotPostable',
  store_not_in_book: 'noPermission',
  journal_not_found: 'journalNotFound',
  command_not_found: 'requestFailed',
  unknown_command: 'requestFailed',
  body_too_large: 'metadataTooLarge',
  json_required: 'invalidResponse',
  invalid_body: 'invalidInput',
  invalid_option: 'invalidInput',
  invalid_text: 'invalidInput',
  invalid_currency: 'invalidInput',
  invalid_identifier: 'invalidInput',
  invalid_revision: 'conflict',
}

export function errorInfo(error: unknown, fallback: MessageKey = 'requestFailed'): ErrorInfo {
  if (error instanceof AiClientError) {
    return { key: aiCodeKeys[error.code] ?? 'aiUnknownError', detail: error.status ? `HTTP ${error.status} · ${error.code}` : error.code }
  }
  if (error instanceof LedgerDataIncompleteError) {
    if (error.reason === 'page_limit' || error.reason === 'books_pagination') return { key: 'tooManyRows', detail: error.reason }
    if (error.reason === 'too_many_rows') return { key: 'tooManyRows', detail: error.reason }
    return { key: 'ledgerIncomplete', detail: error.reason }
  }
  if (error instanceof ApiError) {
    if (error.kind === 'aborted') return { key: fallback }
    if (error.kind === 'unauthorized') return { key: 'sessionExpired' }
    if (error.kind === 'forbidden') return { key: 'noPermission' }
    if (error.kind === 'network') return { key: 'networkFailed' }
    if (error.kind === 'invalid') return { key: 'invalidResponse' }
    if (error.serverMessage && serverKeys[error.serverMessage]) {
      return { key: serverKeys[error.serverMessage]!, detail: error.serverMessage }
    }
    if (error.status === 404) return { key: 'journalNotFound', detail: error.serverMessage }
    if (error.status === 409) return { key: 'conflict', detail: error.serverMessage }
    if (error.status === 422 || error.status === 400) return { key: 'invalidInput', detail: error.serverMessage }
    if (error.status === 429) return { key: 'requestFailed', detail: error.serverMessage }
    return { key: fallback, detail: error.serverMessage ? `HTTP ${error.status} · ${error.serverMessage}` : `HTTP ${error.status}` }
  }
  return { key: fallback }
}

export function errorMessageKey(error: unknown): MessageKey {
  return errorInfo(error).key
}
