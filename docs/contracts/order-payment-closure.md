# Channel-confirmed Invoice and order payment closure

## Scope

This business-owned capability can close the original channel attempts of a single Trade order Invoice, or confirm closure across the order's Invoices and release the current payment reference. Neither operation cancels the Trade order itself. Cancellation, [merge](store-console-counter-operations.md#employee-order-merge) and payment initiation have their own eligibility checks; closure is not required for an otherwise eligible merge. The old Invoices and provider attempts are retained. The Core gateway interface, workflow, schema and generic Invoice cancellation route are unchanged. The existing admin Invoice list and detail actions still use the **order** endpoint to close and release a payment.

`business/backend/Payment/src/Contract/PaymentCloseGatewayInterface.php` is an optional channel capability, automatically tagged as `ns.payment.close_gateway`. `PaymentCloseGatewayRegistry` dispatches by the Invoice's stored payment name. `inspect()` queries the original attempts without making a channel close request. It distinguishes already closed, safe to attempt closing, collection, and unconfirmed. `close()` confirms that **all** provider attempts for that Invoice are terminal and no longer collectible, or returns unconfirmed/throws. Neither method initiates a payment, issues a refund, changes the Invoice or releases the order. A verified collection is returned as `PaymentNotifyResult`. Unsupported channels fail closed; local cancellation is not a substitute.

Both API operations use `InvoicePaymentCloseService` for Invoice validation, inspection, closure and collection handling. `OrderPaymentCloseService` owns Store and Trade order scope, transaction and lock ordering, batch orchestration, reference release and command audit. Huifu is one capability implementation, not a separate closure API or permission model.

## API and permissions

| Endpoint | Authorization |
| --- | --- |
| `POST /api/v1/manage/invoices/{invoiceUuid}/close` | `ROLE_ADMIN`; only Trade order Invoices with a trusted Store lifecycle |
| `POST /api/v1/manage/orders/{tradeOrderUuid}/payment/close` | `ROLE_ADMIN`; Store derived from trusted order lifecycle; no employee membership required |
| `POST /api/v1/store/{storeUuid}/trade-orders/{tradeOrderUuid}/payment/close` | Active membership and `store:order:payment_close` for the target Store, including administrator callers using this employee route |

Identifiers are UUIDs, not numeric admin IDs or StoreOrder UUIDs. Cross-Store orders are rejected. Run `app:store:seed-staff-authorization` to register `store_order_payment_closer` and explicitly assign it. Existing order reader/operator, counter merge and refund roles are not granted this capability automatically. The order endpoints require an authenticated actor, JSON, and exactly:

```json
{
  "commandUuid": "<unique-command-uuid>",
  "invoiceUuid": "<expected-current-invoice-uuid>",
  "reason": "Customer requests closure before merging"
}
```

The Invoice endpoint accepts only `commandUuid` and `reason`; it takes the target Invoice UUID from the path. The reason is trimmed, nonempty and at most 1,000 bytes. Bodies over 64 KiB, unknown fields and invalid identifiers are rejected. On order endpoints, the expected Invoice UUID prevents a delayed request from closing a newer payment. Clients must retain the same command UUID, Invoice and reason after a network error rather than silently target another Invoice.

Successful **order** closure returns HTTP 200 with `code: 0` and:

```json
{
  "status": "closed",
  "tradeOrderUuid": "<trade-order-uuid>",
  "invoiceUuid": "<closed-invoice-uuid>",
  "invoiceStatus": "cancelled",
  "released": true
}
```

The object is inside the usual `data` envelope. Source `invoiceId`, `invoiceNo`, `paymentStatus` and `paymentMethod` are cleared; the order remains `confirmed`. No historical Invoice, provider attempt or merge/counter binding is deleted. Successful **standalone Invoice** closure returns the same shape with `status: closed`, `released: false` and the unchanged local `invoiceStatus`. It does not change the order reference or the local Invoice workflow state. This confirms closure of the original attempts only; it does not make a locally `pending` Invoice permanently unpayable.

If inspection or closure discovers a collection, HTTP 409 returns `payment_already_paid` with `data.status: paid`, `released: false` and the UUID of the Invoice that collected. A collection on the current, eligible Invoice is applied through the existing Invoice notification service when the local state, amount and currency permit it. A collection on historical or otherwise ineligible Invoices is retained in `payment_close_collection`, the channel evidence and the command receipt, with `requiresReview: true`. It never switches the order to a historical Invoice. A later close attempt with a new command must also refuse an Invoice with recorded settlement evidence.

An unsupported channel (`payment_close_not_supported`), unresolved or rejected close (`payment_close_unconfirmed`), stale Invoice (`order_invoice_changed`), ineligible order (`order_not_payable`), settlement evidence (`payment_already_settled`), current Invoice/source amount or currency mismatch (`order_invoice_mismatch`), restartable historical Invoice (`historical_invoice_restartable`) or more than ten Invoices requiring live confirmation (`payment_close_too_many_invoices`) returns 409 without release. Provider transport/verification exceptions and local application errors return a redacted 502 `payment_close_failed`. Caller validation returns 400/413, authorization 401/403, and missing/out-of-scope records 404. Financial responses are private and non-cacheable; raw provider data and credentials are never returned.

## Transaction, retry and audit

The existing `StaffCommandService` serializes commands on the Store, then the service locks and refreshes the source order and relevant Invoice records before invoking the channel. The order operation discovers all related Invoices by Trade order source and inspects them before making any channel close request. It closes eligible historical Invoices before the current one; any known collection or unconfirmed result stops release. Already cancelled historical Invoices with a previous order-release receipt do not require another provider query unless there is conflicting settlement evidence, which blocks release. Local status, a cached provider `F`, and standalone Invoice receipts are not accepted as substitutes for live confirmation. Historical `pending` Invoices block release because they can still start payments. Once every Invoice is confirmed, the service releases eligible historical reservations without dispatching historical Invoice cancellation events, cancels the current Invoice through Core, and clears the reference.

Successful closure and discovered-payment outcomes write a `StaffOperation` receipt with actor, action `order.payment_close.<tradeOrderUuid>` or `invoice.payment_close.<invoiceUuid>`, fingerprint, reason, prior state and restricted result in the same transaction. Same actor/Store/command/payload replays the historical result without another channel call, including if a newer Invoice has since been created. Changed payload or operation returns 409. Refresh current state after replay. Employee command-result lookup covers order commands only and requires `store:order:payment_close`; its `succeeded` means the command completed, not that payment was necessarily closed.

Unconfirmed/failed operations roll back local mutations and do not create a completed receipt. Provider effects cannot be rolled back. For example, if one Invoice closes and the next times out, the order stays held and retry re-queries the original attempts, including the first Invoice. The protected HTTP audit log retains channel requests/responses even when local changes roll back. One 25-second budget covers provider work across all Invoices and both phases after the Store command lock is acquired; individual Huifu requests are capped at the remaining time. An expired budget returns HTTP 502 `payment_close_timeout` without release. This budget does not set the database's lock-wait timeout.

## Huifu adapter and current limits

The Huifu adapter supports `native`, `jspay` and `alipay`, not quickpay or POS. It freshly queries original attempts, including locally failed attempts, and verifies signature, success code, merchant, original date and sequence echoes, and amount. `F` is terminal noncollection; `S` is a collection, never closure. For `I`/`P`, it rechecks the attempts before sending `/v2/trade/payment/scanpay/close` with a distinct close sequence and then queries the original payment again. Only verified final `F` confirms closure. An accepted close or still-processing query does not. Up to ten attempts per Invoice are supported. No attempts, malformed evidence, missing final state and unsupported channels remain blocked. The adapter does not reuse the refund-query contract.

Huifu records a channel-confirmed terminal attempt as closed. A later failure or pending callback for that attempt cannot overwrite the local order payment state. A conflicting, verified success callback or an in-flight reconciliation success is retained for review rather than applied to the order. Huifu callback and payment reconciliation take the Trade order and Invoice locks before taking the attempt lock. Payment initiation keeps its existing eligibility checks.

Tests use an alternative fake channel and signed Huifu fake responses. No production provider or live order is changed by these tests. Real merchant-product closure behavior, late notifications, MySQL concurrency and network timeouts require deployment-specific acceptance. This capability does not automatically close payments on a schedule, replace ordinary payment reconciliation, or repair all historical failure projections.
