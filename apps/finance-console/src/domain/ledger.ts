import { MAX_INT64, addChecked, byteLength, isIsoDate, lineAmountMinor, minorToDecimal, parseDecimalToMinor, parseQuantity, type QuantityUnit } from './money'
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_URL_BYTES, resolveAttachmentUrl } from './files'

export type Classification = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'
export type NormalSide = 'debit' | 'credit'
export type JournalState = 'draft' | 'posted' | 'voided'

export interface LedgerAccount {
  code: string
  name: string
  classification: Classification
  normal_side: NormalSide
  active: boolean
  postable: boolean
}

export interface AccountingBook {
  id: number
  entity: string
  currency: string
  scale: number
  timezone: string
  opening_date: string
  opening_state: string
  store_uuid?: string | null
}

export interface AccountingPeriod {
  month: string
  state: string
}

export interface BoundStore {
  uuid: string
  code?: string
  name?: string
  currency?: string
}

export interface FinanceWorkspace {
  book: AccountingBook | null
  accounts: LedgerAccount[]
  periods: AccountingPeriod[]
  capabilities: string[]
  store_uuids: string[]
  stores?: BoundStore[]
}

export interface JournalRow {
  id: string
  accounting_date: string
  summary: string
  origin: string
  state: JournalState
  revision: number
  number: string | null
  reversal_of: string | null
  store_uuid?: string | null
}

export interface JournalLine {
  account_code: string
  side: 'debit' | 'credit'
  amount: string
  description?: string
  position?: number
}

export interface JournalDetail extends JournalRow {
  store_uuid?: string | null
  attachments?: string[]
  metadata?: Record<string, unknown> | null
  lines: JournalLine[]
  evidence?: string
  reversed_by?: string | null
  posted_at?: string | null
  posted_by?: string | null
}

export type JournalListStateFilter = 'all' | 'draft' | 'posted'

/** Home-list visibility: only draft and posted vouchers are shown, optionally filtered by state and account. */
export function filterJournalList(
  details: readonly JournalDetail[],
  filter: { state?: JournalListStateFilter; accountCode?: string | null } = {},
): JournalDetail[] {
  const state = filter.state ?? 'all'
  return details.filter((detail) => {
    if (detail.state !== 'draft' && detail.state !== 'posted') return false
    if (state !== 'all' && detail.state !== state) return false
    if (filter.accountCode && !detail.lines.some((line) => line.account_code === filter.accountCode)) return false
    return true
  })
}

export interface AccountMapping {
  settlementDebit: string
  settlementCredit: string
}

export type MappingField = keyof AccountMapping
export const MAPPING_FIELDS: MappingField[] = ['settlementDebit', 'settlementCredit']

/** Store purchases always use this fixed two-account journal route. */
export const MATERIAL_PURCHASE_ACCOUNT_CODE = 'PURCHASE_COST'
export const MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE = 'HQ_CLEARING'

export function materialPurchaseAccountError(accounts: LedgerAccount[]): 'missing' | 'not_postable' | 'wrong_class' | null {
  const account = accounts.find((entry) => entry.code === MATERIAL_PURCHASE_ACCOUNT_CODE)
  if (!account) return 'missing'
  if (!account.active || !account.postable) return 'not_postable'
  return account.classification === 'expense' && account.normal_side === 'debit' ? null : 'wrong_class'
}

export function materialPurchaseAccount(accounts: LedgerAccount[]): LedgerAccount | null {
  return materialPurchaseAccountError(accounts) === null
    ? accounts.find((entry) => entry.code === MATERIAL_PURCHASE_ACCOUNT_CODE) ?? null
    : null
}

export function materialPurchaseClearingAccountError(accounts: LedgerAccount[]): 'missing' | 'not_postable' | 'wrong_class' | null {
  const account = accounts.find((entry) => entry.code === MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE)
  if (!account) return 'missing'
  if (!account.active || !account.postable) return 'not_postable'
  return account.classification === 'asset' && account.normal_side === 'debit' ? null : 'wrong_class'
}

export function materialPurchaseAccountsValid(accounts: LedgerAccount[]): boolean {
  return materialPurchaseAccountError(accounts) === null && materialPurchaseClearingAccountError(accounts) === null
}

export function mappingError(accounts: LedgerAccount[], field: MappingField, code: string): string | null {
  void field
  if (!code) return 'missing'
  const account = accounts.find((entry) => entry.code === code)
  if (!account) return 'missing'
  if (!account.active || !account.postable) return 'not_postable'
  return account.classification === 'asset' && account.normal_side === 'debit' ? null : 'wrong_class'
}

export function mappingErrors(accounts: LedgerAccount[], mapping: Partial<AccountMapping>, fields: MappingField[] = MAPPING_FIELDS): Partial<Record<MappingField, string>> {
  const errors: Partial<Record<MappingField, string>> = {}
  for (const field of fields) {
    const error = mappingError(accounts, field, mapping[field] ?? '')
    if (error) errors[field] = error
  }
  return errors
}

export function mappingIsValid(accounts: LedgerAccount[], mapping: Partial<AccountMapping> | null | undefined): mapping is AccountMapping {
  return Boolean(mapping) && MAPPING_FIELDS.every((field) => mappingError(accounts, field, mapping?.[field] ?? '') === null)
}

export function settlementMappingValid(accounts: LedgerAccount[], mapping: Partial<AccountMapping> | null | undefined): mapping is Pick<AccountMapping, 'settlementDebit' | 'settlementCredit'> & Partial<AccountMapping> {
  return Boolean(mapping) && Object.keys(mappingErrors(accounts, mapping ?? {}, ['settlementDebit', 'settlementCredit'])).length === 0
}

export interface PurchaseItemInput {
  key: string
  name: string
  unit: QuantityUnit | ''
  quantity: string
  price: string
  adjustment?: string
}

export type PurchaseEntryMode = 'manual' | 'recognize'

export interface PurchaseFormInput {
  deliveryNo: string
  deliveryDate: string
  accountingDate: string
  supplier: string
  freight: string
  items: PurchaseItemInput[]
}

export interface JournalCreatePayload {
  origin: 'manual'
  accounting_date: string
  summary: string
  lines: JournalLine[]
  evidence: ''
  attachments: string[]
  metadata: { schema: 1; data: Record<string, unknown> }
  store_uuid: string | null
  command_id: string
}

export interface DeliveryMetadataItem {
  name: string
  quantity: string
  unit: QuantityUnit
  grams?: string
  storePriceMinorPerJin?: string
  storePriceMinorPerKg?: string
  storePriceMinorPerPiece?: string
  lineMinor: string
}

export interface DeliveryMetadata {
  schema: 1
  data: {
    template: 'delivery_cost'
    deliveryNo: string
    deliveryDate: string
    supplier?: string
    items: DeliveryMetadataItem[]
    freightMinor: string
    totalMinor: string
  }
}

export type PurchaseBuildResult =
  | { ok: true; payload: JournalCreatePayload; metadata: DeliveryMetadata; storeTotalMinor: bigint }
  | { ok: false; errors: string[] }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const isUuid = (value: string) => UUID.test(value)

function httpUrl(value: string): boolean {
  if (byteLength(value) > MAX_ATTACHMENT_URL_BYTES || /[\u0000-\u001f\u007f]/.test(value)) return false
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}

export function validateAttachmentList(attachments: string[], options: { allowEmpty?: boolean } = {}): string | null {
  if (!Array.isArray(attachments)) return 'attachment_invalid'
  if (attachments.length === 0) return options.allowEmpty ? null : 'attachments_required'
  if (attachments.length > MAX_ATTACHMENTS) return 'attachments_too_many'
  for (const url of attachments) {
    if (typeof url !== 'string' || !httpUrl(url)) return 'attachment_invalid'
  }
  return null
}

export function compactMetadataBytes(metadata: unknown): number {
  return byteLength(JSON.stringify(metadata))
}

export function buildPurchaseDraft(input: {
  form: PurchaseFormInput
  book: AccountingBook
  storeUuid: string | null
  accounts: LedgerAccount[]
  attachments: string[]
  commandId: string
}): PurchaseBuildResult {
  const errors: string[] = []
  const { form, book, storeUuid, accounts, attachments, commandId } = input
  const headquarters = storeUuid === null
  if (storeUuid !== null && !isUuid(storeUuid)) errors.push('store_required')
  const deliveryNo = form.deliveryNo.trim()
  if (!deliveryNo) errors.push('delivery_no_required')
  else if (byteLength(deliveryNo) > 120) errors.push('delivery_no_too_long')
  if (!isIsoDate(form.deliveryDate)) errors.push('delivery_date_invalid')
  if (!isIsoDate(form.accountingDate)) errors.push('accounting_date_invalid')
  const supplier = form.supplier.trim()
  if (supplier && byteLength(supplier) > 160) errors.push('supplier_too_long')
  const freight = parseDecimalToMinor(form.freight.trim() || '0', book.scale, { allowZero: true })
  if (!freight.ok) errors.push('freight_invalid')
  const freightMinor = freight.ok ? freight.value : 0n

  if (materialPurchaseAccountError(accounts)) errors.push('material_purchase_account_invalid')
  if (materialPurchaseClearingAccountError(accounts)) errors.push('material_purchase_clearing_account_invalid')

  // Manual purchase entry does not require a source image. When an image is supplied,
  // it is still bounded and validated before it is written to the journal.
  const attachmentError = validateAttachmentList(attachments, { allowEmpty: true })
  if (attachmentError) errors.push(attachmentError)

  if (!Array.isArray(form.items) || form.items.length === 0) errors.push('items_required')
  if (form.items.length > 100) errors.push('items_too_many')

  const items: DeliveryMetadataItem[] = []
  let storeLinesSum = 0n
  let itemInvalid = false
  let totalInvalid = false
  for (const item of form.items) {
    const name = item.name.trim()
    if (!name) { errors.push('item_name_required'); itemInvalid = true; continue }
    if (byteLength(name) > 160) { errors.push('item_name_too_long'); itemInvalid = true; continue }
    if (!item.unit) { errors.push('item_unit_required'); itemInvalid = true; continue }
    const parsed = parseQuantity(item.quantity, item.unit)
    if (!parsed.ok) { errors.push('item_quantity_invalid'); itemInvalid = true; continue }
    const price = parseDecimalToMinor(item.price, book.scale, { allowZero: false })
    if (!price.ok) { errors.push('item_price_invalid'); itemInvalid = true; continue }
    const storePriceMinor = price.value
    const storeLine = lineAmountMinor(storePriceMinor, parsed.value)
    if (storeLine <= 0n || storeLine > MAX_INT64) { errors.push('item_line_zero'); itemInvalid = true; continue }
    const nextStore = addChecked(storeLinesSum, storeLine)
    if (nextStore === null) { errors.push('total_overflow'); totalInvalid = true; itemInvalid = true; continue }
    storeLinesSum = nextStore
    if (item.unit === 'piece') {
      items.push({
        name,
        quantity: parsed.value.quantity,
        unit: 'piece',
        storePriceMinorPerPiece: storePriceMinor.toString(),
        lineMinor: storeLine.toString(),
      })
    } else if (item.unit === 'jin') {
      const pricePerKg = addChecked(storePriceMinor, storePriceMinor)
      if (pricePerKg === null) { errors.push('total_overflow'); totalInvalid = true; itemInvalid = true; continue }
      items.push({
        name,
        quantity: parsed.value.quantity,
        unit: 'jin',
        grams: parsed.value.grams!.toString(),
        storePriceMinorPerJin: storePriceMinor.toString(),
        storePriceMinorPerKg: pricePerKg.toString(),
        lineMinor: storeLine.toString(),
      })
    } else {
      items.push({
        name,
        quantity: parsed.value.quantity,
        unit: item.unit,
        grams: parsed.value.grams!.toString(),
        storePriceMinorPerKg: storePriceMinor.toString(),
        lineMinor: storeLine.toString(),
      })
    }
  }
  if (itemInvalid || totalInvalid) return { ok: false, errors: [...new Set(errors)] }
  const storeTotal = addChecked(storeLinesSum, freightMinor)
  if (storeTotal === null || storeTotal > MAX_INT64) return { ok: false, errors: [...new Set([...errors, 'total_overflow'])] }
  if (storeTotal <= 0n) return { ok: false, errors: [...new Set([...errors, 'total_zero'])] }
  if (errors.length) return { ok: false, errors: [...new Set(errors)] }

  const metadata: DeliveryMetadata = {
    schema: 1,
    data: {
      template: 'delivery_cost',
      deliveryNo,
      deliveryDate: form.deliveryDate,
      ...(supplier ? { supplier } : {}),
      items,
      freightMinor: freightMinor.toString(),
      totalMinor: storeTotal.toString(),
    },
  }
  if (compactMetadataBytes(metadata) > 8192) return { ok: false, errors: ['metadata_too_large'] }
  const summary = `${headquarters ? 'HQ purchase' : 'Store purchase'} ${deliveryNo} ${form.deliveryDate}`
  if (byteLength(summary) > 240) return { ok: false, errors: ['summary_too_long'] }
  const payload: JournalCreatePayload = {
    origin: 'manual',
    accounting_date: form.accountingDate,
    summary,
    lines: [
      { account_code: MATERIAL_PURCHASE_ACCOUNT_CODE, side: 'debit', amount: storeTotal.toString(), description: `Purchase ${deliveryNo}` },
      { account_code: MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE, side: 'credit', amount: storeTotal.toString(), description: `HQ clearing ${deliveryNo}` },
    ],
    evidence: '',
    attachments,
    metadata: metadata as unknown as { schema: 1; data: Record<string, unknown> },
    store_uuid: storeUuid,
    command_id: commandId,
  }
  if (!isUuid(commandId)) return { ok: false, errors: ['command_invalid'] }
  return { ok: true, payload, metadata, storeTotalMinor: storeTotal }
}

export type ParsedDelivery =
  | { ok: true; doc: DeliveryMetadata; totalMinor: bigint; freightMinor: bigint }
  | { ok: false; reason: string }

/** Strictly re-validate the store-visible delivery snapshot; never trust stored strings. */
export function parseDeliveryMetadata(metadata: Record<string, unknown> | null | undefined): ParsedDelivery {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return { ok: false, reason: 'metadata_missing' }
  if (metadata.schema !== 1 || !metadata.data || typeof metadata.data !== 'object' || Array.isArray(metadata.data)) return { ok: false, reason: 'metadata_envelope' }
  const data = metadata.data as Record<string, unknown>
  if (data.template !== 'delivery_cost') return { ok: false, reason: 'template_mismatch' }
  if (typeof data.deliveryNo !== 'string' || !data.deliveryNo.trim() || byteLength(data.deliveryNo) > 120) return { ok: false, reason: 'delivery_no' }
  if (typeof data.deliveryDate !== 'string' || !isIsoDate(data.deliveryDate)) return { ok: false, reason: 'delivery_date' }
  if (data.supplier !== undefined && (typeof data.supplier !== 'string' || byteLength(data.supplier) > 160)) return { ok: false, reason: 'supplier' }
  if (!Array.isArray(data.items) || data.items.length === 0 || data.items.length > 100) return { ok: false, reason: 'items' }
  const items: DeliveryMetadataItem[] = []
  let sum = 0n
  for (const raw of data.items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'item_shape' }
    const item = raw as Record<string, unknown>
    if (typeof item.name !== 'string' || !item.name.trim() || byteLength(item.name) > 160) return { ok: false, reason: 'item_name' }
    if (!['kg', 'g', 'jin', 'piece'].includes(String(item.unit))) return { ok: false, reason: 'item_unit' }
    const unit = item.unit as QuantityUnit
    if (typeof item.quantity !== 'string') return { ok: false, reason: 'item_quantity' }
    const quantity = parseQuantity(item.quantity, unit)
    if (!quantity.ok) return { ok: false, reason: 'item_quantity' }
    let priceText: unknown
    let price: bigint
    let normalizedPrice: { storePriceMinorPerPiece?: string; storePriceMinorPerJin?: string; storePriceMinorPerKg?: string } = {}
    if (unit === 'piece') {
      if (item.grams !== undefined || item.storePriceMinorPerKg !== undefined || item.storePriceMinorPerJin !== undefined) return { ok: false, reason: 'item_mixed_units' }
      priceText = item.storePriceMinorPerPiece
    } else if (unit === 'jin') {
      if (typeof item.grams !== 'string' || !/^\d+$/.test(item.grams) || BigInt(item.grams) !== quantity.value.grams) return { ok: false, reason: 'item_grams' }
      if (item.storePriceMinorPerPiece !== undefined) return { ok: false, reason: 'item_mixed_units' }
      const perJinText = item.storePriceMinorPerJin
      const perKgText = item.storePriceMinorPerKg
      const parsePrice = (value: unknown): bigint | null => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_INT64 ? BigInt(value) : null
      const perJin = parsePrice(perJinText)
      const perKg = parsePrice(perKgText)
      if (!perJin && !perKg) return { ok: false, reason: 'item_price' }
      if (perJin && perKg && addChecked(perJin, perJin) !== perKg) return { ok: false, reason: 'item_price' }
      if (perKg && !perJin && perKg % 2n !== 0n) return { ok: false, reason: 'item_price' }
      const resolvedPerJin = perJin ?? perKg! / 2n
      const resolvedPerKg = perKg ?? addChecked(resolvedPerJin, resolvedPerJin)
      if (!resolvedPerKg) return { ok: false, reason: 'item_price' }
      priceText = resolvedPerJin.toString()
      normalizedPrice = {
        storePriceMinorPerJin: resolvedPerJin.toString(),
        storePriceMinorPerKg: resolvedPerKg.toString(),
      }
    } else {
      if (typeof item.grams !== 'string' || !/^\d+$/.test(item.grams) || BigInt(item.grams) !== quantity.value.grams) return { ok: false, reason: 'item_grams' }
      if (item.storePriceMinorPerPiece !== undefined || item.storePriceMinorPerJin !== undefined) return { ok: false, reason: 'item_mixed_units' }
      priceText = item.storePriceMinorPerKg
    }
    if (typeof priceText !== 'string' || !/^[1-9]\d{0,18}$/.test(priceText)) return { ok: false, reason: 'item_price' }
    price = BigInt(priceText)
    if (price > MAX_INT64) return { ok: false, reason: 'item_price' }
    const expectedLine = lineAmountMinor(price, quantity.value)
    if (expectedLine <= 0n || expectedLine > MAX_INT64) return { ok: false, reason: 'item_line_zero' }
    if (typeof item.lineMinor !== 'string' || !/^[1-9]\d{0,18}$/.test(item.lineMinor) || BigInt(item.lineMinor) !== expectedLine) return { ok: false, reason: 'item_line_mismatch' }
    const nextSum = addChecked(sum, expectedLine)
    if (nextSum === null) return { ok: false, reason: 'total_overflow' }
    sum = nextSum
    items.push({
      name: item.name.trim(),
      quantity: quantity.value.quantity,
      unit,
      ...(unit === 'piece'
        ? { storePriceMinorPerPiece: priceText }
        : unit === 'jin'
          ? { grams: quantity.value.grams!.toString(), ...normalizedPrice }
          : { grams: quantity.value.grams!.toString(), storePriceMinorPerKg: priceText }),
      lineMinor: item.lineMinor,
    })
  }
  if (typeof data.freightMinor !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(data.freightMinor) || BigInt(data.freightMinor) > MAX_INT64) return { ok: false, reason: 'freight' }
  if (typeof data.totalMinor !== 'string' || !/^[1-9]\d{0,18}$/.test(data.totalMinor) || BigInt(data.totalMinor) > MAX_INT64) return { ok: false, reason: 'total' }
  const freight = BigInt(data.freightMinor)
  const total = BigInt(data.totalMinor)
  const expected = addChecked(sum, freight)
  if (expected === null || expected !== total || total <= 0n) return { ok: false, reason: 'total_mismatch' }
  return {
    ok: true,
    doc: {
      schema: 1,
      data: {
        template: 'delivery_cost',
        deliveryNo: data.deliveryNo.trim(),
        deliveryDate: data.deliveryDate,
        ...(typeof data.supplier === 'string' && data.supplier.trim() ? { supplier: data.supplier.trim() } : {}),
        items,
        freightMinor: data.freightMinor,
        totalMinor: data.totalMinor,
      },
    },
    totalMinor: total,
    freightMinor: freight,
  }
}

export function validateDeliveryJournal(detail: JournalDetail, trustedOrigins: string[], baseOrigin: string): { ok: true; metadata: DeliveryMetadata; totalMinor: bigint; attachments: string[] } | { ok: false; reason: string } {
  if (detail.state !== 'posted' && detail.state !== 'draft') return { ok: false, reason: 'state' }
  const parsed = parseDeliveryMetadata(detail.metadata)
  if (!parsed.ok) return { ok: false, reason: parsed.reason }
  if (detail.attachments !== undefined && !Array.isArray(detail.attachments)) return { ok: false, reason: 'attachment_invalid' }
  const attachments: string[] = []
  for (const raw of detail.attachments ?? []) {
    if (typeof raw !== 'string') return { ok: false, reason: 'attachment_invalid' }
    const safe = resolveAttachmentUrl(raw, baseOrigin, trustedOrigins)
    if (!safe) return { ok: false, reason: 'attachment_untrusted' }
    attachments.push(safe)
  }
  if (attachments.length > MAX_ATTACHMENTS) return { ok: false, reason: 'attachments_too_many' }
  if (!Array.isArray(detail.lines) || detail.lines.length === 0 || detail.lines.length > 100) return { ok: false, reason: 'lines_missing' }
  let debit = 0n
  let credit = 0n
  for (const line of detail.lines) {
    if (!line || (line.side !== 'debit' && line.side !== 'credit')) return { ok: false, reason: 'line_invalid' }
    if (typeof line.amount !== 'string' || !/^[1-9]\d{0,18}$/.test(line.amount) || BigInt(line.amount) > MAX_INT64) return { ok: false, reason: 'line_invalid' }
    if (!/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(line.account_code)) return { ok: false, reason: 'line_invalid' }
    if (line.side === 'debit') {
      const next = addChecked(debit, BigInt(line.amount))
      if (next === null) return { ok: false, reason: 'line_overflow' }
      debit = next
    } else {
      const next = addChecked(credit, BigInt(line.amount))
      if (next === null) return { ok: false, reason: 'line_overflow' }
      credit = next
    }
  }
  if (debit <= 0n || debit !== credit || debit !== parsed.totalMinor) return { ok: false, reason: 'lines_mismatch' }
  return { ok: true, metadata: parsed.doc, totalMinor: parsed.totalMinor, attachments }
}

export function formItemBlank(key: string): PurchaseItemInput {
  return { key, name: '', unit: 'kg', quantity: '', price: '' }
}

export function applyPurchaseMarkup(
  items: PurchaseItemInput[],
  selectedKeys: Iterable<string>,
  markup: string,
  scale: number,
): { ok: true; items: PurchaseItemInput[] } | { ok: false; errors: string[] } {
  const selected = new Set(selectedKeys)
  if (!items.some((item) => selected.has(item.key))) return { ok: true, items: items.map((item) => ({ ...item })) }
  const markupMinor = parseDecimalToMinor(markup.trim() || '0', scale, { allowZero: true })
  if (!markupMinor.ok) return { ok: false, errors: ['markup_invalid'] }
  const next: PurchaseItemInput[] = []
  for (const item of items) {
    if (!selected.has(item.key)) {
      next.push({ ...item })
      continue
    }
    const price = parseDecimalToMinor(item.price, scale, { allowZero: false })
    if (!price.ok) return { ok: false, errors: ['item_price_invalid'] }
    const increased = addChecked(price.value, markupMinor.value)
    if (increased === null || increased <= 0n || increased > MAX_INT64) return { ok: false, errors: ['total_overflow'] }
    next.push({ ...item, price: minorToDecimal(increased, scale) })
  }
  return { ok: true, items: next }
}

export function applyPurchaseAdjustments(
  items: PurchaseItemInput[],
  scale: number,
): { ok: true; items: PurchaseItemInput[] } | { ok: false; errors: string[] } {
  const next: PurchaseItemInput[] = []
  for (const item of items) {
    const adjustmentText = item.adjustment?.trim() ?? ''
    if (!adjustmentText) {
      next.push({ ...item })
      continue
    }
    const adjustment = parseDecimalToMinor(adjustmentText, scale, { allowZero: true })
    if (!adjustment.ok) return { ok: false, errors: ['markup_invalid'] }
    const price = parseDecimalToMinor(item.price, scale, { allowZero: false })
    if (!price.ok) return { ok: false, errors: ['item_price_invalid'] }
    const increased = addChecked(price.value, adjustment.value)
    if (increased === null || increased <= 0n || increased > MAX_INT64) return { ok: false, errors: ['total_overflow'] }
    next.push({ ...item, price: minorToDecimal(increased, scale) })
  }
  return { ok: true, items: next }
}
