# Store automatic Trade order confirmation

## Status and ownership

Implemented in `business/backend/Store/` by `Service/AutoConfirmTradeOrderPolicy.php`, `Service/AutoConfirmTradeOrderConfirmer.php`, `MessageHandler/AutoConfirmOnTradeOrderCreatedHandler.php` and `MessageHandler/AutoConfirmOnStoreOrderAcceptedHandler.php`. The administrator form schema is extended in `business/admin/config/overrides/store/StoreSettings.json`, and the store console tolerates an already confirmed order in `StoreApi.legacyCreateOrder` (`apps/store-console/src/staff/adapters/live.ts`). No Core file, route or workflow definition is changed.

## Setting

- Path: `Store.settings.orderPolicy.autoConfirmTradeOrder`, a boolean defaulting to `false`.
- Location rationale: the core-owned `settings.order` JSON schema keeps `additionalProperties: false`, while the settings object itself allows business-owned top-level keys (like `paymentRate`, `diningModes` and `counter`). The option therefore lives in a business-owned top-level namespace so the existing Manage Store validation accepts it without a core edit.
- Only the strict JSON boolean `true` enables the option. `false`, strings, numbers, `null`, lists or a malformed `settings.order` block fail closed and leave orders pending.
- The Manage Store API remains authoritative; the admin form only renders the schema field.

## Conditions

An order is confirmed automatically only when all of the following hold at message handling time:

1. The Store exists and is active.
2. `settings.orderPolicy.autoConfirmTradeOrder === true`.
3. The current `settings.order.requireAcceptance` is `false`.
4. The frozen `store.requireAcceptance` recorded in the server-created `trade.order.created.v1` outbox payload is `false`. The accepted-message handler reads the same frozen snapshot instead of mutable order metadata.
5. The order is still `pending`, has no linked Invoice and no recorded payment status, and is bound to that Store through `OrderStoreLifecycle`.
6. The Store operational projection exists for that order and Store with status `accepted`.
7. The Trade workflow allows `confirm` (`can('confirm')`). Existing acceptance and inventory guards are therefore never bypassed.

Stores that require acceptance are never auto-confirmed, even after a later manual accept. Changing `requireAcceptance` to `true` after creation also prevents confirmation because the current setting and the frozen snapshot are both checked. The Store status and current settings are re-read under the transaction lock, so a concurrent suspension or policy change before confirmation is respected.

## Message handling and timing

- `AutoConfirmOnTradeOrderCreatedHandler` (`#[AsMessageHandler(priority: -100)]`, `TradeOrderCreatedMessage`) runs after the core Store projection handler so the projection outcome and frozen acceptance policy are visible. It skips confirmation when the frozen policy snapshot is missing, preserving older creation events.
- `AutoConfirmOnStoreOrderAcceptedHandler` (`#[AsMessageHandler(priority: -100)]`, `StoreOrderAcceptedMessage`) covers orders whose acceptance happened later, for example inventory-gated acceptance. It requires an already accepted `OrderStoreLifecycle` and only advances a pending order.
- Both handlers delegate to `AutoConfirmTradeOrderConfirmer`, which runs in a transaction that locks the Store, Trade order and StoreOrder projection (no lock on SQLite), refreshes the Store policy inside that transaction, and requires an accepted projection.
- Confirmation failures propagate as message failures so worker retries remain possible; repeated deliveries, missing or rejected Store projections, and already confirmed, cancelled or paid orders are no-ops.
- The outbox publisher (`app:trade:outbox:publish`) and Messenger transport are asynchronous. Creation responses therefore still return `pending`; the order becomes `confirmed` on a later worker pass.
- Confirmation does not recalculate prices, start payment or write a confirmation timestamp. Downstream consumers such as order print rules react to the ordinary `confirm` transition.

## Client compatibility

`POST /api/v1/app/orders/{id}/confirm` still rejects non-pending orders with HTTP 400. The store console's legacy counter order creation keeps its two-step `create` then `confirm` calls and treats an already confirmed order as a successful outcome: it skips the confirm call when creation already returned `confirmed`, and on a 400 confirmation response it reads the owner-scoped order detail once and accepts the result only when the stored status is `confirmed`. Creation and detail responses require a string `status`; a successful confirmation response requires `status: "confirmed"`. Other errors and still-pending orders keep the original failure.

## Validation and limitations

- `business/backend/Store/tests/Integration/AutoConfirmTradeOrderTest.php` covers the disabled default, strict boolean handling and malformed settings, a stale Store policy re-read inside the transaction, the positive creation-event path, missing or rejected Store projections, store-wide acceptance requirements, frozen snapshot requirements, missing legacy snapshots, suspended stores, already confirmed/cancelled orders, deferred acceptance events, customer API creation end to end, and Manage Store settings persistence.
- `business/admin/config/components/store/auto-confirm-trade-order.test.mjs` covers the admin schema field, localized labels for all four admin locales, and the assistant store-settings guide.
- `apps/store-console/tests/unit/legacy-create-order.test.ts` covers the two-request contract, the already confirmed fallback, strict creation/confirmation response schemas, still-pending failures, lookup failures and unrelated errors.
- Tests use the composed Kernel with SQLite and synchronous in-process message handling. Real MySQL locking, scheduler timing, `INVENTORY_ENABLED=true` production gating and multi-worker message races remain deployment checks.
