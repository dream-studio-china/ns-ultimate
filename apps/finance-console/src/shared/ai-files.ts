import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { sha256Hex } from './file-utils'

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null
async function loadPdfjs() {
  pdfjsPromise ??= import('pdfjs-dist').then((library) => {
    library.GlobalWorkerOptions.workerSrc = workerUrl
    return library
  })
  return pdfjsPromise
}

export const MAX_AI_PAGES = 8
const MAX_IMAGE_EDGE = 2000
const MAX_PDF_EDGE = 1800

export interface PreparedPage {
  id: string
  pageNumber: number
  sourceName: string
  kind: 'image' | 'text'
  dataUrl?: string
  mime?: string
  text?: string
  digest: string
}

export class AiFileError extends Error {
  constructor(public readonly code: 'ai_too_many_pages' | 'ai_file_preparation_failed', public readonly maxPages?: number) {
    super(code)
    this.name = 'AiFileError'
  }
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
}

async function loadBitmap(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob, { imageOrientation: 'from-image' })
}

async function normalizeImage(file: File, sourceName: string, pageNumber: number): Promise<PreparedPage> {
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await loadBitmap(file)
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('canvas')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    context.drawImage(bitmap, 0, 0, width, height)
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
    return { id: `image-${pageNumber}`, pageNumber, sourceName, kind: 'image', dataUrl, mime: 'image/jpeg', digest: await sha256Hex(dataUrl) }
  } catch {
    throw new AiFileError('ai_file_preparation_failed')
  } finally {
    bitmap?.close()
  }
}

async function preparePdf(file: File, sourceName: string, pageOffset: number, signal?: AbortSignal): Promise<PreparedPage[]> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const pdfjs = await loadPdfjs()
  const loadingTask = pdfjs.getDocument({ data: bytes })
  let doc: Awaited<typeof loadingTask.promise> | null = null
  try {
    doc = await loadingTask.promise
    if (doc.numPages > MAX_AI_PAGES) throw new AiFileError('ai_too_many_pages', MAX_AI_PAGES)
    if (pageOffset + doc.numPages > MAX_AI_PAGES) throw new AiFileError('ai_too_many_pages', MAX_AI_PAGES)
    const texts: string[] = []
    let textChars = 0
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      checkAbort(signal)
      const page = await doc.getPage(pageNumber)
      const content = await page.getTextContent()
      const pageText = content.items.map((item) => 'str' in item ? item.str : '').join(' ').replace(/\s+/g, ' ').trim()
      texts.push(pageText)
      textChars += pageText.length
      page.cleanup()
    }
    if (textChars >= 20 && texts.some((text) => text.length > 0)) {
      return texts.map((text, index) => ({
        id: `text-${pageOffset + index + 1}`,
        pageNumber: pageOffset + index + 1,
        sourceName,
        kind: 'text' as const,
        text: texts[index] ?? '',
        digest: `text-${sha256HexSync(text)}`,
      }))
    }
    const pages: PreparedPage[] = []
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      checkAbort(signal)
      const page = await doc.getPage(pageNumber)
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(2.2, MAX_PDF_EDGE / Math.max(base.width, base.height))
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      const context = canvas.getContext('2d')
      if (!context) throw new AiFileError('ai_file_preparation_failed')
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvasContext: context, viewport, canvas }).promise
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82)
      pages.push({
        id: `pdf-${pageOffset + pageNumber}`,
        pageNumber: pageOffset + pageNumber,
        sourceName,
        kind: 'image',
        dataUrl,
        mime: 'image/jpeg',
        digest: await sha256Hex(dataUrl),
      })
      page.cleanup()
    }
    return pages
  } catch (error) {
    if (error instanceof AiFileError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new AiFileError('ai_file_preparation_failed')
  } finally {
    try { doc?.cleanup() } catch { /* ignore cleanup failure */ }
    try { await loadingTask.destroy() } catch { /* ignore destroy failure */ }
  }
}

function sha256HexSync(text: string): string {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

export async function preparePagesForAi(files: File[], signal?: AbortSignal): Promise<PreparedPage[]> {
  const pages: PreparedPage[] = []
  for (const file of files) {
    checkAbort(signal)
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
    if (isPdf) {
      const pdfPages = await preparePdf(file, file.name, pages.length, signal)
      pages.push(...pdfPages)
    } else {
      if (pages.length >= MAX_AI_PAGES) throw new AiFileError('ai_too_many_pages', MAX_AI_PAGES)
      pages.push(await normalizeImage(file, file.name, pages.length + 1))
    }
    if (pages.length > MAX_AI_PAGES) throw new AiFileError('ai_too_many_pages', MAX_AI_PAGES)
  }
  return pages
}
