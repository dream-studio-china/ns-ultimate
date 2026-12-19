# Lottery design

**Status: Initial scope implemented (2026-12-19).** This document records the agreed first-delivery scope, domain decisions and separately marked follow-up work. The module lives in [`business/backend/Lottery/`](../../business/backend/Lottery/README.md), the [contract](../contracts/lottery.md) describes the implemented cross-layer boundary, the [implementation plan](../tasks/lottery.md) records delivery/acceptance, and the [execution goal](lottery-goal.zh-cn.md) preserves the copyable task prompt. Deterministic PHPUnit tests, composed-admin checks/build, a local MySQL/HTTP smoke and a local multi-worker MySQL concurrency smoke passed; production-scale load/latency and interactive production rollout remain unverified.

## 1. Ownership and boundaries

Lottery is a new business capability under `business/backend/Lottery/` with admin UI under `business/admin/`. It reuses existing authentication, Store membership and authorization, Core `Store`/`User` references, and the business-owned Coupon module. No file under `core/` is changed.

```text
business/admin lottery pages/collections ──> /api/v1/manage/lottery-*
authenticated customer ────────────────────> /api/v1/app/lottery-*
store staff (Store voter + permissions) ───> /api/v1/store/{storeUuid}/lottery/...
Lottery ──> Coupon lottery issuance channel (shared activity limits and claim evidence)
Lottery ──> Store references and redemption scope validation
reserved points reward handler ──> Wallet with a dedicated non-monetary unit (future phase only)
```

- Lottery owns campaigns, reusable prize definitions, campaign prize configuration, draw selection, award/grant snapshots, redemption and the related APIs.
- Coupon continues to own coupon definitions, user coupons, coupon activity limits and issuance evidence. Lottery never inserts `UserCoupon` rows directly and never issues coupons by bypassing a coupon activity.
- Store owns stores and memberships; staff redemption reuses the existing Store permission boundary. Administration remains a management-account capability; store staff do not create campaigns in the first delivery.
- Wallet and points issuance are not implemented in the first delivery. The reward handler boundary reserves the extension point; a later handler uses Wallet with a dedicated non-monetary unit code such as `POINTS` and must not share `CNY` balances. The supported Wallet deposit/unit boundary must be verified before that phase starts, without editing Core.
- Inventory is not linked to prize quotas in the first delivery. Quota consumption is an activity entitlement count, not warehouse stock reservation or transfer.
- Promotion and the pricing pipeline are unrelated. Lottery does not create Promotion rows or pricing calculators.

## 2. Agreed first-delivery scope

The first delivery is **admin management and backend APIs only**. It does not include a customer H5 page, Store Console UI, a management-side redemption action or a new standalone app.

### Included

- Campaigns scoped to one store or global (no store), with an explicit IANA timezone, optional draw start/end times, fixed or weighted probability mode, optional per-user total/daily draw limits, default redemption scope and enabled state.
- A reusable prize library separated from campaign prize configuration:
  - `LotteryPrize` is a reusable prize definition with description and one or more ordered items.
  - `LotteryPrizeItem` is a physical item or coupon item. Multiple items form a combination prize. Points is a reserved but unavailable type in this delivery.
  - `LotteryCampaignPrize` attaches a prize definition to a campaign with its own display name, enabled/sort state, probability weight, quota limits, optional draw window, redemption scope override and redemption deadline configuration.
- Fixed and weighted probability modes with integer arithmetic and configurable no-prize outcomes; see section 4.
- Campaign-prize quotas: optional total limit, daily limit, per-user total limit and per-user daily limit. Daily boundaries use the campaign timezone. Limits count awarded prizes, not losses or redemptions.
- Optional prize availability windows and physical redemption deadlines expressed as days after winning and/or a fixed instant. The effective deadline is snapshotted on the award.
- Physical and coupon rewards, including mixed combinations. Online rewards are issued at draw time; a prize with any physical item produces one redemption code and all of its physical items are redeemed together exactly once.
- Store context supplied by the client and validated server-side. It proves channel/store targeting only, not physical presence.
- Per-prize redemption scope: the campaign store only, an explicit store list, or any active store, with a campaign-level default. Cross-store redemption is supported per this configuration.
- Customer draw/list/award APIs for authenticated users, store staff lookup/confirm APIs with new Store-scoped permissions, read-only admin record views and an administrator redemption lookup/confirm action.
- Transactional draw and redemption guarantees: idempotent command identifiers, row locking/atomic counters, snapshot immutability, no deletion of referenced history, and full rollback when an online grant fails.
- Admin pages for campaign management, reusable prize and combination editing, campaign-prize configuration, read-only draw/award/redemption records and an administrator redemption action, implemented as standard Core collection/CRUD pages like Coupon rather than custom Lottery panels. All user-facing text uses existing localization resources. The campaign summary API and a configured-weight probability preview are exposed through standard campaign-list action dialogs rather than bespoke pages.

### Explicitly deferred

- Multi-store campaign participation lists, per-store prize pools/quotas and store-level daily award limits.
- Cumulative activity-level/personal win limits beyond campaign draw limits and campaign-prize quotas; cooldown intervals; guaranteed/fallback prizes and other multi-step award rules.
- Physical-presence proof such as rotating store QR codes, staff-issued participation tokens, order-triggered eligibility, staff-operated draws and a draw-chance account for paid orders/points/check-in/codes.
- Actual inventory reservation/linkage and warehouse stock movements.
- Wallet-backed points issuance, deduction, expiration or settlement; only the reward extension interface is reserved now.
- Probability simulation workbench, advanced statistics/export, campaign duplication, scheduled publishing/archive workflow, display-time windows, weekday/daily draw-hour restrictions and configurable public probability/remaining-stock display.
- Admin revocation/reissue of awards, bulk or batch redemption, customer H5, Store Console UI and store-manager campaign authoring. Administrative confirmation is limited to the single-award management redemption action; historical records cannot be edited/deleted and awards cannot be voided or reissued.

## 3. Domain model

The implementation may adjust class and table names, but these concepts and invariants are required.

| Concept | Responsibility and required data |
| --- | --- |
| `LotteryCampaign` | UUID, name, description, optional owning store (null means global in this delivery), timezone, draw start/end, enabled state, probability mode, weighted no-prize weight, optional per-user total/daily draw limits, default redemption scope and timestamps. |
| `LotteryPrize` | Reusable prize definition: UUID, name, description, enabled/archived state and ordered items. Editing it affects future draws in campaigns referencing it, never snapshotted awards. Referenced definitions cannot be hard-deleted. |
| `LotteryPrizeItem` | Ordered item belonging to a prize: type (`physical`, `coupon`; reserved `points` is not accepted in this delivery) and validated canonical configuration, including quantity where applicable. At least one item is required. |
| `LotteryCampaignPrize` | Campaign entry referencing a prize definition: display name, enabled/sort order, integer weight, optional total/daily/per-user-total/per-user-daily award limits, issued counters, optional draw window, redemption scope/value snapshot and optional relative/fixed redemption deadline configuration. |
| Campaign/prize redemption store references | Validated store UUID lists for `selected_stores` scope. A campaign's default is used to prefill new campaign-prize configuration; each campaign-prize entry persists its own resolved scope and store UUID list so later default edits do not silently change it. |
| `LotteryDraw` | Every completed draw including no-prize results: UUID, user, campaign, optional store context, optional campaign-prize/prize result, probability mode and effective weight/total snapshot, business date in campaign timezone, `commandUuid` and drawn time. |
| `LotteryAward` | Winning entitlement created atomically with its draw: UUID, user/campaign/draw/campaign-prize references, immutable public prize snapshot, redemption policy/scope snapshot, optional unique random redemption code, computed redemption expiry when physical items exist, and completion/redemption evidence. |
| `LotteryRewardGrant` | One row per awarded prize item snapshot: type, public description, quantity/config snapshot, state (`pending` for physical items awaiting verification; `granted` for immediate online rewards; `redeemed` after physical verification) and external-grant evidence such as issued user-coupon UUIDs. |
| `LotteryRedemption` | Durable verification evidence: award, store, operator, `commandUuid`, optional note, timestamp and redeemed-item snapshot. At most one redemption exists per award. |
| Participant/daily counters | Internal rows used to serialize the same user/campaign draw counts and daily prize quota increments. They are enforcement state, not a customer-facing chance wallet. |

### Persistence and snapshot invariants

- Store all instants in UTC; convert daily boundaries and display using the campaign's explicit timezone. Daily counts must store or derive a canonical local business date rather than relying on server or browser timezone.
- A winning draw snapshots the public prize presentation, item descriptions/quantities, coupon activity reference/quantity, redemption policy and computed deadlines into the award/grants. Later edits to a campaign, prize, item, scope or deadline do not change an issued award.
- Deleting a campaign or campaign-prize entry with draw/award history is forbidden. Unused configuration may be deleted; otherwise disable or archive it. A reusable prize definition referenced by any campaign entry cannot be deleted. A coupon activity or coupon definition used by a prize cannot be deleted; deletion returns a stable conflict.
- Limits cannot be lowered below already issued counts. Disabling a campaign stops new draws but does not cancel existing awards. Ending a campaign or disabling a prize does not shorten issued redemption deadlines.
- Raising limits may permit more draws; issued history and counters remain consistent. Editing probability/weights affects only future draws.
- The draw result is not stored as a mutable "current probability"; snapshots preserve what actually happened for audit.

## 4. Draw and probability semantics

### Eligibility and limits

A draw request is authenticated as the current user, accepts a required UUID `commandUuid` and an optional `storeUuid` context, and is rejected without consuming anything when the campaign is not enabled or outside its draw window. For a store-scoped campaign, `storeUuid` is required, must identify the campaign store, and the store must be active. For a global campaign, an optional `storeUuid` must identify an active store and is recorded as context. Per-user limits remain campaign-wide even when a global campaign is drawn with different store contexts. The first delivery does not verify physical presence.

Before selection, Lottery checks in one transaction:

1. Existing idempotent draw for the same user, campaign and `commandUuid`; a matching replay returns the original outcome and never draws again. Reusing that key with conflicting request data fails visibly.
2. Campaign enabled/window, store context and the user's total/daily draw counts (losses count toward draw limits).
3. Eligible campaign-prize entries: enabled, inside the campaign and prize windows, prize quotas (total, daily, per-user total, per-user daily) not exhausted, and every online reward currently grantable, including coupon activity enabled/window/limits and remaining coupon capacity for the requested quantity.
4. If no campaign prize is eligible, return a stable "no prizes available" error and roll back without a draw row or counter change, regardless of probability mode. The same `commandUuid` may be attempted later if availability returns.

Quota consumption happens on winning the prize. Total/daily/per-user quota counters count awards. Expiry or unredeemed grants do not restore quota. Daily draw-limit rejection and exhausted prize eligibility are different outcomes: reaching the user's draw limit fails before drawing, while exhausting a prize only removes that prize from the current eligible set.

### Modes

Both modes use injectable cryptographically secure integer randomness in production (`random_int`) and pure deterministic selection logic for tests. No floating-point probability or random choice is used.

- **Fixed mode (`fixed`, default):** each campaign-prize weight is an integer in parts per million out of `1,000,000`. The sum of configured campaign-prize weights must not exceed `1,000,000`; the remainder is the implicit no-prize share. A draw samples `1..1,000,000`. Only ranges belonging to currently eligible prizes can win; a sample landing in the implicit remainder or in the range of an unavailable prize is a no-prize result. Thus an unavailable prize's probability flows to no-prize, and other prizes keep their configured probabilities. Admin input may be edited as percentages but persists and validates integer ppm without rounding drift.
- **Weighted mode (`weighted`):** each campaign-prize weight is a positive integer and the campaign has an explicit non-negative `noPrizeWeight`. Before each draw, sum weights of currently eligible prizes plus `noPrizeWeight`; select an integer in `1..totalWeight`. Unavailable prizes are excluded before summing, so their share is redistributed proportionally among remaining eligible prizes and the no-prize weight. Total-weight arithmetic must reject overflow and remain exact.

In both modes, a no-prize result that occurs while at least one prize is eligible is a completed draw: it is recorded, consumes the user's draw count, and creates no award. If an eligible prize is selected but coupon issuance fails at grant time, the whole draw transaction rolls back so no draw/count/quota/grant remains; the same command UUID can be retried, subject to refreshed eligibility, and no duplicate grant is possible.

### Transaction and concurrency guarantees

- A draw runs in one database transaction that includes limit checks, prize selection, quota increment, draw persistence, award snapshot, online grants (including coupon issuance and claim evidence) and grant rows. Any online grant failure rolls back all of it; the user never pays a draw chance for a failed grant.
- The implemented draw transaction locks the campaign row (MySQL `FOR UPDATE` with refresh), then the user's participant row and campaign-prize rows before checking limits/idempotency/quotas and writing counters, draw, award and grants. This serializes draws for a campaign across users and prevents concurrent shared-quota or same-user over-issuance; SQLite relies on its transactional write behavior. The store confirmation transaction locks the store and award rows so concurrent command reuse/redemption cannot create duplicate records.
- Database uniqueness enforces draw idempotency (`campaign`, `user`, `commandUuid`), one award per draw, one grant per award item, unique redemption codes and at most one redemption per award. SQLite tests cover deterministic conflicts and rollback. A local development MySQL smoke applied migrations, exercised the real HTTP flow sequentially and ran a multi-worker concurrency check verifying 4-way shared-quota contention, simultaneous identical draw commands and simultaneous redemption of one award; production-scale load/latency/isolation still needs validation for the target deployment topology.
- Daily boundaries use the campaign timezone. A server default timezone, browser timezone or UTC date must not decide the daily limit day.

## 5. Rewards and redemption

### Reward extension boundary

Reward types are resolved through a registered handler interface/registry owned by Lottery. A handler validates and canonicalizes admin configuration, returns a public/admin description, reports whether the reward is currently grantable for a user/quantity, and, for online rewards, issues its grant inside the caller's draw transaction without committing independently. Shipping or fulfillment rules are outside this boundary.

First-delivery handlers:

- **Physical (`physical`):** required item name, positive integer quantity and optional description. It produces `pending` grant rows that can only be fulfilled through store redemption.
- **Coupon (`coupon`):** references a `CouponActivity` UUID and positive integer quantity. The referral activity must permit the `lottery` issuance channel. Coupon issuance must go through the Coupon module's activity-aware lottery issuance operation, which checks the activity's enabled flag, coupon definition state, activity window, shared total/per-user limits (no per-IP limit because there is no recipient request IP), records durable claim evidence with source `lottery` and a source reference to the draw/award, and issues the user's coupons using the existing coupon snapshot semantics. The coupon's own store scope and validity remain authoritative for later order use.
- **Points (`points`, reserved only):** no accepted configuration, no admin option and no handler implementation in the first delivery. Supplying it to prize APIs fails with a stable unavailable-type error. The handler interface and registry are the reserved extension point for a future Wallet-backed implementation using a dedicated non-monetary unit.

A prize may contain multiple physical/coupon items. Online grants are issued immediately at draw time, all in the same transaction. If the prize has at least one physical item, the award gets one high-entropy unique redemption code and a computed physical-redemption deadline; every physical item appears on the same redemption checklist and is redeemed together in the single award redemption. A pure online prize has no redemption code and is complete once all grants succeed. Mixed prizes show online grants as already issued while physical grants remain pending; verification never reissues online grants. Partial redemption and per-item redemption codes are not supported.

Coupon integration changes the business-owned Coupon module rather than bypassing it:

- Coupon activities gain explicit issuance-channel control for `self_claim`, `admin` and `lottery`. Existing activities retain current behavior by default (self-claim and admin issuance remain available); enabling lottery-only issuance requires configuring channels so customer self-claim and administrator issuance cannot silently bypass the intended audience. Every channel shares enabled state, time window, total limit and per-user limit (per-IP only applies to self-claim).
- Coupon claim evidence records `lottery` source plus a bounded source reference; the admin claims view and limits include it. Existing Coupon routes, error behavior and tests continue to pass for default-configured activities.
- Coupon activity/definition deletion is blocked while referenced by a lottery prize configuration or claim guard. Existing coupon contract and module documentation must be updated when this behavior is implemented.

### Store redemption

Store staff lookup and confirmation endpoints live under `/api/v1/store/{storeUuid}/lottery/redemptions/*` and require authenticated Store membership and exact Store-floor permissions. New permissions `store:lottery:read` and `store:lottery:redeem` are registered by an additive seed command with a Store-scoped capability role (for example `store_lottery_operator` granting both); the seed creates no memberships/assignments and never replaces `ROLE_ADMIN` checks. Administrators do not bypass the membership/permission requirement for store routes; instead, management redemption actions under `/api/v1/manage/lottery-redemptions/lookup` and `/confirm` require `ROLE_ADMIN`, take an explicit `storeUuid` plus the redemption code in the JSON body, validate the selected store is active and in the award's scope, use the same transactional locking/idempotency/deadline rules, record the administrator as operator and selected store, and return the standard lookup/receipt projections. Reusing a command for another award or confirming an already redeemed/expired award is rejected without mutation; lookup is non-mutating.

- Lookup is a non-mutating POST request with the code in the JSON body (not a URL path/query), requiring `store:lottery:read`. It returns only the award/prize/item information needed to serve the customer, state, deadline, and whether this store can currently redeem plus a stable reason. It never changes state or reveals unrelated user history.
- Confirmation is a POST request carrying the code, required UUID `commandUuid` and optional bounded note, requiring `store:lottery:redeem`. In one transaction it locks the award, verifies it has pending physical items, is not expired, is redeemable at this store, is not already redeemed, then creates the single redemption, marks all physical grants redeemed, stores the selected store, operator, timestamp and note, and returns a receipt. Replaying the same successful command returns the original receipt; a different command against an already redeemed award returns a stable conflict. The same command UUID reused for another award must not create a second redemption.
- Redemption code lookup/confirmation must not log codes in application logs or put them in query strings. Code generation uses cryptographically secure randomness and a unique constraint. Admin/user projections expose redemption details only to an authorized owner or management read; public campaign listings never expose codes or user data.
- Scope modes per campaign-prize entry: `issuer_store` (only the campaign's owning store; invalid for a global campaign), `selected_stores` (only the explicit current-store list) and `any_store` (any active store). Campaign default mode/store list prefill new entries but prize entries persist their own resolved configuration. Redemption verifies the path store is the matching active store, the winner's award belongs to that campaign, and the current store is in scope. Redemption may occur after campaign end or prize disable while the award is unexpired. Expiry is derived from the snapshotted deadline and never rewrites stored history.
- Failed/rejected redemption never changes the award. Audit evidence is retained if the award expires unredeemed. The first delivery has no admin void, reissue, partial fulfillment or stock restoration workflow.

## 6. Administration and public projections

Management APIs require `ROLE_ADMIN`. They expose campaign CRUD, reusable prize definitions with nested items, campaign-prize configuration with nested limits/scope/stores/deadlines, a reward-type catalog containing only available first-delivery types, campaign summary counts and basic per-prize issued/remaining statistics, and read-only draw/award/redemption list/detail views with bounded filters and stable pagination. Generic unrestricted writes must not bypass nested validation; mutation of historical records is not exposed.

Validation must reject unknown fields, non-integer/non-positive weights or quantities, fixed-mode weight sums over `1,000,000`, invalid timezone names or reversed windows, invalid store combinations (for example `issuer_store` on a global campaign or empty `selected_stores`), unsupported reward types, disabled/unavailable coupon activities where required, and quota reductions below already issued counts. Coupon activity/prize configuration writes inside Coupon and Lottery must remain consistent under deletion guards.

The admin UI adds a Lottery management navigation group using the existing business admin composition and localization mechanisms. It mirrors Coupon by composing standard Core collection list/form/detail pages and routes:

- Collections under `business/admin/config/collections/lottery/`: `LotteryCampaign`, `LotteryPrize`, `LotteryCampaignPrize`, `LotteryDraw`, `LotteryAward` and `LotteryRedemption`, with entity prefix `/api/v1/manage` and standard plural resources (`lottery-campaigns`, `lottery-prizes`, `lottery-campaign-prizes`, `lottery-draws`, `lottery-awards`, `lottery-redemptions`). `business/admin/router.js` registers them with Coupon-style `...r(...)` entries.
- Campaign list/form: global vs one store, timezone, draw window, enabled flag, probability mode, weighted no-prize weight, per-user draw limits and default redemption scope, with display labels for mode/scope. The list provides filters for name, store, timezone, enabled state, probability mode and default redemption scope, plus top-bar campaign statistics and configured-weight probability/no-prize preview dialogs.
- Reusable prize list/form: prize name/description, ordered combination reward-item editor with type-specific fields, add/remove/reorder, coupon activity picker filtered to lottery-enabled activities, and item description display. Points is not offered. The list filters by name, enabled state and reward item type. The admin form field uses `rewardItems` to avoid Core treating the Doctrine collection property as a relation during form loading; the API maps it to canonical `items` and keeps `items`/`rewardItems` plus `itemDescriptions` in responses.
- Campaign prize list/form: campaign and reusable-prize pickers, display name, weight, limits, availability window, redemption scope override (store multi-select for `selected_stores`) and relative/fixed deadlines. The list filters by campaign, prize, display name, enabled state and redemption scope. It uses the flat `/api/v1/manage/lottery-campaign-prizes` resource; create/update post `campaignId` and `prizeId`, and the backend lifecycle resolves/validates the campaign reference while the service resolves the prize.
- Read-only draw, award and redemption collections provide standard list/detail pages showing result/mode snapshots, grant states (including coupon references), codes where appropriate for management support, deadlines and store/operator evidence. Draw lists filter by campaign, user, result, probability mode, store, business date and drawn date range; award lists filter by campaign, user, prize, derived status, scope, redemption code and created date range; redemption lists filter by campaign, user, store, operator, note and redeemed date range. History row mutation actions are disabled; award and redemption list toolbars provide a standard redemption action dialog (store selector, redemption code lookup, result/items/reason display, optional note, confirm) backed by the management redemption endpoints. There is no void/reissue or history edit/delete action.
- Reusable custom field/display components live under `business/admin/config/components/lottery/` (store/global selector, multi-store selector, timezone selector, campaign/prize selectors, combo item editor, JSON config display, mode/scope/status/result labels, grant and item snapshot tables). No custom Lottery feature pages or custom admin endpoints are used.
- All UI labels, errors and help text use the project's i18n resources; no embedded non-English literal user-facing text. The UI sends only canonical values; backend validation remains authoritative.

Customer projections (`/api/v1/app/lottery-*`, authenticated `ROLE_USER`) never include weights, probability mode internals, raw item configurations, coupon activity internals, other users' data or management audit metadata. They list enabled campaigns relevant to the optional store context with phase/eligibility state, show prize names/descriptions and combinations, current user's remaining draw counts/eligibility, draw outcome, and the current user's own awards/grants/redemption code and deadlines. Store-scoped campaigns appear only for their matching active store context; global campaigns may be listed with or without a store context. `draw` requires an idempotent `commandUuid` and records the validated store context; replay returns the original result even if limits later change.

## 7. Follow-up design directions (not first delivery)

These directions are recorded so the model does not paint itself into a corner. They are not implementation commitments and must not be silently included in the first delivery.

- **Participation/eligibility adapters:** keep authentication, store context, draw-count enforcement and selection separable so a later chance ledger can add order-paid grants, point-cost draws, staff-issued chances, codes/check-ins or per-store participation without rewriting selection/redemption. Paid-order eligibility needs trusted order/Trade integration, not client claims. Points cost needs an explicit Wallet debit policy distinct from rewards.
- **Store topology:** multi-store campaign participation and per-store prize pools/quotas would replace the first delivery's nullable single owning store with explicit participation scope and possibly pool allocation. Do not expose a fake multi-store field before that model exists.
- **Guaranteed prizes/cooldowns:** retries/fallback awards must remain quota- and online-grant-safe within the same transaction; do not implement by silently issuing an extra coupon outside limits.
- **Inventory:** future physical inventory linkage needs reservation/release semantics across stores, not a mutable "stock" number on the prize row. First-delivery quotas remain activity limits only.
- **Coupon and Wallet:** coupon channel controls should remain a generic issuance-source concept rather than lottery-specific bypasses. Future Wallet points need a verified non-monetary unit boundary and idempotent source voucher; never reuse customer currency balances.
- **UI and simulation:** customer H5/store console pages can consume the same APIs; probability simulation should exercise the pure selection/eligibility functions with deterministic fixtures without creating draws, consuming quotas or granting rewards.


## 8. Implementation record

- Backend module: `business/backend/Lottery/` with entities/migration, reward handler registry (`physical`, `coupon`; `points` rejected as unavailable), draw/redemption services, management/customer/store controllers and `app:lottery:seed-authorization`. Management CRUD resources follow the core `BaseService` + `RestController` + `ApiView`/create-update-delete-list-detail mixin lifecycle; non-CRUD operations are explicit controller actions and history lists use core pagination (`data` + `paginator`).
- Coupon extension: `issuance_channels` on activities, lottery issuance sharing activity limits, claim source `lottery` with `source_reference`, and a generic coupon usage deletion guard interface implemented by Lottery.
- Admin UI: standard Core collection/CRUD pages under `business/admin/config/collections/lottery/` and custom fields/displays under `business/admin/config/components/lottery/` cover campaigns, prize library/combination editor, campaign prize entries and read-only draw/award/redemption lists/details, with filters on every list, campaign statistics/probability-preview action dialogs and an admin redemption action dialog. Routes use Coupon-style `r(...)` entries; the flat `/api/v1/manage/lottery-campaign-prizes` endpoint replaces the earlier nested route. No custom Lottery feature panels remain. Coupon activity forms expose issuance channels.
- Verification performed: project PHPUnit suite including dedicated Lottery/Coupon tests, project admin Node tests, admin TypeScript check, composed Vite build, doc link checks, local MySQL migration application, local HTTP API smoke on port 8000 after the flat-route/admin standardization, local multi-worker MySQL concurrency smoke and browser smoke of the standard admin collection forms, custom fields and read-only history views on port 9528. See the [implementation plan](../tasks/lottery.md) for commands, results and remaining production-scale caveats.
