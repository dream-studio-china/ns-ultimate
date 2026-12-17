import { ApiError, type ApiClient, type RequestOptions } from './client'
import { uploadMediaFile } from './finance'
import { resolveAttachmentUrl, trustedOriginsFromEnv } from '../domain/files'

export function currentBaseOrigin(): string {
  return typeof window === 'undefined' ? 'http://localhost' : window.location.origin
}

export function trustedAttachmentOrigins(): string[] {
  const env = (import.meta.env.VITE_FINANCE_MEDIA_ORIGINS as string | undefined) ?? ''
  return trustedOriginsFromEnv(env, currentBaseOrigin())
}

export async function uploadShareableAttachment(client: ApiClient, file: File, options: RequestOptions = {}): Promise<string> {
  const path = await uploadMediaFile(client, file, options)
  const resolved = resolveAttachmentUrl(path, currentBaseOrigin(), trustedAttachmentOrigins(), true)
  if (!resolved) throw new ApiError('invalid')
  return resolved
}

export function safeAttachmentLink(raw: string): string | null {
  return resolveAttachmentUrl(raw, currentBaseOrigin(), trustedAttachmentOrigins())
}
