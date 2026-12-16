import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Camera, CheckCircle2, FileImage, FileText, ImagePlus, LoaderCircle, Plus, ReceiptText, Sparkles, Trash2, UploadCloud } from 'lucide-react'
import type { ApiClient } from '../api/client'
import { ApiError } from '../api/client'
import { createJournalDraft, loadAllJournalDetails } from '../api/finance'
import { uploadShareableAttachment } from '../api/media'
import { readLocalMapping, writeLocalMapping } from '../api/mapping-settings'
import { ACCEPT_ATTRIBUTE, MAX_ATTACHMENTS, type FileRejection } from '../domain/files'
import {
  buildPurchaseDraft, formItemBlank, purchaseMappingValid, parseDeliveryMetadata,
  type AccountMapping, type FinanceWorkspace, type JournalCreatePayload, type PurchaseFormInput, type PurchaseItemInput,
} from '../domain/ledger'
import { metadataTemplate } from '../domain/reconciliation'
import { parseQuantity, lineAmountMinor, parseDecimalToMinor, localToday, formatMoney, MAX_INT64, addChecked } from '../domain/money'
import {
  parseAccountSuggestion, parsePurchaseSuggestion, purchaseSuggestionPatch, applySuggestionToBlankPurchase, applySuggestionReplaceItems,
  type AiAccountSuggestion, type PurchaseAiSuggestion, type PurchaseSuggestionPatch,
} from '../domain/ai'
import { newCommandId, shouldRetainIntent, type PendingIntent } from '../domain/commands'
import { browserSessionStorage, browserStorage, type KeyValueStorage } from '../domain/storage'
import { useI18n, type MessageKey } from '../i18n'
import { Button, CopyButton, ErrorNotice, Field, Notice, SectionCard, Sheet } from '../ui'
import { formatFileSize, inspectLocalFile, releaseInspectedFile, type InspectedFile } from '../shared/file-utils'
import { errorInfo } from '../shared/errors'
import { useBeforeUnload } from '../shared/use-before-unload'
import { MappingSheet } from './MappingSheet'
import { AiConfirmSheet } from './AiConfirmSheet'
import { useWriteLock } from './WriteLock'
import { clearPurchaseDraft, readPurchaseDraft, writePurchaseDraft } from './purchase-draft'
import { loadAiHistoryContext } from './ai-history'
import { findSessionDuplicates, rememberSessionPurchase } from './purchase-session'

const purchaseErrorKeys: Record<string, MessageKey> = {
  store_required: 'err_store_required',
  delivery_no_required: 'err_delivery_no_required',
  delivery_no_too_long: 'err_delivery_no_too_long',
  delivery_date_invalid: 'err_delivery_date_invalid',
  accounting_date_invalid: 'err_accounting_date_invalid',
  supplier_too_long: 'err_supplier_too_long',
  mapping_invalid: 'err_mapping_invalid',
  freight_invalid: 'err_freight_invalid',
  attachments_required: 'err_attachments_required',
  attachments_too_many: 'err_attachments_too_many',
  attachment_invalid: 'err_attachment_invalid',
  items_required: 'err_items_required',
  items_too_many: 'err_items_too_many',
  purchase_mode_weight_only: 'err_purchase_mode_weight_only',
  item_name_required: 'err_item_name_required',
  item_name_too_long: 'err_item_name_too_long',
  item_unit_required: 'err_item_unit_required',
  item_quantity_invalid: 'err_item_quantity_invalid',
  item_price_invalid: 'err_item_price_invalid',
  item_line_zero: 'err_item_line_zero',
  total_overflow: 'err_total_overflow',
  total_zero: 'err_total_zero',
  original_total_invalid: 'err_original_total_invalid',
  original_total_mismatch: 'err_original_total_mismatch',
  metadata_too_large: 'err_metadata_too_large',
  summary_too_long: 'err_summary_too_long',
  command_invalid: 'err_command_invalid',
}

const fileRejectionKeys: Record<FileRejection, MessageKey> = {
  file_empty: 'fileEmpty',
  file_too_large: 'fileTooLarge',
  file_type_unsupported: 'fileUnsupported',
  heic_unsupported: 'heicUnsupported',
  file_decode_failed: 'fileDecodeFailed',
}

function purchaseErrorKey(code: string): MessageKey {
  return purchaseErrorKeys[code] ?? 'purchaseInvalid'
}

function FileButton({ icon, children, accept, capture, multiple, onFiles, disabled }: {
  icon: ReactNode
  children: ReactNode
  accept: string
  capture?: 'environment'
  multiple?: boolean
  onFiles: (files: File[]) => void
  disabled?: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  return <>
    <button type="button" className="btn btn-secondary btn-sm file-btn" disabled={disabled} onClick={() => inputRef.current?.click()}>
      {icon}{children}
    </button>
    <input ref={inputRef} className="sr-only" type="file" tabIndex={-1} aria-hidden="true" accept={accept} {...(capture ? { capture } : {})} {...(multiple ? { multiple: true } : {})} onChange={(event) => {
      const files = Array.from(event.target.files ?? [])
      event.target.value = ''
      if (files.length) onFiles(files)
    }} />
  </>
}

type ItemPreview = { ok: true; storeLine: bigint; originalLine: bigint | null } | { ok: false }

function previewItem(item: PurchaseItemInput, mode: 'store' | 'purchase', scale: number): ItemPreview {
  if (!item.unit) return { ok: false }
  const quantity = parseQuantity(item.quantity, item.unit)
  if (!quantity.ok) return { ok: false }
  let storePrice: bigint
  let originalLine: bigint | null = null
  if (mode === 'purchase') {
    if (item.unit === 'piece') return { ok: false }
    const original = parseDecimalToMinor(item.originalPrice, scale, { allowZero: false })
    const difference = parseDecimalToMinor(item.difference, scale, { allowZero: true })
    if (!original.ok || !difference.ok) return { ok: false }
    storePrice = original.value + difference.value
    if (storePrice <= 0n || storePrice > MAX_INT64) return { ok: false }
    originalLine = lineAmountMinor(original.value, quantity.value)
    if (originalLine <= 0n || originalLine > MAX_INT64) return { ok: false }
  } else {
    const price = parseDecimalToMinor(item.price, scale, { allowZero: false })
    if (!price.ok) return { ok: false }
    storePrice = price.value
  }
  const storeLine = lineAmountMinor(storePrice, quantity.value)
  if (storeLine <= 0n || storeLine > MAX_INT64) return { ok: false }
  return { ok: true, storeLine, originalLine }
}

interface CreatedState {
  id: string
  number: string | null
  state: string
  limited: boolean
}

function emptyPurchaseForm(timezone: string): PurchaseFormInput {
  return {
    pricingMode: 'store', deliveryNo: '', deliveryDate: '', accountingDate: localToday(timezone), supplier: '', freight: '', originalTotal: '',
    items: [formItemBlank('item-1')],
  }
}

function newItemKey(counter: { current: number }): string {
  return `new-${Date.now()}-${counter.current++}`
}

interface PurchaseProps {
  client: ApiClient
  profile: { uuid: string }
  bookId: number
  workspace: FinanceWorkspace
  storeUuid: string | null
  onOpenJournal: (id: string) => void
  onOpenStorePicker: () => void
  storage?: KeyValueStorage | null
}

export function PurchasePage({ client, profile, bookId, workspace, storeUuid, onOpenJournal, onOpenStorePicker, storage = browserStorage() }: PurchaseProps) {
  const { t, locale } = useI18n()
  const book = workspace.book!
  const scale = book.scale
  const hasAudit = workspace.capabilities.includes('audit')
  const [initialDraft] = useState(() => storeUuid ? readPurchaseDraft(browserSessionStorage(), profile.uuid, bookId, storeUuid) : null)
  const [form, setForm] = useState<PurchaseFormInput>(() => initialDraft?.form ?? emptyPurchaseForm(book.timezone))
  const formRef = useRef(form)
  formRef.current = form
  const itemKeyRef = useRef(1)
  const [draftRestored, setDraftRestored] = useState(Boolean(initialDraft))
  const [errors, setErrors] = useState<string[]>([])
  const [localOriginals, setLocalOriginals] = useState<InspectedFile[]>([])
  const [sharedFiles, setSharedFiles] = useState<InspectedFile[]>([])
  const localRef = useRef(localOriginals)
  localRef.current = localOriginals
  const sharedRef = useRef(sharedFiles)
  sharedRef.current = sharedFiles
  const [fileError, setFileError] = useState<MessageKey | null>(null)
  const [fileBusy, setFileBusy] = useState(false)
  const [previewFile, setPreviewFile] = useState<InspectedFile | null>(null)
  const [uploads, setUploads] = useState<Record<string, { status: 'uploading' | 'done' | 'failed'; url?: string }>>({})
  const [uploadError, setUploadError] = useState<unknown>(null)
  const [uploadNotice, setUploadNotice] = useState<'uploadFailed' | 'uploadPartial' | null>(null)
  const [mapping, setMapping] = useState<Partial<AccountMapping> | null>(() => readLocalMapping(storage, profile.uuid, bookId, book.currency))
  const [mappingOpen, setMappingOpen] = useState(false)
  const [mappingSaved, setMappingSaved] = useState(false)
  const [storageFailed, setStorageFailed] = useState(false)
  const [pending, setPending] = useState<PendingIntent<JournalCreatePayload> | null>(null)
  const [busy, setBusy] = useState(false)
  const [requestError, setRequestError] = useState<unknown>(null)
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'creating'>('idle')
  const [created, setCreated] = useState<CreatedState | null>(null)
  const [dupWarning, setDupWarning] = useState<{ session: boolean; history: boolean } | null>(null)
  const [dupAck, setDupAck] = useState(false)
  const [dupCheckedFor, setDupCheckedFor] = useState('')
  const [basisOpen, setBasisOpen] = useState(false)
  const [aiBasis, setAiBasis] = useState<'store' | 'purchase'>(initialDraft?.form.pricingMode ?? 'store')
  const [aiConfirmOpen, setAiConfirmOpen] = useState(false)
  const [aiError, setAiError] = useState<MessageKey | null>(null)
  const [accountSuggestionAdopted, setAccountSuggestionAdopted] = useState(false)
  const [aiSuggestion, setAiSuggestion] = useState<{
    patch: PurchaseSuggestionPatch
    parsed: PurchaseAiSuggestion
    providerName: string
    model: string
    pages: number
    currency: string | null
    accountSuggestion?: AiAccountSuggestion | null
    historyCount?: number
  } | null>(initialDraft?.aiSuggestion ?? null)
  const lock = useRef(false)
  const aliveRef = useRef(true)
  const errorRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      localRef.current.forEach((file) => releaseInspectedFile(file))
      sharedRef.current.forEach((file) => releaseInspectedFile(file))
    }
  }, [])

  const locked = busy || pending !== null || fileBusy
  useWriteLock(busy || pending !== null)
  useBeforeUnload(busy || pending !== null)
  const mappingOk = purchaseMappingValid(workspace.accounts, mapping)
  const mappingSignature = JSON.stringify(mapping ?? {})
  void mappingSignature

  useEffect(() => {
    if (!storeUuid || created) return
    const hasContent = Boolean(aiSuggestion) || Boolean(form.deliveryNo.trim() || form.deliveryDate || form.supplier.trim() || form.freight.trim() || form.originalTotal.trim())
      || form.items.some((item) => item.name.trim() || item.quantity.trim() || item.price.trim() || item.originalPrice.trim() || item.difference.trim())
    if (!hasContent) clearPurchaseDraft(browserSessionStorage(), profile.uuid, bookId, storeUuid)
    else writePurchaseDraft(browserSessionStorage(), profile.uuid, bookId, storeUuid, { form, aiSuggestion })
  }, [aiSuggestion, bookId, created, form, profile.uuid, storeUuid])

  useEffect(() => {
    setDupWarning(null)
    setDupAck(false)
    setDupCheckedFor('')
  }, [form.deliveryNo, form.supplier, sharedFiles, localOriginals])

  const aiSourceFiles = useMemo(() => (localOriginals.length ? localOriginals : sharedFiles).map((file) => file.file), [localOriginals, sharedFiles])

  const previews = form.items.map((item) => previewItem(item, form.pricingMode, scale))
  const allItemsValid = form.items.length > 0 && previews.every((preview) => preview.ok)
  const freightParsed = parseDecimalToMinor(form.freight.trim() || '0', scale, { allowZero: true })
  const storeSubtotal = allItemsValid ? previews.reduce((sum, preview) => preview.ok ? sum + preview.storeLine : sum, 0n) : null
  const previewTotal = storeSubtotal !== null && freightParsed.ok ? addChecked(storeSubtotal, freightParsed.value) : null
  const originalSubtotal = form.pricingMode === 'purchase' && allItemsValid ? previews.reduce((sum, preview) => preview.ok && preview.originalLine !== null ? sum + preview.originalLine : sum, 0n) : null
  const originalExpected = originalSubtotal !== null && freightParsed.ok ? addChecked(originalSubtotal, freightParsed.value) : null
  const originalInputParsed = form.originalTotal.trim() ? parseDecimalToMinor(form.originalTotal, scale, { allowZero: false }) : null
  const originalMatches = form.pricingMode === 'purchase' && originalInputParsed?.ok && originalExpected !== null && originalInputParsed.value === originalExpected

  const updateForm = (patch: Partial<PurchaseFormInput>) => setForm((current) => ({ ...current, ...patch }))
  const updateItem = (key: string, patch: Partial<PurchaseItemInput>) => setForm((current) => ({ ...current, items: current.items.map((item) => item.key === key ? { ...item, ...patch } : item) }))
  const addItem = () => setForm((current) => ({ ...current, items: [...current.items, formItemBlank(newItemKey(itemKeyRef))] }))
  const removeItem = (key: string) => setForm((current) => ({ ...current, items: current.items.length <= 1 ? [formItemBlank(newItemKey(itemKeyRef))] : current.items.filter((item) => item.key !== key) }))

  async function addFiles(files: File[], target: 'original' | 'shared') {
    setFileError(null)
    setFileBusy(true)
    try {
      for (const file of files) {
        const current = target === 'shared' ? sharedRef.current : localRef.current
        const max = target === 'shared' ? MAX_ATTACHMENTS : 12
        if (current.length >= max) {
          setFileError(target === 'shared' ? 'err_attachments_too_many' : 'localOriginalsTooMany')
          break
        }
        const result = await inspectLocalFile(file)
        if (!aliveRef.current) return
        if (!result.ok) { setFileError(fileRejectionKeys[result.reason]); continue }
        if (target === 'shared') {
          if (sharedRef.current.some((entry) => entry.digest === result.value.digest)) { releaseInspectedFile(result.value); continue }
          sharedRef.current = [...sharedRef.current, result.value]
          setSharedFiles(sharedRef.current)
        } else {
          if (localRef.current.some((entry) => entry.digest === result.value.digest)) { releaseInspectedFile(result.value); continue }
          localRef.current = [...localRef.current, result.value]
          setLocalOriginals(localRef.current)
        }
      }
    } finally {
      if (aliveRef.current) setFileBusy(false)
    }
  }

  function removeFile(file: InspectedFile, target: 'original' | 'shared') {
    if (locked) return
    releaseInspectedFile(file)
    if (target === 'shared') {
      setSharedFiles((current) => current.filter((entry) => entry.id !== file.id))
      setUploads((current) => {
        const next = { ...current }
        delete next[file.id]
        return next
      })
    } else {
      setLocalOriginals((current) => current.filter((entry) => entry.id !== file.id))
    }
    if (previewFile?.id === file.id) setPreviewFile(null)
  }

  function saveMapping(next: AccountMapping) {
    const ok = writeLocalMapping(storage, profile.uuid, bookId, book.currency, next)
    setStorageFailed(!ok)
    setMapping(next)
    setMappingSaved(true)
    setMappingOpen(false)
  }

  async function checkDuplicates(signal: AbortSignal): Promise<{ session: boolean; history: boolean }> {
    const digests = [...sharedFiles, ...localOriginals].map((file) => file.digest)
    const session = findSessionDuplicates({ deliveryNo: form.deliveryNo, supplier: form.supplier, digests }).length > 0
    let history = false
    if (hasAudit && storeUuid && form.deliveryNo.trim()) {
      try {
        const loaded = await loadAllJournalDetails(client, bookId, storeUuid, {}, { signal, maxRows: 2000, concurrency: 4 })
        if (!loaded.tooMany && loaded.complete) {
          const number = form.deliveryNo.trim().toLowerCase()
          const vendor = form.supplier.trim().toLowerCase()
          history = loaded.details.some((detail) => {
            if (detail.state === 'voided') return false
            if (metadataTemplate(detail.metadata) !== 'delivery_cost') return false
            const parsed = parseDeliveryMetadata(detail.metadata)
            if (!parsed.ok) return false
            if (parsed.doc.data.deliveryNo.trim().toLowerCase() !== number) return false
            const existingVendor = (parsed.doc.data.supplier ?? '').trim().toLowerCase()
            return !vendor || !existingVendor || vendor === existingVendor
          })
        }
      } catch (error) {
        if (error instanceof ApiError && error.kind === 'aborted') throw error
        // History scanning is advisory; a list outage must not block manual entry.
      }
    }
    return { session, history }
  }

  async function submitFresh() {
    if (lock.current || locked) return
    if (!storeUuid) { setErrors(['store_required']); return }
    setErrors([])
    setRequestError(null)
    setUploadNotice(null)
    if (sharedFiles.length === 0) { setErrors(['attachments_required']); scrollErrors(); return }
    if (sharedFiles.length > MAX_ATTACHMENTS) { setErrors(['attachments_too_many']); scrollErrors(); return }
    // Empty freight means the visible default of 0; normalise before validation and submission.
    const normalizedForm = () => ({ ...formRef.current, freight: formRef.current.freight.trim() || '0' })
    // Validate the whole payload without uploading anything first.
    const precheck = buildPurchaseDraft({ form: normalizedForm(), book, storeUuid, accounts: workspace.accounts, mapping, attachments: ['https://placeholder.invalid/preflight'], commandId: newCommandId() })
    if (!precheck.ok) {
      const filtered = precheck.errors.filter((code) => code !== 'attachment_invalid')
      if (filtered.length) { setErrors(filtered); scrollErrors(); return }
    }
    const signature = JSON.stringify([formRef.current.deliveryNo.trim().toLowerCase(), formRef.current.supplier.trim().toLowerCase(), sharedFiles.map((file) => file.digest).sort(), localOriginals.map((file) => file.digest).sort()])
    if (!(dupWarning && dupAck) && dupCheckedFor !== signature) {
      lock.current = true
      setBusy(true)
      try {
        const controller = new AbortController()
        const result = await checkDuplicates(controller.signal)
        if (result.session || result.history) {
          setDupWarning(result)
          setDupCheckedFor('')
          return
        }
        setDupCheckedFor(signature)
      } catch (error) {
        setRequestError(error)
        return
      } finally {
        lock.current = false
        setBusy(false)
      }
    }
    if (dupWarning && !dupAck) return
    lock.current = true
    setBusy(true)
    setPhase('uploading')
    try {
      const uploadedUrls: Record<string, string> = {}
      for (const file of sharedFiles) {
        const existing = uploads[file.id]
        if (existing?.status === 'done' && existing.url) {
          uploadedUrls[file.id] = existing.url
          continue
        }
        setUploads((current) => ({ ...current, [file.id]: { status: 'uploading' } }))
        try {
          const url = await uploadShareableAttachment(client, file.file)
          if (!aliveRef.current) { lock.current = false; return }
          uploadedUrls[file.id] = url
          setUploads((current) => ({ ...current, [file.id]: { status: 'done', url } }))
        } catch (error) {
          setUploads((current) => ({ ...current, [file.id]: { status: 'failed' } }))
          const anyDone = Object.values(uploadedUrls).length > 0
          setUploadNotice(anyDone ? 'uploadPartial' : 'uploadFailed')
          setUploadError(error)
          setPhase('idle')
          lock.current = false
          setBusy(false)
          return
        }
      }
      const urls = sharedFiles.map((file) => uploadedUrls[file.id]).filter((url): url is string => Boolean(url))
      if (urls.length !== sharedFiles.length) { setUploadNotice('uploadFailed'); setPhase('idle'); lock.current = false; setBusy(false); return }
      const built = buildPurchaseDraft({ form: normalizedForm(), book, storeUuid, accounts: workspace.accounts, mapping, attachments: urls, commandId: newCommandId() })
      if (!built.ok) { setErrors(built.errors); scrollErrors(); setPhase('idle'); lock.current = false; setBusy(false); return }
      const intent: PendingIntent<JournalCreatePayload> = {
        action: 'create-draft',
        fingerprint: JSON.stringify(['create-draft', built.payload]),
        body: built.payload,
      }
      setPending(intent)
      setPhase('creating')
      await sendIntent(intent)
    } catch (error) {
      setRequestError(error)
    } finally {
      setPhase('idle')
      lock.current = false
      setBusy(false)
    }
  }

  async function sendIntent(intent: PendingIntent<JournalCreatePayload>) {
    setBusy(true)
    setPhase('creating')
    setRequestError(null)
    try {
      const detail = await createJournalDraft(client, bookId, intent.body)
      if (detail.id && detail.store_uuid && detail.store_uuid !== storeUuid) throw new ApiError('invalid')
      if (!aliveRef.current) return
      setPending(null)
      setDupWarning(null)
      setDupAck(false)
      setDupCheckedFor('')
      if (storeUuid) clearPurchaseDraft(browserSessionStorage(), profile.uuid, bookId, storeUuid)
      setDraftRestored(false)
      const limited = !hasAudit || detail.attachments === undefined || detail.metadata === undefined
      setCreated({ id: detail.id, number: detail.number, state: detail.state, limited })
      rememberSessionPurchase({ deliveryNo: formRef.current.deliveryNo, supplier: formRef.current.supplier, digests: [...sharedFiles, ...localOriginals].map((file) => file.digest), journalId: detail.id })
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null
      if (!shouldRetainIntent(status)) setPending(null)
      setRequestError(error)
    } finally {
      setBusy(false)
      setPhase('idle')
    }
  }

  async function retryPending() {
    if (!pending || lock.current || busy) return
    lock.current = true
    try {
      await sendIntent(pending)
    } finally {
      lock.current = false
    }
  }

  function scrollErrors() {
    window.setTimeout(() => errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0)
  }

  function resetForAnother() {
    releaseInspectedFile(previewFile)
    localOriginals.forEach(releaseInspectedFile)
    sharedFiles.forEach(releaseInspectedFile)
    setForm(emptyPurchaseForm(book.timezone))
    if (storeUuid) clearPurchaseDraft(browserSessionStorage(), profile.uuid, bookId, storeUuid)
    setDraftRestored(false)
    setLocalOriginals([])
    setSharedFiles([])
    setUploads({})
    setUploadError(null)
    setUploadNotice(null)
    setErrors([])
    setRequestError(null)
    setCreated(null)
    setDupWarning(null)
    setDupAck(false)
    setAiSuggestion(null)
    setAiError(null)
    setPreviewFile(null)
  }

  function onAiResult(result: { raw: Record<string, unknown>; pages: Array<{ pageNumber: number; sourceName: string }>; providerName: string; model: string; history?: Array<{ id: string }> }) {
    const parsed = parsePurchaseSuggestion(result.raw)
    if (!parsed.ok) { setAiError('aiInvalidResponseError'); return }
    const patch = purchaseSuggestionPatch(parsed.value, aiBasis)
    const history = result.history ?? []
    const accountSuggestion = parseAccountSuggestion(result.raw, workspace.accounts, history.map((entry) => entry.id), 'purchase')
    setAiSuggestion({
      patch,
      parsed: parsed.value,
      providerName: result.providerName,
      model: result.model,
      pages: result.pages.length,
      currency: parsed.value.currency,
      accountSuggestion,
      historyCount: history.length,
    })
    setForm((current) => applySuggestionToBlankPurchase({ ...current, pricingMode: aiBasis }, patch))
    setAiError(null)
    setAccountSuggestionAdopted(false)
  }

  function adoptAccountSuggestion() {
    const suggestion = aiSuggestion?.accountSuggestion
    if (!suggestion?.debitAccountCode || !suggestion.creditAccountCode) return
    if (!workspace.accounts.some((account) => account.code === suggestion.debitAccountCode) || !workspace.accounts.some((account) => account.code === suggestion.creditAccountCode)) return
    const base = { purchaseDebit: '', payableCredit: '', settlementDebit: '', settlementCredit: '', ...(mapping ?? {}) }
    const next = { ...base, purchaseDebit: suggestion.debitAccountCode, payableCredit: suggestion.creditAccountCode }
    const saved = writeLocalMapping(storage, profile.uuid, bookId, book.currency, next)
    setStorageFailed(!saved)
    setMapping(next)
    setMappingSaved(true)
    setAccountSuggestionAdopted(true)
  }

  const loadHistory = (signal: AbortSignal) => storeUuid
    ? loadAiHistoryContext(client, bookId, storeUuid, { templates: ['delivery_cost'], signal })
    : Promise.resolve([])

  function openAiBasis() {
    if (!aiSourceFiles.length) { setAiError('aiInputRequired'); return }
    if (locked) return
    setAiError(null)
    setBasisOpen(true)
  }

  if (!storeUuid) {
    return <Notice tone="warn" title={t('selectStoreFirst')} action={<Button variant="secondary" size="sm" onClick={onOpenStorePicker}>{t('selectStore')}</Button>} />
  }

  if (created) {
    return <div className="stack">
      <div className="page-heading">
        <p className="eyebrow">{t('purchase')}</p>
        <h1>{t('purchaseSuccess')}</h1>
        <p>{t('receiptDraftHint')}</p>
      </div>
      <SectionCard className="success-card">
        <div className="success-icon" aria-hidden="true"><CheckCircle2 size={32} /></div>
        <h2>{t('purchaseSuccess')}</h2>
        <dl className="breakdown-list">
          <div><dt>{t('recordId')}</dt><dd><code>{created.id}</code><CopyButton value={created.id} /></dd></div>
          <div><dt>{t('numberLabel')}</dt><dd>{created.number ?? '—'}</dd></div>
          <div><dt>{t('stateDraft')}</dt><dd>{t(created.state === 'draft' ? 'stateDraft' : created.state === 'posted' ? 'statePosted' : 'stateVoided')}</dd></div>
        </dl>
        {created.limited && <Notice tone="warn">{t('purchaseSuccessLimited')}</Notice>}
        <div className="button-row">
          <Button onClick={() => onOpenJournal(created.id)}><ReceiptText size={16} aria-hidden="true" />{t('viewCreatedDraft')}</Button>
          <Button variant="secondary" onClick={resetForAnother}>{t('createAnother')}</Button>
        </div>
      </SectionCard>
    </div>
  }

  const showMappingStatus = !mappingOk

  return <div className="stack purchase-page">
    <div className="page-heading">
      <p className="eyebrow">{t('purchase')} · {t('storeLedger')}</p>
      <h1>{t('purchaseTitle')}</h1>
      <p>{t('purchaseSubtitle')}</p>
    </div>

    {draftRestored && <Notice tone="info" title={t('draftRestored')} action={<Button variant="secondary" size="sm" disabled={locked} onClick={resetForAnother}>{t('discardDraft')}</Button>}>
      {t('draftRestoredHint')}
    </Notice>}
    {pending && <Notice tone="warn" title={t('pendingLocked')}>
      <p>{t('pendingHint')}</p>
      <div className="button-row">
        <Button onClick={() => void retryPending()} loading={busy}>{t('retrySameRequest')}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => { setPending(null); setRequestError(null) }}>{t('discardPending')}</Button>
      </div>
    </Notice>}
    {requestError ? <ErrorNotice error={requestError} fallback="saveFailed" /> : null}

    {showMappingStatus && <Notice tone="warn" title={t('mappingMissingTitle')} action={<Button variant="secondary" size="sm" disabled={locked} onClick={() => setMappingOpen(true)}>{t('openMappingSettings')}</Button>}>
      {t('mappingMissingHint')}
    </Notice>}
    {mappingSaved && <Notice tone="success">{t('mappingSaved')}</Notice>}
    {storageFailed && <Notice tone="warn">{t('preferencesStorageFailed')}</Notice>}

    <fieldset className="plain-fieldset" disabled={locked}>
      <SectionCard title={t('basicInfo')}>
        <div className="form-grid two">
          <Field label={t('deliveryNo')} required>
            <input value={form.deliveryNo} maxLength={120} disabled={locked} onChange={(event) => updateForm({ deliveryNo: event.target.value })} />
          </Field>
          <Field label={t('deliveryDate')} required>
            <input type="date" value={form.deliveryDate} disabled={locked} onChange={(event) => updateForm({ deliveryDate: event.target.value })} />
          </Field>
          <Field label={t('accountingDate')} required hint={book.timezone}>
            <input type="date" value={form.accountingDate} disabled={locked} onChange={(event) => updateForm({ accountingDate: event.target.value })} />
          </Field>
          <Field label={t('supplier')} hint={t('optional')}>
            <input value={form.supplier} maxLength={160} disabled={locked} onChange={(event) => updateForm({ supplier: event.target.value })} />
          </Field>
        </div>
        <Field label={t('pricingMode')} hint={t('pricingModeHint')}>
          <div className="segmented" role="group" aria-label={t('pricingMode')}>
            <button type="button" className={form.pricingMode === 'store' ? 'active' : ''} aria-pressed={form.pricingMode === 'store'} disabled={locked} onClick={() => updateForm({ pricingMode: 'store' })}>{t('priceModeSimple')}</button>
            <button type="button" className={form.pricingMode === 'purchase' ? 'active' : ''} aria-pressed={form.pricingMode === 'purchase'} disabled={locked} onClick={() => updateForm({ pricingMode: 'purchase' })}>{t('priceModeExpanded')}</button>
          </div>
        </Field>
      </SectionCard>

      <SectionCard title={t('items')} extra={<Button variant="secondary" size="sm" disabled={locked} onClick={addItem}><Plus size={15} aria-hidden="true" />{t('addItem')}</Button>}>
        {form.items.length === 0 ? <Notice tone="info">{t('itemsEmpty')}</Notice> : <div className="item-list">
          {form.items.map((item, index) => {
            const preview = previews[index]
            const weight = item.unit !== 'piece'
            return <article className="item-card" key={item.key}>
              <header className="item-head">
                <strong>{t('itemNumber', { n: index + 1 })}</strong>
                <Button variant="ghost" size="sm" disabled={locked} onClick={() => removeItem(item.key)}><Trash2 size={14} aria-hidden="true" />{t('removeItem')}</Button>
              </header>
              <div className="form-grid two">
                <Field label={t('itemName')} required className="span-2">
                  <input value={item.name} maxLength={160} disabled={locked} onChange={(event) => updateItem(item.key, { name: event.target.value })} />
                </Field>
                <Field label={t('itemUnit')} required>
                  <select value={item.unit} disabled={locked} onChange={(event) => updateItem(item.key, { unit: event.target.value as PurchaseItemInput['unit'] })}>
                    <option value="">{t('chooseUnit')}</option>
                    <option value="kg">{t('unitKg')}</option>
                    <option value="g">{t('unitG')}</option>
                    <option value="piece">{t('unitPiece')}</option>
                  </select>
                </Field>
                <Field label={t('quantity')} required hint={item.unit === 'kg' ? t('quantityHintKg') : item.unit === 'g' ? t('quantityHintG') : item.unit === 'piece' ? t('quantityHintPiece') : undefined}>
                  <input inputMode={item.unit === 'piece' || item.unit === 'g' ? 'numeric' : 'decimal'} value={item.quantity} maxLength={16} disabled={locked} onChange={(event) => updateItem(item.key, { quantity: event.target.value })} />
                </Field>
                {form.pricingMode === 'purchase' && weight ? <>
                  <Field label={t('originalPrice')} hint={`${book.currency} / kg`} required>
                    <input inputMode="decimal" value={item.originalPrice} maxLength={22} disabled={locked} onChange={(event) => updateItem(item.key, { originalPrice: event.target.value })} />
                  </Field>
                  <Field label={t('difference')} hint={`${book.currency} / kg`} required>
                    <input inputMode="decimal" value={item.difference} maxLength={22} disabled={locked} onChange={(event) => updateItem(item.key, { difference: event.target.value })} />
                  </Field>
                </> : <Field label={item.unit === 'piece' ? t('storePiecePrice') : t('storeUnitPrice')} hint={book.currency} required className="span-2">
                  <input inputMode="decimal" value={item.price} maxLength={22} disabled={locked} onChange={(event) => updateItem(item.key, { price: event.target.value })} />
                </Field>}
                <div className="line-preview span-2">
                  <span>{t('lineTotal')}</span>
                  <strong>{preview.ok ? formatMoney(preview.storeLine, book.currency, book.scale, locale) : '—'}</strong>
                </div>
                {form.pricingMode === 'purchase' && weight && !preview.ok && item.unit === 'piece' && <p className="form-error">{t('pricingModeWeightOnly')}</p>}
              </div>
            </article>
          })}
        </div>}
      </SectionCard>

      <SectionCard title={t('sumLines')}>
        <div className="form-grid two">
          <Field label={t('freightIncluded')} hint={book.currency}>
            <input inputMode="decimal" placeholder="0" value={form.freight} maxLength={22} disabled={locked} onChange={(event) => updateForm({ freight: event.target.value })} />
          </Field>
          {form.pricingMode === 'purchase' && <Field label={t('originalTotal')} hint={t('originalTotalHint')} error={form.originalTotal.trim() && !originalMatches ? (originalInputParsed && !originalInputParsed.ok ? t('originalTotalInvalid') : t('originalTotalMismatch')) : undefined}>
            <input inputMode="decimal" value={form.originalTotal} maxLength={22} disabled={locked} onChange={(event) => updateForm({ originalTotal: event.target.value })} />
          </Field>}
        </div>
        <div className="totals-block">
          {form.pricingMode === 'purchase' && originalExpected !== null && <div><span>{t('originalTotalLabel')}</span><strong>{formatMoney(originalExpected, book.currency, book.scale, locale)}</strong></div>}
          <div className="grand"><span>{t('storeTotalLabel')}</span><strong>{previewTotal !== null ? formatMoney(previewTotal, book.currency, book.scale, locale) : '—'}</strong></div>
        </div>
      </SectionCard>

      <SectionCard title={t('localOriginalTitle')} hint={t('localOriginalHint')}>
        <div className="file-picker-row">
          <FileButton icon={<Camera size={15} aria-hidden="true" />} accept="image/*" capture="environment" disabled={locked} onFiles={(files) => void addFiles(files, 'original')}>{t('takePhoto')}</FileButton>
          <FileButton icon={<ImagePlus size={15} aria-hidden="true" />} accept="image/*" multiple disabled={locked} onFiles={(files) => void addFiles(files, 'original')}>{t('chooseGallery')}</FileButton>
          <FileButton icon={<FileText size={15} aria-hidden="true" />} accept={ACCEPT_ATTRIBUTE} multiple disabled={locked} onFiles={(files) => void addFiles(files, 'original')}>{t('chooseFile')}</FileButton>
        </div>
        <p className="field-help">{t('originalLocalOnly')}</p>
        <FileList files={localOriginals} target="original" locale={locale} disabled={locked} onPreview={setPreviewFile} onRemove={removeFile} />
      </SectionCard>

      <SectionCard title={t('sharedCopyTitle')} hint={t('sharedCopyHint')}>
        <Notice tone="warn">{t('uploadOriginNotice')}</Notice>
        <div className="file-picker-row">
          <FileButton icon={<Camera size={15} aria-hidden="true" />} accept="image/*" capture="environment" disabled={locked} onFiles={(files) => void addFiles(files, 'shared')}>{t('takePhoto')}</FileButton>
          <FileButton icon={<ImagePlus size={15} aria-hidden="true" />} accept="image/*" multiple disabled={locked} onFiles={(files) => void addFiles(files, 'shared')}>{t('chooseGallery')}</FileButton>
          <FileButton icon={<FileText size={15} aria-hidden="true" />} accept={ACCEPT_ATTRIBUTE} multiple disabled={locked} onFiles={(files) => void addFiles(files, 'shared')}>{t('chooseFile')}</FileButton>
        </div>
        <p className="field-help">{t('uploadPending')} · {sharedFiles.length} / {MAX_ATTACHMENTS}</p>
        <FileList files={sharedFiles} target="shared" locale={locale} disabled={locked} onPreview={setPreviewFile} onRemove={removeFile} uploads={uploads} />
        {fileBusy && <p className="inline-status" role="status"><LoaderCircle size={15} className="spin" aria-hidden="true" />{t('loading')}</p>}
        {fileError && <Notice tone="error">{t(fileError)}</Notice>}
        {uploadNotice && <Notice tone="error" title={t(uploadNotice)}>{uploadError ? t(errorInfo(uploadError, 'uploadFailed').key) : null}{Object.values(uploads).some((state) => state.status === 'done') ? ` · ${t('uploadPartial')}` : null}</Notice>}
      </SectionCard>

      {showMappingStatus && <Notice tone="warn" action={<Button variant="secondary" size="sm" disabled={locked} onClick={() => setMappingOpen(true)}>{t('openMappingSettings')}</Button>}>{t('mappingMissingHint')}</Notice>}
    </fieldset>

    <SectionCard title={<><Sparkles size={17} aria-hidden="true" />{t('aiRecognizePurchase')}</>} hint={t('aiSuggestionHint')}>
      <div className="button-row">
        <Button variant="secondary" disabled={locked} onClick={openAiBasis}><Sparkles size={16} aria-hidden="true" />{t('aiRecognizePurchase')}</Button>
        {aiSuggestion && <Button variant="ghost" onClick={() => setAiSuggestion(null)}>{t('aiBackToManual')}</Button>}
      </div>
      {aiError && <Notice tone="error">{t(aiError)}</Notice>}
      {aiSuggestion && <div className="ai-suggestion">
        <Notice tone="info" title={t('aiSuggestionTitle')}>
          {t('aiSourcePages', { pages: aiSuggestion.pages })} · {aiSuggestion.providerName} · {aiSuggestion.model}
          {aiSuggestion.parsed.uncertainFields.length > 0 && <p>{t('aiUncertain', { items: aiSuggestion.parsed.uncertainFields.join(', ') })}</p>}
          {aiSuggestion.currency && aiSuggestion.currency !== book.currency && <p>{t('aiCurrencyMismatch', { currency: aiSuggestion.currency, bookCurrency: book.currency })}</p>}
        </Notice>
        <p className="field-help">{t('aiSuggestionHint')}</p>
        <p className="field-help">{t('aiAutoFilledHint')}</p>
        {aiSuggestion.parsed.deliveryNo && <p className="ai-line">{t('deliveryNo')}: <strong>{aiSuggestion.parsed.deliveryNo}</strong></p>}
        {aiSuggestion.parsed.deliveryDate && <p className="ai-line">{t('deliveryDate')}: <strong>{aiSuggestion.parsed.deliveryDate}</strong></p>}
        {aiSuggestion.parsed.total && <p className="ai-line">{t('total')}: <strong>{aiSuggestion.parsed.total}</strong></p>}
        <div className="table-wrap"><table className="data-table compact-table">
          <thead><tr><th>{t('aiSuggestionItems', { count: aiSuggestion.parsed.items.length })}</th><th>{t('quantity')}</th><th>{t('storePrice')}</th></tr></thead>
          <tbody>{aiSuggestion.parsed.items.map((item, index) => <tr key={index}>
            <td>{item.name ?? '—'}</td><td>{item.quantity ?? '—'} {item.unit ?? ''}</td><td>{item.unitPrice ?? '—'}</td>
          </tr>)}</tbody>
        </table></div>
        {aiSuggestion.accountSuggestion && (() => {
          const suggestion = aiSuggestion.accountSuggestion
          const accountLabel = (code: string | null) => {
            const account = code ? workspace.accounts.find((entry) => entry.code === code) : null
            return account ? t('mappingAccountLabel', { code: account.code, name: account.name }) : t('unknown')
          }
          const hasBoth = Boolean(suggestion.debitAccountCode && suggestion.creditAccountCode)
          const matches = hasBoth && mapping?.purchaseDebit === suggestion.debitAccountCode && mapping?.payableCredit === suggestion.creditAccountCode
          return <div className="account-suggestion card">
            <h4>{t('aiAccountSuggestionTitle')}</h4>
            {suggestion.rejected && <Notice tone="warn">{t('aiAccountSuggestionRejected')}</Notice>}
            {hasBoth ? <>
              <dl className="breakdown-list compact">
                <div><dt>{t('aiAccountSuggestionDebit')}</dt><dd>{accountLabel(suggestion.debitAccountCode)}</dd></div>
                <div><dt>{t('aiAccountSuggestionCredit')}</dt><dd>{accountLabel(suggestion.creditAccountCode)}</dd></div>
              </dl>
              {suggestion.reason && <p className="field-help">{t('aiAccountSuggestionReason')}: {suggestion.reason}</p>}
              {suggestion.similarJournalIds.length > 0 && <p className="field-help">{t('aiSimilarJournals', { count: suggestion.similarJournalIds.length })}</p>}
              {matches
                ? <p className="field-help ok-text">{t('aiAccountMatchesMapping')}</p>
                : <Button variant="secondary" size="sm" disabled={locked} onClick={adoptAccountSuggestion}>{t('aiAdoptAccountSuggestion')}</Button>}
              {accountSuggestionAdopted && matches && <p className="field-help ok-text">{t('aiAccountSuggestionAdopted')}</p>}
            </> : <p className="field-help">{t('aiAccountSuggestionMissing')}</p>}
          </div>
        })()}
        <div className="button-row">
          <Button variant="secondary" size="sm" disabled={locked} onClick={() => setForm((current) => applySuggestionToBlankPurchase(current, aiSuggestion.patch))}>{t('aiApplyBlank')}</Button>
          <Button variant="secondary" size="sm" disabled={locked} onClick={() => setForm((current) => applySuggestionReplaceItems(current, aiSuggestion.patch))}>{t('aiApplyReplace')}</Button>
        </div>
      </div>}
    </SectionCard>

    {errors.length > 0 && <div ref={errorRef} className="error-summary" role="alert">
      <strong>{t('purchaseInvalid')}</strong>
      <ul>{[...new Set(errors)].map((code) => <li key={code}>{t(purchaseErrorKey(code))}</li>)}</ul>
    </div>}

    {dupWarning && <Notice tone="warn" title={t('duplicatePossible')}>
      <p>{t('duplicateHint')}</p>
      {dupWarning.session && <p>{t('duplicateSession')}</p>}
      {dupWarning.history && <p>{t('duplicateHistory')}</p>}
      <label className="checkbox-row"><input type="checkbox" checked={dupAck} disabled={locked} onChange={(event) => setDupAck(event.target.checked)} /><span>{t('duplicateAcknowledge')}</span></label>
    </Notice>}

    <div className="sticky-actions">
      {phase === 'uploading' && <span className="inline-status" role="status"><LoaderCircle size={16} className="spin" aria-hidden="true" />{t('uploadingShared')}</span>}
      {phase === 'creating' && <span className="inline-status" role="status"><LoaderCircle size={16} className="spin" aria-hidden="true" />{t('creatingDraft')}</span>}
      {!pending && <Button size="lg" loading={busy && phase !== 'idle'} disabled={locked || Boolean(dupWarning && !dupAck)} onClick={() => void submitFresh()}>
        <UploadCloud size={17} aria-hidden="true" />{t('savePurchaseDraft')}
      </Button>}
      {pending && <Button size="lg" loading={busy} onClick={() => void retryPending()}><UploadCloud size={17} aria-hidden="true" />{t('retrySameRequest')}</Button>}
    </div>

    <MappingSheet open={mappingOpen} onClose={() => setMappingOpen(false)} accounts={workspace.accounts} initial={mapping} onSave={saveMapping} />

    <Sheet open={basisOpen} onClose={() => setBasisOpen(false)} title={t('aiPriceBasisChoice')}>
      <div className="stack">
        <p className="lead">{t('aiPriceBasisHint')}</p>
        <Button variant="secondary" size="lg" onClick={() => { setForm((current) => ({ ...current, pricingMode: 'store' })); setAiBasis('store'); setBasisOpen(false); setAiConfirmOpen(true) }}>{t('pricingModeStore')}<small>{t('priceModeSimple')}</small></Button>
        <Button variant="secondary" size="lg" onClick={() => { setForm((current) => ({ ...current, pricingMode: 'purchase' })); setAiBasis('purchase'); setBasisOpen(false); setAiConfirmOpen(true) }}>{t('pricingModePurchase')}<small>{t('priceModeExpanded')}</small></Button>
        <Button variant="ghost" onClick={() => setBasisOpen(false)}>{t('cancel')}</Button>
      </div>
    </Sheet>

    <AiConfirmSheet open={aiConfirmOpen} onClose={() => setAiConfirmOpen(false)} sourceFiles={aiSourceFiles} type="purchase" pricingMode={aiBasis} accounts={workspace.accounts} loadHistory={loadHistory} onResult={onAiResult} />

    <Sheet open={previewFile !== null} onClose={() => setPreviewFile(null)} title={previewFile?.name ?? t('previewAttach')} className="preview-sheet">
      {previewFile && <div className="preview-body">
        {previewFile.kind === 'pdf' ? (previewFile.objectUrl ? <iframe title={previewFile.name} src={previewFile.objectUrl} className="pdf-preview" /> : <Notice tone="warn">{t('fileUnsupported')}</Notice>)
          : previewFile.objectUrl ? <img src={previewFile.objectUrl} alt={previewFile.name} className="image-preview" /> : <Notice tone="warn">{t('fileUnsupported')}</Notice>}
      </div>}
    </Sheet>
  </div>
}

function FileList({ files, target, locale, disabled, onPreview, onRemove, uploads }: {
  files: InspectedFile[]
  target: 'original' | 'shared'
  locale: string
  disabled: boolean
  onPreview: (file: InspectedFile) => void
  onRemove: (file: InspectedFile, target: 'original' | 'shared') => void
  uploads?: Record<string, { status: 'uploading' | 'done' | 'failed'; url?: string }>
}) {
  const { t } = useI18n()
  if (files.length === 0) return null
  return <ul className="file-list">
    {files.map((file) => {
      const upload = uploads?.[file.id]
      return <li key={file.id} className="file-row">
        <span className="file-kind" aria-hidden="true">{file.kind === 'pdf' ? <FileText size={19} /> : <FileImage size={19} />}</span>
        <div className="file-meta">
          <strong>{file.name}</strong>
          <small>{formatFileSize(file.size, locale)} · {target === 'shared' ? t('sharedCopyBadge') : t('originalLocalOnly')}{upload ? ` · ${upload.status === 'done' ? t('done') : upload.status === 'failed' ? t('uploadFailed') : t('uploadingShared')}` : ''}</small>
        </div>
        <div className="file-actions">
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onPreview(file)}>{t('previewAttach')}</Button>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onRemove(file, target)}><Trash2 size={14} aria-hidden="true" />{t('removeFile')}</Button>
        </div>
      </li>
    })}
  </ul>
}
