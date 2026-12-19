# Coupon contract

## Ownership and compatibility

`business/backend/Coupon/` owns coupon definitions, issued user coupons, redemption records, coupon pricing and the coupon APIs. It is discovered by the existing business-module convention. No Core file, Promotion DSL, Promotion template or Promotion engine rule is changed.

`CouponPricingCalculator` is a business `trade.price_calculator` at priority 70, after Core `PromotionCalculator` at priority 60. `CouponOrderService` decorates `App\Trade\Service\OrderService` without replacing routes or Core entities. The module migrations are `Version20261218090000`, `Version20261218120000`, `Version20261218130000`, `Version20261219080000` and `Version20261219120000`; apply them through the normal reviewed migration workflow.

## Data and display records

- `coupon`: definition with UUID, name, description, type key, validated JSON config, exact store code (empty means global), enabled flag, optional `valid_days`, optional absolute `valid_until`.
- `coupon_user_coupon`: issued instance with owner user, definition reference, UUID, snapshot of type/config/store/validity, status (`available`, `locked`, `redeemed`, `void`), validity bounds, optional locked order UUID, timestamps and non-authoritative metadata. Expired is derived from the validity window rather than stored as a separate status.
- `coupon_redemption`: per coupon/order evidence with status (`locked`, `redeemed`, `released`, `refunded`), discount amount, currency, type/config/name snapshot and timestamps. Released history is retained.
- `coupon_activity`: activity linked to one coupon definition with name, description, enabled flag, optional claim window (`start_time`, `end_time`), optional positive limits (`total_limit`, `per_user_limit`, `per_ip_limit`) and issuance channels (`issuance_channels`: `self_claim`, `admin`, `lottery`; legacy/null rows and activities created without the field default to `self_claim` + `admin`). Limits are unlimited when null; per-user and per-IP limits cannot exceed a configured total limit. All channels share enabled state, window, total limit and per-user limit; per-IP limits apply only to customer self-claim.
- `coupon_activity_claim`: durable claim evidence with activity, user, normalized IP address (maximum 45 characters, `unknown` when absent), issued user coupon UUID, source (`claim` for self-claim, `admin` for administrator issuance or `lottery` for lottery issuance), optional bounded `source_reference` (for lottery claims, the award UUID) and claimed time. Claim history survives user-coupon deletion and is used for limit counts; administrator and lottery issuance store an empty IP address.
- `trade_order.metadata._coupon`: display snapshot only (`userCouponUuid`, `couponName`, `type`, `discountAmount`, `currency`, `recordedAt`). It is not the lifecycle ledger. Creation paths replace caller-supplied `_coupon` with the fresh quote result; administrator metadata updates preserve the stored value; staff metadata rejects underscore keys.

Issuance snapshots type, config, store and validity onto the user coupon so later definition edits do not change already issued coupons. Definitions with issued instances cannot be deleted through the administrator API.

## Pricing selection

Quote and order creation accept:

```json
{
  "meta": {
    "coupon": { "userCouponUuid": "<uuid>" }
  }
}
```

Only `userCouponUuid` is accepted in the selection; client-supplied amounts or other fields fail with `coupon_invalid_selection`. Pricing verifies the current user, ownership, available state, validity bounds, exact store scope and handler scope on the server. Success writes the display result to `meta.coupon` and the order snapshot to `metadata._coupon`. Coupons are computed on the post-Promotion payable goods amount and cannot reduce the total below zero. A selection whose final discount amount is zero fails with `coupon_not_applicable` and does not lock or consume the coupon. One selected coupon per quote/order is supported.

Initial handler config keys (integer amounts in minor units):

| Type | Config |
| --- | --- |
| `fixed_reduction` | `amount`, optional `min_spend` (default 0) |
| `free_order` | optional `max_discount` (nullable), optional `min_spend` (default 0) |
| `second_half_price` | optional `scope` with sorted unique `product_uuids`, `specification_uuids`, `category_uuids`; empty scope matches all items |
| `product_quantity` | required `scope` with `product_uuids` and/or `specification_uuids`, required `quantity` |
| `category_voucher` | required `scope.category_uuids`, required `amount`, optional `min_spend` (default 0) |

Category matching includes ancestors resolved from catalog product/category data at pricing time. Unknown config fields and invalid values fail before persistence or pricing. Stable client error messages include `coupon_not_found`, `coupon_not_owned`, `coupon_not_available`, `coupon_expired`, `coupon_not_yet_valid`, `coupon_store_mismatch`, `coupon_scope_not_matched`, `coupon_min_spend_not_met`, `coupon_not_applicable`, `coupon_invalid_selection`, `coupon_user_required` and `coupon_currency_mismatch`.

## Lifecycle guarantees

- Quotes are read-only and never lock or consume a coupon.
- Order creation locks the coupon and creates `coupon_redemption` in the same transaction as the order write; a failed lock rolls back the order.
- `OrderPaidEvent` redeems a locked coupon; `OrderCancelledEvent` releases it if still valid (otherwise voids it); the Counter merge completed event releases source-order locks; `OrderRefundedEvent` marks the redemption refunded and does not restore the coupon.
- Duplicate lifecycle processing is idempotent. Row locking on MySQL and the redemption uniqueness constraint protect against duplicate use; SQLite tests exercise sequential conflict and rollback rather than true parallel transactions.
- Zero-payable orders (for example an uncapped `free_order` coupon) settle through Core's zero-amount Invoice path and the normal `OrderPaidEvent` lifecycle; customer payment initiation with `payment = huifu` bypasses Huifu gateway preparation when the order total is zero and records a paid zero-amount Invoice instead of failing the positive-amount gateway policy.
- Customer, administrator and staff order paths use the same quote snapshot and lifecycle. Staff pricing explicitly targets the supplied customer or anonymous order rather than the authenticated employee. Counter merge targets start without a copied coupon and must select one anew.

## Coupon activities and self-claim

`CouponActivityClaimer` checks the activity enabled flag, issuance channel, linked coupon enabled state and definition expiry, claim window, total limit, per-user limit and per-IP limit, then issues the requested coupons and records `coupon_activity_claim` rows in one transaction (self-claim and administrator issuance issue one per user; lottery issuance may issue a positive quantity for one award). The activity row is row-locked for MySQL claims and activity eligibility never reports `canClaim` for an expired coupon definition. Limit counts use grouped queries for list presentation and locking current reads after the activity row lock in write transactions, avoiding MySQL REPEATABLE READ stale-snapshot over-issuance; SQLite tests verify sequential conflict behavior, while MySQL concurrency is validated separately. Claim error messages are stable codes: `coupon_activity_disabled`, `coupon_activity_self_claim_disabled`, `coupon_activity_admin_issue_disabled`, `coupon_activity_lottery_disabled`, `coupon_activity_not_started`, `coupon_activity_ended`, `coupon_activity_total_limit_reached`, `coupon_activity_user_limit_reached`, `coupon_activity_ip_limit_reached`, `coupon_definition_disabled`, `coupon_definition_expired` and `coupon_activity_not_found`. A coupon activity referenced by a lottery prize cannot be deleted (`coupon_activity_used_by_lottery_prize`, HTTP 409), alongside the existing claim-history guard.

- Authenticated customer `GET /api/v1/app/coupon-activities` lists enabled, non-ended activities with `claimedCount`, `remaining`, `userClaimedCount`, `ipClaimedCount`, `canClaim` and a stable `reason` when unavailable.
- Authenticated customer `POST /api/v1/app/coupon-activities/{id}/claim` (numeric ID or UUID) claims one coupon and returns the issued user coupon.
- Administrator `/api/v1/manage/coupon-activities` supports CRUD with `couponId` (numeric ID or UUID in writes; presented as `couponId`), window, limit and `issuanceChannels` fields. Activities with claim records or referenced by a lottery prize cannot be deleted; coupons referenced by activities cannot be deleted. Customer `GET /api/v1/app/coupon-activities` omits activities without the `self_claim` channel. Lottery issuance calls the same activity-aware limiter and records source `lottery` with the award UUID as `sourceReference`; existing default-config channel behavior is unchanged.
- Administrator `POST /api/v1/manage/coupon-activities/{id}/issue` issues coupons only through an activity with `userUuids` (1-100 UUIDs) or `userUuid`. It enforces the same activity enabled flag, coupon enabled state and definition expiry, time window, total limit and per-user limit as self-claim and records claims with `source = admin`; per-IP limits apply only to self-claim because administrator issuance has no recipient client IP. The batch is all-or-nothing: if any target would exceed a limit, no coupon is issued.
- Direct issuance through `/api/v1/manage/coupons/{id}/issue` is retired; coupon definitions alone cannot bypass activity limits.
- Read-only `/api/v1/manage/coupon-activity-claims` lists and details durable claim records, including `source`.

## Routes and administration

- `GET /api/v1/manage/coupons`, CRUD under `/api/v1/manage/coupons/{id}` and `GET /api/v1/manage/coupons/types`. Direct definition issuance is retired.
- Read-only `/api/v1/manage/user-coupons` list/detail, `POST /api/v1/manage/user-coupons/{id}/void` with optional `{ "reason": "..." }`, `POST /api/v1/manage/user-coupons/{id}/transfer` with `{ "userUuid": "<uuid>", "reason": "..." }`, and `DELETE /api/v1/manage/user-coupons/{id}` for unused coupons.
- Read-only `/api/v1/manage/coupon-redemptions` list/detail.
- Authenticated customer `GET /api/v1/app/coupons` returning only the current user's coupons with derived status. Customer coupon projections (including claim responses) exclude internal audit `metadata` such as issuer, void reason and transfer history; administrator user-coupon responses retain that metadata.

User-coupon voiding requires stored status `available`; locked coupons fail with `coupon_locked_by_order` until their order is cancelled, and redeemed coupons fail with `coupon_already_redeemed`. User-coupon deletion requires stored status `available` or `void` and zero redemption records; locked, redeemed or historically redeemed coupons fail with `user_coupon_not_deletable` (HTTP 409). Transfer requires stored status `available`, a valid (not expired/not-yet-valid) coupon and a different existing target user; ownership moves immediately and non-authoritative transfer history is appended to metadata under `transfers` (bounded to the latest 20 entries). Transfer errors include `coupon_transfer_unavailable`, `coupon_transfer_same_user`, `coupon_expired` and `coupon_not_yet_valid`.

The admin UI adds Coupon activities (including batch issue with filterable user selection), coupon activity claims with source labels, user-coupon Void/Transfer/Delete actions, type-aware configuration fields, user coupon and redemption lists, and order list/detail coupon display. Every Coupon management list exposes filters for its primary fields: coupons (name, store code, type, enabled), activities (name, coupon name, enabled), claims (activity, username, source, IP address, user coupon UUID), user coupons (UUID, coupon name, username, type, store code, derived status including expired), and redemptions (coupon name, type, order UUID, user coupon UUID, status). Coupon definitions have no direct issue action; all administrator issuance goes through activities so quantity limits cannot be bypassed. Order metadata display is snapshot-only and separate from Promotion details.

## Existing-order coupon repricing (issue #174)

**Status: implemented and validated.** `business/backend/Coupon/src/Controller/App/OrderCouponController.php` and `OrderCouponRepricingService` extend the customer checkout flow to an already-created confirmed Trade order without changing existing order creation, confirmation, payment initiation, cancellation, refund, merge, workflow or outbox flows. See the [coupon design](../design/coupon.md#existing-order-coupon-repricing-issue-174) for rationale and resolved decisions.

### Customer routes

Authenticated customer routes in the Coupon module:

```http
POST /api/v1/app/orders/{orderUuid}/coupon
Authorization: Bearer <token>
Content-Type: application/json

{ "userCouponUuid": "<uuid>" }
```

```http
DELETE /api/v1/app/orders/{orderUuid}/coupon
Authorization: Bearer <token>
```

- POST applies, replaces or idempotently re-submits the coupon on the current user's confirmed unpaid order. Re-submitting the currently locked coupon returns the current projection without changing state.
- DELETE removes the coupon, reprices without a coupon, and releases the previous lock. It is idempotent when no coupon is active.
- The request body accepts only `userCouponUuid` on POST and no fields on DELETE; client-supplied amounts, user identifiers, metadata or snapshots are rejected. No `X-Store-Code` header is used: Store and currency come from the trusted persisted order/lifecycle.
- Both routes return the latest order payment projection in HTTP 200 `{ code: 0, message, data }`. The projection is composed by the shared `business/backend/Store/src/Service/OrderPaymentProjection.php` and uses the same schema as `GET /api/v1/public/orders/{orderUuid}/payment` (see [public order payment](public-order-payment.md)): `orderUuid`, `status`, `store`, `counter`, `currency`, `amount`, `totalAmount` (equal to `amount`), `originalAmount`, `discountAmount`, `discounts` (with `type: "coupon"` when a coupon applies), `items`, `provider`, `channels`, `defaultChannel` and the currently linked `invoice`. The additive `totalAmount` field is exposed consistently by both routes while existing `amount` consumers remain compatible.

### Eligibility, pricing and lifecycle guarantees

- Only the authenticated order owner may proceed; unknown orders and unknown owners return distinct `404 order_not_found` and `403 order_not_owned` errors. Only `status = confirmed` orders with no paid/refunded/merged/cancelled state or settlement evidence are eligible; the trusted Store lifecycle must reference an active Store.
- Eligible orders are locked (`order` → all source `Invoice` rows → coupon/redemption rows) before validation or mutation. Repricing rebuilds pricing input from persisted order item specification UUIDs and quantities and runs the existing unified pricing pipeline (`BasePrice`, quantity, promotions at priority 60, coupon at priority 70) using current server pricing rules. Item `unitPrice`/`price` and order `totalAmount` are updated; `_promotion` and `_coupon` snapshots are replaced from the result using the existing snapshot helpers while all other metadata and item UUIDs/quantities/snapshots are preserved.
- The coupon is validated server-side for ownership, status, validity window, exact store scope, currency, scope, minimum spend and a positive actual discount. Only locked `CouponRedemption`/`UserCoupon` rows are authoritative for the current coupon. Replacing releases the old lock and locks the new coupon atomically in one transaction; clearing releases the lock; a failed lock or calculation rolls the whole transaction back.
- If the order has any `paying`, `paid`, `partial_refunded`, `refunded` or otherwise settled Invoice, settlement evidence or active/unresolved provider payment attempt (including a committed attempt whose provider outcome is unresolved), the change is rejected with a recoverable conflict and no state changes. A `pending` Invoice without an active attempt and a `failed` Invoice are cancelled through the existing Invoice service and unlinked from the order inside the transaction; the public projection then exposes no stale Invoice and the next payment creates a fresh Invoice whose amount matches the repriced order. Historical pending Invoices must not remain payable at the old amount.
- Existing order lifecycle handling is unchanged: `OrderPaidEvent` redeems the currently locked redemption, cancellation releases it (or voids it when expired), Counter merge releases it, and `OrderRefundedEvent` marks it refunded without restoring the coupon. No workflow transition or new order event is emitted by repricing.
- Reapplying the same coupon to the same order preserves released history by inserting a new redemption row through Coupon migration `Version20261219120000`, which drops `uniq_coupon_redemption_coupon_order`; cross-order single-use protection remains on `UserCoupon` status under row locking.
- No Core file and no existing order or payment flow file is modified. The new endpoint, service, tests and migration live under `business/backend/Coupon/`; the shared payment projection is composed by the Store module; provider attempt inspection is exposed through the read-only `InvoiceRepricingGuardInterface` contract in the business Payment module and implemented by HuifuFin's `HuifuInvoiceRepricingGuard`.
- Known boundary: `store_order.total_amount` and its creation-time order snapshot remain unchanged because they are populated from `trade.order.created.v1` once and this feature does not emit new order events. The public payment projection, payment initiation and payment callbacks read the live Trade order, so they remain consistent; operational StoreOrder detail can still show the creation-time snapshot.

### Stable error codes

Coupon validation failures reuse the existing stable codes and are returned as HTTP 400 unless a route-specific conflict status is stated: `coupon_invalid_selection`, `coupon_not_found`, `coupon_not_owned`, `coupon_already_redeemed`, `coupon_not_available` (void/otherwise unavailable), `coupon_expired`, `coupon_not_yet_valid`, `coupon_store_mismatch`, `coupon_scope_not_matched`, `coupon_min_spend_not_met`, `coupon_not_applicable` (including zero actual discount), `coupon_currency_mismatch`.

Order and payment-state failures:

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid_json`, `invalid_fields` | Malformed body or fields other than the allowed selection are supplied. |
| 401 | authentication required | Missing or invalid customer authentication. |
| 403 | `order_not_owned` | The authenticated user does not own the order. |
| 404 | `order_not_found` | Unknown order UUID or missing/inactive trusted Store scope. |
| 409 | `order_not_repriceable` | Order is not confirmed and unpaid, is a merge source, or lacks a valid required inventory reservation. |
| 409 | `order_coupon_conflict` | A deadlock or lock timeout interrupted the change. Reload the order before retrying. |
| 409 | `order_item_not_repriceable` | Persisted order items cannot be rebuilt for pricing (for example missing specification UUID). |
| 409 | `order_item_unavailable` | A persisted item's specification/product cannot be resolved under current pricing rules. |
| 409 | `order_payment_in_progress` | The order has a paying Invoice, a pending Invoice already carrying a payment marker, or an active/unresolved payment attempt; reload and wait for or reconcile payment state. |
| 409 | `payment_already_settled` | Settlement or refund evidence already exists on an Invoice. |
| 409 | `order_payment_conflict` | The linked Invoice pointer is missing or inconsistent with the order source. |
| 409 | `coupon_locked_by_order` | The selected coupon is locked to another order; no order amount change was committed. |
| 409 | `coupon_not_available` | A concurrent state change made the selected coupon unavailable during locking; no order amount change was committed. |

### Verification

Deterministic integration coverage in `business/backend/Coupon/tests/Integration/OrderCouponApiTest.php` covers owner apply/switch/clear and idempotent re-submit, server-side amount and snapshot consistency with the shared public projection and later payment creation, atomic release/lock and same-coupon reapplication history, rollback on invalid coupons without cancelling pending Invoices, cancellation release and paid redemption of the new coupon, pending/failed/historical Invoice cancellation and unbinding, active paying/settled Invoice and unresolved Huifu attempt rejection, non-owner and non-payable-state rejection, all coupon validation codes, current server price and Promotion recalculation, and same-coupon competition across two orders. `business/backend/Coupon/tests/Unit/CouponMigrationTest.php` covers the redemption index change, and `business/backend/Store/tests/Integration/PublicOrderPaymentApiTest.php` covers the shared `totalAmount` projection field. The full composed backend PHPUnit suite passed (724 tests, 14,141 assertions, 1 skipped) and backend PHPStan reported no errors.

Local development validation: migration `Version20261219120000` was applied to the local development MySQL database and the local port-8000 HTTP smoke passed 68 steps against real MySQL, covering store-order creation/confirmation, public projection parity, apply/idempotent re-submit/switch/re-apply/clear and idempotent clear, locked/available coupon states, request validation (`invalid_fields`, `invalid_json`, `coupon_invalid_selection`), non-owner/unknown-order/foreign-coupon/unknown-coupon rejection, unchanged order after failed mutations, unconfirmed-order rejection, coupon competition across orders, cancellation release, active mock-payment Invoice rejection, payment redemption, paid projection/invoice amount consistency, and rejection on paid orders. A separate two-worker local MySQL smoke against ports 8001/8002 passed 27 steps: two parallel requests applying the same coupon to two different orders produced one HTTP 200 and one HTTP 409 (`coupon_locked_by_order`) with only one order repriced and one lock, and two parallel requests applying different coupons to one order serialized cleanly with one surviving lock and the final amount/discounts matching it. These local smokes created temporary users, coupons, activities and orders in the local development database only; no production data, credentials or external payment provider was touched. SQLite tests still establish only sequential conflict behavior.
