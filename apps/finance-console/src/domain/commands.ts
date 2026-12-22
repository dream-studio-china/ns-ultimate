import type { Result } from './money'

export interface PendingIntent<Body = unknown> {
  fingerprint: string
  action: 'create-draft' | 'void-draft'
  body: Body
}

export function newCommandId(cryptoSource: Pick<Crypto, 'randomUUID' | 'getRandomValues'> | undefined = globalThis.crypto): string {
  if (typeof cryptoSource?.randomUUID === 'function') return cryptoSource.randomUUID()
  const bytes = cryptoSource?.getRandomValues(new Uint8Array(16)) ?? new Uint8Array(16).map((_, index) => (index * 37 + 11) & 255)
  bytes[6] = (bytes[6]! & 15) | 64
  bytes[8] = (bytes[8]! & 63) | 128
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Create or reuse one frozen retry intent. Changing input must create a new key. */
export function freezeIntent<Body>(current: PendingIntent<Body> | null, action: PendingIntent<Body>['action'], body: Omit<Body, 'command_id'>): PendingIntent<Body> {
  const fingerprint = JSON.stringify([action, body])
  if (current && current.fingerprint === fingerprint) return current
  return { fingerprint, action, body: { ...body, command_id: newCommandId() } as Body }
}

export function proposalIntent<Body>(action: PendingIntent<Body>['action'], body: Omit<Body, 'command_id'>): PendingIntent<Body> {
  const fingerprint = JSON.stringify([action, body])
  return { fingerprint, action, body: { ...body, command_id: newCommandId() } as Body }
}

/** Definitive client errors release the intent; unknown outcomes (network/5xx) retain it for exact replay. */
export function shouldRetainIntent(status: number | null): boolean {
  return status === null || status === 0 || status >= 500
}

export function parseJsonObject(value: string): Result<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, reason: 'invalid' }
    return { ok: true, value: parsed as Record<string, unknown> }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
}
