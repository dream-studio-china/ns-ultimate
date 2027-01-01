# Customer app order cancellation contract

## Status and ownership

Implemented in `business/backend/Store/` by the `workflow.order.guard.cancel` subscriber `src/Adapter/AppOrderCancelGuard.php`. It blocks only requests matched to the Core customer route `app-orders-cancel` (`POST /api/v1/app/orders/{id}/cancel`). Route definition, method, authentication and ownership filter stay identical to Core: `ROLE_USER`, and the order must belong to the authenticated user. Core `core/` files are unchanged.

## Behavior

- `draft` and `pending` orders remain customer-cancellable: the linked Invoice, if any and still cancellable, is cancelled first, then the Trade order applies the `cancel` transition.
- `confirmed` orders are rejected with HTTP 400 and the existing response `{"code":400,"message":"Order cannot be cancelled in current status."}`. The order stays `confirmed`, `cancelledAt` stays null, and any linked pending Invoice stays pending.
- `paid`, `fulfilled`, `completed`, `cancelled` and `refunded` orders remain rejected by the Trade workflow; unknown or foreign orders still return 404.
- The status check is repeated under the transaction lock, so a concurrent confirmation cannot be cancelled through this endpoint.

## Scope and compatibility

Only the customer App endpoint is narrowed. Administrator workflow cancellation (`/api/v1/manage/orders/{id}/do/cancel`) and store/counter cancellation paths keep their existing policies and guards. Customer cancellation of confirmed orders is handled by staff through the store-scoped flows.

Core subtree tests use the Core kernel without integration module composition, so this business guard is not active in that runtime. The upstream OpenAPI enricher under `core/` still documents the Core allowed status list; project documentation records the composed behavior here.

## Verification

`business/backend/Store/tests/Integration/AppOrderCancelTest.php` covers confirmed rejection without touching the linked Invoice, pending self-service cancellation, and unchanged administrator cancellation of confirmed orders.
