# Contracts

Document stable, cross-layer interfaces here: ownership, names, input/output, registration mechanism, compatibility expectations, and tests. Keep business-specific rules in `business/` and core implementation details in the relevant core repository.

The initial contracts are described in [`admin-composition.md`](admin-composition.md), [`backend-module-registration.md`](backend-module-registration.md), and [`backend-entity-extension.md`](backend-entity-extension.md). Their local composition tests and runtime checks are recorded in each contract. Keep unverified behavior and known follow-up findings explicit; distinguish proposals from validated behavior.

The generic assistant operation lifecycle is described in [`admin-agent.md`](admin-agent.md), including adapter ownership, migration, confirmation boundary, concurrency limits and proposal retention requirements.

The promotion authoring and read-only stacking boundary is described in [`promotion-authoring.md`](promotion-authoring.md), including parameter contracts, units, sample cases, dependency invalidation and the limits of single-rule and multi-campaign simulation.

The human promotion workbench, frozen worlds, order/user import, current-catalog mode and diagnostics are described in [`promotion-simulation.md`](promotion-simulation.md).

The employee catalog and order-fulfillment boundary is described in [`store-console-operations.md`](store-console-operations.md), including scoped grants, command receipts, availability policy and the explicitly unimplemented transaction phase. Counter sessions, employee ordering, and eligible replacement/cancellation are described in [`store-console-counter-operations.md`](store-console-counter-operations.md).

The administrator-only Counter order explorer, its history filters, and session graph are described in [`admin-counter-orders.md`](admin-counter-orders.md).

Store-scoped Trade order history, its filters, counter/session projection, and cancellation capability fields are described in [`store-trade-orders.md`](store-trade-orders.md).

The business-owned option to confirm newly created store orders automatically is described in [`store-auto-confirm-trade-order.md`](store-auto-confirm-trade-order.md), including its setting path, conditions, asynchronous timing and client compatibility.

The narrowed customer self-service cancellation rule for the Core App order route is described in [`app-order-cancellation.md`](app-order-cancellation.md).

The anonymous, read-only order payment-page projection is described in [`public-order-payment.md`](public-order-payment.md). It exposes restricted order/Invoice information and Huifu channel configuration, not public payment initiation.

The separate authenticated customer initiation path and its signed notification boundary are described in [`huifu-customer-payments.md`](huifu-customer-payments.md).

The independent manual ledger and its authorization, posting, reversal, and reporting guarantees are described in [`accounting.md`](accounting.md).

The standalone coupon definitions, pricing selection, lifecycle locking, display snapshot and administrator/customer API guarantees are described in [`coupon.md`](coupon.md).

The lottery management, customer draw and store redemption boundary is described in [`lottery.md`](lottery.md). The initial scope is implemented under `business/backend/Lottery/` and the business admin UI; see the contract's status for verification limits, especially production MySQL concurrency at scale.
