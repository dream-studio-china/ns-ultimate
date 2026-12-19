# Lottery implementation plan

**Status: Initial scope implemented and verified locally (2026-12-19); management resources use the core BaseService/API-view mixin lifecycle and the admin UI now uses standard Core collection/CRUD pages like Coupon (flat `/api/v1/manage/lottery-campaign-prizes`, no custom Lottery panels), with list filters across all resources, campaign stats/preview actions and an admin redemption action (void/reissue remains deferred).** The [design](../design/lottery.md) owns domain decisions and rationale; the [contract](../contracts/lottery.md) owns implemented cross-layer behavior; the [module guide](../../business/backend/Lottery/README.md) covers operation and permissions; the [execution goal](../design/lottery-goal.zh-cn.md) preserves the copyable task prompt. See the verification record below for actual commands/environment and remaining limitations.

## 1. Objective and delivery boundaries

Deliver the first lottery vertical slice in `business/`:

- Admin management UI/APIs for global or single-store campaigns, reusable prize definitions with combination items, campaign-prize probability/quota/window/redemption configuration and read-only draw/award/redemption records, with the admin composed as standard Core collection/CRUD pages like Coupon (the campaign summary API remains available).
- Customer APIs for authenticated users to list relevant campaigns, draw with per-user total/daily limits, and view their own awards/grants/redemption codes.
- Store staff APIs to look up and confirm whole-award physical redemption with Store-scoped permissions and durable evidence.
- Transactional, idempotent draw/grant/redemption behavior; snapshot history; coupon issuance through a new lottery channel on Coupon activities; reserved reward-handler extension point for future Wallet points.

First delivery is backend + admin APIs/UI only. Do not implement customer H5, Store Console UI, admin redeem/void actions, points issuance/deduction, multi-store campaign participation/per-store quotas, inventory linkage, guaranteed prizes, simulation, cooldowns, order/points/staff eligibility, or advanced operational workflows. Those remain listed in the [design](../design/lottery.md) for later goals.

### Ownership and prohibited changes

- Allowed implementation locations:
  - new `business/backend/Lottery/` module (entities, migrations, services, controllers, seed command, config, tests, module README);
  - `business/admin/` lottery collections/components/pages/routes/i18n/tests;
  - necessary, minimal changes in `business/backend/Coupon/` for issuance channels, lottery claim source/reference, shared limits and deletion guards, plus its tests and docs;
  - explicit test discovery in `integration/backend/phpunit.xml` and, where needed, project workflow/admin tests;
  - project-owned design/contract/module docs after implementation.
- Do not modify `core/`, Wallet, payment/order/Store business rules, deployment topology, dependency locks or unrelated modules. Do not add external services, background workers, queues or a new frontend app.
- If a required Core extension is genuinely missing, stop and document the exact incompatibility under the repository Core-edit gate; do not work around it with Core writes.
- Do not commit, push, rewrite history or touch production data/credentials.

## 2. Existing architecture and facts to recheck

| Fact | Implication |
| --- | --- |
| Business modules are discovered by convention from `business/backend/<PascalCaseSingular>/src/` with module-owned routes/mappings/migrations. | Add `Lottery` as a new module; no central module registration. |
| Backend test discovery is explicit in `integration/backend/phpunit.xml`. | Add Lottery unit/integration test directories explicitly; module discovery does not register tests. |
| Admin UI is composed through `business/admin` collections/components/router/i18n and existing `core/crud-admin` config seams without editing Core. | Follow existing custom admin feature/collection patterns and route conventions. |
| Store staff APIs use `/api/v1/store/{storeUuid}/...` and the existing Store voter with active membership plus exact Store-scoped permission. Permission seeds are additive, create no assignments and never replace `ROLE_ADMIN` management routes. | Add a Lottery seed command and capability role; keep management and store boundaries separate. |
| Coupon activities already enforce enabled/window/total/per-user/per-IP limits through `CouponActivityClaimer`, lock the activity for writes, use transaction-aware invocation, and store `coupon_activity_claim` evidence with a short `source` field. | Extend Coupon issuance channels/lottery source and share limits transactionally; do not bypass with direct `CouponIssuer` calls that skip activity limits. Reverify current implementation before editing. |
| Coupon deletion checks existing issued instances/activities. | Extend usage/deletion protection for lottery-referenced coupon activities/definitions with stable conflicts, without Core edits. |
| Wallet supports extended unit codes but is a monetary balance/voucher system with its own deposit boundaries. | Points remains a reserved reward-handler interface only in this delivery. Any future Wallet handler needs a dedicated non-monetary unit and explicit integration verification. |
| Admin CI runs `node --test` patterns including `integration/admin/*.test.mjs` and `business/admin/config/{components,features}/*/*.test.mjs`; backend CI runs the project PHPUnit config. | Add admin tests in discovered locations and backend tests in `integration/backend/phpunit.xml`; verify the composed admin build. |

Recheck these files/patterns at implementation start rather than assuming prose is still accurate: `business/backend/Coupon/src/Service/CouponActivityClaimer.php`, Coupon admin/customer controllers and entities, `business/backend/Store/src/Command/SeedStaffAuthorizationCommand.php`, `business/backend/Counter/src/Command/SeedCounterAuthorizationCommand.php`, `business/backend/Store/src/Controller/Staff/OperationsController.php`, existing `business/admin` collection/component/i18n conventions, `integration/backend/phpunit.xml` and CI workflow.

## 3. Proposed implementation layout

```text
business/backend/Lottery/
  README.md                     # add after behavior is real; setup, permissions, workflows, limits
  config/routes.yaml
  migrations/                   # additive Lottery schema
  src/
    Controller/{Manage,App,Store}/
    Command/                    # Store permission seed
    Entity/
    Repository/
    Service/                    # eligibility, selection, draw, grants, redemption, presenters, stats
    Type/                       # reward handler interface/registry + physical/coupon handlers
  tests/{Unit,Integration}/
business/admin/
  config/collections/lottery/   # standard Core collection configs (campaign, prize, campaign-prize, read-only history)
  config/components/lottery/    # custom lottery fields/displays used by the collections
  i18n/                         # all supported admin locales
  router.js                     # Coupon-style menu/routes using r(...)
  (existing package tests / integration/admin lottery tests)
business/backend/Coupon/        # minimal issuance-channel/claim/guard changes and tests
```

Use the smallest set of files that enforces the contract. Do not create speculative frameworks beyond the reward handler boundary the design requires.

## 4. Ordered phases and tasks

### Phase 0 — Recheck and freeze target details

- [x] Inspect `git status`, branch and existing work; preserve unrelated changes.
- [x] Verify current module/test/admin composition conventions and Coupon/Store permission internals listed above.
- [x] Confirm concrete table/field/class names, stable error codes and API DTO shapes from the [proposed contract](../contracts/lottery.md) against current patterns; update the proposal docs before coding if a real incompatibility requires adjustment.
- [x] Confirm no required Core change exists; record any gap instead of widening scope.

**Gate:** implementation paths and contract details are unambiguous; first-delivery vs deferred scope is unchanged.

### Phase 1 — Persistence and reward extension boundary

- [x] Add additive migrations/entities for campaigns, reusable prizes, prize items, campaign-prize entries, campaign/prize redemption store scope, draws, awards, reward grants, redemptions, participant/counter state and any daily-quota counter state described in the design. Add required indexes/uniqueness/restrictive references and UTC/timezone fields.
- [x] Enforce invariants in services as well as schema where applicable: single owning store or global, explicit timezone, scope compatibility, integer limits/weights, non-empty item lists, item canonical config, snapshot fields and unique redemption/idempotency keys.
- [x] Add reward handler interface/registry and register only `physical` and `coupon` in the admin type catalog. Reject `points` with a stable unavailable-type error; preserve the registry as the future extension point.
- [x] Implement Coupon issuance channels (`self_claim`, `admin`, `lottery`) with backward-compatible defaults, lottery issuance operation with shared limits/source-`lottery` claim evidence/source reference and activity/definition reference guards; keep existing coupon behavior/tests passing.
- [x] Register Lottery unit/integration tests in `integration/backend/phpunit.xml`.

**Gate:** clean isolated database can install Lottery schema; unit tests validate item configuration, probability inputs and Coupon channel defaults; no Core changes.

### Phase 2 — Eligibility, selection and transactional draws

- [x] Implement eligibility/limit evaluation covering campaign/store contexts, windows, per-user draw limits, prize quotas, coupon grant availability and active/enabled rules; compute local business dates from campaign timezone.
- [x] Implement pure deterministic fixed/weighted selection with injectable secure RNG, no-prize semantics, empty-eligible failure without consumption, overflow-safe integer arithmetic and quota-reduction/weight-sum validation.
- [x] Implement transactional draw with idempotent `(campaign, user, commandUuid)`, same-user serialization, concurrent shared-quota protection/reselection, atomic award/grants, coupon issuance inside the transaction and rollback on grant failure. Ensure no duplicate grants under retries/contention.
- [x] Snapshot award/grant/policy/deadline data at win; ensure later configuration edits do not mutate issued awards.
- [x] Add deterministic service/ORM tests for selection, timezone/day boundaries, limits, idempotency, rollback, concurrent-style quota conflicts and snapshot immutability; document production MySQL concurrency checks needed.

**Gate:** draw traversal cannot over-issue quota, double-grant on replay, consume a draw without award/grants on failure, or let a no-eligible-prize attempt change state.

### Phase 3 — Redemption and authorization

- [x] Implement cryptographically random unique redemption-code generation, deadline calculation from snapshotted relative/fixed rules, derived state and minimal lookup projection.
- [x] Implement atomic confirm semantics: lock award, validate pending physical items, expiry and active store scope; create one redemption, mark all physical grants redeemed, record store/operator/time/note; replay same command returns receipt; conflicting/different commands fail without changing state.
- [x] Add Store-scoped permissions and additive seed role (`store_lottery_operator` style), following existing Store voter checks; verify no implicit grants to existing roles and no admin bypass of Store membership.
- [x] Ensure codes stay out of URLs/query strings/application logs and no admin confirm endpoint is created.

**Gate:** tests cover every scope mode, global-campaign restrictions, expiry, double-confirm/replay, permission/membership denial, inactive/wrong store and cross-store success; rejected requests leave no mutation.

### Phase 4 — APIs and admin UI

- [x] Implement management controllers with strict DTO validation, nested prize/item and campaign-prize writes, stable errors, summary counts and read-only history views; no route updates historical awards/grants/redemptions and no admin redeem action.
- [x] Implement customer controllers for scoped campaign listing, detail/eligibility, idempotent draw and own-award projections; hide weights/internal config/other users' data; support optional/matching store context per design.
- [x] Implement the standard Core admin collections/menu/components: `business/admin/config/collections/lottery/` for campaign, reusable prize + combination item editor, campaign-prize quota/window/redemption-scope/deadline fields and read-only draw/award/redemption resources, plus `business/admin/config/components/lottery/` for store/campaign/prize selectors, timezone, combo item editor, labels and snapshot/grant displays. Routes use Coupon-style `r(...)` entries; writable resources use standard Core list/form/detail CRUD, history resources disable mutating actions and offer list/detail only. No custom Lottery feature panels, custom admin endpoints or nested campaign-prize route remain. Do not offer `points`.
- [x] Add all new user-facing text through existing admin i18n resources (base locales plus the Lottery feature overlay for errors); use consistent validation/error messages and loading/empty/denied states.
- [x] Add admin tests for standard collection routes/entity prefixes/labels/i18n in existing discovered test locations and run the composed Vite build/type-check.

**Gate:** authorized admin workflows work through real APIs (not mocks/local success stubs); customer and store projections enforce ownership/permissions; composed admin build succeeds; no Core files changed.

### Phase 5 — Verification and documentation handoff

- [x] Run the full Lottery/Coupon/Store-relevant backend tests plus affected composition checks; add/run isolated MySQL concurrency verification for draw quotas/idempotency and redemption if the project harness supports it, otherwise report production concurrency as unverified rather than claiming it.
- [x] Update [design](../design/lottery.md) and [proposed contract](../contracts/lottery.md) status only with evidence actually produced; keep unverified/deferred items explicit. Update [Coupon contract](../contracts/coupon.md) and Coupon module README for issuance channels/lottery source/guards. Add `business/backend/Lottery/README.md` only after behavior exists.
- [x] Review final diff for accidental Core edits, secrets, removed compatibility, stale docs and untracked generated files. Report commands/results/skips honestly.

## 5. Required test matrix

| Area | Required deterministic cases |
| --- | --- |
| Probability/selection | Fixed mode configured probabilities; unavailable prize share becomes no-prize without shifting other prizes; implicit remainder hits no-prize; boundary samples; weighted mode excluding unavailable prizes and renormalizing with/without no-prize; no eligible prize fails without consumption; loss consumes draw; weight sum/overflow validation. |
| Limits/time | Per-user total/daily draw limits; daily reset using campaign timezone boundary; prize total/daily/per-user-total/per-user-daily quota; quota consumed at win not redemption/expiry; concurrent last-quota contention; quota reduction validation; campaign/prize windows intersect. |
| Idempotency/transaction | Same draw command replay returns same outcome without extra counters/grants; conflicting reuse fails; failed coupon grant rolls back draw/quota/award/grants; concurrent draw/quota conflict; duplicate grant impossible; replay after rollback can execute. |
| Stores/time rules | Store campaign requires matching active store; global campaign accepts/records optional store; inactive/wrong store rejected; per-user limits stay campaign-wide; prize windows and redemption deadline min(relative, fixed); campaign end/disable does not change issued deadlines. |
| Rewards/Coupon | Multiple physical/coupon item combo; online grant immediate + physical pending; whole-award single confirmation; pure online no code; coupon activity channels default preserve existing behavior; lottery-only blocks self-claim/admin as configured; shared limits/claim source `lottery`/source reference; coupon activity/definition deletion guard; `points` rejected; unavailable coupon removes prize from eligibility. |
| Redemption | Lookup non-mutating and code in JSON body; confirm success records store/operator/time/note and marks all physical grants; same-command replay same receipt; different command/already redeemed conflict; code reuse for another award fails; expiry rejection; `issuer_store`/`selected_stores`/`any_store` scopes; global campaign rejects `issuer_store`; inactive/wrong store; customer membership/permission denied; admin does not bypass Store membership; no admin confirm route. |
| Snapshots/editing | Award preserves prize/items/scope/deadline after edits; deleting used campaign/prize/campaign-prize blocked; unused config deletion; referenced prize definition blocked; disable campaign doesn't cancel awards; read-only history cannot be edited. |
| Projections/security | Customer sees only own awards, no weights/internal config/other users; campaign list hides non-matching store campaigns; management APIs require admin; store APIs require exact permissions; admin record views readable without confirmation action. |
| Admin/composition | Standard collection routes/prefixes/plurals mirroring Coupon, flat campaign-prize CRUD with `campaignId`/`prizeId` validation, `rewardItems` form alias, read-only history actions disabled, menu/routes/i18n, Vite composition, no route/name collisions with existing modules. |

SQLite integration tests are useful for logic/composition but do not prove production MySQL row locking, isolation or concurrent unique-conflict behavior. Use isolated MySQL for those claims when the project harness exists; record what was actually run.

## 6. Validation workflow

Expected checks after implementation (confirm current manifests/CI before running; use targeted commands during development):

```sh
php core/crud-skeleton/vendor/bin/phpunit -c integration/backend/phpunit.xml --filter 'Lottery|Coupon' --no-coverage
node --test integration/admin/*.test.mjs business/admin/config/components/*/*.test.mjs business/admin/config/features/*/*.test.mjs
npm --prefix core/crud-admin run type-check
npm --prefix core/crud-admin run build
node scripts/check-doc-links.mjs
git diff --check
git status --short
```

Use the project's actual documented admin build/check scripts if paths differ. Do not modify Core tests/config to make discovery pass. Do not claim checks passed unless actually run; report skipped/unverified behavior. This document itself currently requires only documentation review and link checking; it authorizes no migrations, code changes or external side effects.


## 7. Implementation and verification record (2026-12-19)

### Delivered

- Backend module `business/backend/Lottery/`: entities/migration, `LotteryRewardRegistry` with `physical` and `coupon` handlers (points rejected as unavailable), deterministic integer `LotterySelection`, transactional `LotteryDrawService`, `LotteryRedemptionService`, management/customer/store controllers, read-only history/statistics APIs and `app:lottery:seed-authorization`.
- Standard core lifecycle: `LotteryCampaignService`, `LotteryPrizeService`, `LotteryCampaignPrizeService` and the three read-only record services extend `BaseService`; all management CRUD controllers extend `RestController` with `ApiView` and the five List/Detail/Create/Update/Delete mixins and lifecycle hooks. Explicit management redemption actions (`LotteryRedemptionController::lookupAction/confirmAction`) delegate to the same transactional redemption service as store staff confirmation. Campaign prize entries use the flat standard resource `/api/v1/manage/lottery-campaign-prizes` (`processCreateContent`/`processUpdateContent` resolve/validate `campaignId`, service resolves `prizeId`). The prize controller accepts the admin collection form's `rewardItems` alias as canonical `items` while responses keep `items`/`rewardItems` as JSON lists plus `itemDescriptions`; presenter collection lists are re-indexed after replacement. Non-CRUD endpoints (`summary`, reward catalog and customer/store APIs) are explicit `RestController` actions; the custom controller base was removed and history lists use core pagination (`data` + `paginator`).
- Coupon extension: activity `issuance_channels` with backward-compatible defaults, `CouponActivityClaimer::lotteryEligibility/issueForLottery` sharing limits and recording source `lottery` + bounded `source_reference`, customer app list filtering self-claim channel, generic `CouponUsageGuardInterface` deletion guard implemented by `LotteryCouponUsageGuard`, migration `Version20261219080000`, presenter/entity/test/doc updates.
- Standard admin UI: `business/admin/config/collections/lottery/` defines `LotteryCampaign`, `LotteryPrize`, `LotteryCampaignPrize`, `LotteryDraw`, `LotteryAward` and `LotteryRedemption` with Core collection list/form/detail pages, entity prefix/plurals mirroring Coupon and standard `list_filter` controls for every resource; `business/admin/config/components/lottery/lottery-filters.mjs` supplies campaign/prize/store option filters, boolean/choice/date-range filters and a UTC-derived award status filter; campaign-list standard action dialogs expose existing summary statistics and a pure configured-weight probability/no-prize preview; `business/admin/router.js` registers them under the Lottery management menu using `r(...)`; `business/admin/config/components/lottery/` provides store/global and multi-store selectors, timezone selector, campaign/prize selectors, combo reward-item editor, JSON configuration display, mode/scope/status/result labels, grant table and item snapshot table. Writable collections use standard Core dialogs; history collections disable row-mutating actions and expose list/detail only, with a shared top-bar redemption action dialog on award/redemption pages (store selection, code lookup, item/status/reason display, optional note, idempotent confirm). All custom `config/features/lottery/` panels were removed; i18n labels exist in `business/admin/i18n/{en,zh,zh-Hant,ja}.js` and error/feature strings in `business/admin/i18n/lottery.js`; `integration/admin/lottery-admin.test.mjs` guards routes/collections/labels. Coupon activity forms expose the issuance-channel selector/display component.
- Tests: Lottery unit/integration suites (selection, migration, management CRUD/validation including flat campaign-prize route, `rewardItems` alias and update list shape, standard admin list filters across all six resources including derived award status and filtered pagination, deterministic no-prize/gap/weighted/timezone/rollback, combo coupon issuance, quantity/channel limits, store/cross-store scopes, permissions, idempotency, expiry, pure online, snapshots, projections, delete guards, and administrator management redemption lookup/confirm scope/idempotency), updated Coupon migration coverage, admin collection/route/filter/preview/i18n tests and updated i18n harness.
- Docs: this plan, [design](../design/lottery.md), [contract](../contracts/lottery.md), [goal](../design/lottery-goal.zh-cn.md), [module guide](../../business/backend/Lottery/README.md), [Coupon contract](../contracts/coupon.md), Coupon README and documentation hub links.

### Checks actually run

- `php core/crud-skeleton/vendor/bin/phpunit -c integration/backend/phpunit.xml --no-coverage` (rerun after filters, admin actions and admin redemption) → **OK** (716 tests, 13,757 assertions, 1 existing skip).
- `node --test scripts/*.test.mjs apps/admin-agent/tests/*.test.mjs integration/admin/*.test.mjs business/admin/config/components/*/*.test.mjs business/admin/config/features/*/*.test.mjs integration/backend/printer-designer-contract.test.mjs` → **passed** (748 tests, 0 failures).
- `npm --prefix core/crud-admin run type-check` → **passed**.
- `make build` (composed admin Vite production build) → **passed**; no custom `LotteryManagement` chunk remains because the admin uses standard Core collection pages and components.
- Direct integration PHPStan analysis (`integration/backend/phpstan.neon`, 380 files after refactor) → **No errors**. Note: the `make phpstan` wrapper's second cache-warmup step exhausted the environment's 128M CLI memory in Twig cache; the standalone analysis with 512M completed cleanly.
- `node scripts/check-doc-links.mjs` → 95 project Markdown files, 0 broken local targets; link-checker Node test passed; `git diff --check` clean.
- Local MySQL migrations applied on the isolated development DB (`make migrate ARGS="--no-interaction"`): Coupon `Version20261219080000` + Lottery `Version20261219100000`, 29 SQL statements, then `app:lottery:seed-authorization` succeeded/idempotent.
- Local port 8000 HTTP API smoke (real dev MySQL): the earlier full 10-step flow covered reward types, combo prizes/points rejection, customer draws/redemptions, Coupon lottery issuance/claims/guards, history pagination/filters/summary and snapshots. After admin standardization a targeted standard-management API smoke passed all **10/10** steps: reward catalog; campaign CRUD; prize creation via `rewardItems`; prize update returning `items` as a JSON list plus `itemDescriptions`; prize detail and paginator shape; flat `/api/v1/manage/lottery-campaign-prizes` create; flat entry update/missing-`campaignId` validation and old nested route 404; summary plus all six management list endpoints; referenced-prize delete guard 409; cleanup deletes.
- Local port 9528 browser smoke (Playwright against composed admin) after standardization, filters and admin actions → all six standard collection list pages loaded real data with filter controls for every resource; campaign filtering (text and enabled boolean select) updated rows/pager; award/redemption list toolbars showed the admin redemption action. Campaign statistics and probability-preview dialogs rendered live API/detail data; the admin redemption dialog loaded stores, rejected lookup at an out-of-scope store with a disabled confirm action, showed redeemable status/items at the in-scope store, confirmed with a note, closed with a success toast and refreshed the row to redeemed through the real management API. Earlier standard form smoke created/edited/deleted campaign, combo prize with physical+coupon items and flat campaign-prize entry, and verified read-only history list/detail pages have no row mutation actions. No console errors occurred on the standard flows.
- Local MySQL parallel concurrency smoke against an isolated multi-worker dev backend (port 8001, stopped afterwards) → **3/3 concurrent cases passed**: 4 simultaneous shared-quota draws produced exactly 1 winner and 3 clean `lottery_no_prizes_available` rejections with one draw/award/quota consumed; 2 simultaneous identical draw commands returned the same draw/award with one draw/award/grant; 2 simultaneous redemptions of one award produced one redemption record and one `lottery_award_already_redeemed` conflict.

### Remaining limitations / explicitly not verified

- Production-scale load/latency testing, crash-injection at every transaction boundary, and non-Chromium browser matrices were not run.
- The admin UI was smoke-tested interactively across standard collection create/edit/delete dialogs, list filters, custom selectors/editor, campaign statistics/probability-preview actions, admin redemption lookup/confirm and read-only list/detail views; every field/error combination is covered by API tests rather than individually clicked in a browser.
- Deferred scope remains unimplemented by design: customer H5, Store Console UI, admin award void/reissue and bulk redemption, points issuance/deduction, multi-store campaign participation/per-store quotas, inventory linkage, guaranteed prizes, probability simulation and advanced time-window rules.
- Local development smoke created temporary data/user records in the local dev database; no production database, credential or external provider was touched.
