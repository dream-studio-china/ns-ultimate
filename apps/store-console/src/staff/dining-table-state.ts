import type { CounterSessionView, SessionOrder } from './adapters/live'
import { paymentStatusIsPaid } from './order-payment'

const unsettledStatuses = new Set(['pending', 'confirmed'])

/** Pending and confirmed Trade orders are visible to staff; only confirmed orders can be settled. */
export function unsettledDiningOrders(table: CounterSessionView): SessionOrder[] {
  return table.ordersVisible ? table.orders.filter((order) => unsettledStatuses.has(order.status)) : []
}

export function hasUnsettledDiningOrders(table: CounterSessionView): boolean {
  return unsettledDiningOrders(table).length > 0
}

/** Cancel mode only targets the latest confirmed order currently attached to the table. */
export function currentConfirmedDiningOrder(table: CounterSessionView): SessionOrder | null {
  if (!table.ordersVisible) return null
  return table.orders
    .filter((order) => order.status === 'confirmed' && !order.mergedIntoOrderUuid)
    .sort((left, right) => timestamp(right.createdAt) - timestamp(left.createdAt) || right.uuid.localeCompare(left.uuid))[0] ?? null
}

/** Cancel mode targets pending orders plus the latest confirmed order on the table. */
export function cancelModeDiningOrders(table: CounterSessionView): SessionOrder[] {
  if (!table.ordersVisible) return []
  const pending = table.orders.filter((order) => order.status === 'pending' && !order.mergedIntoOrderUuid)
  const current = currentConfirmedDiningOrder(table)
  return current ? [...pending, current] : pending
}

/** Linked invoices are closed first; the payment-close endpoint remains authoritative for paid/window states. */
export function diningOrderCanCancel(order: SessionOrder): boolean {
  const paymentStatus = order.paymentStatus?.toLowerCase() ?? ''
  return (order.status === 'pending' || order.status === 'confirmed')
    && !order.mergedIntoOrderUuid
    && !paymentStatusIsPaid(paymentStatus)
    && paymentStatus !== 'refunded'
}

export function cancellableDiningOrders(table: CounterSessionView): SessionOrder[] {
  return cancelModeDiningOrders(table).filter(diningOrderCanCancel)
}

function timestamp(value: string): number {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** Restricted readers can only infer occupancy from the presence of an active session. */
export function isOccupiedDiningTable(table: CounterSessionView): boolean {
  return table.ordersVisible ? hasUnsettledDiningOrders(table) : table.session !== null
}
