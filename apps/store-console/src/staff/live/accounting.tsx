import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from 'antd-mobile'
import { ReceiptText } from 'lucide-react'
import { z } from 'zod'
import { useI18n, type MessageKey } from '../../shared/i18n'
import { ApiError } from '../adapters/api-client'
import { can, type StoreAccess, type StoreApi } from '../adapters/live'
import {
  buildStoreJournalMetadata, minor, newCommandId, minorFromDecimal, money, postStoreJournal, purchaseSnapshot,
  purchaseUnits, readLedgerWorkspace, readStoreJournal, readStoreJournals, voidStoreJournal, createStoreJournal,
  type PurchaseUnit, type StoreJournalMetadata, type StoreLedgerAccount, type StoreLedgerJournalDetail, type StoreLedgerWorkspace,
  type StorePurchaseSnapshot,
} from '../adapters/store-ledger'
import { errorKey, ListFeedback, Notice, PageControls, PageHeading, usePage } from './ui'

const trialSchema = z.object({
  data: z.array(z.object({ code: z.string(), name: z.string(), closing_debit: minor, closing_credit: minor })),
  report: z.object({ cutoff: minor }),
  paginator: z.object({ page: z.number(), has_next: z.boolean() }),
})
type DateRange = { from: string; to: string }
const states = { draft: 'accountingDraft', posted: 'accountingPosted', voided: 'accountingVoided' } as const

const postable = (account: StoreLedgerAccount) => Boolean(Number(account.active)) && Boolean(Number(account.postable))
const asRecord = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const asText = (value: unknown) => typeof value === 'string' ? value : ''

export function LiveAccounting({ api, access, initialJournalId = null }: { api: StoreApi; access: StoreAccess; initialJournalId?: string | null }) {
  const { t } = useI18n()
  const [workspace, setWorkspace] = useState<StoreLedgerWorkspace | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  useEffect(() => {
    let active = true
    void readLedgerWorkspace(api).then(result => {
      if (active) setWorkspace(result)
    }).catch(cause => { if (active) setError(errorKey(cause)) })
    return () => { active = false }
  }, [api])
  return <>
    <PageHeading eyebrow="staffWorkspace" title="accountingBook" subtitle={can(access, 'accounting', 'write') ? 'accountingEntryHint' : 'accountingReadOnly'} />
    {error && <p role="alert">{t(error)}</p>}
    {!workspace && !error && <p role="status">{t('loadingRecords')}</p>}
    {workspace && <StoreBook api={api} access={access} workspace={workspace} initialJournalId={initialJournalId} />}
  </>
}

function StoreBook({ api, access, workspace, initialJournalId }: { api: StoreApi; access: StoreAccess; workspace: StoreLedgerWorkspace; initialJournalId: string | null }) {
  const { t } = useI18n()
  const { book } = workspace
  const [selected, setSelected] = useState<{ id: string; detail?: StoreLedgerJournalDetail; error?: MessageKey } | null>(() => initialJournalId ? { id: initialJournalId } : null)
  const { detail, error } = selected ?? {}
  const load = useCallback((page: number) => readStoreJournals(api, page), [api])
  const state = usePage(load)
  useEffect(() => {
    if (!selected || selected.detail || selected.error) return
    // Each selection is a distinct request, even when reopening the same journal.
    void readStoreJournal(api, selected.id).then(result => {
      setSelected(current => current === selected ? { ...selected, detail: result } : current)
    }).catch(cause => {
      setSelected(current => current === selected ? { ...selected, error: errorKey(cause) } : current)
    })
  }, [api, selected])
  function refresh(id: string) {
    state.reload()
    setSelected(current => current === selected ? { id } : current)
  }

  return <>
    <h2>{book.entity}</h2>
    {can(access, 'accounting', 'write') && <QuickEntry api={api} access={access} workspace={workspace} saved={refresh} />}
    <h3>{t('accountingJournals')}</h3>
    {error && <p role="alert">{t(error)}</p>}
    <ListFeedback state={state} empty="accountingNoJournals" hint="accountingReadOnly" icon={ReceiptText} />
    <ul>{state.items.map(row => <li key={row.id}><button type="button" onClick={() => {
      if (selected?.id !== row.id || error) setSelected({ id: row.id })
    }}>{row.accounting_date} · {row.number ?? '—'} · {row.summary} · {t(states[row.state])}</button></li>)}</ul>
    <PageControls state={state} />
    {selected && !detail && !error && <p role="status">{t('loadingRecords')}</p>}
    {detail && detail.id === selected?.id && <JournalDetail api={api} access={access} workspace={workspace} detail={detail} onUpdated={refresh} onClose={() => setSelected(null)} />}
    <TrialBalance api={api} workspace={workspace} />
  </>
}

function QuickEntry({ api, access, workspace, saved }: { api: StoreApi; access: StoreAccess; workspace: StoreLedgerWorkspace; saved: (id: string) => void }) {
  const { t } = useI18n()
  const { book } = workspace
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: book.timezone }).format(new Date())
  const categoryAccounts = (direction: 'income' | 'expense') => workspace.accounts.filter(account =>
    postable(account) && account.classification === (direction === 'income' ? 'revenue' : 'expense'))
  const paymentAccounts = workspace.accounts.filter(account => postable(account) && account.classification === 'asset')
  const [direction, setDirection] = useState<'income' | 'expense'>('expense')
  const [category, setCategory] = useState(() => categoryAccounts('expense')[0]?.code ?? '')
  const [payment, setPayment] = useState(() => paymentAccounts[0]?.code ?? '')
  const [date, setDate] = useState(today)
  const [amount, setAmount] = useState('')
  const [summary, setSummary] = useState('')
  const [reference, setReference] = useState('')
  const [item, setItem] = useState('')
  const [quantity, setQuantity] = useState('')
  const [unit, setUnit] = useState<PurchaseUnit>('g')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)
  const [pending, setPending] = useState<{ phase: 'create' | 'post'; postAfter: boolean; date: string; summary: string; lines: { account_code: string; side: 'debit' | 'credit'; amount: string }[]; metadata: StoreJournalMetadata; createCommand: string; postCommand: string; draft?: StoreLedgerJournalDetail } | null>(null)
  const mutex = useRef(false)
  const categories = categoryAccounts(direction)
  const needAccounts = categories.length === 0 || paymentAccounts.length === 0
  const clearEntry = () => {
    setAmount(''); setSummary(''); setReference(''); setItem(''); setQuantity(''); setUnit('g')
  }
  const amountMinor = minorFromDecimal(amount, book.scale)
  const purchasePreview = direction === 'expense' && amountMinor && (item.trim() || quantity.trim())
    ? purchaseSnapshot(amountMinor, book.scale, item, quantity, unit)
    : null

  useEffect(() => {
    if (!categories.some(account => account.code === category)) setCategory(categories[0]?.code ?? '')
    if (!paymentAccounts.some(account => account.code === payment)) setPayment(paymentAccounts[0]?.code ?? '')
  }, [category, categories, payment, paymentAccounts])

  async function send(intent: NonNullable<typeof pending>) {
    if (mutex.current) return
    mutex.current = true
    setBusy(true); setError(null)
    try {
      let draft = intent.draft
      if (intent.phase === 'create') {
        draft = await createStoreJournal(api, {
          accounting_date: intent.date, summary: intent.summary, lines: intent.lines, metadata: intent.metadata, command_id: intent.createCommand,
        })
        if (!intent.postAfter) {
          setPending(null); clearEntry(); saved(draft.id); return
        }
        const next = { ...intent, phase: 'post' as const, draft }
        setPending(next)
        intent = next
      }
      if (!draft) throw new ApiError('invalid')
      await postStoreJournal(api, draft.id, { revision: draft.revision, command_id: intent.postCommand })
      setPending(null); clearEntry(); saved(draft.id)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) {
        setPending(null)
        if (intent.phase === 'post' && intent.draft) saved(intent.draft.id)
      }
      setError(errorKey(cause))
    } finally {
      mutex.current = false; setBusy(false)
    }
  }

  function submit(postAfter: boolean) {
    if (mutex.current || pending) return
    const amountMinor = minorFromDecimal(amount, book.scale)
    const categoryAccount = categories.find(account => account.code === category)
    if (!amountMinor || !date || !summary.trim() || !categoryAccount || !paymentAccounts.some(account => account.code === payment)) {
      setError('accountingInvalidEntry'); return
    }
    let purchase: StorePurchaseSnapshot | undefined
    if (direction === 'expense' && (item.trim() || quantity.trim())) {
      const snapshot = purchaseSnapshot(amountMinor, book.scale, item, quantity, unit)
      if (!snapshot) { setError('accountingInvalidPurchase'); return }
      purchase = snapshot
    }
    const metadata = buildStoreJournalMetadata({ direction, category: categoryAccount, reference, purchase })
    const lines = direction === 'income'
      ? [{ account_code: payment, side: 'debit' as const, amount: amountMinor }, { account_code: category, side: 'credit' as const, amount: amountMinor }]
      : [{ account_code: category, side: 'debit' as const, amount: amountMinor }, { account_code: payment, side: 'credit' as const, amount: amountMinor }]
    const intent = { phase: 'create' as const, postAfter, date, summary: summary.trim(), lines, metadata, createCommand: newCommandId(), postCommand: newCommandId() }
    setPending(intent)
    void send(intent)
  }

  if (needAccounts) return <Notice title="accountingEntryTitle">{t('accountingNeedAccounts')}</Notice>
  return <section className="workspace-panel">
    <h3>{t('accountingEntryTitle')}</h3>
    <p>{t('accountingEntryHint')}</p>
    <form onSubmit={event => { event.preventDefault(); submit(false) }}>
      <fieldset disabled={busy || !!pending} style={{ border: 0, padding: 0, margin: 0 }}>
        <label className="field">{t('accountingDirection')}<select value={direction} onChange={event => setDirection(event.target.value === 'income' ? 'income' : 'expense')}>
          <option value="expense">{t('accountingExpense')}</option><option value="income">{t('accountingIncome')}</option>
        </select></label>
        <label className="field">{t('accountingCategory')}<select required value={category} onChange={event => setCategory(event.target.value)}>
          {categories.map(account => <option key={account.code} value={account.code}>{account.code} · {account.name}</option>)}
        </select></label>
        <label className="field">{t('accountingPaymentAccount')}<select required value={payment} onChange={event => setPayment(event.target.value)}>
          {paymentAccounts.map(account => <option key={account.code} value={account.code}>{account.code} · {account.name}</option>)}
        </select></label>
        <label className="field">{t('cashDate')}<input required type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
        <label className="field">{t('cashAmount')} · {book.currency}<input required inputMode="decimal" value={amount} maxLength={22} onChange={event => setAmount(event.target.value)} /></label>
        <label className="field">{t('accountingSummary')}<input required value={summary} maxLength={240} onChange={event => setSummary(event.target.value)} /></label>
        <label className="field">{t('accountingReference')}<input value={reference} maxLength={120} onChange={event => setReference(event.target.value)} /></label>
        {direction === 'expense' && <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend>{t('accountingPurchaseDetails')}</legend>
          <label className="field">{t('accountingPurchaseItem')}<input value={item} maxLength={160} onChange={event => setItem(event.target.value)} /></label>
          <label className="field">{t('accountingPurchaseQuantity')}<input inputMode="decimal" value={quantity} maxLength={13} onChange={event => setQuantity(event.target.value.trim())} /></label>
          <label className="field">{t('accountingPurchaseUnit')}<select value={unit} onChange={event => setUnit(event.target.value as PurchaseUnit)}>
            {purchaseUnits.map(value => <option key={value} value={value}>{value === 'piece' ? t('accountingPiece') : value}</option>)}
          </select></label>
          {purchasePreview && <p>{t('accountingPurchasePrice')} · {purchasePreview.unitPrice} {book.currency}/{purchasePreview.baseUnit === 'piece' ? t('accountingPiece') : purchasePreview.baseUnit}</p>}
        </fieldset>}
        <Button type="submit" color="primary" block loading={busy && !pending?.postAfter}>{t('accountingSaveDraft')}</Button>
        {can(access, 'accounting', 'post') && <Button type="button" block disabled={busy || !!pending} onClick={() => submit(true)}>{t('accountingSavePost')}</Button>}
      </fieldset>
      {error && <p role="alert">{t(error)}</p>}
      {pending && !busy && <>
        <Notice>{t('accountingRetryUnknown')}</Notice>
        <Button block onClick={() => void send(pending)}>{t('accountingRetry')}</Button>
        <Button block fill="none" onClick={() => setPending(null)}>{t('accountingCancel')}</Button>
      </>}
    </form>
  </section>
}

function JournalDetail({ api, access, workspace, detail, onUpdated, onClose }: {
  api: StoreApi; access: StoreAccess; workspace: StoreLedgerWorkspace; detail: StoreLedgerJournalDetail; onUpdated: (id: string) => void; onClose: () => void
}) {
  const { t } = useI18n()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)
  const accountName = (code: string) => workspace.accounts.find(account => account.code === code)?.name ?? ''
  const unitLabel = (value: string) => value === 'piece' ? t('accountingPiece') : value
  const metadata = detail.metadata?.data
  const reference = asText(metadata?.reference)
  const purchase = asRecord(metadata?.purchase)
  async function run(action: () => Promise<unknown>) {
    if (busy) return
    setBusy(true); setError(null)
    try {
      await action(); onUpdated(detail.id)
    } catch (cause) { setError(errorKey(cause)) } finally { setBusy(false) }
  }
  function post() {
    void run(() => postStoreJournal(api, detail.id, { revision: detail.revision, command_id: newCommandId() }))
  }
  function voidDraft() {
    if (!reason.trim()) { setError('accountingVoidRequired'); return }
    void run(() => voidStoreJournal(api, detail.id, { revision: detail.revision, reason: reason.trim(), command_id: newCommandId() }))
  }
  return <section>
    <h3>{detail.summary}</h3>
    <p>{detail.accounting_date} · {t(states[detail.state])}{detail.number ? ` · ${detail.number}` : ''}</p>
    <button type="button" onClick={onClose}>{t('close')}</button>
    <ul>{detail.lines.map(line => <li key={line.position}>{line.account_code} · {accountName(line.account_code)} · {t(line.side === 'debit' ? 'accountingDebit' : 'accountingCredit')} · {money(line.amount, workspace.book.scale)} {workspace.book.currency}</li>)}</ul>
    {reference && <p>{t('accountingReference')}: {reference}</p>}
    {purchase && <div>
      <p>{t('accountingPurchaseDetails')}</p>
      <p>{t('accountingPurchaseItem')}: {asText(purchase.item)}</p>
      {asText(purchase.quantity) && <p>{t('accountingPurchaseQuantity')}: {asText(purchase.quantity)} {unitLabel(asText(purchase.unit))}</p>}
      {asText(purchase.unitPrice) && <p>{t('accountingPurchasePrice')}: {asText(purchase.unitPrice)} {workspace.book.currency}/{unitLabel(asText(purchase.baseUnit))}</p>}
    </div>}
    {error && <p role="alert">{t(error)}</p>}
    {detail.state === 'draft' && can(access, 'accounting', 'post') && <Button block color="primary" loading={busy} onClick={post}>{t('accountingPost')}</Button>}
    {detail.state === 'draft' && can(access, 'accounting', 'write') && <div>
      <label className="field">{t('accountingVoidReason')}<input value={reason} maxLength={1000} onChange={event => setReason(event.target.value)} /></label>
      <Button block fill="none" disabled={busy} onClick={voidDraft}>{t('accountingVoid')}</Button>
    </div>}
  </section>
}

function TrialBalance({ api, workspace }: { api: StoreApi; workspace: StoreLedgerWorkspace }) {
  const { t } = useI18n()
  const { book } = workspace
  const base = `${api.base}/accounting`
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [range, setRange] = useState<DateRange>(() => ({
    from: book.opening_date,
    to: [book.opening_date, new Intl.DateTimeFormat('sv-SE', { timeZone: book.timezone }).format(new Date())].sort()[1]!,
  }))
  const [result, setResult] = useState<(z.infer<typeof trialSchema> & { range: DateRange }) | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)
  async function run(page: number, previous?: typeof result) {
    const filters = previous?.range ?? range
    setBusy(true); setError(null)
    try {
      const params = new URLSearchParams({ ...filters, page: String(page), ...(previous && { cutoff: previous.report.cutoff }) })
      const response = await api.client.request(`${base}/reports/trial?${params}`)
      setResult({ ...trialSchema.parse(response), range: filters })
    } catch (cause) { setError(errorKey(cause)) } finally { setBusy(false) }
  }
  async function download() {
    if (!result) return
    setBusy(true); setError(null)
    try {
      const params = new URLSearchParams({ ...result.range, cutoff: result.report.cutoff })
      const file = await api.client.downloadCsv(`${base}/reports/trial/csv?${params}`)
      if (!mounted.current) return
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = 'accounting-trial.csv'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (cause) { setError(errorKey(cause)) } finally { setBusy(false) }
  }
  function submit(event: FormEvent) { event.preventDefault(); void run(1) }
  return <section>
    <h3>{t('accountingTrial')}</h3>
    <form onSubmit={submit}>
      <label>{t('accountingFrom')} <input type="date" required value={range.from} onChange={event => setRange({ ...range, from: event.target.value })} /></label>
      <label>{t('accountingTo')} <input type="date" required min={range.from} value={range.to} onChange={event => setRange({ ...range, to: event.target.value })} /></label>
      <button type="submit" disabled={busy}>{t('accountingRun')}</button>
    </form>
    {error && <p role="alert">{t(error)}</p>}
    {result && <>
      <p>{result.range.from} – {result.range.to}</p>
      <ul>{result.data.map(row => <li key={row.code}>{row.code} · {row.name} · {t('accountingDebit')}: {money(row.closing_debit, book.scale)} {book.currency} · {t('accountingCredit')}: {money(row.closing_credit, book.scale)} {book.currency}</li>)}</ul>
      <PageControls state={{
        page: result.paginator.page, hasNext: result.paginator.has_next, loading: busy, error,
        setPage: page => void run(page, result), reload: () => void run(result.paginator.page, result),
      }} />
      <button type="button" disabled={busy} onClick={() => void download()}>{t('accountingExport')}</button>
    </>}
  </section>
}
