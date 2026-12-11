import type { StoreApi } from './adapters/live'
import type { ReportingOrder } from './reporting'

export interface RefundSummary {
  amount: number
  resolved: number
  failed: number
}

export interface RefundBreakdown {
  byOrder: ReadonlyMap<string, number>
  amount: number
  resolved: number
  failed: number
}

/**
 * Reads payment-page refund projections for a bounded set of settled orders.
 * Only completed refund amounts exposed by the payment record are counted;
 * an unresolved or failed read is reported instead of being treated as zero.
 */
export async function loadRefundBreakdown(api: StoreApi, orders: readonly ReportingOrder[]): Promise<RefundBreakdown> {
  const unique = [...new Map(orders.map((order) => [order.tradeOrderUuid ?? order.uuid, order])).values()]
  let next = 0
  const byOrder = new Map<string, number>()
  let failed = 0

  async function worker() {
    while (next < unique.length) {
      const order = unique[next++]!
      try {
        const preview = await api.refundPreview(order.tradeOrderUuid ?? order.uuid)
        byOrder.set(order.tradeOrderUuid ?? order.uuid, preview.refundedAmount)
      } catch {
        failed += 1
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, () => worker()))
  return {
    byOrder,
    amount: [...byOrder.values()].reduce((total, amount) => total + amount, 0),
    resolved: byOrder.size,
    failed,
  }
}

export async function loadRefundSummary(api: StoreApi, orders: readonly ReportingOrder[]): Promise<RefundSummary> {
  const breakdown = await loadRefundBreakdown(api, orders)
  return { amount: breakdown.amount, resolved: breakdown.resolved, failed: breakdown.failed }
}
