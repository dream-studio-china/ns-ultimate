import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Camera, CheckCircle2, FileImage, FileText, ImagePlus, LoaderCircle, Pencil, Plus, ReceiptText, Save, Sparkles, Trash2 } from 'lucide-react'
import type { ApiClient } from '../api/client'
import { ApiError } from '../api/client'
import { createJournalDraft, loadAllJournalDetails } from '../api/finance'
import { MAX_ATTACHMENTS, type FileRejection } from '../domain/files'
import {
  MATERIAL_PURCHASE_ACCOUNT_CODE, MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE, applyPurchaseAdjustments, buildPurchaseDraft, formItemBlank,
  materialPurchaseAccountError, materialPurchaseClearingAccountError, parseDeliveryMetadata,
  type FinanceWorkspace, type JournalCreatePayload, type JournalDetail, type PurchaseEntryMode, type PurchaseFormInput, type PurchaseItemInput,
} from '../domain/ledger'
import { metadataTemplate } from '../domain/reconciliation'
import { parseQuantity, lineAmountMinor, parseDecimalToMinor, localToday, formatMoney, MAX_INT64, addChecked } from '../domain/money'
import {
  parsePurchaseSuggestion, purchaseSuggestionPatch, applySuggestionReplaceItems,
  type PurchaseAiSuggestion, type PurchaseSuggestionPatch,
} from '../domain/ai'
import { newCommandId, shouldRetainIntent } from '../domain/commands'
import { browserSessionStorage } from '../domain/storage'
import { useI18n, type MessageKey } from '../i18n'
import { Button, CopyButton, ErrorNotice, Field, Notice, SectionCard, Sheet } from '../ui'
import { formatFileSize, inspectLocalFile, releaseInspectedFile, type InspectedFile } from '../shared/file-utils'
import { useBeforeUnload } from '../shared/use-before-unload'
import { AiConfirmSheet } from './AiConfirmSheet'
import { useWriteLock } from './WriteLock'
import { clearPurchaseDraft, readPurchaseDraft, writePurchaseDraft } from './purchase-draft'
import { findSessionDuplicates, rememberSessionPurchase } from './purchase-session'

const DEFAULT_UNIT_MARKUP = '5'

const purchaseErrorKeys: Record<string, MessageKey> = {
  store_required: 'err_store_required',
  delivery_no_required: 'err_delivery_no_required',
  delivery_no_too_long: 'err_delivery_no_too_long',
  delivery_date_invalid: 'err_delivery_date_invalid',
  accounting_date_invalid: 'err_accounting_date_invalid',
  supplier_too_long: 'err_supplier_too_long',
  freight_invalid: 'err_freight_invalid',
  material_purchase_account_invalid: 'err_material_purchase_account_invalid',
  material_purchase_clearing_account_invalid: 'err_material_purchase_clearing_account_invalid',
  attachments_too_many: 'err_attachments_too_many',
  attachment_invalid: 'err_attachment_invalid',
  items_required: 'err_items_required',
  items_too_many: 'err_items_too_many',
  item_name_required: 'err_item_name_required',
  item_name_too_long: 'err_item_name_too_long',
  item_unit_required: 'err_item_unit_required',
  item_quantity_invalid: 'err_item_quantity_invalid',
  item_price_invalid: 'err_item_price_invalid',
  markup_invalid: 'err_markup_invalid',
  item_line_zero: 'err_item_line_zero',
  total_overflow: 'err_total_overflow',
  total_zero: 'err_total_zero',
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

type ItemPreview = { ok: true; priceMinor: bigint; lineMinor: bigint } | { ok: false }

function adjustedUnitPriceMinor(item: PurchaseItemInput, scale: number): bigint | null {
  const adjusted = applyPurchaseAdjustments([item], scale)
  if (!adjusted.ok) return null
  const price = parseDecimalToMinor(adjusted.items[0]!.price, scale, { allowZero: false })
  return price.ok && price.value > 0n && price.value <= MAX_INT64 ? price.value : null
}

function previewItem(item: PurchaseItemInput, scale: number): ItemPreview {
  if (!item.unit) return { ok: false }
  const quantity = parseQuantity(item.quantity, item.unit)
  if (!quantity.ok) return { ok: false }
  const priceMinor = adjustedUnitPriceMinor(item, scale)
  if (priceMinor === null) return { ok: false }
  const line = lineAmountMinor(priceMinor, quantity.value)
  if (line <= 0n || line > MAX_INT64) return { ok: false }
  return { ok: true, priceMinor, lineMinor: line }
}

function formatOptionalNumber(value: string, scale: number, locale: string): string {
  const text = value.trim()
  if (!text) return '—'
  const parsed = parseDecimalToMinor(text, scale, { allowZero: true })
  return parsed.ok ? formatMoney(parsed.value, '', scale, locale).trimStart() : text
}

interface CreatedVoucherState {
  id: string
  number: string | null
}

interface CreatedState {
  hq: CreatedVoucherState
  store: CreatedVoucherState
  limited: boolean
}

interface PurchasePendingEntry {
  role: 'hq' | 'store'
  payload: JournalCreatePayload
}

interface PurchasePending {
  fingerprint: string
  entries: PurchasePendingEntry[]
}

function emptyPurchaseForm(timezone: string): PurchaseFormInput {
  const today = localToday(timezone)
  return {
    deliveryNo: `M-${today.replaceAll('-', '')}-${newCommandId().replaceAll('-', '').slice(0, 6).toUpperCase()}`,
    deliveryDate: today,
    accountingDate: today,
    supplier: '',
    freight: '',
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
  initialEntryMode?: PurchaseEntryMode | null
  onOpenJournal: (id: string) => void
  onOpenStorePicker: () => void
}

export function PurchasePage({ client, profile, bookId, workspace, storeUuid, initialEntryMode = null, onOpenJournal, onOpenStorePicker }: PurchaseProps) {
  const { t, locale } = useI18n()
  const book = workspace.book!
  const scale = book.scale
  const hasAudit = workspace.capabilities.includes('audit')
  const [initialDraft] = useState(() => storeUuid ? readPurchaseDraft(browserSessionStorage(), profile.uuid, bookId, storeUuid) : null)
  const [form, setForm] = useState<PurchaseFormInput>(() => {
    if (!initialDraft) return emptyPurchaseForm(book.timezone)
    const selected = new Set(initialDraft.selectedItemKeys)
    const restoreMarkup = initialDraft.entryMode === 'recognize' && initialDraft.markup.trim()
    return {
      ...initialDraft.form,
      items: initialDraft.form.items.map((item) => item.adjustment !== undefined || !restoreMarkup || !selected.has(item.key)
        ? { ...item }
        : { ...item, adjustment: initialDraft.markup }),
    }
  })
  const formRef = useRef(form)
  formRef.current = form
  const [entryMode, setEntryMode] = useState<PurchaseEntryMode>(initialEntryMode ?? initialDraft?.entryMode ?? 'manual')
  const entryModeRef = useRef(entryMode)
  entryModeRef.current = entryMode
  const [markup, setMarkup] = useState(initialDraft?.markup ?? DEFAULT_UNIT_MARKUP)
  const markupRef = useRef(markup)
  markupRef.current = markup
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set(initialDraft?.selectedItemKeys ?? []))
  const selectedKeysRef = useRef(selectedKeys)
  selectedKeysRef.current = selectedKeys
  const itemKeyRef = useRef(1)
  const [draftRestored, setDraftRestored] = useState(Boolean(initialDraft))
  const [errors, setErrors] = useState<string[]>([])
  const [sourceFiles, setSourceFiles] = useState<InspectedFile[]>([])
  const sourceRef = useRef(sourceFiles)
  sourceRef.current = sourceFiles
  const [fileError, setFileError] = useState<MessageKey | null>(null)
  const [fileBusy, setFileBusy] = useState(false)
  const [previewFile, setPreviewFile] = useState<InspectedFile | null>(null)
  const [pending, setPending] = useState<PurchasePending | null>(null)
  const [busy, setBusy] = useState(false)
  const [requestError, setRequestError] = useState<unknown>(null)
  const [phase, setPhase] = useState<'idle' | 'creating'>('idle')
  const [created, setCreated] = useState<CreatedState | null>(null)
  const [dupWarning, setDupWarning] = useState<{ session: boolean; history: boolean } | null>(null)
  const [dupAck, setDupAck] = useState(false)
  const [dupCheckedFor, setDupCheckedFor] = useState('')
  const [aiConfirmOpen, setAiConfirmOpen] = useState(false)
  const [aiError, setAiError] = useState<MessageKey | null>(null)
  const [editingItem, setEditingItem] = useState<PurchaseItemInput | null>(null)
  const [aiSuggestion, setAiSuggestion] = useState<{
    patch: PurchaseSuggestionPatch
    parsed: PurchaseAiSuggestion
    providerName: string
    model: string
    pages: number
    currency: string | null
  } | null>(initialDraft?.aiSuggestion ?? null)
  const lock = useRef(false)
  const aliveRef = useRef(true)
  const errorRef = useRef<HTMLDivElement>(null)
  const quickUploadRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      sourceRef.current.forEach((file) => releaseInspectedFile(file))
    }
  }, [])

  const locked = busy || pending !== null || fileBusy
  useWriteLock(busy || pending !== null)
  useBeforeUnload(busy || pending !== null)
  const purchaseAccountOk = materialPurchaseAccountError(workspace.accounts) === null
  const clearingAccountOk = materialPurchaseClearingAccountError(workspace.accounts) === null
  const fixedAccountsOk = purchaseAccountOk && clearingAccountOk

  useEffect(() => {
    if (!storeUuid || created) return
    const hasContent = Boolean(aiSuggestion)
      || form.items.some((item) => item.name.trim() || item.quantity.trim() || item.price.trim())
    if (!hasContent) clearPurchaseDraft(browserSessionStorage(), profile.uuid, bookId, storeUuid)
    else writePurchaseDraft(browserSessionStorage(), profile.uuid, bookId, storeUuid, {
      entryMode, markup, selectedItemKeys: [...selectedKeys], form, aiSuggestion,
    })
  }, [aiSuggestion, bookId, created, entryMode, form, markup, profile.uuid, selectedKeys, storeUuid])

  useEffect(() => {
    setDupWarning(null)
    setDupAck(false)
    setDupCheckedFor('')
  }, [form.deliveryNo, form.supplier, sourceFiles])

  const aiSourceFiles = useMemo(() => sourceFiles.map((file) => file.file), [sourceFiles])
  const showMarkup = entryMode === 'recognize' && aiSuggestion !== null
  const showRecognitionTable = entryMode === 'recognize'

  const previews = form.items.map((item) => previewItem(item, scale))
  const allItemsValid = form.items.length > 0 && previews.every((preview) => preview.ok)
  let previewItemsTotal: bigint | null = null
  if (allItemsValid) {
    previewItemsTotal = 0n
    for (const preview of previews) {
      if (!preview.ok) { previewItemsTotal = null; break }
      const next = addChecked(previewItemsTotal, preview.lineMinor)
      if (next === null) { previewItemsTotal = null; break }
      previewItemsTotal = next
    }
  }
  const freightParsed = parseDecimalToMinor(form.freight.trim() || '0', scale, { allowZero: true })
  const freightInvalid = Boolean(form.freight.trim()) && !freightParsed.ok
  const freightDisplayMinor = form.freight.trim() && freightParsed.ok ? freightParsed.value : null
  let previewGrandTotal: bigint | null = null
  if (previewItemsTotal !== null && freightParsed.ok) {
    const next = addChecked(previewItemsTotal, freightParsed.value)
    previewGrandTotal = next !== null && next > 0n ? next : null
  }
  const markupParsed = parseDecimalToMinor(markup.trim() || '0', scale, { allowZero: true })
  const markupInvalid = showMarkup && Boolean(markup.trim()) && !markupParsed.ok
  const allSelected = form.items.length > 0 && form.items.every((item) => selectedKeys.has(item.key))
  const editingPreview = editingItem ? previewItem(editingItem, scale) : null
  const editingIndex = editingItem ? form.items.findIndex((item) => item.key === editingItem.key) + 1 : 1
  const canSaveEditingItem = Boolean(editingItem && editingItem.name.trim() && editingItem.unit && editingPreview?.ok)

  const updateForm = (patch: Partial<PurchaseFormInput>) => setForm((current) => ({ ...current, ...patch }))
  const updateItem = (key: string, patch: Partial<PurchaseItemInput>) => setForm((current) => ({ ...current, items: current.items.map((item) => item.key === key ? { ...item, ...patch } : item) }))
  const unitShortLabel = (unit: PurchaseItemInput['unit']) => {
    if (unit === 'kg') return 'kg'
    if (unit === 'g') return 'g'
    if (unit === 'jin') return t('unitJinShort')
    if (unit === 'piece') return t('unitPiece')
    return '—'
  }
  const unitPriceHint = (unit: PurchaseItemInput['unit']) => {
    if (unit === 'piece') return `${book.currency} / ${t('unitPiece')}`
    if (unit === 'jin') return `${book.currency} / ${t('unitJinShort')}`
    return `${book.currency} / kg`
  }
  const quantityHint = (unit: PurchaseItemInput['unit']) => {
    if (unit === 'kg') return t('quantityHintKg')
    if (unit === 'g') return t('quantityHintG')
    if (unit === 'jin') return t('quantityHintJin')
    if (unit === 'piece') return t('quantityHintPiece')
    return undefined
  }
  const applyBatchAdjustment = (value: string) => {
    setMarkup(value)
    const adjustment = value.trim() ? value : undefined
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => selectedKeysRef.current.has(item.key) ? { ...item, adjustment } : item),
    }))
  }
  const setAllItemsSelected = (checked: boolean) => {
    const keys = form.items.map((item) => item.key)
    const adjustment = checked ? (markupRef.current.trim() || undefined) : undefined
    setSelectedKeys(new Set(checked ? keys : []))
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => ({ ...item, adjustment })),
    }))
  }
  const toggleItemSelected = (key: string, checked: boolean) => {
    setSelectedKeys((current) => {
      const next = new Set(current)
      if (checked) next.add(key)
      else next.delete(key)
      return next
    })
    updateItem(key, { adjustment: checked ? (markupRef.current.trim() || undefined) : undefined })
  }
  const openItemEditor = (key: string) => {
    if (locked) return
    const item = formRef.current.items.find((entry) => entry.key === key)
    if (item) setEditingItem({ ...item })
  }
  const saveEditingItem = () => {
    if (!editingItem || !canSaveEditingItem) return
    const adjustment = editingItem.adjustment?.trim() ?? ''
    updateItem(editingItem.key, { ...editingItem, adjustment: adjustment || undefined })
    setSelectedKeys((current) => {
      const next = new Set(current)
      if (adjustment) next.add(editingItem.key)
      else next.delete(editingItem.key)
      return next
    })
    setEditingItem(null)
    setErrors([])
  }
  const addItem = () => {
    const key = newItemKey(itemKeyRef)
    const adjustment = showMarkup ? (markupRef.current.trim() || undefined) : undefined
    setForm((current) => ({ ...current, items: [...current.items, { ...formItemBlank(key), adjustment }] }))
    if (showMarkup) setSelectedKeys((current) => new Set(current).add(key))
  }
  const removeItem = (key: string) => {
    const replacementKey = form.items.length <= 1 ? newItemKey(itemKeyRef) : null
    const adjustment = showMarkup ? (markupRef.current.trim() || undefined) : undefined
    setForm((current) => ({ ...current, items: current.items.length <= 1 ? [{ ...formItemBlank(replacementKey!), adjustment }] : current.items.filter((item) => item.key !== key) }))
    setSelectedKeys((current) => {
      const next = new Set(current)
      next.delete(key)
      if (replacementKey && showMarkup) next.add(replacementKey)
      return next
    })
  }

  async function addFiles(files: File[]) {
    setFileError(null)
    setFileBusy(true)
    let added = false
    try {
      for (const file of files) {
        if (sourceRef.current.length >= MAX_ATTACHMENTS) {
          setFileError('err_attachments_too_many')
          break
        }
        const result = await inspectLocalFile(file)
        if (!aliveRef.current) break
        if (!result.ok) { setFileError(fileRejectionKeys[result.reason]); continue }
        if (sourceRef.current.some((entry) => entry.digest === result.value.digest)) { releaseInspectedFile(result.value); continue }
        sourceRef.current = [...sourceRef.current, result.value]
        setSourceFiles(sourceRef.current)
        added = true
      }
    } finally {
      if (aliveRef.current) setFileBusy(false)
    }
    if (aliveRef.current && added) {
      setAiError(null)
      setAiConfirmOpen(true)
    }
  }

  function removeFile(file: InspectedFile) {
    if (locked) return
    releaseInspectedFile(file)
    setSourceFiles((current) => current.filter((entry) => entry.id !== file.id))
    if (previewFile?.id === file.id) setPreviewFile(null)
  }

  async function checkDuplicates(signal: AbortSignal): Promise<{ session: boolean; history: boolean }> {
    if (entryModeRef.current !== 'recognize') return { session: false, history: false }
    const digests = sourceFiles.map((file) => file.digest)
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

  function preparedPurchaseForm(): { ok: true; form: PurchaseFormInput } | { ok: false; errors: string[] } {
    const current = { ...formRef.current, items: formRef.current.items.map((item) => ({ ...item })) }
    if (entryModeRef.current !== 'recognize') return { ok: true, form: current }
    if (markupRef.current.trim() && !parseDecimalToMinor(markupRef.current, scale, { allowZero: true }).ok) {
      return { ok: false, errors: ['markup_invalid'] }
    }
    const adjusted = applyPurchaseAdjustments(current.items, scale)
    if (!adjusted.ok) return adjusted
    return { ok: true, form: { ...current, items: adjusted.items } }
  }

  function buildPurchasePair(selectedStoreUuid: string, storeForm: PurchaseFormInput): { ok: true; hq: JournalCreatePayload; store: JournalCreatePayload } | { ok: false; errors: string[] } {
    const hq = buildPurchaseDraft({
      form: { ...formRef.current, items: formRef.current.items.map((item) => ({ ...item })) },
      book,
      storeUuid: null,
      accounts: workspace.accounts,
      attachments: [],
      commandId: newCommandId(),
    })
    const store = buildPurchaseDraft({
      form: storeForm,
      book,
      storeUuid: selectedStoreUuid,
      accounts: workspace.accounts,
      attachments: [],
      commandId: newCommandId(),
    })
    if (!hq.ok || !store.ok) {
      return {
        ok: false,
        errors: [...new Set([...(hq.ok ? [] : hq.errors), ...(store.ok ? [] : store.errors)])],
      }
    }
    return { ok: true, hq: hq.payload, store: store.payload }
  }

  async function submitFresh() {
    if (lock.current || locked) return
    if (!storeUuid) { setErrors(['store_required']); return }
    setErrors([])
    setRequestError(null)
    const prepared = preparedPurchaseForm()
    if (!prepared.ok) { setErrors(prepared.errors); scrollErrors(); return }
    const precheck = buildPurchasePair(storeUuid, prepared.form)
    if (!precheck.ok) { setErrors(precheck.errors); scrollErrors(); return }
    const signature = JSON.stringify([
      formRef.current.deliveryNo.trim().toLowerCase(),
      formRef.current.supplier.trim().toLowerCase(),
      sourceFiles.map((file) => file.digest).sort(),
    ])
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
    try {
      const built = buildPurchasePair(storeUuid, prepared.form)
      if (!built.ok) { setErrors(built.errors); scrollErrors(); setPhase('idle'); lock.current = false; setBusy(false); return }
      const intent: PurchasePending = {
        fingerprint: JSON.stringify(['create-purchase-pair', built.hq, built.store]),
        entries: [
          { role: 'hq', payload: built.hq },
          { role: 'store', payload: built.store },
        ],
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

  async function sendIntent(intent: PurchasePending) {
    setBusy(true)
    setPhase('creating')
    setRequestError(null)
    let completed = 0
    try {
      const results: Array<{ role: PurchasePendingEntry['role']; detail: JournalDetail }> = []
      for (const entry of intent.entries) {
        const detail = await createJournalDraft(client, bookId, entry.payload)
        results.push({ role: entry.role, detail })
        completed += 1
      }
      const hq = results.find((entry) => entry.role === 'hq')?.detail
      const store = results.find((entry) => entry.role === 'store')?.detail
      if (!hq || !store || hq.store_uuid !== null || store.store_uuid !== storeUuid) throw new ApiError('invalid')
      if (!aliveRef.current) return
      setPending(null)
      setDupWarning(null)
      setDupAck(false)
      setDupCheckedFor('')
      if (storeUuid) clearPurchaseDraft(browserSessionStorage(), profile.uuid, bookId, storeUuid)
      setDraftRestored(false)
      const limited = !hasAudit || [hq, store].some((detail) => detail.attachments === undefined || detail.metadata === undefined)
      setCreated({
        hq: { id: hq.id, number: hq.number },
        store: { id: store.id, number: store.number },
        limited,
      })
      rememberSessionPurchase({ deliveryNo: formRef.current.deliveryNo, supplier: formRef.current.supplier, digests: sourceFiles.map((file) => file.digest), journalId: store.id })
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null
      if (completed === 0 && !shouldRetainIntent(status)) setPending(null)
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
    sourceFiles.forEach(releaseInspectedFile)
    setForm(emptyPurchaseForm(book.timezone))
    if (storeUuid) clearPurchaseDraft(browserSessionStorage(), profile.uuid, bookId, storeUuid)
    setDraftRestored(false)
    setEntryMode('manual')
    setMarkup(DEFAULT_UNIT_MARKUP)
    setSelectedKeys(new Set())
    setSourceFiles([])
    setErrors([])
    setRequestError(null)
    setCreated(null)
    setDupWarning(null)
    setDupAck(false)
    setAiSuggestion(null)
    setAiError(null)
    setEditingItem(null)
    setAiConfirmOpen(false)
    setPreviewFile(null)
  }

  function onAiResult(result: { raw: Record<string, unknown>; pages: Array<{ pageNumber: number; sourceName: string }>; providerName: string; model: string }) {
    const parsed = parsePurchaseSuggestion(result.raw)
    if (!parsed.ok) { setAiError('aiInvalidResponseError'); return }
    const patch = purchaseSuggestionPatch(parsed.value)
    setAiSuggestion({
      patch,
      parsed: parsed.value,
      providerName: result.providerName,
      model: result.model,
      pages: result.pages.length,
      currency: parsed.value.currency,
    })
    const replaced = applySuggestionReplaceItems(formRef.current, patch)
    const next = {
      ...replaced,
      freight: patch.header.freight ?? '',
      accountingDate: replaced.deliveryDate,
      items: replaced.items.map((item) => ({ ...item, adjustment: DEFAULT_UNIT_MARKUP })),
    }
    setMarkup(DEFAULT_UNIT_MARKUP)
    setForm(next)
    setSelectedKeys(new Set(next.items.map((item) => item.key)))
    setAiError(null)
    setErrors([])
  }

  function openAiConfirm() {
    if (!aiSourceFiles.length) { setAiError('aiInputRequired'); return }
    if (locked) return
    setAiError(null)
    setAiConfirmOpen(true)
  }

  if (!storeUuid) {
    return <Notice tone="warn" title={t('selectStoreFirst')} action={<Button variant="secondary" size="sm" onClick={onOpenStorePicker}>{t('selectStore')}</Button>} />
  }

  if (created) {
    return <div className="stack">
      <div className="page-heading">
        <p className="eyebrow">{t('purchase')}</p>
        <h1>{t('purchaseSuccess')}</h1>
        <p>{t('voucherEffectiveHint')}</p>
      </div>
      <SectionCard className="success-card">
        <div className="success-icon" aria-hidden="true"><CheckCircle2 size={32} /></div>
        <h2>{t('purchaseSuccess')}</h2>
        <div className="created-voucher-list">
          <div className="created-voucher-item">
            <strong>{t('hqPurchaseVoucher')}</strong>
            <dl className="breakdown-list">
              <div><dt>{t('recordId')}</dt><dd><code>{created.hq.id}</code><CopyButton value={created.hq.id} /></dd></div>
              <div><dt>{t('numberLabel')}</dt><dd>{created.hq.number ?? '—'}</dd></div>
            </dl>
          </div>
          <div className="created-voucher-item">
            <strong>{t('storeDeliveryVoucher')}</strong>
            <dl className="breakdown-list">
              <div><dt>{t('recordId')}</dt><dd><code>{created.store.id}</code><CopyButton value={created.store.id} /></dd></div>
              <div><dt>{t('numberLabel')}</dt><dd>{created.store.number ?? '—'}</dd></div>
            </dl>
          </div>
        </div>
        {created.limited && <Notice tone="warn">{t('purchaseSuccessLimited')}</Notice>}
        <div className="button-row">
          <Button onClick={() => onOpenJournal(created.store.id)}><ReceiptText size={16} aria-hidden="true" />{t('viewCreatedDraft')}</Button>
          <Button variant="secondary" onClick={resetForAnother}>{t('createAnother')}</Button>
        </div>
      </SectionCard>
    </div>
  }

  return <div className="stack purchase-page">
    <input
      ref={quickUploadRef}
      className="sr-only"
      type="file"
      tabIndex={-1}
      aria-hidden="true"
      accept="image/*"
      multiple
      disabled={locked}
      onChange={(event) => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (files.length) void addFiles(files)
      }}
    />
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

    {!purchaseAccountOk && <Notice tone="warn" title={t('materialPurchaseAccountMissingTitle')}>
      {t('materialPurchaseAccountMissingHint', { code: MATERIAL_PURCHASE_ACCOUNT_CODE })}
    </Notice>}
    {!clearingAccountOk && <Notice tone="warn" title={t('materialPurchaseClearingAccountMissingTitle')}>
      {t('materialPurchaseClearingAccountMissingHint', { code: MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE })}
    </Notice>}

    <SectionCard title={t('purchaseEntryMode')} hint={entryMode === 'manual' ? t('manualPurchaseHint') : t('uploadPurchaseHint')}>
      <div className="segmented purchase-mode-switch" role="tablist" aria-label={t('purchaseEntryMode')}>
        <button
          type="button"
          role="tab"
          className={entryMode === 'manual' ? 'active' : ''}
          aria-selected={entryMode === 'manual'}
          disabled={locked}
          onClick={() => { setEntryMode('manual'); setErrors([]); setAiError(null) }}
        >{t('purchaseManual')}</button>
        <button
          type="button"
          role="tab"
          className={entryMode === 'recognize' ? 'active' : ''}
          aria-selected={entryMode === 'recognize'}
          disabled={locked}
          onClick={() => {
            setEntryMode('recognize')
            setErrors([])
            setAiError(null)
            quickUploadRef.current?.click()
          }}
        >{t('purchaseUploadRecognize')}</button>
      </div>
    </SectionCard>

    <fieldset className="plain-fieldset" disabled={locked}>
      <SectionCard title={t('basicInfo')}>
        <Field label={t('purchaseDate')} required hint={book.timezone}>
          <input
            type="date"
            value={form.deliveryDate}
            disabled={locked}
            onChange={(event) => updateForm({ deliveryDate: event.target.value, accountingDate: event.target.value })}
          />
        </Field>
        <div className="fixed-account-list">
          <div className="fixed-account-row">
            <span>{t('materialPurchaseAccount')}</span>
            <strong>{t('materialPurchaseAccountValue', { code: MATERIAL_PURCHASE_ACCOUNT_CODE })}</strong>
          </div>
          <div className="fixed-account-row">
            <span>{t('materialPurchaseClearingAccount')}</span>
            <strong>{t('materialPurchaseClearingAccountValue', { code: MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE })}</strong>
          </div>
        </div>
      </SectionCard>

      {entryMode === 'recognize' && <SectionCard title={<><Camera size={17} aria-hidden="true" />{t('uploadPurchaseImage')}</>} hint={t('uploadPurchaseImageHint')}>
        <Notice tone="info">{t('uploadPurchaseImageNotice')}</Notice>
        <div className="file-picker-row">
          <FileButton icon={<Camera size={15} aria-hidden="true" />} accept="image/*" capture="environment" disabled={locked} onFiles={(files) => void addFiles(files)}>{t('takePhoto')}</FileButton>
          <FileButton icon={<ImagePlus size={15} aria-hidden="true" />} accept="image/*" multiple disabled={locked} onFiles={(files) => void addFiles(files)}>{t('chooseGallery')}</FileButton>
        </div>
        <p className="field-help">{t('uploadPending')} · {sourceFiles.length} / {MAX_ATTACHMENTS}</p>
        <FileList files={sourceFiles} locale={locale} disabled={locked} onPreview={setPreviewFile} onRemove={removeFile} />
        {fileBusy && <p className="inline-status" role="status"><LoaderCircle size={15} className="spin" aria-hidden="true" />{t('loading')}</p>}
        {fileError && <Notice tone="error">{t(fileError)}</Notice>}
        <div className="button-row purchase-upload-actions">
          <Button variant="secondary" disabled={locked || sourceFiles.length === 0} onClick={openAiConfirm}>
            <Sparkles size={16} aria-hidden="true" />{aiSuggestion ? t('recognizeAgain') : t('startRecognition')}
          </Button>
          {aiSuggestion && <Button variant="ghost" disabled={locked} onClick={() => { setAiSuggestion(null); setSelectedKeys(new Set()); setMarkup(DEFAULT_UNIT_MARKUP); setErrors([]) }}>{t('clearRecognition')}</Button>}
        </div>
        {aiError && <Notice tone="error">{t(aiError)}</Notice>}
        {aiSuggestion && <Notice tone="info" title={t('aiSuggestionTitle')}>
          {t('aiSourcePages', { pages: aiSuggestion.pages })} · {aiSuggestion.providerName} · {aiSuggestion.model}
          {aiSuggestion.parsed.uncertainFields.length > 0 && <p>{t('aiUncertain', { items: aiSuggestion.parsed.uncertainFields.join(', ') })}</p>}
          {aiSuggestion.currency && aiSuggestion.currency !== book.currency && <p>{t('aiCurrencyMismatch', { currency: aiSuggestion.currency, bookCurrency: book.currency })}</p>}
          <p>{t('aiAutoFilledHint')}</p>
        </Notice>}
      </SectionCard>}

      {showMarkup && <SectionCard title={t('markupSettings')} hint={t('markupSettingsHint')}>
        <Field
          label={t('unitMarkup')}
          hint={book.currency}
          error={markupInvalid ? t('err_markup_invalid') : undefined}
        >
          <input
            inputMode="decimal"
            placeholder="0"
            value={markup}
            maxLength={22}
            disabled={locked}
            onChange={(event) => applyBatchAdjustment(event.target.value)}
          />
        </Field>
        <p className="field-help">{t('markupSelectionHint')}</p>
        <p className="field-help">{t('selectedItemCount', { selected: form.items.filter((item) => selectedKeys.has(item.key)).length, total: form.items.length })}</p>
      </SectionCard>}

      <SectionCard
        title={t('items')}
        extra={<div className="purchase-items-actions">
          {showMarkup && <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={allSelected}
              disabled={locked || form.items.length === 0}
              onChange={(event) => setAllItemsSelected(event.target.checked)}
            />
            <span>{t('selectAllItems')}</span>
          </label>}
          <Button variant="secondary" size="sm" disabled={locked} onClick={addItem}><Plus size={15} aria-hidden="true" />{t('addItem')}</Button>
        </div>}
      >
        {form.items.length === 0 ? <Notice tone="info">{t('itemsEmpty')}</Notice> : showRecognitionTable ? (
          <div className="table-wrap recognition-table-wrap">
            <table className="data-table recognition-table" aria-label={t('recognitionItemsTable')}>
              <thead>
                <tr>
                  <th className="recognition-select-cell">{t('sequence')}</th>
                  <th>{t('itemName')}</th>
                  <th>{t('itemUnit')}</th>
                  <th className="num">{t('quantity')}</th>
                  <th className="num">{t('unitPrice')}</th>
                  <th className="num">{t('adjustedAmount')}</th>
                  <th className="num">{t('lineTotal')}</th>
                  <th>{t('edit')}</th>
                </tr>
              </thead>
              <tbody>
                {form.items.map((item, index) => {
                  const preview = previews[index]
                  const adjustedPriceMinor = adjustedUnitPriceMinor(item, scale)
                  const selectedForMarkup = showMarkup && selectedKeys.has(item.key)
                  return <tr key={item.key} onClick={() => openItemEditor(item.key)}>
                    <td className="recognition-select-cell" onClick={(event) => event.stopPropagation()}>
                      <div className="recognition-index-line">
                        <span className="recognition-index">{index + 1}</span>
                        {showMarkup && <input
                          type="checkbox"
                          aria-label={t('applyMarkupToItem', { n: index + 1 })}
                          checked={selectedForMarkup}
                          disabled={locked}
                          onChange={(event) => toggleItemSelected(item.key, event.target.checked)}
                        />}
                      </div>
                    </td>
                    <td><strong>{item.name.trim() || '—'}</strong></td>
                    <td>{unitShortLabel(item.unit)}</td>
                    <td className="num">{item.quantity.trim() || '—'}</td>
                    <td className="num">{formatOptionalNumber(item.price, book.scale, locale)}</td>
                    <td className="num">{adjustedPriceMinor !== null ? formatMoney(adjustedPriceMinor, '', book.scale, locale).trimStart() : '—'}</td>
                    <td className="num"><strong>{preview.ok ? formatMoney(preview.lineMinor, book.currency, book.scale, locale) : '—'}</strong></td>
                    <td className="recognition-edit-cell">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={locked}
                        onClick={(event) => { event.stopPropagation(); openItemEditor(item.key) }}
                      ><Pencil size={14} aria-hidden="true" />{t('edit')}</Button>
                    </td>
                  </tr>
                })}
              </tbody>
              <tfoot>
                <tr className="recognition-freight-row">
                  <td className="recognition-select-cell"><span className="recognition-index">—</span></td>
                  <td><strong>{t('freight')}</strong></td>
                  <td>—</td>
                  <td className="num">1</td>
                  <td className="num">
                    <input
                      className="recognition-freight-input"
                      aria-label={t('freight')}
                      aria-invalid={freightInvalid}
                      inputMode="decimal"
                      placeholder="0"
                      value={form.freight}
                      maxLength={22}
                      disabled={locked}
                      onChange={(event) => updateForm({ freight: event.target.value })}
                    />
                  </td>
                  <td className="num">{freightDisplayMinor !== null ? formatMoney(freightDisplayMinor, '', book.scale, locale).trimStart() : '—'}</td>
                  <td className="num"><strong>{freightDisplayMinor !== null ? formatMoney(freightDisplayMinor, book.currency, book.scale, locale) : '—'}</strong></td>
                  <td />
                </tr>
              </tfoot>
            </table>
            {freightInvalid && <p className="field-error recognition-freight-error" role="alert">{t('err_freight_invalid')}</p>}
          </div>
        ) : <div className="item-list">
          {form.items.map((item, index) => {
            const preview = previews[index]
            return <article className="item-card" key={item.key}>
              <header className="item-head">
                <div className="item-head-main">
                  <strong>{t('itemNumber', { n: index + 1 })}</strong>
                </div>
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
                    <option value="jin">{t('unitJin')}</option>
                    <option value="piece">{t('unitPiece')}</option>
                  </select>
                </Field>
                <Field label={t('quantity')} required hint={quantityHint(item.unit)}>
                  <input inputMode={item.unit === 'piece' || item.unit === 'g' ? 'numeric' : 'decimal'} value={item.quantity} maxLength={16} disabled={locked} onChange={(event) => updateItem(item.key, { quantity: event.target.value })} />
                </Field>
                <Field label={t('unitPrice')} hint={unitPriceHint(item.unit)} required className="span-2">
                  <input inputMode="decimal" value={item.price} maxLength={22} disabled={locked} onChange={(event) => updateItem(item.key, { price: event.target.value })} />
                </Field>
                <div className="line-preview span-2">
                  <span>{t('lineTotal')}</span>
                  <strong>{preview.ok ? formatMoney(preview.lineMinor, book.currency, book.scale, locale) : '—'}</strong>
                </div>
              </div>
            </article>
          })}
          <article className="item-card purchase-freight-card">
            <div className="form-grid two">
              <Field label={t('freight')} hint={book.currency} error={freightInvalid ? t('err_freight_invalid') : undefined} className="span-2">
                <input
                  inputMode="decimal"
                  placeholder="0"
                  value={form.freight}
                  maxLength={22}
                  disabled={locked}
                  onChange={(event) => updateForm({ freight: event.target.value })}
                />
              </Field>
              <div className="line-preview span-2">
                <span>{t('lineTotal')}</span>
                <strong>{freightDisplayMinor !== null ? formatMoney(freightDisplayMinor, book.currency, book.scale, locale) : '—'}</strong>
              </div>
            </div>
          </article>
        </div>}
      </SectionCard>

      <SectionCard title={t('sumLines')}>
        <div className="totals-block">
          <div><span>{t('sumLines')}</span><strong>{previewItemsTotal !== null ? formatMoney(previewItemsTotal, book.currency, book.scale, locale) : '—'}</strong></div>
          <div className="grand"><span>{t('storeTotalLabel')}</span><strong>{previewGrandTotal !== null ? formatMoney(previewGrandTotal, book.currency, book.scale, locale) : '—'}</strong></div>
        </div>
      </SectionCard>
    </fieldset>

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
      {phase === 'creating' && <span className="inline-status" role="status"><LoaderCircle size={16} className="spin" aria-hidden="true" />{t('creatingDraft')}</span>}
      {!pending && <Button size="lg" loading={busy && phase !== 'idle'} disabled={locked || !fixedAccountsOk || markupInvalid || freightInvalid || Boolean(dupWarning && !dupAck)} onClick={() => void submitFresh()}>
        <Save size={17} aria-hidden="true" />{t('savePurchaseDraft')}
      </Button>}
      {pending && <Button size="lg" loading={busy} onClick={() => void retryPending()}><Save size={17} aria-hidden="true" />{t('retrySameRequest')}</Button>}
    </div>

    <AiConfirmSheet open={aiConfirmOpen} onClose={() => setAiConfirmOpen(false)} sourceFiles={aiSourceFiles} type="purchase" onResult={onAiResult} />

    <Sheet
      open={editingItem !== null}
      onClose={() => setEditingItem(null)}
      title={t('editItemTitle', { n: editingIndex || 1 })}
      locked={locked}
      className="item-edit-sheet"
      footer={editingItem ? <>
        <Button variant="danger" size="sm" disabled={locked} onClick={() => { removeItem(editingItem.key); setEditingItem(null) }}><Trash2 size={14} aria-hidden="true" />{t('removeItem')}</Button>
        <Button variant="secondary" disabled={locked} onClick={() => setEditingItem(null)}>{t('cancel')}</Button>
        <Button disabled={locked || !canSaveEditingItem} onClick={saveEditingItem}>{t('saveItemEdit')}</Button>
      </> : undefined}
    >
      {editingItem && <div className="form-grid two item-edit-form">
        <Field label={t('itemName')} required className="span-2">
          <input
            value={editingItem.name}
            maxLength={160}
            disabled={locked}
            onChange={(event) => setEditingItem((current) => current ? { ...current, name: event.target.value } : current)}
          />
        </Field>
        <Field label={t('itemUnit')} required>
          <select
            value={editingItem.unit}
            disabled={locked}
            onChange={(event) => setEditingItem((current) => current ? { ...current, unit: event.target.value as PurchaseItemInput['unit'] } : current)}
          >
            <option value="">{t('chooseUnit')}</option>
            <option value="kg">{t('unitKg')}</option>
            <option value="g">{t('unitG')}</option>
            <option value="jin">{t('unitJin')}</option>
            <option value="piece">{t('unitPiece')}</option>
          </select>
        </Field>
        <Field label={t('quantity')} required hint={quantityHint(editingItem.unit)}>
          <input
            inputMode={editingItem.unit === 'piece' || editingItem.unit === 'g' ? 'numeric' : 'decimal'}
            value={editingItem.quantity}
            maxLength={16}
            disabled={locked}
            onChange={(event) => setEditingItem((current) => current ? { ...current, quantity: event.target.value } : current)}
          />
        </Field>
        <Field label={t('unitPrice')} required hint={unitPriceHint(editingItem.unit)}>
          <input
            inputMode="decimal"
            value={editingItem.price}
            maxLength={22}
            disabled={locked}
            onChange={(event) => setEditingItem((current) => current ? { ...current, price: event.target.value } : current)}
          />
        </Field>
        <Field label={t('adjustmentAmount')} hint={t('adjustmentHint')}>
          <input
            inputMode="decimal"
            placeholder="0"
            value={editingItem.adjustment ?? ''}
            maxLength={22}
            disabled={locked}
            onChange={(event) => setEditingItem((current) => current ? { ...current, adjustment: event.target.value } : current)}
          />
        </Field>
        <div className="line-preview span-2">
          <span>{t('priceWithMarkup')}</span>
          <strong>{editingPreview?.ok ? formatMoney(editingPreview.priceMinor, book.currency, book.scale, locale) : '—'}</strong>
        </div>
        <div className="line-preview span-2">
          <span>{t('lineTotal')}</span>
          <strong>{editingPreview?.ok ? formatMoney(editingPreview.lineMinor, book.currency, book.scale, locale) : '—'}</strong>
        </div>
      </div>}
    </Sheet>

    <Sheet open={previewFile !== null} onClose={() => setPreviewFile(null)} title={previewFile?.name ?? t('previewAttach')} className="preview-sheet">
      {previewFile && <div className="preview-body">
        {previewFile.kind === 'pdf' ? (previewFile.objectUrl ? <iframe title={previewFile.name} src={previewFile.objectUrl} className="pdf-preview" /> : <Notice tone="warn">{t('fileUnsupported')}</Notice>)
          : previewFile.objectUrl ? <img src={previewFile.objectUrl} alt={previewFile.name} className="image-preview" /> : <Notice tone="warn">{t('fileUnsupported')}</Notice>}
      </div>}
    </Sheet>
  </div>
}

function FileList({ files, locale, disabled, onPreview, onRemove }: {
  files: InspectedFile[]
  locale: string
  disabled: boolean
  onPreview: (file: InspectedFile) => void
  onRemove: (file: InspectedFile) => void
}) {
  const { t } = useI18n()
  if (files.length === 0) return null
  return <ul className="file-list">
    {files.map((file) => (
      <li key={file.id} className="file-row">
        <span className="file-kind" aria-hidden="true">{file.kind === 'pdf' ? <FileText size={19} /> : <FileImage size={19} />}</span>
        <div className="file-meta">
          <strong>{file.name}</strong>
          <small>{formatFileSize(file.size, locale)} · {t('purchaseImageAttachment')}</small>
        </div>
        <div className="file-actions">
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onPreview(file)}>{t('previewAttach')}</Button>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onRemove(file)}><Trash2 size={14} aria-hidden="true" />{t('removeFile')}</Button>
        </div>
      </li>
    ))}
  </ul>
}
