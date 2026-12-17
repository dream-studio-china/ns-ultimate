import { validateFileCandidate, type FileRejection, type SupportedFileKind } from '../domain/files'

export interface InspectedFile {
  id: string
  file: File
  name: string
  size: number
  mime: string
  kind: SupportedFileKind
  digest: string
  objectUrl: string | null
}

export type InspectResult = { ok: true; value: InspectedFile } | { ok: false; reason: FileRejection }

export function newLocalFileId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `file-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export async function sha256Hex(data: ArrayBuffer | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
  }
  let hash = 2166136261
  for (const byte of bytes) {
    hash ^= byte
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export async function inspectLocalFile(file: File): Promise<InspectResult> {
  let buffer: ArrayBuffer
  try {
    buffer = await file.arrayBuffer()
  } catch {
    return { ok: false, reason: 'file_empty' }
  }
  const bytes = new Uint8Array(buffer)
  const validation = validateFileCandidate({ name: file.name, size: file.size, bytes })
  if (!validation.ok) return validation
  if (validation.kind !== 'pdf' && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      const valid = bitmap.width > 0 && bitmap.height > 0
      bitmap.close()
      if (!valid) return { ok: false, reason: 'file_decode_failed' }
    } catch {
      return { ok: false, reason: 'file_decode_failed' }
    }
  }
  const digest = await sha256Hex(buffer)
  const objectUrl = typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function'
    ? null
    : URL.createObjectURL(file)
  return {
    ok: true,
    value: { id: newLocalFileId(), file, name: file.name || `file-${validation.kind}`, size: file.size, mime: validation.mime, kind: validation.kind, digest, objectUrl },
  }
}

export function releaseInspectedFile(file: Pick<InspectedFile, 'objectUrl'> | null | undefined): void {
  if (file?.objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(file.objectUrl)
  }
}

export function formatFileSize(bytes: number, locale: string): string {
  if (bytes < 1024) return `${bytes} B`
  const formatter = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  if (bytes < 1024 * 1024) return `${formatter.format(bytes / 1024)} KB`
  return `${formatter.format(bytes / (1024 * 1024))} MB`
}
