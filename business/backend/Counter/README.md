# Counter business module

Counter owns store-scoped counter records, service sessions, and bindings between counters and Trade orders. Trade-specific orchestration stays in this module's adapters and merge service; Trade and the core subtree do not depend on this module.

## Manage counters

Administrators manage counters under `/api/v1/manage/counters`. Store staff manage their own counters under `/api/v1/store/{scopeId}/counters`; the store scope is authorized by the Authorization and Store membership voters, and the API assigns the store UUID from that scope rather than trusting request data. A counter requires `storeUuid`, `code`, and `name` for administrator creation; `capacity`, `sort`, `metadata`, and `enabled` are optional. `sort` is a non-negative integer used for display ordering, and `metadata` is an optional JSON object for counter-specific data. Counter codes are unique within a store. Store ownership cannot be changed through the store update endpoint.

Authenticated customers can list enabled counters for the active store context at `/api/v1/app/counters`, selected implicitly with the `X-Store-Code` request header, as with Trade order APIs. Without a store context the list is empty. Authenticated app users can list non-closed orders in the counter's active session at `/api/v1/app/counters/{counterUuid}/orders`, including orders placed on previous days. Store staff can end a settled session at `/api/v1/store/{scopeId}/counters/{counterUuid}/sessions/end`. The listing includes order status, total and safe item display/pricing fields, but omits customer details and internal item cost/profit. Store staff can list, bind, and unbind order counters under `/api/v1/store/{scopeId}/order-counters`. Administrators can inspect bindings at `/api/v1/manage/order-counters`.

`POST /api/v1/app/counters/{counterUuid}/orders/merge` allows any authenticated app user with the UUID of an enabled counter in the active store context to combine at least two eligible unpaid orders in that counter's active session. The caller need not own a source order: other customers' and anonymous orders can be merged. The endpoint uses Trade pricing and creates the target order for the caller. Source orders become terminal `merged` orders and expose their destination UUID in the listing. A pending or paying Invoice does not block customer merge when no local evidence shows collection or refund. This operation does not wait for provider closure; see [Invoice payment follow-up](../../../docs/contracts/invoice-payment-followup.md) for late collections. The counter UUID is listed by the app API and does not prove participation in the session.

Run `php bin/console app:counter:seed-authorization` after migrations to register the store-scoped permissions and the `store_counter_manager` system role. Assign that role to store memberships through the existing Authorization workflow.

### Merge concurrency and Store order flow

All automatic, store, and administrator bindings use the same session assignment path. Session operations lock the counter before reading session state; a nullable unique active-counter identity additionally prevents duplicate open sessions. Direct ORM binding writes must open an explicit transaction before `flush()` because Doctrine dispatches `onFlush` before starting its implicit transaction. Normal Trade creation and Counter CRUD services provide that transaction. The migration backfills existing bindings through queued SQL, including dry-run support.

The composed Trade order service is decorated by `CounterTradeOrderService`. Payment refreshes and locks the source order inside a transaction before calling the upstream payment flow. Customer merge takes the same order-row locks in UUID order, then reads all source Invoices under lock. Recorded collections or refunds, unsupported payment states, and inconsistent current Invoice links reject merging. An `OrderMerge` record permanently blocks new payment initiation for merged sources, including direct Invoice initiation; verified callbacks may still record funds already collected. Store staff merge eligibility is unchanged. SQLite tests exercise refresh and rollback behavior; production MySQL uses pessimistic row locks.

The merged order uses the ordinary Trade creation flow and emits a Store order-created event. Its server-generated Store snapshot disables a second inventory reservation while retaining the Store's acceptance and verification policies. It uses the ordinary `confirm` transition: if Store acceptance is required, it remains pending until that separate guard is satisfied and must then be confirmed through the normal flow. Merged orders follow the store's configured print rules; production tickets can be printed again if source orders were already printed. Source orders remain `merged` and their existing Store orders and reservations are not transferred. A merged target can be cancelled or merged again according to its current order status; cancelling it does not restore source orders or release their reservations.

When inventory is enabled, confirmation and payment require a matching, confirmed, unexpired reservation if the server-created Store snapshot requires inventory. The guard reads the Trade creation outbox rather than trusting mutable order metadata; Store-scoped orders without a usable creation event fail closed. Merge accepts only confirmed source orders and rechecks their reservations. The target's trusted snapshot exempts it from a second reservation or payment-time inventory check. Reservations may still expire or be released after confirmation or merge; the guard does not synchronize with release or hold source reservations through merged payment. Existing merges created by earlier versions are not automatically repaired. SQLite tests do not establish safety under MySQL concurrency or real inventory/printing workflows; do not enable this for inventory-gated production stores until those cases are addressed.

The read-only reservation check belongs to `business/backend/Inventory` and is shared by the confirmation guard, the composed order-service payment adapter, and Counter merge. The payment adapter remains in Counter because it also serializes payments with merge. The availability check does not lock, renew, release, or consume reservations. Future inventory lifecycle and concurrency behavior belongs to the Inventory module rather than Counter; no such operations are implemented by this check.

Merge requires at least two confirmed unpaid orders, including one owned by the caller. Orders bound to more than one counter are rejected rather than losing their other counter associations. Requests do not have an idempotency key, so a retry after new orders arrive may produce another merge.

Customer and staff merges reprice existing items using current prices and rules, but ignore sold-out flags and sale windows. Product and specification status, deletion and store visibility checks still apply. New orders, staff additions and replacements still enforce normal sales availability.

The `/api/v1` routes are the canonical API used by Admin. The earlier unprefixed Counter routes remain available for compatibility, with the same authorization requirements.

### Store trade order history

`GET /api/v1/store/{storeUuid}/trade-orders` and `GET /api/v1/store/{storeUuid}/trade-orders/{tradeOrderUuid}` provide a read-only Store-scoped Trade order history independent of active sessions. They require `store:counter_order:read`, whose existing capability roles are intentionally allowed to read all Store Trade order history rather than only active-session rows. They use `OrderStoreLifecycle` for Store ownership, include orders from ended sessions and orders without counter bindings, and return counter/session/batch context, refund/invoice summaries, merge links, and shared cancellation capability fields. Filters, date boundaries in the Store timezone, and pagination run in the database. See the [Store trade order history contract](../../../docs/contracts/store-trade-orders.md).

The business Admin menu includes Counter management and immutable OrderCounter bindings. Collection files at `business/admin/config/collections/counter/*.js` export named entity maps. The composed Vite server watches the business Admin directory, including newly added glob matches outside the core root.

## Bind counters when creating an order

### Employee counter sessions

The store console uses the Counter-owned [counter operations contract](../../../docs/contracts/store-console-counter-operations.md), not customer-owned order APIs. Sessions open automatically through the existing binding path when the first customer order is bound; employees have no manual opening command. By default, sessions close once all orders are terminal or confirmed paid. Set `Store.settings.counter.closeOnPayment` to `false` for prepaid dining. The local cutoff never overrides unpaid orders. Run `app:counter:close-sessions` periodically for reconciliation, either with the Docker `workers` profile or an external scheduler.

The console supports participant counts and session notes, session inspection, anonymous server-priced staff orders, replacement or cancellation of eligible customer or employee orders, and ending settled sessions manually. Reusable catalog, pricing and order writes live in the Store module; Counter owns the session, binding and eligibility checks. Replacements retain the original customer for pricing and ownership, atomically cancel the old order and create the replacement, and track the reason and both order UUIDs through existing command receipts. Cancellation retains the order as cancelled with an audited reason. No new provenance entity is required. Cancellation asks the Trade and Store order workflows whether their cancel transitions are available, then applies Counter's cross-aggregate checks for invoice/payment state, inventory holds, verification, merge links and counter ownership. Replacement allows pending-validation or accepted Store orders while retaining the payment, inventory, fulfillment, verification, merge-source and item checks. A consolidation target is the active order for the counter and remains replaceable or cancellable while its own state is eligible; merge links stay attached to it as history. Existing print requests are not retracted; operators must reconcile kitchen changes separately. This does not enable employee checkout, collection or refunds.

Apply `Version20261031100000` through the reviewed deployment workflow and register the session/order capability roles using `app:counter:seed-authorization`. `store_counter_manager` keeps configuration grants only; `store_counter_session_operator` and `store_counter_order_editor` are independent, opt-in capabilities. The seed does not assign users. Order-read visibility requires `store:counter_order:read`; without it, session reads omit order rows and amounts. See the contract for lock/worker/inventory limitations and release requirements.

### Customer ordering

Use the existing app order endpoint and include the counter UUID in order metadata:

```json
{
  "items": [],
  "metadata": {
    "counterUuid": "<counter-uuid>"
  }
}
```

For orders spanning multiple counters, use `metadata.counterUuids` as a list. The singular key remains supported for a single counter. When an order is inserted, the adapter gets store ownership from Trade's `OrderStoreLifecycle` record—not client-supplied metadata—validates that each referenced counter is enabled and belongs to that store, then creates `OrderCounter` rows in the same Doctrine flush. Invalid references fail the order transaction. Orders without counter metadata are unaffected.

`OrderCounter` stores the Trade order UUID as a scalar cross-module reference and uses Doctrine relations to `Counter` and `CounterSession` inside this module. It snapshots the counter code and name. `OrderMerge` records source-to-target order UUIDs without coupling the Trade entity to Counter.
