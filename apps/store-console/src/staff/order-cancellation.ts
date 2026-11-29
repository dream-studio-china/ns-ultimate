import { ApiError } from './adapters/api-client'
import { StoreApi, type SessionOrder } from './adapters/live'
import { invoiceReferenceUuid } from './order-payment'

const paymentCloseCommandPrefix = 'ns-store-console.payment-close.'
const paymentCloseCommandFallback = new Map<string, string>()
const cancellationCloseReason = 'Release linked invoice before cancelling order.'

export type CancellationInvoiceErrorCode = 'invoice_lookup_failed' | 'invoice_reference_missing' | 'payment_already_paid' | 'payment_close_unconfirmed' | 'payment_close_failed'

export class CancellationInvoiceError extends Error {
  constructor(readonly code: CancellationInvoiceErrorCode, readonly cause?: unknown) {
    super(code)
    this.name = 'CancellationInvoiceError'
  }
}

/** Reuse the same close command across retries and page reloads. */
export function paymentCloseCommandUuid(tradeOrderUuid: string, invoiceUuid: string): string {
  const key = `${tradeOrderUuid}:${invoiceUuid}`
  const remembered = paymentCloseCommandFallback.get(key)
  if (remembered) return remembered
  try {
    const stored = sessionStorage.getItem(`${paymentCloseCommandPrefix}${key}`)
    if (stored && invoiceReferenceUuid(stored) === stored) {
      paymentCloseCommandFallback.set(key, stored)
      return stored
    }
  } catch { /* Keep the in-memory command. */ }
  const commandUuid = crypto.randomUUID()
  paymentCloseCommandFallback.set(key, commandUuid)
  try { sessionStorage.setItem(`${paymentCloseCommandPrefix}${key}`, commandUuid) } catch { /* Keep the in-memory command. */ }
  return commandUuid
}

/** Returns true when a linked invoice was released and the counter version must be reloaded. */
export async function releaseInvoiceBeforeCancellation(api: StoreApi, order: SessionOrder): Promise<boolean> {
  let invoiceUuid = invoiceReferenceUuid(order)
  if (!order.hasInvoice && !invoiceUuid) return false
  if (!invoiceUuid) {
    try {
      invoiceUuid = await api.tradeOrderInvoiceReference(order.tradeOrderUuid)
    } catch (error) {
      throw new CancellationInvoiceError('invoice_lookup_failed', error)
    }
  }
  if (!invoiceUuid) throw new CancellationInvoiceError('invoice_reference_missing')
  try {
    const result = await api.closeFailedPayment(
      order.tradeOrderUuid,
      invoiceUuid,
      paymentCloseCommandUuid(order.tradeOrderUuid, invoiceUuid),
      cancellationCloseReason,
    )
    if (!result.released) throw new CancellationInvoiceError(result.requiresReview ? 'payment_already_paid' : 'payment_close_unconfirmed')
    return true
  } catch (error) {
    if (error instanceof CancellationInvoiceError) throw error
    if (error instanceof ApiError) {
      if (['payment_already_paid', 'payment_already_settled', 'payment_confirmation_mismatch', 'multiple_payment_invoices'].includes(error.serverMessage ?? '')) {
        throw new CancellationInvoiceError('payment_already_paid', error)
      }
      if (error.serverMessage === 'payment_close_unconfirmed') throw new CancellationInvoiceError('payment_close_unconfirmed', error)
      if (error.status !== 403) throw new CancellationInvoiceError('payment_close_failed', error)
    }
    throw error
  }
}
