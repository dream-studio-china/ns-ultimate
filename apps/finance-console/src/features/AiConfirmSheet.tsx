import { useEffect, useRef, useState } from 'react'
import { Brush, LoaderCircle, Send, X } from 'lucide-react'
import { Button, Notice, Sheet } from '../ui'
import { useI18n, type MessageKey } from '../i18n'
import { useAi } from './AiContext'
import { AiClientError, callAiJson } from '../api/ai-client'
import { findDuplicatePageIndexes } from '../domain/files'
import { newCommandId } from '../domain/commands'
import { MAX_AI_PAGES, preparePagesForAi, AiFileError, type PreparedPage } from '../shared/ai-files'
import { errorInfo } from '../shared/errors'
import { MaskSheet } from './MaskSheet'
import { useWriteLock } from './WriteLock'
import { useBeforeUnload } from '../shared/use-before-unload'
import type { AiDocumentType, AiHistoryEntry } from '../domain/ai'
import type { LedgerAccount } from '../domain/ledger'

function purposeKey(type: AiDocumentType): MessageKey {
  if (type === 'purchase') return 'aiPurposePurchase'
  if (type === 'statement') return 'aiPurposeStatement'
  return 'aiPurposeReceipt'
}

export interface AiRecognitionResult {
  raw: Record<string, unknown>
  pages: PreparedPage[]
  providerName: string
  model: string
  history: AiHistoryEntry[]
  financial: false
}

export function AiConfirmSheet({ open, onClose, sourceFiles, type, accounts, loadHistory, onResult }: {
  open: boolean
  onClose: () => void
  sourceFiles: File[]
  type: AiDocumentType
  accounts?: LedgerAccount[]
  loadHistory?: (signal: AbortSignal) => Promise<AiHistoryEntry[]>
  onResult: (result: AiRecognitionResult) => void
}) {
  const { t } = useI18n()
  const { provider, apiKey, model, openSettings } = useAi()
  const [pages, setPages] = useState<PreparedPage[]>([])
  const [preparing, setPreparing] = useState(false)
  const [prepareError, setPrepareError] = useState('')
  const [sendError, setSendError] = useState<unknown>(null)
  const [sending, setSending] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [maskPageId, setMaskPageId] = useState<string | null>(null)
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const [history, setHistory] = useState<AiHistoryEntry[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const historyAbortRef = useRef<AbortController | null>(null)
  const historySeq = useRef(0)
  const loadHistoryRef = useRef(loadHistory)
  loadHistoryRef.current = loadHistory
  const prepareSeq = useRef(0)
  const inFlight = open && (preparing || sending)
  useWriteLock(inFlight)
  useBeforeUnload(inFlight)
  const sourceSignature = sourceFiles.map((file) => `${file.name}:${file.size}:${file.lastModified}`).join('|')
  const sourceFilesRef = useRef(sourceFiles)
  sourceFilesRef.current = sourceFiles
  const accountContextEnabled = type === 'receipt'

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
      historyAbortRef.current?.abort()
      prepareSeq.current += 1
      historySeq.current += 1
      setHistory([])
      setHistoryLoading(false)
      setHistoryError(false)
      return
    }
    setHistory([])
    setHistoryError(false)
    const loader = loadHistoryRef.current
    if (!accountContextEnabled || !loader) { setHistoryLoading(false); return }
    const controller = new AbortController()
    historyAbortRef.current = controller
    const sequence = ++historySeq.current
    setHistoryLoading(true)
    void loader(controller.signal).then((entries) => {
      if (sequence !== historySeq.current) return
      setHistory(entries)
    }).catch((error: unknown) => {
      if (sequence !== historySeq.current) return
      if (error instanceof DOMException && error.name === 'AbortError') return
      setHistoryError(true)
    }).finally(() => {
      if (sequence === historySeq.current) setHistoryLoading(false)
    })
    return () => { controller.abort() }
    // History loading is scoped to one opened recognition sheet; parent remounts on store change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, type, accountContextEnabled])

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
      prepareSeq.current += 1
      return
    }
    setConfirmed(false)
    setSendError(null)
    setRemoved(new Set())
    setMaskPageId(null)
    setPages([])
    setPrepareError('')
    if (sourceFilesRef.current.length === 0) {
      setPrepareError('ai_input_required')
      setPreparing(false)
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    const sequence = ++prepareSeq.current
    setPreparing(true)
    void preparePagesForAi(sourceFilesRef.current, controller.signal).then((prepared) => {
      if (sequence !== prepareSeq.current) return
      setPages(prepared)
      setPreparing(false)
    }).catch((error: unknown) => {
      if (sequence !== prepareSeq.current) return
      if (error instanceof DOMException && error.name === 'AbortError') return
      if (error instanceof AiFileError) setPrepareError(error.code === 'ai_too_many_pages' ? 'ai_too_many_pages' : 'ai_file_preparation_failed')
      else setPrepareError('ai_file_preparation_failed')
      setPreparing(false)
    })
    return () => { controller.abort() }
  }, [open, sourceSignature, type, sourceFiles.length])

  const activePages = pages.filter((page) => !removed.has(page.id))
  const duplicateIndexes = findDuplicatePageIndexes(activePages.map((page) => page.digest))
  const missingConfig = !provider || !apiKey.trim() || !model.trim()
  const maskedPage = pages.find((page) => page.id === maskPageId) ?? null

  function cancelAndClose() {
    abortRef.current?.abort()
    historyAbortRef.current?.abort()
    prepareSeq.current += 1
    historySeq.current += 1
    setHistoryLoading(false)
    setSending(false)
    setPreparing(false)
    onClose()
  }

  async function send() {
    if (!provider || !apiKey.trim() || !model.trim() || sending || preparing || historyLoading || !confirmed || activePages.length === 0) return
    const controller = new AbortController()
    abortRef.current = controller
    setSending(true)
    setSendError(null)
    try {
      const raw = await callAiJson({
        provider,
        apiKey,
        model,
        type,
        pages: activePages.map((page) => page.kind === 'image' ? { kind: 'image', mime: page.mime ?? 'image/jpeg', dataUrl: page.dataUrl ?? '' } : { kind: 'text', text: page.text ?? '' }),
        accounts: accountContextEnabled ? accounts : undefined,
        history: accountContextEnabled ? history : undefined,
        signal: controller.signal,
        sessionId: newCommandId(),
      })
      onResult({ raw, pages: activePages, providerName: provider.name, model, history, financial: false })
      onClose()
    } catch (error) {
      if (error instanceof AiClientError && error.code === 'ai_cancelled') return
      setSendError(error)
    } finally {
      setSending(false)
    }
  }

  return <>
    <Sheet open={open} onClose={cancelAndClose} locked={inFlight} title={`${t('aiConfirmTitle')} · ${t(type === 'purchase' ? 'aiRecognizePurchase' : type === 'statement' ? 'aiRecognizeStatement' : 'aiRecognizeReceipt')}`} footer={<>
      <Button variant="secondary" onClick={cancelAndClose}>{sending ? t('aiCancelRecognition') : t('cancel')}</Button>
      {missingConfig ? <Button onClick={() => { onClose(); openSettings() }}>{t('aiOpenSettings')}</Button> : <Button disabled={!confirmed || sending || preparing || historyLoading || activePages.length === 0 || Boolean(prepareError)} onClick={() => void send()}>
        {sending ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
        {sending ? t('aiSending') : t('aiSend')}
      </Button>}
    </>}>
      <div className="stack">
        {prepareError && <Notice tone="error" title={prepareError === 'ai_too_many_pages' ? t('aiTooManyPages', { count: MAX_AI_PAGES }) : t(prepareError === 'ai_input_required' ? 'aiInputRequired' : 'aiFilePreparationFailed')} action={<Button variant="secondary" size="sm" onClick={cancelAndClose}>{t('aiBackToManual')}</Button>} />}
        {missingConfig && <Notice tone="warn" title={t('aiNeedSettings')} action={<Button variant="secondary" size="sm" onClick={() => { onClose(); openSettings() }}>{t('aiOpenSettings')}</Button>}>
          {!provider ? t('aiNoKey') : !apiKey.trim() ? t('aiTokenMissing') : t('aiModelMissing')}
        </Notice>}
        {!missingConfig && provider && <>
          <div className="ai-summary">
            <div><small>{t('aiConfirmRecipient')}</small><strong>{provider.name}</strong></div>
            <div><small>{t('aiConfirmModel')}</small><strong>{model}</strong></div>
            <div><small>{t('aiConfirmPages')}</small><strong>{activePages.length}</strong></div>
          </div>
          <p className="lead">{t('aiConfirmHint')}</p>
          {accountContextEnabled && loadHistory && (historyLoading
            ? <p className="inline-status" role="status"><LoaderCircle size={15} className="spin" aria-hidden="true" />{t('aiLoadingHistory')}</p>
            : <p className="field-help">{t('aiReferenceContext', { accounts: (accounts ?? []).filter((account) => account.active && account.postable).length, history: history.length })}</p>)}
          {historyError && <Notice tone="warn">{t('aiHistoryUnavailable')}</Notice>}
          {preparing && <p className="inline-status" role="status"><LoaderCircle size={16} className="spin" aria-hidden="true" />{t('aiPreparing')}</p>}
          {duplicateIndexes.length > 0 && <Notice tone="warn">{t('aiDuplicatePages')}</Notice>}
          {activePages.length > 0 && <div className="ai-pages">
            {activePages.map((page, index) => <article className="ai-page-card" key={page.id}>
              <header>
                <span>{t('aiPage', { n: index + 1 })} · {page.sourceName}</span>
                <div>
                  {page.kind === 'image' && page.dataUrl && <Button variant="ghost" size="sm" onClick={() => setMaskPageId(page.id)}><Brush size={14} aria-hidden="true" />{t('aiMaskEdit')}</Button>}
                  <Button variant="ghost" size="sm" onClick={() => setRemoved((current) => new Set(current).add(page.id))}><X size={14} aria-hidden="true" />{t('aiRemovePage')}</Button>
                </div>
              </header>
              {page.kind === 'image' && page.dataUrl ? <img className="ai-page-image" src={page.dataUrl} alt={t('aiPage', { n: index + 1 })} /> : <label className="field">
                <span className="field-label">{t('aiTextPageText', { n: index + 1 })}</span>
                <textarea rows={5} value={page.text ?? ''} maxLength={30000} onChange={(event) => {
                  const text = event.target.value
                  setPages((current) => current.map((entry) => entry.id === page.id ? { ...entry, text } : entry))
                }} />
              </label>}
            </article>)}
          </div>}
          {pages.some((page) => page.kind === 'text') && !preparing && <p className="field-help">{t('aiTextPreview')}</p>}
          <Notice tone="info">{t('aiConfirmCost')}</Notice>
          <label className="checkbox-row">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={sending || preparing} />
            <span>{t('aiConfirmCheck')}</span>
          </label>
        </>}
        {sendError ? <Notice tone="error" title={t(errorInfo(sendError).key)} action={<Button variant="secondary" size="sm" onClick={() => { setSendError(null); setConfirmed(false) }}>{t('retry')}</Button>}>
          {errorInfo(sendError).detail ? <details className="error-detail"><summary>{t('moreInfo')}</summary><code>{errorInfo(sendError).detail}</code></details> : null}
        </Notice> : null}
        <p className="field-help">{t(purposeKey(type))} · {t('aiConfirmCost')}</p>
      </div>
    </Sheet>
    <MaskSheet open={maskPageId !== null} onClose={() => setMaskPageId(null)} imageUrl={maskedPage?.dataUrl ?? ''} onApply={(dataUrl) => {
      if (!maskPageId) return
      setPages((current) => current.map((entry) => entry.id === maskPageId ? { ...entry, dataUrl, digest: `masked-${newCommandId()}` } : entry))
      setConfirmed(false)
    }} />
  </>
}
