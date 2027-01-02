import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button } from 'antd-mobile'
import JSZip from 'jszip'
import { ChevronDown, Clock3, Download, ExternalLink, LayoutGrid, Minus, Pencil, Plus, Printer, QrCode, ReceiptText, RotateCcw, SlidersHorizontal, UsersRound, XCircle } from 'lucide-react'
import { QRCodeCanvas } from 'qrcode.react'
import { useI18n, type MessageKey } from '../../shared/i18n'
import { can, type StoreAccess, StoreApi, type LiveCounter, type TradeOrderDetail, type TradeOrderRow } from '../adapters/live'
import { OrderAmountSummary } from './OrderAmountSummary'
import { ApiError } from '../adapters/api-client'
import { minorUnitsToInput, paidOrderCanRefund, paymentStatusMessage, refundReasonBytes, refundResultKind, validateRefundAmount } from '../order-refund'
import { CancellationInvoiceError, releaseInvoiceBeforeCancellation } from '../order-cancellation'
import { OrderRefundDetails } from './OrderRefundDetails'
import { DEFAULT_TRADE_ORDER_STATUSES, tradeOrderDate, tradeOrderQuery } from './order-filters'
import type { ReportDateTimeRange } from '../reporting'
import { counterQrFileNames, customerOrderingUrl } from '../table-qr'
import { diningOrderCanCancel } from '../dining-table-state'
import { AccessNotice, EditorAdvanced, EditorSection, EditorSheet, EditorToggle, ListFeedback, Notice, PageControls, StatusPill, errorKey, useCommand, usePage, LiveSheet as Sheet } from './ui'
import { LiveDining, summarizeDining, useDiningSessions } from './dining'
import { canManuallyPrintOrderStatus, ManualPrintSheet } from './ManualPrintSheet'

function CounterForm({ api, counter, done, onClose }: { api: StoreApi; counter: LiveCounter; done: () => void; onClose: () => void }) {
  const { t } = useI18n()
  const [name, setName] = useState(counter.name)
  const [code, setCode] = useState(counter.code)
  const [capacity, setCapacity] = useState(counter.capacity?.toString() ?? '')
  const [sort, setSort] = useState(counter.sort)
  const [enabled, setEnabled] = useState(counter.enabled)
  const capacityId = useId()
  return <EditorSheet title={t('tableDetail')} description="tableFormHint" onClose={onClose} onDone={done} submit={() => api.save('counters', counter.uuid, { name: name.trim(), code: code.trim(), capacity: capacity === '' ? null : Number(capacity), sort, enabled })} preview={<div className="editor-preview counter-preview"><div className="counter-preview-art"><TableGlyph /></div><div><p>{t('editorTablePreview')}</p><h3>{name.trim() || t('editorNewTable')}</h3><small>{code || '—'}<span>·</span>{capacity ? `${capacity} ${t('editorSeatUnit')}` : t('seatsUnknown')}</small></div><StatusPill muted={!enabled}>{t(enabled ? 'tableEnabled' : 'tableDisabled')}</StatusPill></div>}>
    <EditorSection title="editorBasics" index="01"><div className="editor-field-grid"><label className="field">{t('tableName')}<input required maxLength={120} value={name} placeholder={t('tableName')} onChange={(event) => setName(event.target.value)} /></label><label className="field">{t('tableCode')}<input required maxLength={50} value={code} placeholder="A01" onChange={(event) => setCode(event.target.value)} /></label></div></EditorSection>
    <EditorSection title="editorSeats" index="02"><div className="editor-capacity"><div><label htmlFor={capacityId}>{t('capacity')}</label><p>{t('seatsHint')}</p></div><div className="capacity-stepper"><button type="button" aria-label={t('decreaseSeats')} disabled={!capacity || Number(capacity) <= 1} onClick={() => setCapacity(String(Number(capacity) - 1))}><Minus size={16} /></button><input id={capacityId} type="number" min="1" max="100" step="1" value={capacity} onChange={(event) => setCapacity(event.target.value)} /><button type="button" aria-label={t('increaseSeats')} disabled={Number(capacity) >= 100} onClick={() => setCapacity(String(Number(capacity) + 1))}><Plus size={16} /></button></div></div><EditorToggle label="enabledField" hint="tableEnabledHint" checked={enabled} onChange={setEnabled} /></EditorSection>
    <EditorAdvanced><label className="field">{t('sortOrder')}<input required type="number" step="1" value={sort} onChange={(event) => setSort(Number(event.target.value))} /></label></EditorAdvanced>
  </EditorSheet>
}
function TableGlyph() {
  return <svg viewBox="0 0 120 75" fill="none" aria-hidden="true"><rect x="29" y="19" width="62" height="37" rx="11" fill="currentColor" fillOpacity=".08" stroke="currentColor" strokeWidth="1.4" /><rect x="42" y="9" width="14" height="6" rx="3" fill="currentColor" fillOpacity=".3" /><rect x="64" y="9" width="14" height="6" rx="3" fill="currentColor" fillOpacity=".3" /><rect x="42" y="60" width="14" height="6" rx="3" fill="currentColor" fillOpacity=".3" /><rect x="64" y="60" width="14" height="6" rx="3" fill="currentColor" fillOpacity=".3" /><path d="M43 37h34" stroke="currentColor" strokeOpacity=".2" strokeLinecap="round" /><circle cx="60" cy="37" r="8" stroke="currentColor" strokeOpacity=".3" /></svg>
}
export function LiveTables({ api, access, initialDate = null, initialPendingOnly = false }: { api: StoreApi; access: StoreAccess; initialDate?: string | null; initialPendingOnly?: boolean }) {
  const { t } = useI18n()
  const cashier = can(access, 'counter_session', 'read')
  const configurationAccess = can(access, 'counter', 'read')
  const [configuration, setConfiguration] = useState(!cashier && configurationAccess)
  const [editing, setEditing] = useState<LiveCounter | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  // The occupancy counts and the dining board share one session read, so switching between
  // the board and table configuration keeps both the counts and the board data current.
  const sessions = useDiningSessions(api, access, refreshKey, cashier)
  const occupancy = cashier ? summarizeDining(sessions.allItems) : null
  const occupancyReady = !sessions.loading && !sessions.error
  const occupancyText = occupancy
    ? t('tableOccupancy')
      .replace('{dining}', occupancyReady ? String(occupancy.dining) : '—')
      .replace('{idle}', occupancyReady ? String(occupancy.idle) : '—')
    : null
  return <>
    {((cashier && configurationAccess) || occupancyText) && <div className="cashier-view-header">
      {cashier && configurationAccess && <div className="workspace-filters cashier-view-tabs">{[false, true].map((value) => <button type="button" key={String(value)} aria-pressed={configuration === value} className={configuration === value ? 'active' : ''} onClick={() => setConfiguration(value)}>{t(value ? 'tableConfiguration' : 'diningBoard')}</button>)}</div>}
      {occupancyText && <p className="table-occupancy" role="status" aria-label={t('tableOccupancyLabel')}>{occupancyText}</p>}
    </div>}
    {configuration ? <CounterConfiguration api={api} access={access} onChanged={sessions.reload} /> : <LiveDining api={api} access={access} initialDate={initialDate} initialPendingOnly={initialPendingOnly} sessions={sessions} onEdit={setEditing} />}
    {editing && <CounterForm api={api} counter={editing} onClose={() => setEditing(null)} done={() => { setEditing(null); setRefreshKey((value) => value + 1) }} />}
  </>
}
function CounterConfiguration({ api, access, onChanged }: { api: StoreApi; access: StoreAccess; onChanged?: () => void }) {
  const { t } = useI18n()
  const load = useCallback(() => api.allCounters(), [api])
  const list = usePage(load, can(access, 'counter', 'read'))
  const [editing, setEditing] = useState<LiveCounter | null>(null)
  const [selectedQr, setSelectedQr] = useState<LiveCounter | null>(null)
  const [qrBusy, setQrBusy] = useState(false)
  const [qrFeedback, setQrFeedback] = useState<MessageKey | null>(null)
  const qrCanvases = useRef(new Map<string, HTMLCanvasElement>())
  const visible = list.items
  const downloadQrs = async (counters: LiveCounter[], all: boolean) => {
    if (qrBusy || !counters.length) return
    setQrBusy(true)
    setQrFeedback(null)
    try {
      const canvases = counters.map((counter) => {
        const canvas = qrCanvases.current.get(counter.uuid)
        if (!canvas) throw new Error('QR canvas is not ready')
        return canvas
      })
      if (!all) {
        downloadBlob(await canvasPngBlob(canvases[0]), counterQrFileNames(counters)[0])
        setQrFeedback('tableQrDownloadReady')
        return
      }
      const zip = new JSZip()
      const names = counterQrFileNames(counters)
      for (let index = 0; index < canvases.length; index += 1) {
        zip.file(names[index], await canvasPngBlob(canvases[index]))
      }
      const archive = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
      downloadBlob(archive, `桌台点餐二维码-${new Date().toISOString().slice(0, 10)}.zip`)
      setQrFeedback('tableQrDownloadAllReady')
    } catch {
      setQrFeedback('tableQrDownloadFailed')
    } finally {
      setQrBusy(false)
    }
  }
  const feedback = qrFeedback && <p className={`table-qr-feedback ${qrFeedback === 'tableQrDownloadFailed' ? 'is-error' : ''}`} role="status">{t(qrFeedback)}</p>
  return <>{!can(access, 'counter', 'read') ? <AccessNotice /> : <>
      <ListFeedback state={{ ...list, items: visible }} empty="firstTable" hint="existingTablesHint" icon={LayoutGrid} />
      <div className="table-qr-toolbar"><div><strong>{t('tableQrBatchTitle')}</strong><small>{t('tableQrBatchHint')}</small></div><Button loading={qrBusy} disabled={!visible.length || qrBusy} onClick={() => void downloadQrs(visible, true)}><Download size={15} />{qrBusy ? t('tableQrDownloading') : t('tableQrDownloadAll')}</Button></div>
      {!selectedQr && feedback}
      <div className="workspace-table-grid workspace-table-grid-compact">{visible.map((counter) => <article className={`workspace-table-card workspace-table-card-compact ${counter.enabled ? '' : 'is-disabled'}`} key={counter.uuid}>
        <div className="table-config-top"><h2>{counter.name}</h2><Button size="mini" className="table-config-edit" aria-label={t('edit')} disabled={!can(access, 'counter', 'update')} onClick={() => setEditing(counter)}><Pencil size={13} /></Button></div><p className="table-config-seats"><UsersRound size={14} />{counter.capacity ?? '—'} {t('capacity')}</p>
        <Button block className="table-qr-open" onClick={() => { setQrFeedback(null); setSelectedQr(counter) }}><QrCode size={14} />{t('tableQrView')}</Button>
      </article>)}</div><PageControls state={list} detail />
      <div className="table-qr-export-stage" aria-hidden="true">{visible.map((counter) => <QRCodeCanvas key={counter.uuid} ref={(canvas) => { if (canvas) qrCanvases.current.set(counter.uuid, canvas); else qrCanvases.current.delete(counter.uuid) }} data-table-export-qr={counter.uuid} value={customerOrderingUrl(counter.uuid, access.store.uuid)} size={320} level="M" marginSize={2} bgColor="#ffffff" fgColor="#201813" />)}</div>
    </>}
    {editing && <CounterForm api={api} counter={editing} onClose={() => setEditing(null)} done={() => { setEditing(null); list.reload(); onChanged?.() }} />}
    {selectedQr && <Sheet open title={t('tableQrTitle')} onClose={() => { setSelectedQr(null); setQrFeedback(null) }} className="table-qr-sheet">
      <div className="table-qr-dialog"><header><span>{t('tableNumber')}</span><h2>{selectedQr.name}</h2><small>{selectedQr.code}</small></header><div className="table-qr-code"><QRCodeCanvas data-table-qr={selectedQr.uuid} value={customerOrderingUrl(selectedQr.uuid, access.store.uuid)} size={220} level="M" marginSize={2} bgColor="#ffffff" fgColor="#201813" title={`${selectedQr.name || selectedQr.code} ${t('tableQrTitle')}`} /></div><p className="table-qr-hint">{t('tableQrScanHint')}</p><code className="table-qr-url" title={customerOrderingUrl(selectedQr.uuid, access.store.uuid)}>{customerOrderingUrl(selectedQr.uuid, access.store.uuid)}</code><div className="table-qr-actions"><Button block className="table-qr-download" loading={qrBusy} disabled={qrBusy} onClick={() => void downloadQrs([selectedQr], false)}><Download size={14} />{t('tableQrDownload')}</Button><Button block className="table-qr-order" disabled={qrBusy} onClick={() => { window.open(customerOrderingUrl(selectedQr.uuid, access.store.uuid), '_blank', 'noopener,noreferrer') }}><ExternalLink size={14} />{t('tableQrOrderNow')}</Button></div>{feedback}</div>
    </Sheet>}
  </>
}

function canvasPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG generation failed')), 'image/png')
  })
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

const statusLabels: Record<string, MessageKey> = { draft: 'diningDraft', pending: 'diningPending', confirmed: 'diningConfirmed', paid: 'diningPaid', fulfilled: 'stateFulfilled', completed: 'diningCompleted', cancelled: 'stateCancelled', refunded: 'diningRefunded', merged: 'diningMerged' }
const hiddenOrderStatuses = new Set(['cancelled', 'merged'])
const selectableOrderStatuses = Object.entries(statusLabels).filter(([value]) => !hiddenOrderStatuses.has(value))
function orderReference(order: Pick<TradeOrderRow, 'tradeOrderUuid' | 'batchNumber'>): string {
  const prefix = `#${order.tradeOrderUuid.slice(0, 8).toUpperCase()}`
  return order.batchNumber ? `${prefix}-${order.batchNumber}` : prefix
}

export function LiveOrders({ api, access, initialRange }: { api: StoreApi; access: StoreAccess; initialRange?: ReportDateTimeRange | null }) {
  const { t, locale } = useI18n()
  const filterPanelId = useId()
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [statuses, setStatuses] = useState<Set<string>>(() => new Set(DEFAULT_TRADE_ORDER_STATUSES))
  const [tableCode, setTableCode] = useState('')
  const defaultRange = useRef({
    startDate: initialRange?.startDate || tradeOrderDate(new Date(), access.store.timezone),
    endDate: initialRange?.endDate || tradeOrderDate(new Date(), access.store.timezone),
  }).current
  const [startDate, setStartDate] = useState(defaultRange.startDate)
  const [endDate, setEndDate] = useState(defaultRange.endDate)
  const canReadOrders = can(access, 'counter_order', 'read')
  const canCancelOrders = can(access, 'counter_order', 'cancel')
  const canRefundOrders = can(access, 'order', 'refund')
  const canPrintOrders = can(access, 'order', 'print')
  const load = useCallback(async (page: number) => {
    const query = tradeOrderQuery({ statuses, tableCode, startDate, endDate })
    if (!query) return { items: [], hasNext: false, total: 0 }
    return api.tradeOrders(page, query)
  }, [api, statuses, tableCode, startDate, endDate])
  const list = usePage(load, canReadOrders)
  const [knownCounters, setKnownCounters] = useState<Map<string, { code: string; name: string }>>(() => new Map())
  const [selected, setSelected] = useState<{ order: TradeOrderRow; detail?: TradeOrderDetail; error?: MessageKey } | null>(null)
  const [refunding, setRefunding] = useState<TradeOrderRow | null>(null)
  const [cancelling, setCancelling] = useState<TradeOrderRow | null>(null)
  const [printing, setPrinting] = useState<TradeOrderRow | null>(null)
  const [checkoutPrinting, setCheckoutPrinting] = useState<TradeOrderRow | null>(null)
  useEffect(() => {
    setKnownCounters((current) => {
      let changed = false
      const next = new Map(current)
      for (const { counter } of list.items) {
        if (counter && !next.has(counter.code)) {
          next.set(counter.code, { code: counter.code, name: counter.name })
          changed = true
        }
      }
      return changed ? next : current
    })
  }, [list.items])
  const detail = selected?.detail ?? null
  useEffect(() => {
    if (!selected || selected.detail || selected.error) return
    void api.tradeOrderDetail(selected.order.tradeOrderUuid).then((result) => {
      setSelected((current) => current === selected ? { ...selected, detail: result } : current)
    }).catch((cause: unknown) => {
      setSelected((current) => current === selected ? { ...selected, error: errorKey(cause) } : current)
    })
  }, [api, selected])
  const counterOptions = [...knownCounters.values()].sort((left, right) => left.name.localeCompare(right.name))
  const allStatusesSelected = selectableOrderStatuses.every(([value]) => statuses.has(value))
  const filtersActive = tableCode.trim() !== ''
    || startDate !== defaultRange.startDate
    || endDate !== defaultRange.endDate
    || !(statuses.size === DEFAULT_TRADE_ORDER_STATUSES.length && DEFAULT_TRADE_ORDER_STATUSES.every((status) => statuses.has(status)))
  const applyStatuses = (next: Set<string>) => { setStatuses(next); list.setPage(1) }
  const toggleStatus = (value: string) => {
    const next = new Set(statuses)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    applyStatuses(next)
  }
  const applyTableCode = (value: string) => { setTableCode(value); list.setPage(1) }
  const applyStartDate = (value: string) => { setStartDate(value); list.setPage(1) }
  const applyEndDate = (value: string) => { setEndDate(value); list.setPage(1) }
  const resetFilters = () => {
    setStatuses(new Set(DEFAULT_TRADE_ORDER_STATUSES))
    setTableCode('')
    setStartDate(defaultRange.startDate)
    setEndDate(defaultRange.endDate)
    list.setPage(1)
  }
  const openRefund = (target: TradeOrderRow) => {
    setSelected(null)
    setRefunding(target)
  }
  return <>
    {!canReadOrders ? <AccessNotice /> : <>
      <div className="trade-order-filter-toggle-row"><button type="button" className={`trade-order-filter-toggle ${filtersOpen ? 'is-open' : ''}`} aria-expanded={filtersOpen} aria-controls={filterPanelId} onClick={() => setFiltersOpen((open) => !open)}><SlidersHorizontal size={15} />{t('orderFilters')}<ChevronDown size={15} className="trade-order-filter-chevron" /></button></div>
      {filtersOpen && <section id={filterPanelId} className="trade-order-filters" aria-label={t('orderFilters')}>
        <div className="trade-order-filter-grid">
          <label className="field"><span>{t('tableNumber')}</span><select aria-label={t('tableNumber')} value={tableCode} onChange={(event) => applyTableCode(event.target.value)}><option value="">{t('allTables')}</option>{counterOptions.map((counter) => <option key={counter.code} value={counter.code}>{counter.name}</option>)}</select></label>
          <div className="trade-order-date-range" role="group" aria-label={t('tradeOrderDate')}>
            <span className="trade-order-date-range-title">{t('tradeOrderDate')}</span>
            <div className="trade-order-date-range-fields">
              <label className="field"><span>{t('reportStartDate')}</span><input aria-label={t('reportStartDate')} type="date" value={startDate} onChange={(event) => applyStartDate(event.target.value)} /></label>
              <span className="trade-order-date-separator" aria-hidden="true">—</span>
              <label className="field"><span>{t('reportEndDate')}</span><input aria-label={t('reportEndDate')} type="date" value={endDate} onChange={(event) => applyEndDate(event.target.value)} /></label>
            </div>
          </div>
        </div>
        <div className="trade-order-statuses" role="group" aria-label={t('orderStatus')}>
          <span>{t('orderStatus')}</span>
          <button type="button" aria-pressed={allStatusesSelected} onClick={() => applyStatuses(allStatusesSelected ? new Set() : new Set(selectableOrderStatuses.map(([value]) => value)))}>{t('allStatuses')}</button>
          {selectableOrderStatuses.map(([value, label]) => <button type="button" key={value} aria-pressed={statuses.has(value)} onClick={() => toggleStatus(value)}>{t(label)}</button>)}
        </div>
        <button type="button" className="trade-order-filter-reset" onClick={resetFilters}>{t('resetFilters')}</button>
      </section>}
      <ListFeedback state={list} empty={filtersActive ? 'noSearchResults' : 'firstOrder'} hint={filtersActive ? 'adjustSearch' : 'firstOrderHint'} icon={ReceiptText} />
      <div className="workspace-order-list">{list.items.map((order) => {
        const refundable = paidOrderCanRefund(order)
        const paymentLabel = paymentStatusMessage(order.paymentStatus)
        const confirmed = order.status === 'confirmed'
        return <article key={order.tradeOrderUuid}><div className="order-card-heading"><span className="order-card-reference" title={order.tradeOrderUuid}><ReceiptText size={14} /><small>{t('orderNo')}</small><strong>{orderReference(order)}</strong></span><StatusPill muted={order.status !== 'pending' && order.status !== 'confirmed'}>{statusLabels[order.status] ? t(statusLabels[order.status]) : order.status}</StatusPill></div>
          {paymentLabel && <p>{t('diningPaymentState')} · {t(paymentLabel)}</p>}
          <div className="order-card-body"><div className="order-card-table"><span>{t('tableNumber')}</span><h2>{order.counter?.name ?? t('orderCounterUnbound')}</h2><p><Clock3 size={12} /><span>{t('orderCreatedAt')}</span><time dateTime={order.createdAt}>{formatDate(order.createdAt, locale)}</time></p><p><Clock3 size={12} /><span>{t('orderPaidAt')}</span>{order.paidAt ? <time dateTime={order.paidAt}>{formatDate(order.paidAt, locale)}</time> : <span>{t('orderUnpaid')}</span>}</p></div><strong className="order-card-amount">{formatOrderAmount(order, locale)}</strong></div><div className="order-card-footer"><span>{t('diningMode')} · {order.diningModeName ?? t('diningModeNotRecorded')}</span><div className="order-card-actions">{canPrintOrders && canManuallyPrintOrderStatus(order.status) && <><Button className="order-card-print" onClick={() => setCheckoutPrinting(order)}><Printer size={14} />{t('paymentPrintReceipt')}</Button><Button className="order-card-print" onClick={() => setPrinting(order)}><Printer size={14} />{t('manualPrintAction')}</Button></>}{confirmed && <Button color="danger" fill="outline" disabled={!canCancelOrders} aria-label={canCancelOrders ? t('cancelOrder') : t('cancelOrderPermissionRequired')} onClick={() => setCancelling(order)}><XCircle size={14} />{t('cancelOrder')}</Button>}{refundable && <Button disabled={!canRefundOrders} aria-label={canRefundOrders ? t('refund') : t('refundPermissionRequired')} onClick={() => openRefund(order)}><RotateCcw size={14} />{t('refund')}</Button>}<Button onClick={() => setSelected({ order })}>{t('view')}<ChevronDown size={14} /></Button></div></div></article>
      })}</div>
      <PageControls state={list} />
    </>}
    {selected && <Sheet open title={t('orderDetails')} onClose={() => setSelected(null)}>
      {detail ? <>
        <OrderDetail detail={detail} canCancel={detail.status === 'confirmed'} cancelAllowed={canCancelOrders} onCancel={() => { setSelected(null); setCancelling(detail) }} canRefund={paidOrderCanRefund(detail)} refundAllowed={canRefundOrders} onRefund={() => openRefund(detail)} canPrint={canPrintOrders && canManuallyPrintOrderStatus(detail.status)} onCheckoutPrint={() => { setCheckoutPrinting(detail); setSelected(null) }} onPrint={() => { setPrinting(detail); setSelected(null) }} />
        {detail.hasInvoice && <OrderRefundDetails api={api} tradeOrderUuid={detail.tradeOrderUuid} historyAllowed={canRefundOrders} />}
      </> : selected.error ? <div className="workspace-error" role="alert"><p>{t(selected.error)}</p></div> : <p role="status">{t('loading')}</p>}
    </Sheet>}
    {refunding && <OrderRefundSheet api={api} target={refunding} onClose={() => setRefunding(null)} onRefunded={list.reload} />}
    {cancelling && <CancelOrderSheet api={api} target={cancelling} onClose={() => setCancelling(null)} onCancelled={() => { setCancelling(null); list.reload() }} />}
    {printing && <ManualPrintSheet api={api} access={access} tradeOrderUuid={printing.tradeOrderUuid} orderLabel={orderReference(printing)} purpose="reprint" onClose={() => setPrinting(null)} />}
    {checkoutPrinting && <ManualPrintSheet api={api} access={access} tradeOrderUuid={checkoutPrinting.tradeOrderUuid} orderLabel={orderReference(checkoutPrinting)} purpose="checkout" onClose={() => setCheckoutPrinting(null)} />}
  </>
}
function formatOrderAmount(order: { totalAmount: number; currency: string }, locale: string) { return new Intl.NumberFormat(locale, { style: 'currency', currency: order.currency }).format(order.totalAmount / 100) }
function formatDate(value: string, locale: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(date)
}
function OrderDetail({ detail, canCancel, cancelAllowed, onCancel, canRefund, refundAllowed, onRefund, canPrint, onCheckoutPrint, onPrint }: { detail: TradeOrderDetail; canCancel: boolean; cancelAllowed: boolean; onCancel: () => void; canRefund: boolean; refundAllowed: boolean; onRefund: () => void; canPrint: boolean; onCheckoutPrint: () => void; onPrint: () => void }) {
  const { t, locale } = useI18n()
  return <div className="workspace-order-detail">
    <div className="order-detail-hero"><span><ReceiptText size={28} strokeWidth={1.3} /></span><p>{t('amount')}</p><strong>{formatOrderAmount(detail, locale)}</strong><StatusPill>{statusLabels[detail.status] ? t(statusLabels[detail.status]) : detail.status}</StatusPill><small>{detail.status}</small></div>
    <dl className="order-detail-meta"><dt>{t('orderNo')}</dt><dd>{orderReference(detail)}</dd><dt>{t('tableNumber')}</dt><dd>{detail.counter?.name ?? t('orderCounterUnbound')}</dd><dt>{t('orderCreatedAt')}</dt><dd>{formatDate(detail.createdAt, locale)}</dd><dt>{t('orderPaidAt')}</dt><dd>{detail.paidAt ? formatDate(detail.paidAt, locale) : t('orderUnpaid')}</dd><dt>{t('diningMode')}</dt><dd>{detail.diningModeName ?? t('diningModeNotRecorded')}</dd><dt>{t('diningPaymentState')}</dt><dd>{detail.paymentStatus ?? t('diningNoPayment')}</dd></dl>
    <h3>{t('orderItems')}</h3><div className="order-snapshot-items">{detail.items.map((item, index) => <div key={`${item.specificationUuid ?? item.productName}-${index}`}><span className="snapshot-item-index">{String(index + 1).padStart(2, '0')}</span><span>{item.productName}{item.specificationName ? ` · ${item.specificationName}` : ''}</span><strong>×{item.quantity}</strong></div>)}</div>
    <OrderAmountSummary order={detail} />
    {canCancel && <Button block color="danger" fill="outline" disabled={!cancelAllowed} aria-label={cancelAllowed ? t('cancelOrder') : t('cancelOrderPermissionRequired')} onClick={onCancel}><XCircle size={15} />{t('cancelOrder')}</Button>}
    {canRefund && <Button block className="order-detail-refund" disabled={!refundAllowed} onClick={onRefund}><RotateCcw size={15} />{refundAllowed ? t('refundOrder') : t('refundPermissionRequired')}</Button>}
    {canPrint && <Button block className="order-detail-print" onClick={onCheckoutPrint}><Printer size={15} />{t('paymentPrintReceipt')}</Button>}
    {canPrint && <Button block className="order-detail-print" onClick={onPrint}><Printer size={15} />{t('manualPrintAction')}</Button>}
  </div>
}

function CancelOrderSheet({ api, target, onClose, onCancelled }: { api: StoreApi; target: TradeOrderRow; onClose: () => void; onCancelled: () => void }) {
  const { t } = useI18n()
  const formId = useId()
  const [reason, setReason] = useState(() => t('cancelConfirmedReason'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const commandUuid = useCommand({ orderUuid: target.tradeOrderUuid, reason: reason.trim() })
  const submit = async () => {
    if (busy) return
    setError('')
    if (!navigator.onLine) { setError(t('networkFailed')); return }
    if (!reason.trim()) { setError(t('validInput')); return }
    const counter = target.counter
    if (!counter) { setError(cancelBlockedMessage(target.cancelBlockedReason, t)); return }
    setBusy(true)
    try {
      // The trade-order list can be old. Resolve the order and version from the current
      // counter session immediately before cancelling so a batch change does not stale-lock it.
      let current = await api.counterSession(counter.uuid)
      if (!current.ordersVisible) throw new Error(t('cancelFailureOrderState').replace('{order}', orderReference(target)))
      let order = current.orders.find((entry) => entry.tradeOrderUuid === target.tradeOrderUuid)
      if (!order) throw new Error(t('cancelFailureOrderMissing').replace('{order}', orderReference(target)))
      if (!diningOrderCanCancel(order)) throw new Error(cancelBlockedMessage(order.cancelBlockedReason, t))
      if (order.cancelBlockedReason && order.cancelBlockedReason !== 'payment_started') throw new Error(cancelBlockedMessage(order.cancelBlockedReason, t))
      if (await releaseInvoiceBeforeCancellation(api, order)) {
        current = await api.counterSession(counter.uuid)
        if (!current.ordersVisible) throw new Error(t('cancelFailureOrderState').replace('{order}', orderReference(target)))
        order = current.orders.find((entry) => entry.tradeOrderUuid === target.tradeOrderUuid)
        if (!order) throw new Error(t('cancelFailureOrderMissing').replace('{order}', orderReference(target)))
        if (!diningOrderCanCancel(order)) throw new Error(cancelBlockedMessage(order.cancelBlockedReason, t))
        if (order.cancelBlockedReason && order.cancelBlockedReason !== 'payment_started') throw new Error(cancelBlockedMessage(order.cancelBlockedReason, t))
      }
      await api.counterCommand(counter.uuid, 'cancel', {
        version: current.version,
        orderUuid: order.uuid,
        reason: reason.trim(),
        commandUuid,
      })
      onCancelled()
    } catch (cause) {
      setError(cancelFailureMessage(cause, t))
    } finally {
      setBusy(false)
    }
  }
  return <Sheet open title={t('cancelConfirmedTitle')} onClose={() => { if (!busy) onClose() }} footer={<div className="editor-footer"><p><XCircle size={13} />{t('orderCancelHint')}</p><div><Button disabled={busy} onClick={onClose}>{t('cancel')}</Button><Button type="submit" form={formId} color="danger" loading={busy}><XCircle size={15} />{t('cancelPendingConfirm')}</Button></div></div>}>
    <form id={formId} className="form-stack" aria-busy={busy} onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <fieldset disabled={busy} className="form-stack">
      <Notice title="cancelConfirmedTitle">{t('cancelConfirmedHint').replace('{order}', orderReference(target))}</Notice>
      <label className="field"><span>{t('cancelReason')}</span><textarea required rows={3} maxLength={500} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} /></label>
      </fieldset>
      {error && <div className="workspace-error" role="alert"><XCircle size={18} /><p>{error}</p></div>}
    </form>
  </Sheet>
}

function cancelBlockedMessage(reason: string | null | undefined, t: (key: MessageKey) => string): string {
  if (reason === 'payment_started') return t('cancelBlockedPaymentStarted')
  if (reason === 'inventory_reserved') return t('cancelBlockedInventoryReserved')
  if (reason === 'projection_pending') return t('cancelBlockedProjectionPending')
  if (reason === 'order_processed') return t('cancelBlockedOrderProcessed')
  if (reason === 'order_ineligible') return t('cancelBlockedOrderIneligible')
  return reason ? t('cancelBlockedServerReason').replace('{reason}', reason) : t('cancelBlockedOrderState')
}

function cancelFailureMessage(cause: unknown, t: (key: MessageKey) => string): string {
  if (cause instanceof CancellationInvoiceError) {
    if (cause.code === 'payment_already_paid') return t('cancelBlockedPaymentPaid')
    if (cause.code === 'payment_close_unconfirmed') return t('cancelPaymentCloseUnconfirmed')
    if (cause.code === 'invoice_reference_missing') return t('cancelPaymentInvoiceMissing')
    return t('cancelPaymentCloseFailed')
  }
  if (cause instanceof ApiError) {
    const detail = [cause.status ? `HTTP ${cause.status}` : null, cause.serverMessage ?? cause.kind].filter(Boolean).join(' · ')
    return detail || t('requestFailed')
  }
  return cause instanceof Error ? cause.message : t('requestFailed')
}

function OrderRefundSheet({ api, target, onClose, onRefunded }: { api: StoreApi; target: TradeOrderRow; onClose: () => void; onRefunded: () => void }) {
  const { t, locale } = useI18n()
  const formId = useId()
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [preview, setPreview] = useState<Awaited<ReturnType<StoreApi['refundPreview']>> | null>(null)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [outcome, setOutcome] = useState<MessageKey | null>(null)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const formatMoney = (cents: number, currency: string) => {
    try { return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100) }
    catch { return `${currency} ${(cents / 100).toFixed(2)}` }
  }
  const failure = (cause: unknown, fallback: MessageKey) => {
    if (!(cause instanceof ApiError)) return t(fallback)
    if (cause.status === 403) return t('refundPermissionRequired')
    if (cause.kind === 'network') return t('refundNetworkUnknown')
    if (cause.serverMessage === 'refund_pending') return t('refundAlreadyProcessing')
    if (cause.serverMessage === 'invalid_refund_amount') return t('refundAmountExceeds')
    if (cause.serverMessage === 'order_not_refundable') return t('refundNoBalance')
    if (cause.serverMessage === 'order_invoice_mismatch') return t('refundContextChanged')
    if (cause.serverMessage === 'refund_idempotency_conflict') return t('refundContextChanged')
    return cause.serverMessage || t(fallback)
  }
  useEffect(() => {
    let active = true
    setLoading(true)
    void api.refundPreview(target.tradeOrderUuid).then((next) => {
      if (!active) return
      if (!next.canRefund) { setError(t('refundNoBalance')); return }
      setPreview(next)
      setAmount(minorUnitsToInput(next.refundableAmount))
      setLoaded(true)
    }).catch((cause: unknown) => { if (active) setError(failure(cause, 'refundLoadFailed')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [api, target.tradeOrderUuid])
  const validation = preview ? validateRefundAmount(amount, preview.refundableAmount) : { cents: null, error: 'refundAmountPositive' as const }
  const amountError = touched && validation.error ? t(validation.error) : ''
  const reasonTooLong = refundReasonBytes(reason.trim()) > 1000
  const reasonError = touched && (!reason.trim() || reasonTooLong) ? t(reasonTooLong ? 'refundReasonTooLong' : 'refundReasonRequired') : ''
  const idempotencyKey = useCommand({ tradeOrderUuid: target.tradeOrderUuid, amount: validation.cents, reason: reason.trim() })
  const close = () => { if (!submitting) onClose() }
  const submit = async () => {
    if (lock.current || outcome || !preview || !loaded) return
    setTouched(true)
    if (validation.error || !validation.cents || !reason.trim() || reasonTooLong) return
    if (!confirming) { setConfirming(true); return }
    lock.current = true
    setSubmitting(true)
    setError('')
    try {
      const result = await api.refundOrder(target.tradeOrderUuid, validation.cents, reason, idempotencyKey)
      const kind = refundResultKind(result.status)
      setOutcome(({ processing: 'refundProcessing', unknown: 'refundNetworkUnknown', succeeded: 'refundCompleted', failed: 'refundResultFailed' } as const)[kind])
      onRefunded()
    } catch (cause) {
      setError(failure(cause, 'refundFailed'))
      setConfirming(false)
    } finally {
      lock.current = false
      setSubmitting(false)
    }
  }
  return <Sheet open title={t('refundOrder')} onClose={close} footer={<div className="editor-footer order-refund-footer">{outcome ? <><p><RotateCcw size={13} />{t(outcome)}</p><Button block color="primary" onClick={close}>{t('confirm')}</Button></> : <><p><RotateCcw size={13} />{confirming && preview && validation.cents ? t('refundConfirm').replace('{amount}', formatMoney(validation.cents, preview.currency)) : t('refundHint')}</p><div><Button disabled={submitting} onClick={() => confirming ? setConfirming(false) : close()}>{t(confirming ? 'refundBackToEdit' : 'cancel')}</Button><Button type="submit" form={formId} color="primary" loading={submitting} disabled={!loaded || loading}>{t(confirming ? 'confirm' : 'refundSubmit')}</Button></div></>}</div>}>
    <form id={formId} className="order-refund-form" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <header className="order-refund-heading"><span><ReceiptText size={22} /></span><div><small>{t('orderNo')}</small><strong>{orderReference(target)}</strong><p>{target.counter?.name ?? t('orderCounterUnbound')}</p></div></header>
      {loading && <div className="workspace-skeleton compact" role="status"><div><span /><i /><i /></div></div>}
      {error && <div className="workspace-error" role="alert"><RotateCcw size={18} /><p>{error}</p></div>}
      {preview && <>
        <div className="order-refund-summary"><div><span>{t('refundPaidAmount')}</span><strong>{formatMoney(preview.amount, preview.currency)}</strong></div><div><span>{t('refundAlreadyAmount')}</span><strong>{formatMoney(preview.refundedAmount, preview.currency)}</strong></div><div><span>{t('refundableAmount')}</span><strong>{formatMoney(preview.refundableAmount, preview.currency)}</strong></div><div><span>{t('method')}</span><strong>{preview.payment}</strong></div></div>
        {outcome ? <div className={`order-refund-result ${outcome === 'refundResultFailed' ? 'is-failed' : ''}`} role={outcome === 'refundResultFailed' ? 'alert' : 'status'}><RotateCcw size={22} /><div><strong>{t(outcome)}</strong><p>{t('refundHint')}</p></div></div> : <>
          <label className="field"><span>{t('refundAmount')}</span><input required inputMode="decimal" maxLength={16} value={amount} disabled={submitting || confirming} onBlur={() => setTouched(true)} onChange={(event) => { setAmount(event.target.value); setConfirming(false) }} placeholder={t('refundAmountPlaceholder')} />{amountError ? <small className="error-text">{amountError}</small> : <small>{t('refundAmountHint').replace('{amount}', formatMoney(preview.refundableAmount, preview.currency))}</small>}</label>
          <label className="field"><span>{t('refundReason')}</span><textarea required rows={3} maxLength={1000} value={reason} disabled={submitting || confirming} onBlur={() => setTouched(true)} onChange={(event) => { setReason(event.target.value); setConfirming(false) }} placeholder={t('refundReasonPlaceholder')} />{reasonError && <small className="error-text">{reasonError}</small>}</label>
          {confirming && <div className="order-refund-confirm" role="alert"><strong>{t('refundConfirm').replace('{amount}', formatMoney(validation.cents ?? 0, preview.currency))}</strong><p>{t('refundHint')}</p></div>}
        </>}
      </>}
    </form>
  </Sheet>
}
