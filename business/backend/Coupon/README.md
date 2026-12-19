# Coupon business module

Coupon is a standalone business module. It owns coupon definitions, issued user coupons, redemption evidence, coupon pricing and the administrator/customer APIs. It does not use the Promotion DSL or create active `Promotion` rows, and no Core or Promotion engine file is modified.

The public design and cross-layer contract are documented in [docs/design/coupon.md](../../../docs/design/coupon.md) and [docs/contracts/coupon.md](../../../docs/contracts/coupon.md).

## Coupon types

Each type is a class implementing `NsUltimate\Business\Coupon\Type\CouponTypeHandlerInterface`, tagged `ns.coupon.type` and resolved by `CouponTypeRegistry`. Adding a type requires a new handler and its type-specific administrator fields; it does not change pricing order, locking, redemption or persistence.

Initial handlers:

- `fixed_reduction`: `amount` and optional `min_spend` in minor units.
- `free_order`: optional `max_discount` and `min_spend` in minor units.
- `second_half_price`: optional `scope` (`product_uuids`, `specification_uuids`, `category_uuids`); every second unit of the same matching specification is half price.
- `product_quantity`: required product/specification `scope` and `quantity`; discounts up to that many matching units to zero.
- `category_voucher`: required `scope.category_uuids`, `amount` and optional `min_spend`; includes descendant categories and caps at the eligible category subtotal.

## Pricing and lifecycle

`CouponPricingCalculator` is tagged `trade.price_calculator` at priority 70 and runs after Core `PromotionCalculator` (priority 60). It accepts `meta.coupon.userCouponUuid`, verifies ownership, status, store, validity and scope server-side, rejects selections that yield zero actual discount, writes the display result to `meta.coupon` and caps the final payable amount at zero.

`CouponOrderService` decorates the Core `OrderService` without editing it. When an order carries the trusted `_coupon` snapshot, it creates a `CouponRedemption` locked to the order in the same database transaction and rolls the order back if locking fails. `CouponOrderLifecycleSubscriber` uses Core order lifecycle events (`OrderPaidEvent`, `OrderCancelledEvent`, `OrderRefundedEvent`) and the Counter merge completed event to redeem, release or refund the redemption idempotently. Refunds do not restore redeemed coupons.

`CouponOrderSnapshot` owns the `trade_order.metadata._coupon` display snapshot. Order creation paths replace any caller-supplied `_coupon` with the fresh quote result; administrator metadata updates preserve the stored snapshot; staff metadata rejects underscore keys.

## Coupon activities and user-coupon administration

`CouponActivity` links one coupon definition to a claimable activity with enabled state, optional time window, optional total/per-user/per-IP limits and issuance channels (`self_claim`, `admin`, `lottery`; legacy rows default to self-claim + admin). All channels share enabled state, window, total and per-user limits; per-IP applies only to self-claim. `CouponActivityClaim` stores durable claim records used for limit counts and history, including whether each row came from customer self-claim, administrator issuance or lottery issuance (with an optional bounded source reference, used for the lottery award UUID). Lottery issuance is an activity-aware operation that may issue a quantity for one award inside the caller's draw transaction. `CouponActivityClaimer` performs transactional claims and administrator batch issuance with an activity row lock and locking current-read limit counts where supported, checks coupon definition expiry, uses grouped count queries for activity lists and issues coupons through `CouponIssuer`. Customer coupon projections exclude internal audit metadata; administrators retain it.

Administrator issuance is available only through `/api/v1/manage/coupon-activities/{id}/issue`. It strictly enforces the activity enabled state, time window, coupon enabled state, total limit and per-user limit; batches are all-or-nothing and count toward the same activity totals as customer self-claim. Per-IP limits apply only to customer self-claim. Direct definition issuance is retired. Referenced coupon activities cannot be deleted while linked by a lottery prize or carrying claims.

`CouponLifecycleService` also owns administrator void, transfer and deletion of user coupons. Only unlocked (`available`) coupons can be voided; locked coupons must have their order cancelled first. Only unused coupons can be deleted (`available` or `void`, with no redemption history); unlocked, valid coupons can be transferred to another user with bounded metadata history. Zero-payable coupon orders settle through Core's zero-amount Invoice path instead of starting an external gateway payment.

## APIs and administration

Administrator routes are under `/api/v1/manage/coupons` (definition CRUD and `GET /types`), `/api/v1/manage/coupon-activities` (activity CRUD and `POST /{id}/issue`), `/api/v1/manage/coupon-activity-claims` (read-only claims), `/api/v1/manage/user-coupons` (read-only list/detail, void, transfer and delete) and `/api/v1/manage/coupon-redemptions` (read-only list/detail). Authenticated customers use `GET /api/v1/app/coupons`, `GET /api/v1/app/coupon-activities` and `POST /api/v1/app/coupon-activities/{id}/claim`.

The administrator UI lives under `business/admin/config/collections/coupon/`, `business/admin/config/components/coupon/` and the `Coupon management` menu in `business/admin/router.js`. It includes coupon activities with activity-bound batch issuance and filterable user selection, claim history with source labels, user coupon void/transfer/delete actions and order list/detail coupon display.

## Existing-order coupon repricing (issue #174)

`OrderCouponController` and `OrderCouponRepricingService` implement authenticated customer `POST /api/v1/app/orders/{orderUuid}/coupon` and `DELETE /api/v1/app/orders/{orderUuid}/coupon` routes for applying, replacing or removing a coupon on an already-created confirmed unpaid order without changing existing order or payment flows. The service locks the order, source Invoices and coupon rows; rebuilds pricing input from persisted order item specification UUIDs and quantities; runs the existing unified pricing pipeline under current server pricing rules; updates item prices, order total and `_promotion`/`_coupon` snapshots; atomically releases the old lock and locks the new coupon; rescinds pending/failed Invoices through the existing Invoice service; and returns the shared `OrderPaymentProjection` payload. Active unpaid/paying attempts, unresolved Huifu attempts and settled Invoices are rejected with conflicts. Migration `Version20261219120000` drops `uniq_coupon_redemption_coupon_order` so repeated application keeps released redemption history. `store_order.total_amount` and its creation-time snapshot are intentionally not updated because existing order flows and outbox events remain unchanged. See the [coupon design](../../../docs/design/coupon.md#existing-order-coupon-repricing-issue-174) and [coupon contract](../../../docs/contracts/coupon.md#existing-order-coupon-repricing-issue-174) for the full route, field, error-code and boundary definitions.

## Verification

Unit tests cover every type handler and configuration validation. Integration tests cover administrator/customer APIs, all coupon types and category hierarchy, store scope and expiry, Promotion-before-Coupon ordering, metadata protection, locking/rollback, Customer/Administrator/Staff order paths, Counter merge release, idempotency and refund behavior. `OrderCouponApiTest` additionally covers existing-order apply/replace/reapply/clear, shared public projection consistency, pending/failed/historical Invoice cancellation, active paying/settled Invoice and unresolved Huifu attempt conflicts, owner/state/validation errors, Promotion/price recalculation, cancellation release, paid redemption and same-coupon competition across orders. Local MySQL port-8000 and two-worker concurrency smokes were also run for the customer HTTP flows; see the [coupon contract](../../../docs/contracts/coupon.md#existing-order-coupon-repricing-issue-174) verification section. Run them with:

```sh
php core/crud-skeleton/vendor/bin/phpunit -c integration/backend/phpunit.xml --filter Coupon --no-coverage
node --test integration/admin/coupon-admin.test.mjs
```
