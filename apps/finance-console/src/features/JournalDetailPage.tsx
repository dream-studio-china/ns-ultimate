import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Ban, FileText, Link2, RefreshCw } from 'lucide-react'
import type { ApiClient } from '../api/client'
import { ApiError } from '../api/client'
import { readJournal, voidJournalDraft } from '../api/finance'
import { currentBaseOrigin, safeAttachmentLink, trustedAttachmentOrigins } from '../api/media'
import { freezeIntent, proposalIntent, shouldRetainIntent, type PendingIntent } from '../domain/commands'
import { formatMoney, formatQuantity } from '../domain/money'
import { metadataTemplate, validateSettlementJournal } from '../domain/reconciliation'
import { canVoidJournal } from '../domain/capabilities'
import { validateDeliveryJournal, type FinanceWorkspace, type JournalDetail } from '../domain/ledger'
import { useI18n } from '../i18n'
import { Button, CopyButton, ErrorNotice, Field, LoadingState, Notice, SectionCard, Sheet, StateBadge } from '../ui'
import { errorInfo } from '../shared/errors'
import { useBeforeUnload } from '../shared/use-before-unload'
import { useWriteLock } from './WriteLock'
import type { Scope } from './Workspace'

interface DetailProps {
  client: ApiClient
  bookId: number
  workspace: FinanceWorkspace
  scope: Scope | null
  storeUuid: string | null
  journalId: string
  onBack: () => void
}

export function JournalDetailPage({ client, bookId, workspace, scope, storeUuid, journalId, onBack }: DetailProps) {
  const { t, locale } = useI18n()
  const book = workspace.book!
  const formatDetailAmount = (value: bigint | string) => formatMoney(value, '', book.scale, locale).trimStart()
  const hasAudit = workspace.capabilities.includes('audit')
  const hasDraft = workspace.capabilities.includes('draft')
  const store = workspace.stores?.find((entry) => entry.uuid === storeUuid)
  const [detail, setDetail] = useState<JournalDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [ownershipError, setOwnershipError] = useState<'mismatch' | 'incomplete' | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [voidOpen, setVoidOpen] = useState(false)
  const [voidReason, setVoidReason] = useState('')
  const [voidBusy, setVoidBusy] = useState(false)
  const [voidError, setVoidError] = useState<unknown>(null)
  const [voidNotice, setVoidNotice] = useState<'success' | 'refreshFailed' | null>(null)
  const pendingRef = useRef<PendingIntent<{ id: string; revision: number; reason: string; command_id: string }> | null>(null)
  const lockRef = useRef(false)
  const [locallyVoided, setLocallyVoided] = useState(false)
  useWriteLock(voidBusy || Boolean(pendingRef.current))
  useBeforeUnload(voidBusy || Boolean(pendingRef.current))

  useEffect(() => {
    if (scope === 'store' && !storeUuid) {
      setOwnershipError('incomplete')
      setLoading(false)
      setDetail(null)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setOwnershipError(null)
    void readJournal(client, bookId, journalId, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return
      const storeMatches = scope === 'store' ? result.store_uuid === storeUuid : result.store_uuid === null
      if (result.store_uuid === undefined) {
        setOwnershipError('incomplete')
        setDetail(null)
      } else if (!storeMatches || !scope) {
        setOwnershipError('mismatch')
        setDetail(null)
      } else {
        if (pendingRef.current && !lockRef.current) {
          if (result.state === 'voided') {
            pendingRef.current = null
            setVoidError(null)
            setVoidOpen(false)
            setVoidNotice('success')
          } else if (result.state === 'draft') {
            pendingRef.current = null
            setVoidError(null)
          }
        }
        setDetail(result)
        setLocallyVoided(result.state === 'voided')
      }
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return
      setError(cause)
      setDetail(null)
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => { controller.abort() }
  }, [bookId, client, journalId, reloadNonce, scope, storeUuid])

  const refresh = useCallback(() => {
    setReloadNonce((value) => value + 1)
  }, [])

  const parsedSnapshot = useMemo(() => {
    if (!detail || !hasAudit) return null
    const template = metadataTemplate(detail.metadata)
    if (template === 'delivery_cost') {
      const parsed = validateDeliveryJournal(detail, trustedAttachmentOrigins(), currentBaseOrigin())
      return parsed.ok ? { kind: 'delivery' as const, parsed } : { kind: 'invalid' as const, template }
    }
    if (template === 'store_settlement_receipt') {
      const parsed = validateSettlementJournal(detail, trustedAttachmentOrigins(), currentBaseOrigin())
      return parsed.ok ? { kind: 'settlement' as const, parsed } : { kind: 'invalid' as const, template }
    }
    return { kind: 'unknown' as const, template }
  }, [detail, hasAudit])

  async function submitVoid(useExisting: boolean) {
    if (!detail || lockRef.current || !hasDraft || locallyVoided || detail.state !== 'draft') return
    const reason = voidReason.trim()
    if (!reason) return
    if (!canVoidJournal(workspace.capabilities, scope, storeUuid, detail.store_uuid, detail.state)) return
    const proposed = useExisting && pendingRef.current
      ? pendingRef.current
      : proposalIntent<{ id: string; revision: number; reason: string; command_id: string }>('void-draft', { id: detail.id, revision: detail.revision, reason })
    const intent = pendingRef.current && pendingRef.current.fingerprint === proposed.fingerprint
      ? (useExisting ? pendingRef.current : freezeIntent(pendingRef.current, 'void-draft', { id: detail.id, revision: detail.revision, reason }))
      : proposed
    if (!useExisting) pendingRef.current = intent
    lockRef.current = true
    setVoidBusy(true)
    setVoidError(null)
    try {
      await voidJournalDraft(client, bookId, intent.body)
      pendingRef.current = null
      setLocallyVoided(true)
      setVoidOpen(false)
      try {
        const fresh = await readJournal(client, bookId, detail.id)
        if (fresh.state === 'voided') {
          setDetail(fresh)
          setVoidNotice('success')
        } else {
          setVoidNotice('refreshFailed')
        }
      } catch {
        setVoidNotice('refreshFailed')
      }
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : null
      if (!shouldRetainIntent(status)) pendingRef.current = null
      setVoidError(cause)
    } finally {
      lockRef.current = false
      setVoidBusy(false)
    }
  }

  const backButton = <Button variant="ghost" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />{t('backToHome')}</Button>

  if (scope === 'store' && !storeUuid) {
    return <div className="stack">{backButton}<Notice tone="warn" title={t('selectStoreFirst')}>{t('ownershipIncomplete')}</Notice></div>
  }

  if (loading) return <div className="stack">{backButton}<LoadingState label={t('loadingRecords')} /></div>
  if (error) return <div className="stack">{backButton}<ErrorNotice error={error} onRetry={refresh} /></div>
  if (ownershipError) return <div className="stack">
    {backButton}
    <Notice tone="error" title={ownershipError === 'mismatch' ? t('ownershipMismatch') : t('ownershipIncomplete')}>
      {ownershipError === 'incomplete' ? t('incompleteAttributionHint') : t('backToHome')}
    </Notice>
  </div>
  if (!detail) return <div className="stack">{backButton}<Notice tone="warn">{t('journalNotFound')}</Notice></div>

  const amountsKnown = detail.lines.length > 0
  const journalTotal = detail.lines.filter((line) => line.side === 'debit').reduce((sum, line) => sum + BigInt(line.amount), 0n)
  const readableTemplate = parsedSnapshot?.kind === 'delivery' ? t('purchaseTemplate') : parsedSnapshot?.kind === 'settlement' ? t('settlementTemplate') : parsedSnapshot?.kind === 'unknown' ? t('unknownTemplate') : ''
  const displayState = locallyVoided ? 'voided' : detail.state
  const canVoid = !locallyVoided && canVoidJournal(workspace.capabilities, scope, storeUuid, detail.store_uuid, detail.state)
  const pending = pendingRef.current

  return <div className="stack detail-page">
    <div className="detail-top">
      {backButton}
      <Button variant="ghost" size="sm" onClick={refresh}><RefreshCw size={15} aria-hidden="true" />{t('refreshDetail')}</Button>
    </div>

    {voidNotice === 'success' && <Notice tone="success" title={t('voidSuccess')} />}
    {voidNotice === 'refreshFailed' && <Notice tone="warn" title={t('voidSuccessRefreshFailed')} action={<Button variant="secondary" size="sm" onClick={refresh}>{t('refreshDetail')}</Button>} />}
    {pending && !voidOpen && <Notice tone="warn" title={t('pendingLocked')}>
      <p>{t('pendingHint')}</p>
      <div className="button-row">
        <Button onClick={() => void submitVoid(true)} loading={voidBusy}>{t('voidAgain')}</Button>
        <Button variant="secondary" disabled={voidBusy} onClick={refresh}>{t('refreshDetail')}</Button>
      </div>
    </Notice>}

    <div className="detail-hero card">
      <div className="detail-hero-main">
        <p className="eyebrow">{readableTemplate || t('journalDetailTitle')} · {scope === 'hq' ? t('headquartersLedger') : t('storeLedger')}</p>
        <h1>{detail.summary}</h1>
        <div className="detail-meta">
          <span>{detail.accounting_date}</span>
          {detail.number && <span>{t('numberLabel')} {detail.number}</span>}
          {scope === 'store' && <span>{store?.name ? `${store.name}${store.code ? ` · ${store.code}` : ''}` : storeUuid}</span>}
          <StateBadge state={displayState} />
        </div>
      </div>
      {amountsKnown && <div className="detail-total">
        <small>{t('bankCashLabel')}</small>
        <strong>{formatDetailAmount(journalTotal)}</strong>
      </div>}
    </div>

    {!hasAudit && <Notice tone="warn" title={t('limitedDetailNotice')}>{t('auditFieldsUnavailable')}</Notice>}
    {displayState === 'posted' && <Notice tone="info">{t('postedReadOnlyHint')}</Notice>}
    {displayState === 'voided' && <Notice tone="warn">{t('voidedHint')}</Notice>}

    {hasAudit && parsedSnapshot && <>
      {parsedSnapshot.kind === 'invalid' && <Notice tone="warn" title={t('metadataInvalidReview')} />}
      {parsedSnapshot.kind === 'delivery' && <SectionCard title={t('purchaseTemplate')} hint={t('lineItemsLabel')}>
        <div className="snapshot-head">
          <div><small>{t('deliveryNo')}</small><strong>{parsedSnapshot.parsed.metadata.data.deliveryNo}</strong></div>
          <div><small>{t('deliveryDate')}</small><strong>{parsedSnapshot.parsed.metadata.data.deliveryDate}</strong></div>
          {parsedSnapshot.parsed.metadata.data.supplier && <div><small>{t('supplier')}</small><strong>{parsedSnapshot.parsed.metadata.data.supplier}</strong></div>}
        </div>
        <div className="table-wrap"><table className="data-table detail-table detail-items-table">
          <thead><tr><th>{t('itemName')}</th><th>{t('quantity')}</th><th>{t('storePrice')}</th><th>{t('lineTotal')}</th></tr></thead>
          <tbody>{parsedSnapshot.parsed.metadata.data.items.map((item, index) => <tr key={`${item.name}-${index}`}>
            <td>{item.name}</td>
            <td>{formatQuantity(item.unit === 'piece' || item.unit === 'jin' ? item.quantity : item.grams!, item.unit, locale)}</td>
            <td>{item.unit === 'piece'
              ? formatDetailAmount(item.storePriceMinorPerPiece!)
              : item.unit === 'jin'
                ? `${formatDetailAmount(item.storePriceMinorPerJin!)} / ${t('unitJinShort')}`
                : `${formatDetailAmount(item.storePriceMinorPerKg!)} / kg`}</td>
            <td className="num">{formatDetailAmount(item.lineMinor)}</td>
          </tr>)}</tbody>
        </table></div>
        <div className="totals-block">
          <div><span>{t('freightLabel')}</span><strong>{formatDetailAmount(parsedSnapshot.parsed.metadata.data.freightMinor)}</strong></div>
          <div className="grand"><span>{t('storeTotalLabel')}</span><strong>{formatDetailAmount(parsedSnapshot.parsed.totalMinor)}</strong></div>
        </div>
      </SectionCard>}
      {parsedSnapshot.kind === 'settlement' && <SectionCard title={t('settlementTemplate')} hint={t('manualTrialNotice')}>
        <div className="snapshot-head">
          <div><small>{t('reconcilePeriod')}</small><strong>{parsedSnapshot.parsed.data.periodStart} – {parsedSnapshot.parsed.data.periodEnd}</strong></div>
          <div><small>{t('paymentDate')}</small><strong>{parsedSnapshot.parsed.data.paymentDate}</strong></div>
          <div><small>{t('receiptReference')}</small><strong>{parsedSnapshot.parsed.data.reference}</strong></div>
          <div><small>{t('sourceId')}</small><strong>{parsedSnapshot.parsed.data.sourceId}</strong></div>
          <div><small>{t('actualPaidAmount')}</small><strong>{formatDetailAmount(parsedSnapshot.parsed.data.amountMinor)}</strong></div>
        </div>
        <dl className="breakdown-list">
          <div><dt>{t('collectionsInput')}</dt><dd>{formatDetailAmount(parsedSnapshot.parsed.data.collectionsMinor)}</dd></div>
          <div><dt>{t('carryInput')}</dt><dd>{formatDetailAmount(parsedSnapshot.parsed.data.carryMinor)}</dd></div>
          <div><dt>{t('purchaseNet')}</dt><dd>{formatDetailAmount(parsedSnapshot.parsed.data.purchasesMinor)}</dd></div>
          <div><dt>{t('deductedTotal')}</dt><dd>{formatDetailAmount(parsedSnapshot.parsed.data.deductedMinor)}</dd></div>
          <div><dt>{t('paidBeforeInput')}</dt><dd>{formatDetailAmount(parsedSnapshot.parsed.data.paidBeforeMinor)}</dd></div>
          <div className="grand"><dt>{t('netPayable')}</dt><dd>{formatDetailAmount(parsedSnapshot.parsed.data.netMinor)}</dd></div>
        </dl>
        <p className="field-help">{t('settlementAllocationsCount', { count: parsedSnapshot.parsed.data.purchases.length })} · {t('checkedOnLabel')} {parsedSnapshot.parsed.data.checkedOn}</p>
      </SectionCard>}
      {parsedSnapshot.kind === 'unknown' && <Notice tone="info">{t('noTemplateMetadata')}</Notice>}
    </>}

    <SectionCard title={t('journalLines')}>
      <div className="table-wrap"><table className="data-table detail-table detail-lines-table">
        <thead><tr><th>{t('account')}</th><th>{t('description')}</th><th>{t('debit')} / {t('credit')}</th><th>{t('amount')}</th></tr></thead>
        <tbody>{detail.lines.map((line, index) => {
          const account = workspace.accounts.find((entry) => entry.code === line.account_code)
          return <tr key={`${line.account_code}-${index}`}>
            <td><strong>{line.account_code}</strong>{account && <small>{account.name}</small>}</td>
            <td>{line.description || '—'}</td>
            <td>{line.side === 'debit' ? t('debit') : t('credit')}</td>
            <td className="num">{formatDetailAmount(line.amount)}</td>
          </tr>
        })}</tbody>
      </table></div>
    </SectionCard>

    {hasAudit && <SectionCard title={t('attachments')}>
      {detail.attachments && detail.attachments.length > 0 ? <div className="attachment-list">
        {detail.attachments.map((raw, index) => {
          const safe = safeAttachmentLink(raw)
          return safe ? <a key={`${safe}-${index}`} href={safe} target="_blank" rel="noopener noreferrer" className="attachment-link"><FileText size={17} aria-hidden="true" /><span>{decodeURIComponent(new URL(safe).pathname.split('/').pop() || safe)}</span><Link2 size={14} aria-hidden="true" /></a>
            : <Notice key={`${raw}-${index}`} tone="warn">{t('attachmentUntrusted')}</Notice>
        })}
      </div> : <Notice tone="warn">{t('noAttachments')}</Notice>}
    </SectionCard>}

    {canVoid && !pending && <SectionCard title={t('voidTitle')} hint={t('voidHint')} extra={<Button variant="danger" onClick={() => { setVoidOpen(true); setVoidError(null) }}><Ban size={16} aria-hidden="true" />{t('voidAction')}</Button>}>
      <p className="field-help">{t('voidConfirmHint')}</p>
    </SectionCard>}

    <details className="technical card">
      <summary>{t('technicalInfo')}</summary>
      <dl className="meta-grid">
        <div><dt>{t('recordId')}</dt><dd><code>{detail.id}</code></dd><dd><CopyButton value={detail.id} /></dd></div>
        <div><dt>{t('revisionLabel')}</dt><dd>{detail.revision}</dd></div>
        <div><dt>{t('originLabel')}</dt><dd>{detail.origin}</dd></div>
        {detail.reversal_of && <div><dt>{t('reversalOfLabel')}</dt><dd><code>{detail.reversal_of}</code></dd></div>}
        {detail.reversed_by && <div><dt>{t('reversedByLabel')}</dt><dd><code>{detail.reversed_by}</code></dd></div>}
        {detail.posted_at && <div><dt>{t('postedAtLabel')}</dt><dd>{detail.posted_at}</dd></div>}
        {detail.posted_by && <div><dt>{t('postedByLabel')}</dt><dd><code>{detail.posted_by}</code></dd></div>}
        {hasAudit && detail.evidence && <div><dt>{t('evidence')}</dt><dd>{detail.evidence}</dd></div>}
      </dl>
      {hasAudit && detail.metadata && <details className="raw-meta"><summary>{t('rawMetadata')}</summary><pre>{JSON.stringify(detail.metadata, null, 2)}</pre></details>}
    </details>

    <Sheet open={voidOpen} onClose={() => { if (!voidBusy) setVoidOpen(false) }} title={t('voidTitle')} locked={voidBusy} footer={<>
      <Button variant="secondary" disabled={voidBusy} onClick={() => setVoidOpen(false)}>{t('cancel')}</Button>
      {pending && voidError ? <Button variant="secondary" disabled={voidBusy} onClick={refresh}>{t('refreshDetail')}</Button> : null}
      <Button variant="danger" loading={voidBusy} disabled={!voidReason.trim()} onClick={() => void submitVoid(Boolean(pending && voidError))}>{pending && voidError ? t('voidAgain') : t('voidConfirm')}</Button>
    </>}>
      <div className="stack">
        <Notice tone="warn" title={t('voidHint')}>{t('voidConfirmHint')}</Notice>
        <dl className="breakdown-list">
          <div><dt>{t('currentScope')}</dt><dd>{scope === 'store' ? t('storeLedger') : t('headquartersLedger')}</dd></div>
          <div><dt>{t('currentStore')}</dt><dd>{scope === 'store' ? store?.name ?? storeUuid : t('headquartersLedger')}</dd></div>
          <div><dt>{t('accountingDate')}</dt><dd>{detail.accounting_date}</dd></div>
          <div><dt>{t('bankCashLabel')}</dt><dd>{amountsKnown ? formatDetailAmount(journalTotal) : '—'}</dd></div>
          <div><dt>{t('numberLabel')}</dt><dd>{detail.number ?? detail.id}</dd></div>
        </dl>
        <Field label={t('voidReason')} required>
          <input value={voidReason} maxLength={1000} disabled={voidBusy || Boolean(pending)} placeholder={t('voidReasonPlaceholder')} onChange={(event) => setVoidReason(event.target.value)} />
        </Field>
        {voidError ? <Notice tone="error" title={t(errorInfo(voidError).key)}>
          {pending && <p>{t('pendingHint')}</p>}
          {errorInfo(voidError).detail ? <details className="error-detail"><summary>{t('moreInfo')}</summary><code>{errorInfo(voidError).detail}</code></details> : null}
        </Notice> : null}
        {pending && <Notice tone="warn">{t('pendingLocked')}</Notice>}
      </div>
    </Sheet>
  </div>
}
