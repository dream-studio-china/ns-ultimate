import { ApiError, type ApiClient } from '../api/client'
import { loadScopedJournals, readJournal } from '../api/finance'
import { parseDeliveryMetadata, type JournalDetail } from '../domain/ledger'
import { metadataTemplate } from '../domain/reconciliation'
import type { AiHistoryEntry } from '../domain/ai'

function compactText(value: string, max: number): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

function toHistoryEntry(detail: JournalDetail): AiHistoryEntry | null {
  const lines = detail.lines.slice(0, 6).map((line) => ({
    accountCode: line.account_code,
    side: line.side,
    description: compactText(line.description ?? '', 80),
  }))
  if (lines.length === 0) return null
  const template = metadataTemplate(detail.metadata)
  let items: string[] | undefined
  if (template === 'delivery_cost') {
    const parsed = parseDeliveryMetadata(detail.metadata)
    if (parsed.ok) items = parsed.doc.data.items.slice(0, 12).map((item) => compactText(item.name, 80))
  }
  return {
    id: detail.id,
    date: detail.accounting_date,
    summary: compactText(detail.summary, 120),
    template,
    lines,
    ...(items?.length ? { items } : {}),
  }
}

/**
 * Load a small, store-scoped, read-only reference set of recent active manual
 * journals for AI account suggestions. Amounts and attachments are never included.
 * Only journals the signed-in user can already read are used.
 */
export async function loadAiHistoryContext(
  client: ApiClient,
  bookId: number,
  storeUuid: string,
  options: { templates?: string[]; limit?: number; signal?: AbortSignal; candidateLimit?: number } = {},
): Promise<AiHistoryEntry[]> {
  const { templates = [], limit = 8, candidateLimit = 18, signal } = options
  const scoped = await loadScopedJournals(client, bookId, storeUuid, {}, { signal })
  if (!scoped.complete) return []
  const rows = scoped.rows
    .filter((row) => (row.state === 'draft' || row.state === 'posted') && row.origin === 'manual' && !row.reversal_of)
    .slice(0, candidateLimit)
  const details: Array<JournalDetail | null> = new Array(rows.length).fill(null)
  let cursor = 0
  const worker = async () => {
    while (cursor < rows.length) {
      const index = cursor++
      try {
        details[index] = await readJournal(client, bookId, rows[index]!.id, { signal })
      } catch (error) {
        if (error instanceof ApiError && error.kind === 'aborted') throw error
        if (signal?.aborted) throw error
        details[index] = null
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, rows.length)) }, () => worker()))
  const entries = details.filter((detail): detail is JournalDetail => detail !== null && (detail.state === 'draft' || detail.state === 'posted'))
    .map(toHistoryEntry)
    .filter((entry): entry is AiHistoryEntry => entry !== null)
  const matching = templates.length ? entries.filter((entry) => entry.template !== null && templates.includes(entry.template)) : []
  const selected = matching.length > 0 ? matching : entries
  return selected.slice(0, limit)
}
