# Store counter operations contract

## Status and ownership

Implemented by `business/backend/Counter/src/Controller/Store/CounterOperationsController.php` and `CounterSessionOperations`, with reusable employee order pricing, catalog and write helpers in `business/backend/Store/`. Consumed by `apps/store-console/`. The controller declarations and app adapter are the authoritative route and DTO definitions. No Core files or customer order routes are replaced.

This enables counter-session inspection, participant/notes updates, anonymous employee ordering in an active session, additional orders, authorized replacement or cancellation of eligible customer or employee orders and ending closed sessions. **It does not implement checkout, discretionary discounts, collection, customer payment links, refunds, financial reports or employee print commands.** The independent demo payment entry remains demo-only.

Terminology is business-neutral on the backend: a counter is a service point, a counter session is one service period, and its orders carry staff or customer origin without a separate provenance entity. The store console may label the same capability "Cashier" or "tables"; those job labels do not exist in backend authorization.

## Scope and authorization

The canonical prefix is `/api/v1/store/{storeUuid}/counter-operations`. Requests require an authenticated user, active membership and the exact Store-voter permission for the requested store. UI grants are only a snapshot. A membership's role label grants nothing by itself; administrator handling retains the membership requirement.

| Operation | Permission |
| --- | --- |
| Counter session list, detail and session summary | `store:counter_session:read` |
| Associated order rows and session amounts | additionally `store:counter_order:read` |
| Participant count and session notes | `store:counter_session:update` |
| End a fully closed session | `store:counter_session:end` |
| Orderable catalog, quotes for new orders | `store:counter_order:create` |
| Quotes for replacement | `store:counter_order:replace` |
| Create an order in the active session | `store:counter_order:create` |
| Replace an eligible session order | `store:counter_order:replace` |
| Cancel an eligible session order | `store:counter_order:cancel` |
| Preview and merge eligible session orders | `store:counter_order:merge` |

Session reads are independent of order reads. Without `store:counter_order:read`, list/detail responses omit `orders`, `openAmount`, `orderedAmount`, `openOrderCount` and `paymentHold`, and return `ordersVisible: false`. The canonical `version` still covers the full server state so every actor receives the same token for the same snapshot. A client must not infer zero amounts from a redacted response.

Existing `store:counter` table configuration and `store:order` fulfillment permissions do not imply session or order-entry grants, and the reverse is also true. Catalog reads accept `store:counter_order:create` or `replace`. Quotes require `replace` when `replaceOrderUuid` is supplied, otherwise `create`. Replacement does not require `create`; permission to add orders does not imply permission to change them. There is no employee open command.

## Capability roles

`app:counter:seed-authorization` registers the counter configuration permissions and, separately, these capability roles:

| Role | Grants |
| --- | --- |
| `store_counter_manager` | existing `store:counter` and `store:order_counter` configuration grants only |
| `store_counter_session_operator` | `store:counter_session:read`, `update`, `end`; `store:counter_order:read`, `create` |
| `store_counter_order_editor` | `store:counter_session:read`; `store:counter_order:read`, `replace` |
| `store_counter_order_canceller` | `store:counter_session:read`; `store:counter_order:read`, `cancel` |
| `store_counter_order_merger` | `store:counter_session:read`; `store:counter_order:read`, `merge` |

The command is repeatable and creates no memberships or user assignments. It never adds the new session/order permissions to an existing `store_counter_manager`; capability grants are opt-in. `app:store:seed-staff-authorization` registers Store capability roles separately:

| Role | Grants |
| --- | --- |
| `store_availability_operator` | `store:product:read`, `store:product:availability` |
| `store_order_reader` | `store:order:read` |
| `store_order_operator` | `store:order:read`, `accept`, `reject`, `fulfill`, `verify` |
| `store_catalog_operator` | `store:product`, `product_category`, `specification` CRUD; `catalog_image:create`; `product:availability` |
| `store_operation_auditor` | `store:operation:read` |

A frontend job such as "cashier" is a chosen combination of these capability roles, not a backend role. Assign only the grants the employee needs through existing authorization management; audit history remains separately granted.

## Session and display guarantees

Counter list/detail reads identify the current `CounterSession`, participant count, notes, start time and revision. The existing Counter binding path automatically creates a session when the first customer order is bound; it can also be invoked by existing administrator/staff binding APIs. Employee commands cannot open a session or place an order at an idle counter. Automatically opened sessions may have no participant count; authorized staff can update it afterwards. Session edits do not change orders or the configured capacity. Disabled counters remain inspectable but cannot receive new orders.

`canEnd`, manual closure and automatic closure require every bound order to be terminal (`completed`, `cancelled`, `refunded`, `merged`) or confirmed paid (`paid` or `fulfilled` with `paymentStatus=paid` and `paidAt`). Missing or unsettled orders block closure even across business days. Payment, completion, cancellation and refund transitions check the bound session. Assignment and `app:counter:close-sessions` also check for missed events.

By default the last confirmed payment closes the session. For prepaid dining, set `Store.settings.counter.closeOnPayment` to `false` to allow further add-ons until all orders are terminal, staff end the settled session, or the local business day rolls over. The cutoff uses the store timezone and `Store.settings.counter.sessionCutoffTime` (`HH:mm`, default `05:00`). It can also release an empty session. The Docker `workers` profile runs reconciliation every minute; other deployments should schedule the command externally.

Lists search by counter name/code before pagination, with literal wildcard characters, matching totals and bounded pages. Catalog reads search active, non-deleted store-owned products/specifications; unavailable business products are shown as unavailable rather than made orderable. Catalog prices are indicative; only the server quote is confirmable. Global/cross-store catalog items are not admitted to employee carts.

Session DTOs distinguish Trade state, Store operational state, invoice presence and recorded payment status. They expose restricted item names, quantities and monetary snapshots, order notes and `canReplace`/`canCancel` eligibility. List and detail order rows also expose `metadata` as the complete stored Trade order metadata, including custom and system-owned keys, or null when absent. This requires the existing scoped `store:counter_order:read` permission; session-only readers receive no order rows or metadata. Metadata is not filtered and may include customer, delivery or internal business data; treat its values as untrusted, not as authorization or payment evidence. No separate customer, delivery, employee or cost/profit fields are added. Staff identities remain in command audit receipts. Legacy lines without catalog UUIDs remain displayable, not orderable cart references.

Full order rows also expose nullable `changeBlockedReason`, `cancelBlockedReason` and `replaceBlockedReason` codes for employee diagnostics. These describe current eligibility, not permission grants; every write is checked again. Cancellation asks the Trade and Store order workflows for their transitions, while replacement remains limited to a Store order still pending validation. Redacted session responses omit order rows and reasons.

Full session order rows expose `mergedIntoOrderUuid` and `mergedSourceOrderUuids` for existing merge records when both endpoints are bound to the same session. Links are omitted across session boundaries. Replacement links remain in command receipts rather than this merge projection.

`openAmount` sums only draft/pending/confirmed orders. `orderedAmount` excludes cancelled/refunded/merged sources. Neither is an authoritative settlement amount, amount due, revenue or collection result. Amounts use integer minor units, the store currency and JavaScript-safe bounds; mixed-currency sessions fail closed instead of combining currencies. Missing/inconsistent bindings also fail closed. A session is bounded to 200 bound orders; an oversized historical session requires operator investigation rather than silently truncating totals.

## Quote, create and additional orders

Quote inputs contain the latest session `version`, 1–30 distinct `{specificationUuid, quantity}` rows, notes, optional custom `metadata` and an optional `replaceOrderUuid`. Quantities are integers from 1–99. Ownership, actor/customer identities, prices, totals and unknown top-level fields cannot be supplied. Notes are bounded. The request body is limited to 64 KiB.

Employee order metadata is a JSON object of custom keys; null, nonempty arrays, empty keys, keys beginning with `_`, and the system-owned keys `counterUuid`, `counterUuids`, `counterSessionUuid`, `counterSettlement`, `mergedIntoOrderUuid` and `replacedOrderUuid` are rejected. The same metadata must be supplied to quote and create/replace: the quote token binds its value. On replacement the supplied top-level keys overlay the original metadata; omitted custom keys are retained and nested objects are replaced, not recursively merged. The server sets `replacedOrderUuid` to the directly replaced order UUID before creating the new order, so the marker is available to acceptance/confirmation print rules. Consecutive replacements point to their immediate predecessor; ordinary staff additions do not receive this marker. Metadata may affect downstream rules or delivery data and must not contain credentials or be treated as a trusted authorization, payment or ownership source. Session order rows expose the complete stored metadata to scoped order readers. The API is supported independently of the current staff UI, which does not send it.

`StaffOrderPricing` runs the registered Trade calculator pipeline with the actual store code and currency. New staff additions use `user = null`. Replacement uses the original order's customer for both pricing and the replacement order, never the acting employee; customer-owned orders remain visible to that customer. Replacement quotes and submissions permit a specification of a sold-out product only when its requested quantity does not exceed the original order's quantity for that same specification UUID. New or increased quantities are still rejected when the product is marked sold out. Listing, sale windows, inventory and acceptance rules are unchanged; a quote is not a stock reservation or acceptance guarantee.

The quote returns restricted item/amount DTOs and an opaque content token bound to the counter/session/version, calculated line snapshots, total, currency, notes and current Store policy. Replacement tokens also bind the original order identity, customer and stored metadata without exposing them. It is not a persisted quote, stock hold, payment credential or timed reservation. Submission recalculates once, compares that result's token and uses **that same calculation** to create the order. Changed price, availability, session or policy rejects the request; a new amount is never silently accepted.

Each creation writes a new anonymous Trade order in the same active session through `StaffOrderService` and the ordinary Trade creation/workflow/outbox path with channel `staff`; Store projections, acceptance, inventory, verification and configured downstream printing still need their normal workers. No fake accepted/paid/printed state is created. Additional items create another order, not modifications to previously issued lines. An invoice on a still-unpaid order blocks additions until the existing payment workflow is resolved elsewhere.

## Order modification and cancellation

Authorized staff can replace customer-owned or anonymous employee orders in the current session. No employee-origin table or metadata marker is required. Ownership comes from the existing Counter binding and trusted Trade lifecycle, not caller-supplied metadata.

The source must be pending/confirmed, bound only to this counter, without an invoice or payment record, pending or accepted for acceptance, pending fulfillment, not verified, and projected to a Store order pending validation or accepted with no reservation. Acceptance alone does not prevent replacement. The trusted creation event must explicitly require no inventory, and no reservation record may exist. Merged sources, missing projections/events, payment-in-progress and progressed fulfillment states fail closed. A consolidation target is the active order for the counter, so it may itself be replaced or cancelled while its own state remains eligible; its merge links stay attached to that target as history. A replacement also needs an enabled counter, current quote and session version, plus a non-empty reason of at most 500 characters.

Cancellation shares the payment, inventory, merge and Trade-state checks but defers the Store state transition to the Store order workflow, so every source state that workflow allows may be cancelled without repeating its status list in Counter. It requires the current session `version`, the target `orderUuid` and a non-empty reason of at most 500 characters. The command marks the Trade order cancelled, applies the existing order workflow, cancels its projected Store order and retains the Counter binding so the cancelled order remains visible in the session. It never deletes order history, refunds money or frees an existing reservation beyond the underlying cancellation behavior. `canCancel` is false for paid, verified, merged, reservation-backed or cross-counter targets; accepted but unpaid and unfulfilled orders remain cancellable and may also be replaced when their item constraints pass.

The replacement command atomically creates the server-priced replacement order, cancels the original through Store order services/workflows and persists the existing `StaffOperation` receipt. Historical order lines are not overwritten. The original customer and custom metadata are retained, while counter references, the replacement marker and the new Store snapshot are set by the server. The new order follows current acceptance/inventory policies and normal workers. Replacement immediately applies the ordinary Trade `confirm` transition when its guards permit it; confirmation does not recalculate prices. If Store acceptance is required, the replacement remains pending until the acceptance message is consumed. The Counter acceptance adapter runs after Trade's lifecycle handler and retries confirmation only for a pending, single-counter order identified by a committed replacement receipt in the same store. Mutable metadata alone does not authorize automatic confirmation. Existing workflow guards still apply; cancelled, already confirmed and ordinary non-replacement orders are not advanced by this adapter. Failure in the immediate confirmation rolls back the replacement, cancellation, bindings, outbox messages and receipt. Deferred confirmation runs in its own transaction and may be retried through normal message delivery. Automatic confirmation uses existing print rules; to exclude replacement orders, configure each applicable rule with `metadata.replacedOrderUuid` and `not_exists` under `all` matching. No automatic print suppression is added.

The receipt's restricted before snapshot includes the old order's display/amount state and reason; its result includes `replacedOrderUuid` and the new `orderUuid`, with the employee and timestamp recorded by the existing receipt. Cancellation records the same restricted order snapshot and reason, returning `orderUuid` and `status: cancelled`. This is the current tracking mechanism, not a claim that future Core-wide auditing already exists. No new provenance/entity table is introduced. These endpoints do not perform refunds or modifications to paid/fulfilled orders. The UI keeps cancelled orders visible after refresh; replacement linkage is retained in the audit receipt and command response.

## Employee order merge

`POST /counters/{uuid}/merge/preview` accepts the current session `version` and optional `user` UUID. Omission selects the authenticated employee as the new order owner; an explicit UUID selects an existing user, and null or an invalid user is rejected. Preview returns source order UUIDs, `targetUserUuid`, recalculated items and totals, original source total, difference and a `quoteToken`. Prices can change during recalculation; the caller must review the difference. The token binds the session, order state, target owner, store policy and calculated result.

Merge preview and confirmation ignore sold-out flags and sale windows when repricing existing items. Missing, inactive, deleted or out-of-scope catalog entries are still rejected. New orders and staff additions keep both checks; replacement uses the narrower quantity-based sold-out exception above and still checks sale windows.

`POST /counters/{uuid}/merge/confirm` additionally requires `commandUuid` and `quoteToken`. It rechecks the version and recalculates, then creates the target Trade order for the selected owner, records existing `OrderMerge` links, marks sources merged and cancels their Store projections in the command transaction. The receipt records the employee separately from the target owner. This is order consolidation, not collection or proof of payment. The employee and customer endpoints share payment eligibility checks and the merge state changes while keeping their own authorization, pricing entry points and Store lifecycle handling.

The employee path requires at least two confirmed eligible orders. Already paid or fulfilled rounds are left out of the current bill, as are terminal rounds. The remaining rounds fail closed if ineligible, including recorded settlement on a confirmed order, inconsistent Invoice linkage, multi-counter binding, inventory-required/reserved, missing projection or progressed fulfillment states. Neither endpoint transfers reservations or reverses external effects. Source orders may already have produced print requests; configure and validate printing to avoid duplicate work. Real MySQL concurrency, worker races, and actual printer behavior remain unverified.

Merge eligibility refusals still return HTTP 409 `staff_order_locked`, now with a `blocker` object containing a stable `reason` and an `orderUuid` (or `null` for a session-wide refusal). Reasons include `session_unavailable`, `session_limit`, `order_status`, `store_order_missing`, `order_lifecycle`, `inventory_reservation`, `inventory_policy`, `order_binding`, `store_snapshot`, `payment_evidence_or_link`, `order_items` and `not_enough_orders`. No payment or inventory details are returned.

An Invoice reference or an unpaid attempt does not by itself block merge, even if the session reports `paymentHold`. Both preview and confirmation check current and historical Invoices for recorded collection/refund evidence and require a consistent current Invoice link. Merge does not close or remove source Invoices. Late collections remain traceable on the original Invoice and do not settle the merged target. The separate [payment closure API](order-payment-closure.md) remains available when an operator needs to release a payment reference; closure is not required for merge and does not override the other eligibility checks.

When the staff opens a table detail, Store Console automatically releases an existing Invoice whose projected payment status is `failed`. This requires `store:order:payment_close`, uses the existing Store-scoped closure endpoint, and adds no closure button. The client resolves the Invoice UUID from the session row when available or the order projection otherwise, processes multiple eligible orders sequentially, and attempts each order/Invoice pair only once during that open. It retains the same command UUID after an uncertain network result. Successful closure refreshes the session so collection or modification eligibility can be evaluated again; a discovered payment or unconfirmed closure blocks a second charge and leaves the order visible with a warning.

## Transactions, retries and limitations

All writes reuse the [operations contract](store-console-operations.md)'s `StaffCommandService` store/actor/command receipts, atomic audit/outbox behavior and payload-conflict rules. `commandUuid` and the latest `version` are required. Reads/quotes do not create successful write receipts. Receipt replay still requires current route permissions. A replay result identifies the historical counter/session/order, so clients refresh rather than treating it as current state.

Commands and quotes take store, counter/session, existing order/lifecycle/Store-order and sorted catalog-row locks. This coordinates these employee commands and the existing Counter payment/merge order locks; it is **not** a guarantee against every legacy CRUD, worker or cross-module race. Quote/catalog locks do not reserve inventory. Store consumers and legacy mutation paths do not universally acquire the same locks. SQLite tests establish validation, rollback and replay behavior, not MySQL isolation/deadlock/load correctness. Inventory-gated production operation and previously documented Counter merge limitations require separate acceptance testing.

The UI never retries network-failed writes automatically. Unchanged manual ordering retries retain the original command key and payload. After a submission attempt the review cannot be edited into a different order; close and refresh the session to investigate uncertain outcomes before starting another order. An offline browser pauses submission. These UI safeguards are not a substitute for backend receipts or payment reconciliation.

## Rollout and verification

Apply Counter migration `Version20261031100000` in addition to the operations migration described in the operations contract. It adds nullable `participant_count`, nullable `notes` and a `revision` default for existing sessions. Review the target database, backup and migration plan first; MySQL DDL is not claimed to be transactional. Rolling back removes the new session data and must not be used as a data-preserving business rollback.

Deliberately seed and assign scoped permissions after deployment. The app selects the session board when `store:counter_session:read` is granted and retains the separate table-configuration tab only when `store:counter` read is also granted. No grant means no synthesized session data. Existing Counter customer ordering/merging and the fulfillment page remain separate interfaces. A missing migration/API is an error, not a reason to show demo success.

Isolated backend tests cover the employee lifecycle, anonymous/single-pass calculation, customer-preserving replacement pricing, eligible cancellation and audit, receipt tracking, independent/revoked permissions, session/order read separation, atomic replacement rollback, policy preservation, scoping, versions, replay, malformed/changed/unavailable carts, payment/processing/inventory holds, currency rejection and portable migration SQL. Browser interception tests exercise ordering and session flows at phone/tablet/desktop widths, edit-only, cancel-only and read-only grants, session-only redaction, customer-order replacement and cancellation, quote conflict, offline blocking and committed-but-network-failed retry. No test writes to a running store. Real roles, workers, MySQL concurrency, configured providers and hardware still require deployment-specific acceptance.
