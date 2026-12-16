export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
export const MAX_ATTACHMENTS = 20
export const MAX_ATTACHMENT_URL_BYTES = 2048
export const ACCEPTED_MIME = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'] as const
export const ACCEPT_ATTRIBUTE = ACCEPTED_MIME.join(',')

export type SupportedFileKind = 'jpeg' | 'png' | 'gif' | 'webp' | 'pdf'
export type DetectedFileKind = SupportedFileKind | 'heic' | 'unknown'

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((value, index) => bytes[index] === value)
}

export function detectFileKind(bytes: Uint8Array): DetectedFileKind {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf'
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return 'gif'
  if (bytes.length >= 12 && startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes.slice(8), [0x57, 0x45, 0x42, 0x50])) return 'webp'
  if (bytes.length >= 12 && startsWith(bytes.slice(4), [0x66, 0x74, 0x79, 0x70])) {
    const brand = String.fromCharCode(...bytes.slice(8, 12))
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/i.test(brand)) return 'heic'
  }
  return 'unknown'
}

export type FileRejection = 'file_empty' | 'file_too_large' | 'file_type_unsupported' | 'heic_unsupported' | 'file_decode_failed'

export function validateFileCandidate(file: { name: string; size: number; bytes: Uint8Array }): { ok: true; kind: SupportedFileKind; mime: string } | { ok: false; reason: FileRejection } {
  if (file.size <= 0 || file.bytes.length === 0) return { ok: false, reason: 'file_empty' }
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, reason: 'file_too_large' }
  const detected = detectFileKind(file.bytes)
  if (detected === 'heic') return { ok: false, reason: 'heic_unsupported' }
  if (detected === 'unknown') return { ok: false, reason: 'file_type_unsupported' }
  const mime = detected === 'pdf' ? 'application/pdf' : `image/${detected}`
  return { ok: true, kind: detected, mime }
}

export function trustedOriginsFromEnv(value: string | undefined, origin: string): string[] {
  const trusted = new Set<string>()
  try {
    const parsed = new URL(origin)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') trusted.add(parsed.origin)
  } catch { /* An invalid page origin leaves the allowlist empty. */ }
  for (const entry of (value ?? '').split(',')) {
    const text = entry.trim()
    if (!text) continue
    try {
      const url = new URL(text)
      if (url.protocol === 'https:' || url.protocol === 'http:') trusted.add(url.origin)
    } catch { /* Ignore malformed configuration entries. */ }
  }
  return [...trusted]
}

/**
 * Accept only credential-free HTTP(S) attachment URLs from the page origin or an
 * explicitly configured media origin. Relative upload paths resolve to the origin.
 */
export function resolveAttachmentUrl(raw: string, baseOrigin: string, trustedOrigins: string[], allowRelative = true): string | null {
  const text = raw.trim()
  if (!text || text.length > 2048 || /[\u0000-\u001f\u007f]/.test(text)) return null
  let candidate: URL
  try {
    if (text.startsWith('//')) return null
    if (text.startsWith('/')) {
      if (!allowRelative) return null
      candidate = new URL(text, baseOrigin)
    } else {
      if (!/^https?:\/\//i.test(text)) return null
      candidate = new URL(text)
    }
  } catch {
    return null
  }
  if (!['http:', 'https:'].includes(candidate.protocol)) return null
  if (candidate.username || candidate.password) return null
  if (!trustedOrigins.includes(candidate.origin)) return null
  if (candidate.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(candidate.hostname) && candidate.origin !== baseOrigin) return null
  return candidate.href
}

export function findDuplicatePageIndexes(digests: string[]): number[] {
  const seen = new Set<string>()
  const duplicates: number[] = []
  digests.forEach((digest, index) => {
    if (seen.has(digest)) duplicates.push(index)
    else seen.add(digest)
  })
  return duplicates
}

export function isSafeExternalEndpoint(value: string, allowInsecureLocalNetwork = false): { ok: true; url: string } | { ok: false; reason: 'invalid_url' | 'https_required' | 'credentials' } {
  const text = value.trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { ok: false, reason: 'invalid_url' }
  }
  if (url.username || url.password) return { ok: false, reason: 'credentials' }
  if (url.protocol === 'https:') return { ok: true, url: url.href }
  if (url.protocol === 'http:') {
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (local || allowInsecureLocalNetwork) return { ok: true, url: url.href }
    return { ok: false, reason: 'https_required' }
  }
  return { ok: false, reason: 'invalid_url' }
}
