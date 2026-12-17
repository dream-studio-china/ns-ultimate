import { describe, expect, it } from 'vitest'
import {
  detectFileKind, findDuplicatePageIndexes, isSafeExternalEndpoint, MAX_UPLOAD_BYTES, resolveAttachmentUrl,
  trustedOriginsFromEnv, validateFileCandidate,
} from '../../src/domain/files'

const bytes = (...values: number[]) => new Uint8Array(values)

describe('uploaded file inspection', () => {
  it('detects signatures rather than trusting file names', () => {
    expect(detectFileKind(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg')
    expect(detectFileKind(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('png')
    expect(detectFileKind(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe('gif')
    expect(detectFileKind(bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31))).toBe('pdf')
    expect(detectFileKind(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe('webp')
    expect(detectFileKind(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]))).toBe('heic')
    expect(detectFileKind(bytes(0x4d, 0x5a, 0x90))).toBe('unknown')
  })

  it('rejects empty, oversized, HEIC and unknown files', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(validateFileCandidate({ name: 'x.png', size: 8, bytes: png })).toEqual({ ok: true, kind: 'png', mime: 'image/png' })
    expect(validateFileCandidate({ name: 'x.png', size: 0, bytes: new Uint8Array() })).toEqual({ ok: false, reason: 'file_empty' })
    expect(validateFileCandidate({ name: 'x.png', size: MAX_UPLOAD_BYTES + 1, bytes: png })).toEqual({ ok: false, reason: 'file_too_large' })
    expect(validateFileCandidate({ name: 'x.heic', size: 12, bytes: new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]) })).toEqual({ ok: false, reason: 'heic_unsupported' })
    expect(validateFileCandidate({ name: 'x.txt', size: 3, bytes: bytes(97, 98, 99) })).toEqual({ ok: false, reason: 'file_type_unsupported' })
  })

  it('accepts only trusted credential-free HTTP(S) attachment URLs', () => {
    const origin = 'https://finance.example.test'
    const trusted = trustedOriginsFromEnv('https://media.example.test/', origin)
    expect(trusted).toEqual(expect.arrayContaining([origin, 'https://media.example.test']))
    expect(resolveAttachmentUrl('/uploads/a.jpg', origin, trusted)).toBe('https://finance.example.test/uploads/a.jpg')
    expect(resolveAttachmentUrl('https://media.example.test/a.jpg', origin, trusted)).toBe('https://media.example.test/a.jpg')
    expect(resolveAttachmentUrl('//evil.test/a.jpg', origin, trusted)).toBeNull()
    expect(resolveAttachmentUrl('javascript:alert(1)', origin, trusted)).toBeNull()
    expect(resolveAttachmentUrl('data:image/png;base64,abc', origin, trusted)).toBeNull()
    expect(resolveAttachmentUrl('https://evil.test/a.jpg', origin, trusted)).toBeNull()
    expect(resolveAttachmentUrl('https://user:pass@media.example.test/a.jpg', origin, trusted)).toBeNull()
    expect(resolveAttachmentUrl('http://media.example.test/a.jpg', origin, trusted)).toBeNull()
    expect(resolveAttachmentUrl('https://localhost/a.jpg', 'http://localhost:5190', ['http://localhost:5190'])).toBeNull()
    expect(resolveAttachmentUrl('http://127.0.0.1:8000/uploads/a.jpg', 'http://127.0.0.1:5190', ['http://127.0.0.1:8000'])).toBe('http://127.0.0.1:8000/uploads/a.jpg')
    expect(resolveAttachmentUrl('https://finance.example.test/' + 'a'.repeat(2050), origin, trusted)).toBeNull()
    expect(resolveAttachmentUrl('https://finance.example.test/a\u0000b', origin, trusted)).toBeNull()
  })

  it('validates custom provider endpoints and detects duplicate pages', () => {
    expect(isSafeExternalEndpoint('https://api.example.test/v1')).toEqual({ ok: true, url: 'https://api.example.test/v1' })
    expect(isSafeExternalEndpoint('http://192.168.1.9/v1')).toEqual({ ok: false, reason: 'https_required' })
    expect(isSafeExternalEndpoint('http://192.168.1.9/v1', true)).toEqual({ ok: true, url: 'http://192.168.1.9/v1' })
    expect(isSafeExternalEndpoint('http://localhost:11434/v1')).toEqual({ ok: true, url: 'http://localhost:11434/v1' })
    expect(isSafeExternalEndpoint('https://u:p@example.test/v1')).toEqual({ ok: false, reason: 'credentials' })
    expect(isSafeExternalEndpoint('javascript:alert(1)')).toEqual({ ok: false, reason: 'invalid_url' })
    expect(findDuplicatePageIndexes(['a', 'b', 'a', 'c', 'b'])).toEqual([2, 4])
    expect(findDuplicatePageIndexes([])).toEqual([])
  })
})
