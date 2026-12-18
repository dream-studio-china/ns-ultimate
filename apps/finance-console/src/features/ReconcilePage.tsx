import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Calculator, Camera, CheckCircle2, FileImage, FileText, ImagePlus, LoaderCircle, Scale, Sparkles, Trash2 } from 'lucide-react'
import type { ApiClient } from '../api/client'
import { ApiError } from '../api/client'
import { createJournalDraft, loadAllJournalDetails, readJournal } from '../api/finance'
import { uploadShareableAttachment, currentBaseOrigin, trustedAttachmentOrigins } from '../api/media'
import { readLocalMapping, writeLocalMapping } from '../api/mapping-settings'
import { ACCEPT_ATTRIBUTE, MAX_ATTACHMENTS, type FileRejection } from '../domain/files'
import { settlementMappingValid, type AccountMapping, type FinanceWorkspace, type JournalCreatePayload, type JournalDetail } from '../domain/ledger'
import { formatDisplayDate, formatMoney, formatQuantity, isIsoDate, localToday, minorToDecimal, monthStart, parseDecimalToMinor } from '../domain/money'
import {
  analyzeStorePeriod, evaluateReceiptSuggestion, evaluateSettlement, matchStatementToPurchases, maxDeductionFor, pruneReviews,
  quantitySummary, receiptPeriodState, settlementDraftFromEvaluation, type AnalyzedPeriod, type DocumentReview, type PurchaseEntry,
  type SettlementFormInput, type SettlementReceiptRecord, type StatementSuggestion,
} from '../domain/reconciliation'
import { parseAccountSuggestion, parseReceiptSuggestion, parseStatementSuggestion, type AiAccountSuggestion, type ReceiptAiSuggestion } from '../domain/ai'
import { newCommandId, shouldRetainIntent, type PendingIntent } from '../domain/commands'
import { browserStorage, type KeyValueStorage } from '../domain/storage'
import { useI18n, type MessageKey } from '../i18n'
import { Button, EmptyState, ErrorNotice, Field, LoadingState, Notice, SectionCard, Sheet } from '../ui'
import { formatFileSize, inspectLocalFile, releaseInspectedFile, type InspectedFile } from '../shared/file-utils'
import { errorInfo } from '../shared/errors'
import { useBeforeUnload } from '../shared/use-before-unload'
import { MappingSheet } from './MappingSheet'
import { AiConfirmSheet, type AiRecognitionResult } from './AiConfirmSheet'
import { loadAiHistoryContext } from './ai-history'
import { useWriteLock } from './WriteLock'

interface ReceiptCreated {
  id: string
  limited: boolean
}

const blockerKeys: Record<string, MessageKey> = {
  invalid_period: 'settle_invalid_period',
  source_required: 'settle_source_required',
  purchase_anomalies: 'settle_purchase_anomalies',
  purchase_incomplete: 'settle_purchase_incomplete',
  purchase_net_negative: 'settle_purchase_net_negative',
  pending_drafts: 'settle_pending_drafts',
  unclassified_review: 'settle_unclassified_review',
  mapping_invalid: 'settle_mapping_invalid',
  collections_invalid: 'settle_collections_invalid',
  carry_invalid: 'settle_carry_invalid',
  paid_before_invalid: 'settle_paid_before_invalid',
  paid_before_unchecked: 'settle_paid_before_unchecked',
  deduction_required: 'settle_deduction_required',
  deduction_invalid: 'settle_deduction_invalid',
  deduction_exceeds: 'settle_deduction_exceeds',
  amount_overflow: 'settle_amount_overflow',
  deducted_exceeds_period_purchases: 'settle_deducted_exceeds_period_purchases',
  reference_required: 'settle_reference_required',
  payment_date_invalid: 'settle_payment_date_invalid',
  payment_date_future: 'settle_payment_date_future',
  payment_date_before_opening: 'settle_payment_date_before_opening',
  payment_period_not_open: 'settle_payment_period_not_open',
  receipt_attachment_required: 'settle_receipt_attachment_required',
  purchase_unreviewed: 'settle_purchase_unreviewed',
  purchase_difference: 'settle_purchase_difference',
  settlement_period_overlap: 'settle_settlement_period_overlap',
  settlement_reference_duplicate: 'settle_settlement_reference_duplicate',
  net_not_payable: 'settle_net_not_payable',
  purchase_allocations_missing: 'settle_purchase_allocations_missing',
  reference_too_long: 'settle_reference_too_long',
  settlement_scan_incomplete: 'settlementScanIncomplete',
  settlement_incomplete_data: 'settle_purchase_incomplete',
  receipt_ai_mismatch: 'receiptAiMismatchBlocked',
  invalid_input: 'invalidInput',
  save_failed: 'saveFailed',
}

const reasonKeys: Record<string, MessageKey> = {
  receipt_status_not_succeeded: 'receiptStatusNotSucceeded',
  receipt_currency_mismatch: 'receiptCurrencyMismatch',
  receipt_amount_invalid: 'receiptAmountInvalid',
  receipt_amount_mismatch: 'receiptAmountMismatch',
  receipt_date_invalid: 'receiptDateInvalid',
  receipt_reference_missing: 'receiptReferenceMissing',
}

const fileRejectionKeys: Record<FileRejection, MessageKey> = {
  file_empty: 'fileEmpty',
  file_too_large: 'fileTooLarge',
  file_type_unsupported: 'fileUnsupported',
  heic_unsupported: 'heicUnsupported',
  file_decode_failed: 'fileDecodeFailed',
}

function blockerKey(code: string): MessageKey {
  return blockerKeys[code] ?? 'saveFailed'
}

function deductionKey(purchase: { id: string; revision: number }): string {
  return `${purchase.id}:${purchase.revision}`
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
    <button type="button" className="btn btn-secondary btn-sm file-btn" disabled={disabled} onClick={() => inputRef.current?.click()}>{icon}{children}</button>
    <input ref={inputRef} className="sr-only" type="file" tabIndex={-1} aria-hidden="true" accept={accept} {...(capture ? { capture } : {})} {...(multiple ? { multiple: true } : {})} onChange={(event) => {
      const files = Array.from(event.target.files ?? [])
      event.target.value = ''
      if (files.length) onFiles(files)
    }} />
  </>
}

interface ReconcileProps {
  client: ApiClient
  profile: { uuid: string }
  bookId: number
  workspace: FinanceWorkspace
  storeUuid: string | null
  dataVersion: number
  onOpenJournal: (id: string) => void
  onOpenStorePicker: () => void
  storage?: KeyValueStorage | null
}

export function ReconcilePage({ client, profile, bookId, workspace, storeUuid, dataVersion, onOpenJournal, onOpenStorePicker, storage = browserStorage() }: ReconcileProps) {
  const { t, locale } = useI18n()
  const book = workspace.book!
  const scale = book.scale
  const today = useMemo(() => localToday(book.timezone), [book.timezone])
  const hasAudit = workspace.capabilities.includes('audit')
  const hasDraft = workspace.capabilities.includes('draft')

  const [periodDraft, setPeriodDraft] = useState({ from: monthStart(today), to: today })
  const [period, setPeriod] = useState({ from: monthStart(today), to: today })
  const [periodError, setPeriodError] = useState<MessageKey | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [analysis, setAnalysis] = useState<AnalyzedPeriod | null>(null)
  const [existingReceipts, setExistingReceipts] = useState<SettlementReceiptRecord[]>([])
  const [incomplete, setIncomplete] = useState(false)
  const [scanIncomplete, setScanIncomplete] = useState(false)
  const [tooMany, setTooMany] = useState(false)
  const [reviews, setReviews] = useState<Record<string, DocumentReview>>({})
  const [reportInputs, setReportInputs] = useState<Record<string, { reportedQuantity: string; reportedAmount: string; reason: string }>>({})
  const [reviewPruned, setReviewPruned] = useState(false)
  const loadedFingerprint = useRef('')

  const [sourceId, setSourceId] = useState('')
  const [collections, setCollections] = useState('')
  const [carry, setCarry] = useState('')
  const [paidBefore, setPaidBefore] = useState('')
  const [paidBeforeChecked, setPaidBeforeChecked] = useState(false)
  const [unclassifiedAck, setUnclassifiedAck] = useState(false)
  const [deductions, setDeductions] = useState<Record<string, string>>({})
  const [mapping, setMapping] = useState<Partial<AccountMapping> | null>(() => readLocalMapping(storage, profile.uuid, bookId, book.currency))
  const [mappingOpen, setMappingOpen] = useState(false)
  const [mappingSaved, setMappingSaved] = useState(false)
  const [storageFailed, setStorageFailed] = useState(false)

  const [statementFiles, setStatementFiles] = useState<InspectedFile[]>([])
  const [statementFileError, setStatementFileError] = useState<MessageKey | null>(null)
  const [statementBusy, setStatementBusy] = useState(false)
  const [statementAiOpen, setStatementAiOpen] = useState(false)
  const [statementError, setStatementError] = useState<MessageKey | null>(null)
  const [statementResult, setStatementResult] = useState<{ suggestion: StatementSuggestion; match: ReturnType<typeof matchStatementToPurchases>; providerName: string; model: string; pages: number } | null>(null)
  const [statementApplied, setStatementApplied] = useState<number | null>(null)

  const [receiptFiles, setReceiptFiles] = useState<InspectedFile[]>([])
  const [receiptFileError, setReceiptFileError] = useState<MessageKey | null>(null)
  const [receiptFileBusy, setReceiptFileBusy] = useState(false)
  const [receiptUploads, setReceiptUploads] = useState<Record<string, { status: 'uploading' | 'done' | 'failed'; url?: string }>>({})
  const [receiptUploadError, setReceiptUploadError] = useState<unknown>(null)
  const [receiptUploadNotice, setReceiptUploadNotice] = useState<'uploadFailed' | 'uploadPartial' | null>(null)
  const [receiptAiOpen, setReceiptAiOpen] = useState(false)
  const [receiptAiError, setReceiptAiError] = useState<MessageKey | null>(null)
  const [receiptAccountAdopted, setReceiptAccountAdopted] = useState(false)
  const [receiptAi, setReceiptAi] = useState<{
    suggestion: ReceiptAiSuggestion
    providerName: string
    model: string
    accountSuggestion?: AiAccountSuggestion | null
    historyCount?: number
  } | null>(null)
  const [differenceErrorId, setDifferenceErrorId] = useState<string | null>(null)
  const [paymentDate, setPaymentDate] = useState(today)
  const [reference, setReference] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmChecked, setConfirmChecked] = useState(false)
  const [receiptBusy, setReceiptBusy] = useState(false)
  const [receiptError, setReceiptError] = useState<unknown>(null)
  const [receiptPending, setReceiptPending] = useState<PendingIntent<JournalCreatePayload> | null>(null)
  const [receiptCreated, setReceiptCreated] = useState<ReceiptCreated | null>(null)
  const loadReceiptHistory = useCallback((signal: AbortSignal) => storeUuid
    ? loadAiHistoryContext(client, bookId, storeUuid, { templates: ['store_settlement_receipt'], signal })
    : Promise.resolve([]), [bookId, client, storeUuid])
  const receiptLock = useRef(false)
  useWriteLock(receiptBusy || receiptPending !== null)
  useBeforeUnload(receiptBusy || receiptPending !== null)
  const aliveRef = useRef(true)
  const statementRef = useRef(statementFiles)
  statementRef.current = statementFiles
  const receiptRef = useRef(receiptFiles)
  receiptRef.current = receiptFiles
  const requestSeq = useRef(0)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      statementRef.current.forEach(releaseInspectedFile)
      receiptRef.current.forEach(releaseInspectedFile)
    }
  }, [])

  const resetTransient = useCallback(() => {
    setReviews({})
    setReportInputs({})
    setReviewPruned(false)
    setSourceId('')
    setCollections('')
    setCarry('')
    setPaidBefore('')
    setPaidBeforeChecked(false)
    setUnclassifiedAck(false)
    setDeductions({})
    setPaymentDate(today)
    setReference('')
    setReceiptAi(null)
    setReceiptAiError(null)
    setReceiptError(null)
    setReceiptUploadError(null)
    setReceiptUploadNotice(null)
    setStatementResult(null)
    setStatementError(null)
    setStatementApplied(null)
    setReceiptCreated(null)
    setConfirmOpen(false)
    setReceiptPending(null)
    loadedFingerprint.current = ''
  }, [today])

  const applyPeriod = () => {
    if (!isIsoDate(periodDraft.from) || !isIsoDate(periodDraft.to) || periodDraft.from > periodDraft.to) { setPeriodError('dateRangeInvalid'); return }
    setPeriodError(null)
    setPeriod({ ...periodDraft })
    resetTransient()
  }

  useEffect(() => {
    if (!storeUuid || !hasAudit) return
    const controller = new AbortController()
    const sequence = ++requestSeq.current
    setLoading(true)
    setLoadError(null)
    setTooMany(false)
    setScanIncomplete(false)
    setIncomplete(false)
    const load = async () => {
      const baseOptions = { signal: controller.signal, concurrency: 4, maxRows: 2000 }
      const periodLoaded = await loadAllJournalDetails(client, bookId, storeUuid, { from: period.from, to: period.to }, baseOptions)
      if (controller.signal.aborted || sequence !== requestSeq.current) return
      if (periodLoaded.tooMany) {
        setTooMany(true)
        setAnalysis(null)
        setExistingReceipts([])
        setIncomplete(true)
        setScanIncomplete(true)
        return
      }
      const details: JournalDetail[] = [...periodLoaded.details]
      const known = new Set(details.map((detail) => detail.id))
      const missingOriginals = details.filter((detail) => detail.reversal_of && !known.has(detail.reversal_of)).map((detail) => detail.reversal_of!)
      for (const originalId of [...new Set(missingOriginals)]) {
        try {
          const original = await readJournal(client, bookId, originalId, { signal: controller.signal })
          if (controller.signal.aborted) return
          if (original.store_uuid === undefined || original.store_uuid !== storeUuid) continue
          if (!known.has(original.id)) { known.add(original.id); details.push(original) }
        } catch (error) {
          if (error instanceof ApiError && (error.kind === 'aborted' || error.kind === 'unauthorized')) throw error
          // Missing originals become anomaly records in analyzeStorePeriod.
        }
      }
      const analyzed = analyzeStorePeriod(details, {
        from: period.from, to: period.to, storeUuid,
        trustedOrigins: trustedAttachmentOrigins(), baseOrigin: currentBaseOrigin(),
      })
      // Scan historic receipts for overlap/reference checks. Payment dates cannot be in the future.
      let scanReceipts: SettlementReceiptRecord[] = []
      let scanBad = !periodLoaded.complete
      const scanFrom = book.opening_date <= period.to ? book.opening_date : period.from
      const scanTo = '9999-12-31'
      try {
        const scanned = await loadAllJournalDetails(client, bookId, storeUuid, { from: scanFrom, to: scanTo }, baseOptions)
        if (controller.signal.aborted || sequence !== requestSeq.current) return
        if (scanned.tooMany) scanBad = true
        else {
          const scanAnalysis = analyzeStorePeriod([...scanned.details], {
            from: scanFrom, to: scanTo, storeUuid,
            trustedOrigins: trustedAttachmentOrigins(), baseOrigin: currentBaseOrigin(),
          })
          // analyzeStorePeriod collects valid draft and posted settlement receipts even if another
          // journal in the scanned range is anomalous.
          scanReceipts = scanAnalysis.settlementReceipts
          if (!scanned.complete) scanBad = true
        }
      } catch (error) {
        if (error instanceof ApiError && (error.kind === 'aborted' || error.kind === 'unauthorized')) throw error
        scanBad = true
      }
      if (controller.signal.aborted || sequence !== requestSeq.current) return
      setAnalysis(analyzed)
      setExistingReceipts([...scanReceipts, ...analyzed.settlementReceipts].filter((entry, index, list) => list.findIndex((other) => other.journalId === entry.journalId) === index))
      setIncomplete(!periodLoaded.complete)
      setScanIncomplete(scanBad)
      setDeductions((current) => {
        const next: Record<string, string> = {}
        for (const purchase of analyzed.purchases) {
          next[deductionKey(purchase)] = current[deductionKey(purchase)] ?? '0'
        }
        return next
      })
    }
    void load().catch((error: unknown) => {
      if (controller.signal.aborted || sequence !== requestSeq.current) return
      setLoadError(error)
      setAnalysis(null)
    }).finally(() => {
      if (!controller.signal.aborted && sequence === requestSeq.current) setLoading(false)
    })
    return () => { controller.abort() }
  }, [book.opening_date, bookId, client, dataVersion, hasAudit, period.from, period.to, reloadNonce, storeUuid, today])

  useEffect(() => {
    if (!analysis) return
    setReviews((current) => {
      const next = pruneReviews(current, analysis.purchases)
      if (Object.keys(next).length !== Object.keys(current).length) setReviewPruned(true)
      return next
    })
    if (loadedFingerprint.current && loadedFingerprint.current !== analysis.fingerprint) setUnclassifiedAck(false)
    loadedFingerprint.current = analysis.fingerprint
  }, [analysis])

  function saveMapping(next: AccountMapping) {
    const ok = writeLocalMapping(storage, profile.uuid, bookId, book.currency, next)
    setStorageFailed(!ok)
    setMapping(next)
    setMappingSaved(true)
    setMappingOpen(false)
  }

  async function addStatementFiles(files: File[]) {
    setStatementFileError(null)
    setStatementBusy(true)
    try {
      for (const file of files) {
        if (statementRef.current.length >= 8) { setStatementFileError('err_attachments_too_many'); break }
        const result = await inspectLocalFile(file)
        if (!aliveRef.current) return
        if (!result.ok) { setStatementFileError(fileRejectionKeys[result.reason]); continue }
        if (statementRef.current.some((entry) => entry.digest === result.value.digest)) { releaseInspectedFile(result.value); continue }
        statementRef.current = [...statementRef.current, result.value]
        setStatementFiles(statementRef.current)
      }
    } finally {
      if (aliveRef.current) setStatementBusy(false)
    }
  }

  async function addReceiptFiles(files: File[]) {
    setReceiptFileError(null)
    setReceiptFileBusy(true)
    try {
      for (const file of files) {
        if (receiptRef.current.length >= MAX_ATTACHMENTS) { setReceiptFileError('err_attachments_too_many'); break }
        const result = await inspectLocalFile(file)
        if (!aliveRef.current) return
        if (!result.ok) { setReceiptFileError(fileRejectionKeys[result.reason]); continue }
        if (receiptRef.current.some((entry) => entry.digest === result.value.digest)) { releaseInspectedFile(result.value); continue }
        receiptRef.current = [...receiptRef.current, result.value]
        setReceiptFiles(receiptRef.current)
      }
    } finally {
      if (aliveRef.current) setReceiptFileBusy(false)
    }
  }

  function removeStatementFile(file: InspectedFile) {
    releaseInspectedFile(file)
    statementRef.current = statementRef.current.filter((entry) => entry.id !== file.id)
    setStatementFiles(statementRef.current)
    setStatementResult(null)
  }

  function removeReceiptFile(file: InspectedFile) {
    if (receiptBusy || receiptPending) return
    releaseInspectedFile(file)
    receiptRef.current = receiptRef.current.filter((entry) => entry.id !== file.id)
    setReceiptFiles(receiptRef.current)
    setReceiptUploads((current) => {
      const next = { ...current }
      delete next[file.id]
      return next
    })
    setReceiptAi(null)
  }

  const reportFor = (docId: string) => reportInputs[docId] ?? { reportedQuantity: '', reportedAmount: '', reason: '' }
  const setReportField = (docId: string, field: 'reportedQuantity' | 'reportedAmount' | 'reason', value: string) => {
    if (differenceErrorId === docId) setDifferenceErrorId(null)
    setReportInputs((current) => ({ ...current, [docId]: { ...(current[docId] ?? { reportedQuantity: '', reportedAmount: '', reason: '' }), [field]: value } }))
    setReviews((current) => {
      if (!current[docId]) return current
      const next = { ...current }
      delete next[docId]
      return next
    })
  }
  const markMatched = (purchase: PurchaseEntry) => {
    const qty = quantitySummary(purchase, locale)
    const amount = minorToDecimal(purchase.totalMinor, scale)
    setReportInputs((current) => ({ ...current, [purchase.id]: { reportedQuantity: qty, reportedAmount: amount, reason: '' } }))
    setReviews((current) => ({ ...current, [purchase.id]: { docId: purchase.id, revision: purchase.revision, status: 'matched', reportedQuantity: qty, reportedAmount: amount, reason: '' } }))
    setReviewPruned(false)
  }
  const markDifference = (purchase: PurchaseEntry) => {
    const report = reportFor(purchase.id)
    if (!report.reason.trim()) {
      setReviews((current) => {
        const next = { ...current }
        delete next[purchase.id]
        return next
      })
      setDifferenceErrorId(purchase.id)
      setReviewPruned(false)
      return
    }
    setDifferenceErrorId(null)
    setReviews((current) => ({ ...current, [purchase.id]: { docId: purchase.id, revision: purchase.revision, status: 'difference', ...report } }))
    setReviewPruned(false)
  }

  function applyStatement() {
    if (!statementResult || !analysis) return
    let changed = 0
    const next = { ...reportInputs }
    for (const [docId, match] of Object.entries(statementResult.match.matches)) {
      const existing = next[docId] ?? { reportedQuantity: '', reportedAmount: '', reason: '' }
      const updated = {
        ...existing,
        reportedQuantity: existing.reportedQuantity.trim() ? existing.reportedQuantity : match.reportedQuantity,
        reportedAmount: existing.reportedAmount.trim() ? existing.reportedAmount : match.reportedAmount,
      }
      if (updated.reportedQuantity !== existing.reportedQuantity || updated.reportedAmount !== existing.reportedAmount) changed += 1
      next[docId] = updated
    }
    setReportInputs(next)
    setStatementApplied(changed)
    setReviews((current) => {
      const reviewsNext = { ...current }
      for (const docId of Object.keys(statementResult.match.matches)) delete reviewsNext[docId]
      return reviewsNext
    })
  }

  function onStatementResult(result: AiRecognitionResult) {
    if (!analysis) return
    const parsed = parseStatementSuggestion(result.raw)
    if (!parsed.ok) { setStatementError('aiInvalidResponseError'); return }
    const match = matchStatementToPurchases(parsed.value, analysis.purchases.filter((purchase) => !purchase.reversedBy), scale)
    setStatementResult({ suggestion: parsed.value, match, providerName: result.providerName, model: result.model, pages: result.pages.length })
    setStatementError(null)
    setStatementApplied(null)
  }

  function onReceiptResult(result: AiRecognitionResult) {
    if (!analysis) return
    const parsed = parseReceiptSuggestion(result.raw)
    if (!parsed.ok) { setReceiptAiError('aiInvalidResponseError'); return }
    const expected = calculation && calculation.net > 0n ? calculation.net : null
    if (expected === null) { setReceiptAiError('receiptNoExpectedNet'); return }
    const history = result.history ?? []
    const accountSuggestion = parseAccountSuggestion(result.raw, workspace.accounts, history.map((entry) => entry.id))
    setReceiptAi({ suggestion: parsed.value, providerName: result.providerName, model: result.model, accountSuggestion, historyCount: history.length })
    setReceiptAiError(null)
    setReceiptAccountAdopted(false)
    if (parsed.value.paymentDate && isIsoDate(parsed.value.paymentDate)) setPaymentDate(parsed.value.paymentDate)
    if (parsed.value.reference) setReference(parsed.value.reference)
  }

  function buildInputs(): SettlementFormInput {
    const deductionMap: Record<string, string> = {}
    if (analysis) {
      for (const purchase of analysis.purchases) deductionMap[purchase.id] = purchase.reversedBy ? '0' : (deductions[deductionKey(purchase)] ?? '0')
    }
    return {
      from: period.from, to: period.to, sourceId, collections, carry, paidBefore,
      deductions: deductionMap, reference, paymentDate,
      eChecked: paidBeforeChecked,
      unclassifiedAcknowledged: unclassifiedAck,
    }
  }

  const baseEvaluation = useMemo(() => {
    if (!analysis || !storeUuid) {
      return { blockers: ['purchase_incomplete'], calculation: null, allocations: [], deducted: null, paymentsTotal: null }
    }
    const inputs = buildInputs()
    const evaluation = evaluateSettlement({
      analysis,
      inputs,
      book,
      accounts: workspace.accounts,
      mapping,
      existingReceipts,
      reviews,
      periodState: receiptPeriodState(book, workspace.periods, paymentDate),
      today,
      hasSharedReceipt: receiptFiles.length > 0 && receiptFiles.length <= MAX_ATTACHMENTS,
    })
    const blockers = [...evaluation.blockers]
    if (tooMany || incomplete) blockers.push('settlement_incomplete_data')
    if (scanIncomplete) blockers.push('settlement_scan_incomplete')
    return { ...evaluation, blockers: [...new Set(blockers)] }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, book, carry, collections, deductions, existingReceipts, incomplete, mapping, paidBefore, paidBeforeChecked, paymentDate, period.from, period.to, receiptFiles, reference, reviews, scanIncomplete, sourceId, storeUuid, today, tooMany, unclassifiedAck, workspace.accounts, workspace.periods])
  const calculation = baseEvaluation.calculation
  const receiptAiCheck = useMemo(() => receiptAi && calculation && calculation.net > 0n
    ? evaluateReceiptSuggestion(receiptAi.suggestion, calculation.net, book.currency, scale)
    : null, [book.currency, calculation, receiptAi, scale])
  const blockers = useMemo(() => {
    const list = [...baseEvaluation.blockers]
    if (receiptAi && (!receiptAiCheck || !receiptAiCheck.ok)) list.push('receipt_ai_mismatch')
    return [...new Set(list)]
  }, [baseEvaluation.blockers, receiptAi, receiptAiCheck])
  const canSubmitReceipt = !receiptBusy && !receiptPending && !receiptCreated && blockers.length === 0 && hasDraft && hasAudit && calculation !== null && calculation.net > 0n

  useEffect(() => { if (blockers.length === 0) return; if (confirmOpen) setConfirmOpen(false) }, [blockers.length, confirmOpen])

  async function uploadReceiptFiles(): Promise<string[] | null> {
    const urls: Record<string, string> = {}
    for (const file of receiptRef.current) {
      const existing = receiptUploads[file.id]
      if (existing?.status === 'done' && existing.url) { urls[file.id] = existing.url; continue }
      setReceiptUploads((current) => ({ ...current, [file.id]: { status: 'uploading' } }))
      try {
        const url = await uploadShareableAttachment(client, file.file)
        urls[file.id] = url
        setReceiptUploads((current) => ({ ...current, [file.id]: { status: 'done', url } }))
      } catch (error) {
        setReceiptUploads((current) => ({ ...current, [file.id]: { status: 'failed' } }))
        setReceiptUploadNotice(Object.keys(urls).length > 0 ? 'uploadPartial' : 'uploadFailed')
        setReceiptUploadError(error)
        return null
      }
    }
    return receiptRef.current.map((file) => urls[file.id]).filter((url): url is string => Boolean(url))
  }

  async function sendReceiptIntent(intent: PendingIntent<JournalCreatePayload>) {
    setReceiptBusy(true)
    setReceiptError(null)
    try {
      const detail = await createJournalDraft(client, bookId, intent.body)
      if (detail.store_uuid && detail.store_uuid !== storeUuid) throw new ApiError('invalid')
      if (!aliveRef.current) return
      setReceiptPending(null)
      setConfirmOpen(false)
      setReceiptCreated({ id: detail.id, limited: !hasAudit || detail.attachments === undefined || detail.metadata === undefined })
      setReloadNonce((value) => value + 1)
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null
      if (!shouldRetainIntent(status)) setReceiptPending(null)
      setReceiptError(error)
    } finally {
      setReceiptBusy(false)
    }
  }

  async function saveReceipt() {
    if (receiptLock.current || receiptBusy || !storeUuid || !analysis || !mapping) return
    if (!settlementMappingValid(workspace.accounts, mapping)) { setReceiptError(null); setMappingOpen(true); return }
    if (blockers.length > 0 || !calculation || calculation.net <= 0n) return
    receiptLock.current = true
    setReceiptBusy(true)
    setReceiptError(null)
    setReceiptUploadNotice(null)
    try {
      const urls = await uploadReceiptFiles()
      if (!urls) return
      const inputs = buildInputs()
      const evaluated = evaluateSettlement({
        analysis, inputs, book, accounts: workspace.accounts, mapping, existingReceipts, reviews,
        periodState: receiptPeriodState(book, workspace.periods, paymentDate), today, hasSharedReceipt: true,
      })
      if (evaluated.blockers.length > 0 || !evaluated.calculation || evaluated.calculation.net <= 0n) {
        setReceiptError(new ApiError('request', 400, evaluated.blockers[0] ?? 'net_not_payable'))
        return
      }
      const draft = settlementDraftFromEvaluation({
        analysis, evaluation: evaluated, inputs, book, storeUuid, mapping: mapping as AccountMapping,
        attachments: urls, commandId: newCommandId(), checkedOn: today,
      })
      if (!draft.ok) {
        setReceiptError(new ApiError('request', 400, draft.error))
        return
      }
      const intent: PendingIntent<JournalCreatePayload> = {
        action: 'create-draft',
        fingerprint: JSON.stringify(['create-draft', draft.payload]),
        body: draft.payload,
      }
      setReceiptPending(intent)
      setConfirmOpen(false)
      await sendReceiptIntent(intent)
    } finally {
      receiptLock.current = false
      setReceiptBusy(false)
    }
  }

  async function retryReceiptPending() {
    if (!receiptPending || receiptBusy || receiptLock.current) return
    receiptLock.current = true
    try {
      await sendReceiptIntent(receiptPending)
    } finally {
      receiptLock.current = false
    }
  }

  const duplicateReceiptReference = existingReceipts.some((receipt) => reference.trim() && receipt.reference.trim().toLowerCase() === reference.trim().toLowerCase())
  const overlappingReceipts = existingReceipts.filter((receipt) => receipt.periodStart <= period.to && receipt.periodEnd >= period.from)

  if (!storeUuid) {
    return <Notice tone="warn" title={t('selectStoreFirst')} action={<Button variant="secondary" size="sm" onClick={onOpenStorePicker}>{t('selectStore')}</Button>} />
  }

  const header = <div className="page-heading">
    <p className="eyebrow">{t('storeLedger')} · {t('reconciliationTitle')}</p>
    <h1>{t('reconciliationTitle')}</h1>
    <p>{t('reconciliationSubtitle')}</p>
  </div>

  if (!hasAudit) {
    return <div className="stack">
      {header}
      <EmptyState icon={<Scale size={30} />} title={t('noAuditReconcileTitle')} hint={t('noAuditReconcileHint')} action={<Button variant="secondary" onClick={onOpenStorePicker}>{t('changeStore')}</Button>} />
    </div>
  }

  const statementErrorKey = statementError
  const showReviewPruned = reviewPruned
  const statementCurrencyMismatch = Boolean(statementResult?.suggestion.currency && statementResult.suggestion.currency !== book.currency)

  return <div className="stack reconcile-page">
    {header}
    <Notice tone="info">{t('trialOnlyNotice')}</Notice>
    {!hasDraft && <Notice tone="info">{t('noDraftReconcileHint')}</Notice>}

    <SectionCard className="range-card" title={<><Calculator size={17} aria-hidden="true" />{t('reconcilePeriod')}</>} extra={<Button variant="secondary" size="sm" onClick={() => setReloadNonce((value) => value + 1)}>{t('refresh')}</Button>}>
      <div className="date-range-form">
        <Field label={t('fromDate')}><input type="date" value={periodDraft.from} max={periodDraft.to || undefined} onChange={(event) => setPeriodDraft((current) => ({ ...current, from: event.target.value }))} /></Field>
        <Field label={t('toDate')}><input type="date" value={periodDraft.to} min={periodDraft.from || undefined} onChange={(event) => setPeriodDraft((current) => ({ ...current, to: event.target.value }))} /></Field>
        <Button variant="secondary" onClick={applyPeriod}>{t('applyPeriod')}</Button>
      </div>
      {periodError && <Notice tone="warn">{t(periodError)}</Notice>}
    </SectionCard>

    {loading && <LoadingState label={t('loadingScope')} />}
    {!loading && Boolean(loadError) && <ErrorNotice error={loadError} onRetry={() => setReloadNonce((value) => value + 1)} />}

    {!loading && !loadError && analysis && <>
      {tooMany && <Notice tone="warn" title={t('dataIncomplete')}>{t('tooManyRows')}</Notice>}
      {incomplete && !tooMany && <Notice tone="warn" title={t('incompleteAttribution')}>{t('incompleteAttributionHint')}</Notice>}
      {scanIncomplete && <Notice tone="warn">{t('settlementScanIncomplete')}</Notice>}
      {showReviewPruned && <Notice tone="info">{t('reviewPrunedHint')}</Notice>}

      <div className="metric-grid">
        <div className="metric-card card highlight">
          <span className="metric-label">{t('purchaseNet')}</span>
          <strong className="money-value">{!incomplete && !tooMany && analysis.netPurchasesMinor !== null && analysis.anomalies.length === 0 ? formatMoney(analysis.netPurchasesMinor, book.currency, book.scale, locale) : '—'}</strong>
          <small>{analysis.anomalies.length === 0 ? t('purchaseDocCount', { count: analysis.purchases.length }) : t('anomaliesTitle')}</small>
        </div>
        <div className="metric-card card">
          <span className="metric-label">{t('purchaseDocsTitle')}</span>
          <strong>{analysis.purchases.length}</strong>
          <small>{t('reversalDocsTitle')}: {analysis.reversals.length}</small>
        </div>
        <div className="metric-card card">
          <span className="metric-label">{t('pendingDraftsTitle')}</span>
          <strong>{analysis.drafts.length}</strong>
          <small>{t('ignoredCount', { count: analysis.ignoredCount })}</small>
        </div>
      </div>

      <SectionCard title={t('purchaseDocsTitle')} hint={t('purchaseDocsHint')} extra={<div className="button-row">
        <Button variant="secondary" size="sm" disabled={statementBusy || statementFiles.length === 0} onClick={() => { setStatementError(null); setStatementAiOpen(true) }}><Sparkles size={15} aria-hidden="true" />{t('aiRecognizeStatement')}</Button>
      </div>}>
        <div className="statement-files-block">
          <h3 className="subheading">{t('statementFilesTitle')}</h3>
          <p className="field-help">{t('statementFilesHint')}</p>
          <div className="file-picker-row">
            <FileButton icon={<Camera size={15} aria-hidden="true" />} accept="image/*" capture="environment" disabled={statementBusy} onFiles={(files) => void addStatementFiles(files)}>{t('takePhoto')}</FileButton>
            <FileButton icon={<ImagePlus size={15} aria-hidden="true" />} accept="image/*" multiple disabled={statementBusy} onFiles={(files) => void addStatementFiles(files)}>{t('chooseGallery')}</FileButton>
            <FileButton icon={<FileText size={15} aria-hidden="true" />} accept={ACCEPT_ATTRIBUTE} multiple disabled={statementBusy} onFiles={(files) => void addStatementFiles(files)}>{t('chooseFile')}</FileButton>
          </div>
          {statementBusy && <p className="inline-status" role="status"><LoaderCircle size={15} className="spin" aria-hidden="true" />{t('loading')}</p>}
          {statementFileError && <Notice tone="error">{t(statementFileError)}</Notice>}
          {statementFiles.length > 0 && <ul className="file-list">
            {statementFiles.map((file) => <li className="file-row" key={file.id}>
              <span className="file-kind" aria-hidden="true">{file.kind === 'pdf' ? <FileText size={19} /> : <FileImage size={19} />}</span>
              <div className="file-meta"><strong>{file.name}</strong><small>{formatFileSize(file.size, locale)} · {t('aiSuggestionHint').slice(0, 0)}{t('originalLocalOnly')}</small></div>
              <Button variant="ghost" size="sm" disabled={statementBusy} onClick={() => removeStatementFile(file)}><Trash2 size={14} aria-hidden="true" />{t('removeFile')}</Button>
            </li>)}
          </ul>}
          {statementErrorKey && <Notice tone="error">{t(statementErrorKey)}</Notice>}
          {statementResult && <div className="ai-suggestion">
            <Notice tone="info" title={t('statementAiTitle')}>
              {statementResult.providerName} · {statementResult.model} · {t('aiSourcePages', { pages: statementResult.pages })}
              {statementResult.suggestion.periodStart || statementResult.suggestion.periodEnd ? <p>{t('statementAiPeriod', { from: statementResult.suggestion.periodStart ?? '—', to: statementResult.suggestion.periodEnd ?? '—' })}</p> : null}
              {statementResult.suggestion.currency ? <p>{t('statementAiCurrency', { currency: statementResult.suggestion.currency })}</p> : null}
            </Notice>
            {statementCurrencyMismatch && <Notice tone="error">{t('statementAiCurrencyMismatch', { currency: statementResult.suggestion.currency ?? '', bookCurrency: book.currency })}</Notice>}
            <p>{t('statementAiMatched', { count: Object.keys(statementResult.match.matches).length })}</p>
            {statementResult.match.warnings.length > 0 && <Notice tone="warn" title={t('statementAiWarnings')}><ul>{statementResult.match.warnings.map((code) => <li key={code}>{t(code === 'statement_amount_invalid' ? 'statementAmountInvalid' : code === 'statement_date_mismatch' ? 'statementDateMismatch' : 'invalidInput')}</li>)}</ul></Notice>}
            {statementResult.match.ambiguous.length > 0 && <Notice tone="warn" title={t('statementAiAmbiguous')}><ul>{statementResult.match.ambiguous.map((entry) => <li key={entry.deliveryNo}>{entry.deliveryNo} · {entry.count}</li>)}</ul></Notice>}
            {statementResult.match.unmatched.length > 0 && <div><h4>{t('statementAiUnmatched')}</h4><div className="table-wrap"><table className="data-table compact-table"><thead><tr><th>{t('deliveryNo')}</th><th>{t('reportedAmount')}</th></tr></thead><tbody>{statementResult.match.unmatched.map((row, index) => <tr key={`${row.deliveryNo}-${index}`}><td>{row.deliveryNo}</td><td>{row.amount ?? '—'}</td></tr>)}</tbody></table></div></div>}
            <div className="button-row">
              <Button variant="secondary" disabled={statementCurrencyMismatch || Object.keys(statementResult.match.matches).length === 0} onClick={applyStatement}>{t('statementAiApply')}</Button>
              <Button variant="ghost" onClick={() => setStatementResult(null)}>{t('aiBackToManual')}</Button>
            </div>
            {statementApplied !== null && <Notice tone={statementApplied > 0 ? 'success' : 'info'}>{statementApplied > 0 ? t('statementAiApplied', { count: statementApplied }) : t('statementAiApplyNone')}</Notice>}
            <p className="field-help">{t('statementAiHint')}</p>
          </div>}
        </div>

        {analysis.purchases.length === 0 ? <EmptyState icon={<FileText size={30} />} title={t('noPurchaseDocs')} /> : <div className="purchase-list">
          {analysis.purchases.map((purchase) => {
            const report = reportFor(purchase.id)
            const review = reviews[purchase.id]
            const reportedAmount = report.reportedAmount.trim() ? parseDecimalToMinor(report.reportedAmount, scale, { allowZero: true }) : null
            const delta = reportedAmount?.ok ? reportedAmount.value - purchase.totalMinor : null
            const maxDeduct = maxDeductionFor(purchase)
            return <article className={`purchase-card card ${purchase.reversedBy ? 'is-reversed' : ''}`} key={purchase.id}>
              <header className="purchase-head">
                <div>
                  <h3>{purchase.deliveryNo} <small>{formatDisplayDate(purchase.deliveryDate, locale)}</small></h3>
                  <p>{purchase.supplier ? `${purchase.supplier} · ` : ''}{t('accountingDate')} {purchase.accountingDate}</p>
                </div>
                <div className="purchase-badges">
                  {purchase.reversedBy && <span className="status-badge status-voided"><i aria-hidden="true" />{t('docReversed')}</span>}
                  <span className={`status-badge ${review?.status === 'matched' ? 'status-posted' : review?.status === 'difference' ? 'status-difference' : 'status-draft'}`}><i aria-hidden="true" />{review ? t(review.status === 'matched' ? 'statusMatched' : 'statusDifference') : t('statusUnreviewed')}</span>
                </div>
              </header>
              <div className="table-wrap"><table className="data-table compact-table">
                <thead><tr><th>{t('itemName')}</th><th>{t('quantity')}</th><th>{t('storePrice')}</th><th>{t('lineTotal')}</th></tr></thead>
                <tbody>{purchase.items.map((item, index) => <tr key={`${item.name}-${index}`}>
                  <td>{item.name}</td>
                  <td>{formatQuantity(item.unit === 'piece' || item.unit === 'jin' ? item.quantity : item.grams!, item.unit, locale)}</td>
                  <td>{item.unit === 'piece'
                    ? formatMoney(item.storePriceMinorPerPiece!, book.currency, book.scale, locale)
                    : item.unit === 'jin'
                      ? `${formatMoney(item.storePriceMinorPerJin!, book.currency, book.scale, locale)} / ${t('unitJinShort')}`
                      : `${formatMoney(item.storePriceMinorPerKg!, book.currency, book.scale, locale)} / kg`}</td>
                  <td className="num">{formatMoney(item.lineMinor, book.currency, book.scale, locale)}</td>
                </tr>)}</tbody>
              </table></div>
              <div className="purchase-money">
                <span>{t('freightLabel')} {formatMoney(purchase.freightMinor, book.currency, book.scale, locale)}</span>
                <strong>{t('docAmount')} {formatMoney(purchase.totalMinor, book.currency, book.scale, locale)}</strong>
              </div>
              <div className="attachment-list compact">
                {purchase.attachments.map((url, index) => <a key={`${url}-${index}`} href={url} target="_blank" rel="noopener noreferrer" className="attachment-link"><FileText size={15} aria-hidden="true" /><span>{decodeURIComponent(new URL(url).pathname.split('/').pop() || url)}</span></a>)}
              </div>
              {purchase.reversedBy && <p className="field-help">{t('docReversedHint')}</p>}
              <div className="review-grid">
                <Field label={t('reportedQty')}><input value={report.reportedQuantity} disabled={Boolean(purchase.reversedBy)} onChange={(event) => setReportField(purchase.id, 'reportedQuantity', event.target.value)} /></Field>
                <Field label={t('reportedAmount')} hint={`${t('docAmount')}: ${minorToDecimal(purchase.totalMinor, scale)}`}>
                  <input inputMode="decimal" value={report.reportedAmount} disabled={Boolean(purchase.reversedBy)} onChange={(event) => setReportField(purchase.id, 'reportedAmount', event.target.value)} />
                  {delta !== null && <small className={delta === 0n ? 'field-hint ok-text' : 'field-error'}>{delta === 0n ? '0' : `${delta > 0n ? '+' : ''}${formatMoney(delta, book.currency, book.scale, locale)}`}</small>}
                </Field>
                <Field label={t('differenceReason')} className="span-2"><input value={report.reason} disabled={Boolean(purchase.reversedBy)} onChange={(event) => setReportField(purchase.id, 'reason', event.target.value)} /></Field>
              </div>
              {!purchase.reversedBy && <div className="button-row">
                <Button variant="secondary" size="sm" onClick={() => markMatched(purchase)}>{t('markMatched')}</Button>
                <Button variant={review?.status === 'difference' ? 'danger' : 'ghost'} size="sm" onClick={() => markDifference(purchase)}>{t('markDifference')}</Button>
                <Button variant="ghost" size="sm" onClick={() => onOpenJournal(purchase.id)}>{t('journalDetailTitle')}</Button>
              </div>}
              {differenceErrorId === purchase.id && <p className="form-error" role="alert">{t('reasonRequired')}</p>}
              {review?.status === 'matched' && <p className="field-help">{t('reviewMatchedHint')}</p>}
              {!purchase.reversedBy && <div className="deduction-row">
                <Field label={t('deductionForDoc', { no: purchase.deliveryNo })} hint={`≤ ${formatMoney(maxDeduct, book.currency, book.scale, locale)}`}>
                  <input inputMode="decimal" value={deductions[deductionKey(purchase)] ?? '0'} disabled={receiptBusy || receiptPending !== null} onChange={(event) => setDeductions((current) => ({ ...current, [deductionKey(purchase)]: event.target.value }))} />
                </Field>
              </div>}
            </article>
          })}
        </div>}
      </SectionCard>

      {analysis.reversals.length > 0 && <SectionCard title={t('reversalDocsTitle')}>
        <div className="record-list">
          {analysis.reversals.map((reversal) => <button type="button" className="record-row" key={reversal.id} onClick={() => onOpenJournal(reversal.id)}>
            <span className="record-date">{formatDisplayDate(reversal.accountingDate, locale)}<small>{reversal.originalDeliveryNo ?? reversal.reversalOf.slice(0, 8)}</small></span>
            <span className="record-main"><strong>{reversal.summary}</strong><small>{t('reversalOf')} {reversal.reversalOf}</small></span>
            <strong className="negative-amount">{formatMoney(reversal.amountMinor, book.currency, book.scale, locale)}</strong>
          </button>)}
        </div>
      </SectionCard>}

      {analysis.drafts.length > 0 && <SectionCard title={t('pendingDraftsTitle')} hint={t('pendingDraftsHint')}>
        <div className="record-list">{analysis.drafts.map((draft) => <button type="button" className="record-row" key={draft.id} onClick={() => onOpenJournal(draft.id)}>
          <span className="record-date">{formatDisplayDate(draft.accountingDate, locale)}<small>{draft.template ?? '—'}</small></span>
          <span className="record-main"><strong>{draft.summary}</strong><small>{t('revisionLabel')} {draft.revision}</small></span>
          <span className="status-badge status-draft"><i aria-hidden="true" />{t('stateDraft')}</span>
        </button>)}</div>
      </SectionCard>}

      {analysis.anomalies.length > 0 && <SectionCard title={t('anomaliesTitle')} hint={t('anomaliesEmpty')}>
        <ul className="anomaly-list">{analysis.anomalies.map((anomaly, index) => <li key={`${anomaly.id ?? 'x'}-${index}`}>
          <AlertTriangle size={16} aria-hidden="true" />
          <div><strong>{anomaly.reason}</strong>{anomaly.id && <code>{anomaly.id}</code>}</div>
          {anomaly.id && <Button variant="ghost" size="sm" onClick={() => onOpenJournal(anomaly.id!)}>{t('journalDetailTitle')}</Button>}
        </li>)}</ul>
      </SectionCard>}

      {analysis.unclassified.length > 0 && <SectionCard title={t('unclassifiedTitle')} hint={t('unclassifiedHint')}>
        <div className="record-list">{analysis.unclassified.map((entry) => <button type="button" className="record-row" key={entry.id} onClick={() => onOpenJournal(entry.id)}>
          <span className="record-date">{formatDisplayDate(entry.accountingDate, locale)}<small>{entry.template ?? t('noTemplateMetadata')}</small></span>
          <span className="record-main"><strong>{entry.summary}</strong><small>{t('revisionLabel')} {entry.revision}</small></span>
          <strong>{entry.amountMinor !== null ? formatMoney(entry.amountMinor, book.currency, book.scale, locale) : '—'}</strong>
        </button>)}</div>
        <label className="checkbox-row"><input type="checkbox" checked={unclassifiedAck} onChange={(event) => setUnclassifiedAck(event.target.checked)} /><span>{t('unclassifiedAck')}</span></label>
      </SectionCard>}

      <SectionCard title={t('existingReceiptsTitle')} hint={t('existingReceiptsHint')}>
        {existingReceipts.length === 0 ? <p className="field-help">{t('existingReceiptEmpty')}</p> : <div className="record-list">
          {existingReceipts.map((receipt) => <button type="button" className="record-row" key={receipt.journalId} onClick={() => onOpenJournal(receipt.journalId)}>
            <span className="record-date">{formatDisplayDate(receipt.paymentDate, locale)}<small>{formatMoney(receipt.amountMinor, book.currency, book.scale, locale)}</small></span>
            <span className="record-main"><strong>{receipt.reference}</strong><small>{t('receiptPeriodLabel', { from: receipt.periodStart, to: receipt.periodEnd })} · {receipt.journalId}</small></span>
            <span className={`status-badge status-${receipt.state}`}><i aria-hidden="true" />{receipt.state === 'posted' ? t('receiptStatePosted') : t('receiptStateDraft')}</span>
          </button>)}
        </div>}
        {overlappingReceipts.length > 0 && <Notice tone="warn">{t('periodOverlapWarning')}</Notice>}
        {duplicateReceiptReference && <Notice tone="warn">{t('referenceDuplicateWarning')}</Notice>}
      </SectionCard>

      <SectionCard title={<><Scale size={17} aria-hidden="true" />{t('settlementTitle')}</>} hint={t('settlementSubtitle')}>
        <Notice tone="info">{t('manualTrialNotice')}</Notice>
        {mappingSaved && <Notice tone="success">{t('mappingSaved')}</Notice>}
        {storageFailed && <Notice tone="warn">{t('preferencesStorageFailed')}</Notice>}
        {!settlementMappingValid(workspace.accounts, mapping) && <Notice tone="warn" title={t('mappingMissingTitle')} action={<Button variant="secondary" size="sm" onClick={() => setMappingOpen(true)}>{t('openMappingSettings')}</Button>}>{t('mappingMissingHint')}</Notice>}
        <div className="form-grid two">
          <Field label={t('sourceId')} hint={t('sourceIdHint')} required className="span-2">
            <input value={sourceId} maxLength={120} disabled={receiptBusy || receiptPending !== null} onChange={(event) => setSourceId(event.target.value)} />
          </Field>
          <Field label={t('collectionsInput')} hint={t('collectionsHint')} required>
            <input inputMode="decimal" value={collections} maxLength={22} disabled={receiptBusy || receiptPending !== null} onChange={(event) => setCollections(event.target.value)} />
          </Field>
          <Field label={t('carryInput')} hint={t('carryHint')} required>
            <input inputMode="decimal" value={carry} maxLength={23} disabled={receiptBusy || receiptPending !== null} onChange={(event) => setCarry(event.target.value)} />
          </Field>
          <Field label={t('paidBeforeInput')} hint={t('paidBeforeHint')} required>
            <input inputMode="decimal" value={paidBefore} maxLength={22} disabled={receiptBusy || receiptPending !== null} onChange={(event) => setPaidBefore(event.target.value)} />
          </Field>
          <div className="checkbox-align">
            <label className="checkbox-row"><input type="checkbox" checked={paidBeforeChecked} disabled={receiptBusy || receiptPending !== null} onChange={(event) => setPaidBeforeChecked(event.target.checked)} /><span>{t('paidBeforeChecked')}</span></label>
          </div>
        </div>
        <div className="trial-card">
          <h3>{t('calculationTitle')}</h3>
          <p className="field-help">{t('calculationHint')}</p>
          {calculation ? <>
            <dl className="breakdown-list">
              <div><dt>{t('collectionsInput')}</dt><dd>{formatMoney(calculation.collections, book.currency, book.scale, locale)}</dd></div>
              <div><dt>{t('carryInput')}</dt><dd>{formatMoney(calculation.carry, book.currency, book.scale, locale)}</dd></div>
              <div><dt>{t('purchaseNet')}</dt><dd>{formatMoney(calculation.purchases, book.currency, book.scale, locale)}</dd></div>
              <div><dt>{t('deductedTotal')}</dt><dd>{formatMoney(calculation.deducted, book.currency, book.scale, locale)}</dd></div>
              <div><dt>{t('availableCollections')}</dt><dd>{formatMoney(calculation.available, book.currency, book.scale, locale)}</dd></div>
              <div><dt>{t('remainingPurchases')}</dt><dd>{formatMoney(calculation.remainingPurchase, book.currency, book.scale, locale)}</dd></div>
              <div><dt>{t('paidBeforeInput')}</dt><dd>{formatMoney(calculation.paidBefore, book.currency, book.scale, locale)}</dd></div>
              <div><dt>{t('formulaLabel')}</dt><dd className="formula">A + B − C − E</dd></div>
            </dl>
            <div className={`net-result ${calculation.tone}`}>
              <small>{calculation.tone === 'payable' ? t('netPayable') : calculation.tone === 'zero' ? t('netZero') : t('netCarry')}</small>
              <strong>{formatMoney(calculation.net, book.currency, book.scale, locale)}</strong>
              {calculation.tone === 'carry' && <p>{t('netCarryHint')}</p>}
              {calculation.tone === 'zero' && <p>{t('netCarryHint')}</p>}
            </div>
          </> : <Notice tone="warn">{t('purchaseNetUnavailable')}</Notice>}
          <p className="field-help">{t('manualTrialNotice')}</p>
        </div>

        {blockers.length > 0 && <div className="blocker-box" role="status">
          <h3>{t('settlementBlockersTitle')}</h3>
          <ul>{blockers.map((code) => <li key={code}>{t(blockerKey(code))}</li>)}</ul>
        </div>}
        {blockers.length === 0 && <Notice tone="success">{t('settlementReady')}</Notice>}

        <div className="receipt-form-section">
          <h3 className="subheading">{t('receiptSectionTitle')}</h3>
          <p className="field-help">{t('receiptSectionHint')}</p>
          <Notice tone="info">{t('receiptDraftHint')}</Notice>
          {receiptPending && <Notice tone="warn" title={t('pendingLocked')}>
            <p>{t('pendingHint')}</p>
            <div className="button-row">
              <Button onClick={() => void retryReceiptPending()} loading={receiptBusy}>{t('retrySameRequest')}</Button>
              <Button variant="secondary" disabled={receiptBusy} onClick={() => { setReceiptPending(null); setReceiptError(null) }}>{t('discardPending')}</Button>
            </div>
          </Notice>}
          {receiptError ? <ErrorNotice error={receiptError} fallback="saveFailed" /> : null}
          {receiptCreated && <Notice tone="success" title={t('receiptSuccess')} action={<Button variant="secondary" size="sm" onClick={() => onOpenJournal(receiptCreated.id)}>{t('goToReceipt')}</Button>}>
            <code>{receiptCreated.id}</code>
            {receiptCreated.limited && <p>{t('receiptSuccessLimited')}</p>}
          </Notice>}
          <div className="form-grid two">
            <Field label={t('paymentDate')} required>
              <input type="date" value={paymentDate} max={today} disabled={receiptBusy || receiptPending !== null} onChange={(event) => setPaymentDate(event.target.value)} />
            </Field>
            <Field label={t('receiptReference')} hint={t('receiptReferenceHint')} required>
              <input value={reference} maxLength={120} disabled={receiptBusy || receiptPending !== null} onChange={(event) => setReference(event.target.value)} />
            </Field>
            <Field label={t('actualPaidAmount')} hint={t('paidFullOnly')}>
              <input readOnly value={calculation && calculation.net > 0n ? minorToDecimal(calculation.net, scale) : ''} placeholder="—" />
              {(!calculation || calculation.net <= 0n) && <small className="field-hint">{calculation ? t('netNotPayableHint') : t('receiptNoExpectedNet')}</small>}
            </Field>
          </div>

          <div className="receipt-shared-block">
            <h4>{t('sharedReceiptTitle')}</h4>
            <p className="field-help">{t('sharedReceiptHint')}</p>
            <div className="file-picker-row">
              <FileButton icon={<Camera size={15} aria-hidden="true" />} accept="image/*" capture="environment" disabled={receiptBusy || receiptFileBusy || receiptPending !== null} onFiles={(files) => void addReceiptFiles(files)}>{t('takePhoto')}</FileButton>
              <FileButton icon={<ImagePlus size={15} aria-hidden="true" />} accept="image/*" multiple disabled={receiptBusy || receiptFileBusy || receiptPending !== null} onFiles={(files) => void addReceiptFiles(files)}>{t('chooseGallery')}</FileButton>
              <FileButton icon={<FileText size={15} aria-hidden="true" />} accept={ACCEPT_ATTRIBUTE} multiple disabled={receiptBusy || receiptFileBusy || receiptPending !== null} onFiles={(files) => void addReceiptFiles(files)}>{t('chooseFile')}</FileButton>
            </div>
            {receiptFileBusy && <p className="inline-status" role="status"><LoaderCircle size={15} className="spin" aria-hidden="true" />{t('loading')}</p>}
            {receiptFileError && <Notice tone="error">{t(receiptFileError)}</Notice>}
            {receiptFiles.length > 0 && <ul className="file-list">{receiptFiles.map((file) => {
              const upload = receiptUploads[file.id]
              return <li className="file-row" key={file.id}>
                <span className="file-kind" aria-hidden="true">{file.kind === 'pdf' ? <FileText size={19} /> : <FileImage size={19} />}</span>
                <div className="file-meta"><strong>{file.name}</strong><small>{formatFileSize(file.size, locale)} · {t('sharedCopyBadge')}{upload ? ` · ${upload.status === 'done' ? t('done') : upload.status === 'failed' ? t('uploadFailed') : t('uploadingShared')}` : ''}</small></div>
                <Button variant="ghost" size="sm" disabled={receiptBusy || receiptPending !== null} onClick={() => removeReceiptFile(file)}><Trash2 size={14} aria-hidden="true" />{t('removeFile')}</Button>
              </li>
            })}</ul>}
            {receiptUploadNotice && <Notice tone="error" title={t(receiptUploadNotice)}>{receiptUploadError ? t(errorInfo(receiptUploadError, 'uploadFailed').key) : null}</Notice>}
            <div className="button-row">
              <Button variant="secondary" size="sm" disabled={receiptFileBusy || receiptFiles.length === 0} onClick={() => { setReceiptAiError(null); setReceiptAiOpen(true) }}><Sparkles size={15} aria-hidden="true" />{t('aiRecognizeReceipt')}</Button>
            </div>
            {receiptAiError && <Notice tone="error">{t(receiptAiError)}</Notice>}
            {receiptAi && <div className="ai-suggestion">
              <Notice tone={receiptAiCheck?.ok ? 'success' : 'error'} title={t('receiptAiCheckTitle')}>
                {receiptAi.providerName} · {receiptAi.model}
                <p>{receiptAiCheck?.ok ? t('receiptAiPass') : t('receiptAiFail')}</p>
                {receiptAiCheck && !receiptAiCheck.ok && <ul>{receiptAiCheck.reasons.map((code) => <li key={code}>{t(reasonKeys[code] ?? 'receiptAiFail')}</li>)}</ul>}
                {receiptAi.suggestion.amount && <p>{t('actualPaidAmount')}: {receiptAi.suggestion.amount} · {receiptAi.suggestion.currency ?? '—'} · {receiptAi.suggestion.status}</p>}
              </Notice>
              {receiptAi.accountSuggestion && (() => {
                const suggestion = receiptAi.accountSuggestion
                const accountLabel = (code: string | null) => {
                  const account = code ? workspace.accounts.find((entry) => entry.code === code) : null
                  return account ? t('mappingAccountLabel', { code: account.code, name: account.name }) : t('unknown')
                }
                const hasBoth = Boolean(suggestion.debitAccountCode && suggestion.creditAccountCode)
                const matches = hasBoth && mapping?.settlementDebit === suggestion.debitAccountCode && mapping?.settlementCredit === suggestion.creditAccountCode
                const adopt = () => {
                  if (!suggestion.debitAccountCode || !suggestion.creditAccountCode) return
                  const base = { settlementDebit: '', settlementCredit: '', ...(mapping ?? {}) }
                  const next = { ...base, settlementDebit: suggestion.debitAccountCode, settlementCredit: suggestion.creditAccountCode }
                  const saved = writeLocalMapping(storage, profile.uuid, bookId, book.currency, next)
                  setStorageFailed(!saved)
                  setMapping(next)
                  setMappingSaved(true)
                  setReceiptAccountAdopted(true)
                }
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
                      : <Button variant="secondary" size="sm" disabled={receiptBusy || receiptPending !== null} onClick={adopt}>{t('aiAdoptAccountSuggestion')}</Button>}
                    {receiptAccountAdopted && matches && <p className="field-help ok-text">{t('aiAccountSuggestionAdopted')}</p>}
                  </> : <p className="field-help">{t('aiAccountSuggestionMissing')}</p>}
                </div>
              })()}
              {!receiptAiCheck?.ok && <Button variant="secondary" size="sm" onClick={() => { setReceiptAi(null); setReceiptAiError(null) }}>{t('receiptAiDrop')}</Button>}
              <p className="field-help">{t('receiptAiHint')}</p>
            </div>}
          </div>

          <div className="button-row sticky-actions">
            <Button size="lg" disabled={!canSubmitReceipt} onClick={() => { setConfirmChecked(false); setConfirmOpen(true); setReceiptError(null); setReceiptCreated(null) }}><CheckCircle2 size={17} aria-hidden="true" />{t('saveReceiptDraft')}</Button>
          </div>
        </div>
      </SectionCard>

      {workspace.capabilities.includes('internal-transfer:create') && <SectionCard title={t('internalTransferTitle')}>
        <Notice tone="info">{t('internalTransferReserved')}</Notice>
      </SectionCard>}
    </>}

    <MappingSheet open={mappingOpen} onClose={() => setMappingOpen(false)} accounts={workspace.accounts} initial={mapping} onSave={saveMapping} />

    <AiConfirmSheet open={statementAiOpen} onClose={() => setStatementAiOpen(false)} sourceFiles={statementFiles.map((file) => file.file)} type="statement" onResult={onStatementResult} />

    <AiConfirmSheet
      open={receiptAiOpen}
      onClose={() => setReceiptAiOpen(false)}
      sourceFiles={receiptFiles.map((file) => file.file)}
      type="receipt"
      accounts={workspace.accounts}
      loadHistory={loadReceiptHistory}
      onResult={onReceiptResult}
    />

    <Sheet open={confirmOpen} onClose={() => { if (!receiptBusy) setConfirmOpen(false) }} title={t('receiptConfirmTitle')} locked={receiptBusy} footer={<>
      <Button variant="secondary" disabled={receiptBusy} onClick={() => setConfirmOpen(false)}>{t('cancel')}</Button>
      <Button loading={receiptBusy} disabled={!confirmChecked || blockers.length > 0 || !hasDraft} onClick={() => void saveReceipt()}>{t('receiptConfirmSubmit')}</Button>
    </>}>
      <div className="stack">
        <Notice tone="warn" title={t('receiptConfirmHint')} />
        <dl className="breakdown-list">
          <div><dt>{t('currentStore')}</dt><dd>{workspace.stores?.find((entry) => entry.uuid === storeUuid)?.name ?? storeUuid}</dd></div>
          <div><dt>{t('reconcilePeriod')}</dt><dd>{period.from} – {period.to}</dd></div>
          <div><dt>{t('sourceId')}</dt><dd>{sourceId || '—'}</dd></div>
          <div><dt>{t('purchaseNet')}</dt><dd>{calculation ? formatMoney(calculation.purchases, book.currency, book.scale, locale) : '—'}</dd></div>
          <div><dt>{t('deductedTotal')}</dt><dd>{calculation ? formatMoney(calculation.deducted, book.currency, book.scale, locale) : '—'}</dd></div>
          <div><dt>{t('paidBeforeInput')}</dt><dd>{calculation ? formatMoney(calculation.paidBefore, book.currency, book.scale, locale) : '—'}</dd></div>
          <div className="grand"><dt>{t('actualPaidAmount')}</dt><dd>{calculation ? formatMoney(calculation.net, book.currency, book.scale, locale) : '—'}</dd></div>
          <div><dt>{t('paymentDate')}</dt><dd>{paymentDate}</dd></div>
          <div><dt>{t('receiptReference')}</dt><dd>{reference || '—'}</dd></div>
          <div><dt>{t('sharedReceiptTitle')}</dt><dd>{receiptFiles.length}</dd></div>
        </dl>
        <label className="checkbox-row"><input type="checkbox" checked={confirmChecked} disabled={receiptBusy} onChange={(event) => setConfirmChecked(event.target.checked)} /><span>{t('receiptConfirmCheck')}</span></label>
        <p className="field-help">{t('receiptDraftHint')}</p>
      </div>
    </Sheet>
  </div>
}
