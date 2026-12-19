# Coupon design

**Status: Implemented initial scope.** Backend and admin implementation and validation are in `business/backend/Coupon/` and `business/admin/`; see the [coupon contract](../contracts/coupon.md) and [module guide](../../business/backend/Coupon/README.md) for concrete routes, config keys and guarantees. Historical proposal wording below remains the rationale for the separate-module boundary.

## Scope and ownership

Coupons are owned by a new business module under `business/backend/Coupon/`. The module owns coupon definitions, issued user coupons, redemption records, lifecycle transitions, coupon pricing and the related administrator/customer APIs. No Core file and no existing Promotion engine code is changed.

Promotion and Coupon remain separate concepts:

- Promotion owns automatically matched store campaigns, schedules, priorities and conflicts between campaigns.
- Coupon owns who owns a coupon, whether it can be used, its scope, its lifecycle and its redemption evidence.
- Pricing is the single composition point. A business pricing calculator runs after `PromotionCalculator` and computes the discount for the coupon selected on the current order.

Coupons are not represented as active `Promotion` rows and do not use the Promotion DSL or template authoring pipeline. The current Promotion engine selects every enabled eligible campaign automatically, has no user-owned coupon gate, and its item matching lacks product/category scope, quantity limits and true second-unit semantics. Extending that engine is not part of this design.

## Initial rules

- One coupon per order. Persistence supports multiple redemption records per order in the future, but the first version validates at most one selected user coupon per quote/order.
- The customer explicitly selects a user coupon for a quote or order creation. Automatic best-coupon selection is out of scope.
- Coupons are calculated after normal promotions on the post-promotion payable goods amount. The final order total is never negative. A coupon selection that produces zero actual discount is rejected as not applicable instead of locking a coupon without benefit.
- Quoting is read-only and does not reserve or consume a coupon.
- Creating an order locks the coupon in the same database transaction as the order write. Payment success redeems it. Cancellation before payment releases it when it is still valid. A refund after payment does not return the coupon by default.
- Coupon definition edits do not change already issued coupons. Issuance snapshots the type, validated configuration, store scope and validity onto the user coupon.
- Amounts are integer minor units. Scope configuration uses structured fields validated by the coupon type handler; there is no expression language.
- Coupon validity, store scope and type semantics are enforced server-side. The client submits a user coupon identifier, never an authoritative discount amount.

The initial type semantics are proposals to be covered by tests when implemented:

| Type | Meaning |
| --- | --- |
| `fixed_reduction` | Fixed amount off the payable amount, with optional minimum spend. |
| `free_order` | Waives the payable goods amount, with optional maximum discount and minimum spend. |
| `second_half_price` | For matching products/specifications/categories, every second unit of the same specification is half price. |
| `product_quantity` | Up to `n` units of specified products/specifications already present in the order are discounted to zero. This is not an automatic gift line. |
| `category_voucher` | Fixed voucher amount capped by the eligible category subtotal and the payable amount. Subcategories are included by default. |

Shipping, tax and other fees are not part of the current pricing pipeline; the initial coupon types operate on the goods amount produced by that pipeline.

## Data model

The module persists three records and writes a display snapshot to the order:

| Record | Responsibility |
| --- | --- |
| `Coupon` | Definition: UUID, name, description, type key, validated JSON configuration, store scope (empty means global), validity/issuance rules, enabled flag and timestamps. Definitions with issued coupons are disabled or archived rather than physically deleted. |
| `UserCoupon` | Issued instance: owning user, definition reference, unique code/UUID, snapshot of type/config/store/validity, status (`available`, `locked`, `redeemed`, `void`), validity window, lock/redemption timestamps, optional locked order reference and non-authoritative source metadata. |
| `CouponRedemption` | Durable redemption evidence: user coupon, order UUID, status (`locked`, `redeemed`, `released`, `refunded`), discount amount, currency, rule snapshot and timestamps. Released history is retained. |

Order `metadata._coupon` contains only display data such as the user coupon UUID, coupon name, type and discount amount. Like `metadata._promotion`, it is a snapshot, not a lifecycle ledger and not a source of truth for eligibility. Caller-supplied `_coupon` values are replaced or stripped on order write paths.

Uniqueness constraints and row locking on `UserCoupon` and `CouponRedemption` prevent one coupon from being locked or redeemed by two orders. Expiry is checked from the validity window; a stored `expired` status is not required for correctness.

## Coupon type extension

Coupon calculation is implemented by a handler registered by type key:

```php
interface CouponTypeHandlerInterface
{
    public static function type(): string;

    public function validateConfig(array $input): array;

    public function describe(array $config): array;

    public function calculate(CouponCalculationInput $input, array $config): CouponCalculationResult;
}
```

The handler registry resolves handlers by `type`. `validateConfig` canonicalizes and validates definition input; `describe` returns administrator-facing summary data; `calculate` is deterministic and returns either an order-level discount or item-level allocations with a reason when the coupon does not apply. Handlers do not read or mutate database state directly. The input contains the priced lines, enriched product/category scope, store, currency and effective time.

Adding a coupon type requires a new handler class and its type-specific administrator field metadata. It does not require changes to order locking, redemption lifecycle, pricing order, persistence or Promotion.

## Pricing and lifecycle integration

A business `PriceCalculatorInterface` implementation tagged `trade.price_calculator` runs at priority 70, after Core `PromotionCalculator` at priority 60. It receives the selected `userCouponUuid` through quote/order pricing metadata, resolves the coupon for the authenticated customer, checks ownership, state, store, validity and scope, computes the discount and writes the pricing result to `meta.coupon`.

Pricing context items do not include category data. The Coupon module enriches them from catalog/product data during calculation and caps every discount by the current payable total. Category scope matching includes the configured category hierarchy. Zero-payable orders use the existing Core zero-amount Invoice settlement path so order payment events, redemption and fulfillment continue normally without starting an external gateway payment.

State transitions are:

```text
issued -> available
available -> locked          (order creation, same transaction as order write)
locked -> redeemed           (order paid)
locked -> available          (order cancelled before payment, if still valid)
locked -> void               (order cancelled before payment when already expired)
redeemed -> refunded         (order refunded; coupon is not restored by default)
available -> void            (administrator void)
```

Administrator void rejects a coupon still locked by an order (`coupon_locked_by_order`); the order must be cancelled first so the order discount is never left without a matching redemption ledger entry.

Event handling is idempotent. Repeated paid/cancelled/refunded events do not change state twice or create duplicate redemption evidence. All existing order creation paths must use the same locking path, including customer, administrator, staff and Counter flows. Staff replacement or Counter merge operations release the source order's lock on cancellation and require the target order to select and lock its own coupon; a locked coupon is never copied between orders as an already valid redemption.

## APIs and administration

Backend routes are proposed as:

- Administrator definition CRUD, enable/disable, issue to users, void a user coupon, and read user coupons/redemptions.
- Customer `GET /api/v1/app/coupons` for the authenticated user's coupons and derived status.
- Quote and order creation accept `meta.coupon.userCouponUuid`. Responses expose the coupon display snapshot and discount amount. Unavailable coupons return stable error codes for ownership, validity, store, minimum spend, scope and state failures.

The administrator UI adds a Coupon management entry with definition CRUD, issuance/void actions and user coupon/redemption views. Order detail displays `_coupon` separately from `_promotion`. User-facing strings use existing translation resources.

Existing cashier/store-console client selection screens are not part of the initial backend scope; clients integrate through the quote/order and customer coupon APIs. Promotion authoring and the promotion simulation workbench remain unchanged.

## Existing-order coupon repricing (issue #174)

**Status: implemented and validated.** The original creation-time capability only selects a coupon while quoting or creating an order. The customer H5 checkout opens an already-created confirmed Trade order by UUID, so the Coupon module now provides a separate customer operation to apply, replace or remove a coupon on that order before payment starts. Coupon parameters are not accepted by payment initiation endpoints.

The feature keeps existing order creation, confirmation, payment initiation, cancellation, refund, merge, workflow, outbox and payment-adapter flows unchanged. It adds a Coupon-module application entry point and transactional service that updates only the persisted pricing of an eligible confirmed unpaid order. The concrete routes, response fields and error codes are defined in the [coupon contract](../contracts/coupon.md#existing-order-coupon-repricing-issue-174).

### Boundary and flow

- Only the authenticated order owner may change the coupon on the order, and only while the order is `confirmed` with no paid, refunded, cancelled or merged state or settlement evidence. Store and currency are derived from the trusted persisted order/lifecycle, never from the request header or mutable metadata.
- Lock ordering is order, then all Invoices for the order source, then UserCoupon/CouponRedemption rows. Any `paying`, `paid`, `partial_refunded`, `refunded` or otherwise settled Invoice, or any active/unresolved provider payment attempt, rejects the change with a recoverable conflict. Only `pending` Invoices without an active provider attempt and `failed` Invoices are cancelled through the existing Invoice service and unlinked from the order; the next payment creates a fresh Invoice for the new amount. A read-only provider-attempt guard contract in the business Payment module lets HuifuFin reject unresolved attempts without coupling Coupon to provider entities or editing payment flows.
- Persisted order items are rebuilt as pricing input from each item's specification UUID and quantity, then passed through the existing `OrderServiceInterface::calculatePrices` pipeline with the selected coupon or no coupon. Current catalog prices and the currently active Promotion rules apply; the order's `_promotion` and `_coupon` snapshots are replaced from the calculation result while custom metadata and item UUIDs, quantities and snapshots are preserved. Item `unitPrice`/`price` and order `totalAmount` are updated to the calculation result.
- The active coupon is determined from locked `CouponRedemption`/`UserCoupon` rows, not from display metadata. Applying a new coupon validates it under a row lock, atomically releases the previous locked redemption and locks the new coupon in the same transaction; submitting the currently locked coupon is idempotent; clearing releases the lock and reprices without a coupon. Existing `OrderPaidEvent`, `OrderCancelledEvent`, merge and `OrderRefundedEvent` subscribers continue to redeem, release or refund whichever redemption is locked, with no new workflow transition or order event.
- Released redemption history is preserved by a new Coupon migration that drops `uniq_coupon_redemption_coupon_order` and inserts a new redemption row per application; single-lock protection remains on `UserCoupon` status with row locking.
- Known boundary: `store_order.total_amount` and its creation-time order snapshot are populated from `trade.order.created.v1` once. This feature deliberately does not update that Store projection or emit new order events in order to leave order flows unchanged. The public payment projection, payment initiation and payment callbacks read the live Trade order, so they remain consistent; operational StoreOrder detail can still show the creation-time snapshot.

### Resolved decisions

- Repricing follows persisted item specifications/quantities under current server pricing rules (including current catalog/base prices and active promotions), rather than freezing the original quote's price and promotion baseline. The unified pipeline and existing schema do not retain a complete per-line pre-coupon quote baseline.
- The StoreOrder snapshot boundary above is accepted for this release.
- The shared public payment projection includes the additive `totalAmount` field equal to `amount`, consumed by both the new response and `GET /api/v1/public/orders/{orderUuid}/payment`.
- Coupon migration `Version20261219120000` drops `uniq_coupon_redemption_coupon_order` and creates new redemption rows on repeated application rather than reactivating released rows.

## Validation expectations

When implemented, deterministic tests should cover:

- each initial type's scope, rounding, caps, minimum spend and boundary conditions;
- quotes never changing coupon state;
- order creation locking, payment redemption, cancellation release, refund behavior and duplicate event idempotency;
- concurrent attempts to use one user coupon, with at most one successful lock/redemption;
- all order creation paths using the shared lifecycle and rejecting forged `_coupon` metadata;
- administrator definition/issuance/void APIs and customer coupon listing;
- combined Promotion and Coupon totals and the documented post-promotion calculation order;
- category hierarchy matching and issued-coupon snapshot behavior after definition edits.

Implementation notes: the deployed module now includes the three primary entities and migrations (plus coupon activities/claims and the repeated-redemption history migration), five handler classes, the post-Promotion pricing calculator, order-service locking decorator, core order-lifecycle subscriber, administrator/customer controllers, the issue #174 customer order coupon controller/service, admin collections/components/translations, and deterministic unit/integration/admin tests. The shared public order payment projection is composed by `business/backend/Store/src/Service/OrderPaymentProjection.php`; HuifuFin contributes a read-only invoice repricing guard through `business/backend/Payment/src/Contract/InvoiceRepricingGuardInterface.php`. The later activity iteration adds `coupon_activity` / `coupon_activity_claim`, transactional self-claim with total/per-user/per-IP limits, customer claim/list APIs, administrator activity and claim views, activity-bound batch user-selection issuance with strict shared total/per-user limits (source-labelled claims), and user-coupon transfer/delete controls. Direct definition issuance was retired so quantity limits cannot be bypassed. Activity eligibility and limit checks include definition expiry and use current reads after the activity lock; customer coupon responses exclude internal audit metadata. See the [coupon contract](../contracts/coupon.md) for the implemented API and error-code surface.
