# Store trade order history contract

## Status and ownership

Implemented in `business/backend/Counter/` by `Controller/Store/TradeOrdersController.php`, `Service/StoreTradeOrders.php`, and the shared `Service/CounterOrderCancelEligibility.php`. The route is a Store-staff API even though Counter owns the query because counter bindings, sessions, merge links, and cancellation eligibility are Counter concepts. Store refund and payment-close routes are unchanged. Store Console reads its trade order list and detail from these routes; counter-session APIs remain for session boards and order commands such as cancellation.

## Routes and authorization

| Route | Purpose |
| --- | --- |
| `GET /api/v1/store/{storeUuid}/trade-orders` | List Trade orders owned by the Store through `OrderStoreLifecycle` |
| `GET /api/v1/store/{storeUuid}/trade-orders/{tradeOrderUuid}` | Same detail projection plus items, notes, and the restricted invoice summary |

Requests require an authenticated user, active Store membership, and scoped `store:counter_order:read`. This existing grant is intentionally the Store-wide read capability for Trade order history, not an active-session-only check. Every existing role that includes it (counter session operators, order editors, cancellers, and mergers) may read every Trade order with an `OrderStoreLifecycle` for the Store, including orders in ended sessions and orders without counter bindings. This broader visibility is intended; no new permission, role assignment, or migration is introduced. The route's Store UUID is the only scope input; unknown query parameters and order metadata cannot select another Store. A missing Store, revoked or missing membership, or missing grant returns 403; an order outside the Store or missing returns 404. Responses are private and non-cacheable (`Cache-Control: no-store, private`, `Vary: Authorization`).

## Filters and pagination

All filters run in the database before counting and paging. Malformed known filter values, unknown status or payment-status values, invalid dates, and array-shaped known values return 422 `invalid_query`. Unknown query parameters (including `storeUuid`) are ignored and cannot widen the route's Store scope.

- `page` (default 1, 1–100000), `limit` (default 30, 1–100).
- `status`: comma-separated multi-select from `draft`, `pending`, `confirmed`, `paid`, `fulfilled`, `completed`, `cancelled`, `refunded`, `merged`. Omission does not filter or hide any status.
- `paymentStatus`: comma-separated multi-select from the recorded Trade/Invoice payment statuses (`pending`, `paying`, `paid`, `failed`, `cancelled`, `partial_refunded`, `refunded`).
- `counterUuid` and/or `counterCode`: matches any Store-owned binding for that counter, including bindings whose `CounterSession` has ended. An order bound to multiple counters is still returned once.
- `startDate` / `endDate`: inclusive calendar days in the Store timezone, filtering `trade_order.created_at` (not `paidAt`). The query converts local midnight and the next local midnight to an exclusive upper bound, covering DST-length days. Both dates must be real `YYYY-MM-DD` values and start must not follow end.
- `q`: exact Trade order UUID or StoreOrder UUID, case-insensitive; any other value is rejected.
- `includeItems`: optional boolean (`1` or `true` enables it); adds each order's item rows to the list projection so reporting screens can aggregate product sales without per-order detail requests. Other boolean-like values return 422 `invalid_query`.

The result is ordered by `created_at DESC, id DESC`. The list returns `{ items, page, limit, total, hasNext }`. Offset paging is stable for an unchanged result set; concurrent inserts between requests can shift later pages as with any offset pager.

## Query scope and counter context

The base query selects `trade_order`, inner-joins `OrderStoreLifecycle` with the requested `store_uuid`, and left-joins the Store-owned `store_order` projection. It never replaces Trade orders with `StoreOrder` rows. Invoices, counter bindings, merge links, items, and eligibility facts are loaded in bounded set-based queries for the current page rather than per order.

- `OrderCounter` is optional. Orders with no binding, legacy orders, and orders in ended sessions remain readable and never disappear through an inner join.
- When an order has several bindings, the displayed `counter`, `counterSessionUuid`, and `batchNumber` come from the earliest Store-owned binding ordered by `counter_order.created_at, id`. Counter filters still match any qualifying binding.
- `batchNumber` is the one-based ordinal padded to two digits within the binding's `CounterSession`, ordered by binding `created_at, id`. The ordinal is computed in the database with a window function, and only the current page's primary bindings are returned to the application. Sessions are separate partitions, so a later session or order cannot renumber an existing session's batches. Counts above 99 naturally continue as `100`.

## Projection

List rows contain `tradeOrderUuid`, nullable `storeOrderUuid`, `status`, `paymentStatus`, `paymentMethod`, nullable `operationalStatus`, `currency`, integer minor-unit `totalAmount`, `originalAmount`, `discountAmount`, `discounts` (`{ name, type, amount }`), `refundedAmount`, `hasInvoice`, nullable `invoiceUuid`/`invoiceStatus`, ISO-8601 timestamps (`createdAt`, `paidAt`, `completedAt`, `cancelledAt`, `refundedAt`), nullable `counter` (`uuid`, `code`, `name`), nullable `counterSessionUuid`/`batchNumber`, `diningModeUuid`/`diningModeName`, `mergedIntoOrderUuid`, `mergedSourceOrderUuids`, `canCancel`, and `cancelBlockedReason`.

Detail adds `notes`, `items` (`specificationUuid`, `productName`, `specificationName`, `quantity`, `unitPrice`, `amount`), a restricted `metadata` object containing only recorded `diningModeUuid`/`diningModeName` values, and a nullable `invoice` summary (`uuid`, `status`, `amount`, `currency`, `payment`, `refundedAmount`, `paidAt`, `refundedAt`). The list includes only `items` when `includeItems` is enabled; it still omits `notes`, `metadata`, and `invoice`. Arbitrary metadata, customer/delivery data, costs/profits, raw provider payloads, and internal marker keys are never returned.

Merge links come from `OrderMerge` and are shown only when both endpoints belong to the requesting Store; mutable order metadata is not trusted. Discounts use the existing promotion snapshot summary. Invoice fields come only from the currently linked Invoice when its source type, source UUID, scene, amount, and currency match the order; dangling or mismatched links are treated as no valid invoice summary and never appear as refundable. `refundedAmount` is the Invoice's confirmed refunded amount, not a sum of unconfirmed refund-request metadata. The separate refund history route remains the source for individual refund records.

`canCancel` and `cancelBlockedReason` reuse Counter's cancellation rules. A `CounterOrder` count other than one, historical or missing session (the existing cancel command requires the active session), payment start, projection, inventory, merge-source, workflow, or Store-order blockers return the existing reason codes. The read endpoint never changes order state. The list loads eligibility facts for the page in batches.

## Verification and limitations

`StoreTradeOrdersApiTest` covers active and ended sessions, multiple batches, multiple counters and deduplicated counter filtering, unbound orders, status and payment filters, Store-timezone calendar days including DST transitions, refunds, discounts, mismatched invoice links, item detail, metadata whitelisting, same-Store and cross-Store merge links, stable paging, cross-Store access, unauthorized access, revoked memberships, and cancellation capability. Existing Counter operation tests cover the shared eligibility extraction and its short-circuit query order. Tests use the composed Kernel with SQLite; real MySQL query plans, collation behavior, and production load remain deployment checks. This contract does not modify Core or existing Store Console screens.
