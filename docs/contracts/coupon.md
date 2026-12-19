# Coupon contract

## Ownership and compatibility

`business/backend/Coupon/` owns coupon definitions, issued user coupons, redemption records, coupon pricing and the coupon APIs. It is discovered by the existing business-module convention. No Core file, Promotion DSL, Promotion template or Promotion engine rule is changed.

`CouponPricingCalculator` is a business `trade.price_calculator` at priority 70, after Core `PromotionCalculator` at priority 60. `CouponOrderService` decorates `App\Trade\Service\OrderService` without replacing routes or Core entities. The module migrations are `Version20261218090000`, `Version20261218120000` and `Version20261218130000`; apply them through the normal reviewed migration workflow.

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
