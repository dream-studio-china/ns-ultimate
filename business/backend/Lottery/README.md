# Lottery business module

Lottery is a standalone business module under `business/backend/Lottery/`. It owns campaigns, reusable prize definitions and combination items, campaign prize configuration, transactional draws, award/grant snapshots, store redemption and the related management/customer/store APIs. It does not modify Core, Promotion or Wallet.

The design decisions are in [docs/design/lottery.md](../../../docs/design/lottery.md), the implemented cross-layer boundary in [docs/contracts/lottery.md](../../../docs/contracts/lottery.md), and the delivery record in [docs/tasks/lottery.md](../../../docs/tasks/lottery.md).

## Capabilities

- Global or single-store campaigns with an explicit IANA timezone, optional draw window, enable switch, fixed or weighted probability mode, optional per-user total/daily draw limits and a default redemption scope.
- Reusable `LotteryPrize` definitions with ordered `LotteryPrizeItem` rows. Multiple items form a combination prize. The initial reward handlers are `physical` (offline item with name/quantity/description) and `coupon` (a quantity of user coupons issued through a lottery-enabled `CouponActivity`).
- `points` is intentionally not a registered reward handler. Prize APIs and the admin editor reject it with `lottery_reward_type_unavailable`; the reward handler interface/registry is the extension point for a later Wallet-backed implementation using a dedicated non-monetary unit.
- Campaign prize entries with their own display name, sort order, weight, total/daily/per-user total/per-user daily award limits, optional availability window, redemption scope (`issuer_store`, `selected_stores`, `any_store`), selected store list and relative/fixed redemption deadline.
- Fixed mode uses integer parts per million with denominator `1,000,000`; configured campaign-prize weights must sum to at most `1,000,000` and any unavailable prize's range becomes a no-prize result. Weighted mode uses positive relative weights plus the campaign's `noPrizeWeight`; unavailable prizes are excluded before normalization. No eligible prize returns `lottery_no_prizes_available` without creating a draw or consuming a chance.
- Draws are transactional and idempotent by `(campaign, user, commandUuid)`. A winning draw snapshots the prize presentation, items, redemption scope and computed expiry into the award/grants. Online rewards are issued during the draw transaction; any online grant failure rolls back the entire draw.
- Store staff lookup/confirm APIs live under `/api/v1/store/{storeUuid}/lottery/redemptions/*` and require the exact Store-scoped permissions `store:lottery:read` and `store:lottery:redeem`. Codes travel in JSON bodies, never in URLs or application logs. Confirmation redeems all physical items of one award exactly once and records store, operator, time and note. Management redemption actions (`ROLE_ADMIN`) live under `/api/v1/manage/lottery-redemptions/lookup` and `/confirm`, take an explicit `storeUuid` plus JSON body code/command data, reuse the same transactional redemption rules and record the administrator as operator; history routes remain read-only.


## Core framework integration

Management resources follow the core patterns rather than a parallel controller stack:

- `LotteryCampaignService`, `LotteryPrizeService`, `LotteryCampaignPrizeService`, `LotteryDrawRecordService`, `LotteryAwardRecordService` and `LotteryRedemptionRecordService` extend `App\Core\Service\BaseService`; their `update()`/entity hooks work with core create/update/delete flows while service-level validation remains authoritative.
- Management controllers extend `App\Core\Controller\RestController` and compose `ApiView` with `List/Detail/Create/Update/DeleteApiViewMixin`. They implement the mixin lifecycle hooks (`listProcessor`, `listResponses`, `detailResponse`, `afterCreated`, `afterUpdated`, `processDeletion`, `processCreateContent`, `processUpdateContent`) instead of duplicating CRUD actions. Campaign prize entries are a flat standard resource at `/manage/lottery-campaign-prizes`: the lifecycle hooks resolve `campaignId` into the campaign reference (and enforce that an existing entry keeps its campaign on update), while the service resolves `prizeId`. The prize admin collection form posts `rewardItems`, which the prize controller maps to canonical `items`.
- Non-CRUD operations (campaign summary, reward-type catalog, customer draw/awards, store redemption lookup/confirm) are explicit controller actions extending `RestController`, with controller-local request/error helpers like other project business modules. No custom controller base class is used.
- List endpoints use the standard core pagination response (`data` rows plus top-level `paginator`) and filter/page/limit query parameters. Management services and standard `@filter` expressions support list filtering across all six admin collections (campaigns, reusable prizes, campaign-prize entries, draws, awards and redemptions), while history controllers keep their documented explicit query parameters. The standard admin collection list/form/detail pages consume these endpoints directly.

## Permissions

Register the additive Store-scoped capability role without assigning it to anyone:

```sh
php integration/backend/bin/console app:lottery:seed-authorization
```

The seed registers `store:lottery:read` and `store:lottery:redeem` plus the `store_lottery_operator` Store-scoped role. Assign the role through the existing authorization workflow with a Store scope, and grant an active Store membership to the employee. The Store voter checks both active membership and the exact scope permission; management `ROLE_ADMIN` does not bypass Store route membership requirements.

Coupon activities also expose issuance channels (`self_claim`, `admin`, `lottery`). Existing/delivered activities default to `self_claim` + `admin`; configure a lottery-only activity with `issuanceChannels: ["lottery"]`. Coupon issuance through lottery shares the activity enabled flag, window, total limit and per-user limit, and records `coupon_activity_claim.source = lottery` with a bounded `sourceReference` containing the award UUID.

## Schema and migrations

The module owns migrations under `migrations/` for:

`lottery_campaign`, `lottery_prize`, `lottery_prize_item`, `lottery_campaign_prize`, `lottery_draw`, `lottery_award`, `lottery_reward_grant`, `lottery_redemption`, `lottery_participant`, `lottery_campaign_prize_daily_stat`.

The Coupon module owns its additive migration for `coupon_activity.issuance_channels` and `coupon_activity_claim.source_reference`. Apply migrations through the normal reviewed project workflow; do not run them against production from this guide.

## Routes

Management (`ROLE_ADMIN`):

- `/api/v1/manage/lottery-campaigns` CRUD, `/{id}/summary`.
- `/api/v1/manage/lottery-campaign-prizes` standard flat CRUD (`campaignId` and `prizeId` request fields).
- `/api/v1/manage/lottery-prizes` CRUD.
- `/api/v1/manage/lottery-reward-types` read-only available type catalog.
- `/api/v1/manage/lottery-draws`, `/api/v1/manage/lottery-awards`, `/api/v1/manage/lottery-redemptions` read-only lists/details.
- `POST /api/v1/manage/lottery-redemptions/lookup` and `/confirm` administrator redemption actions (`{storeUuid, code}` and `{storeUuid, code, commandUuid, note?}`).

Customer (`ROLE_USER`):

- `GET /api/v1/app/lottery-campaigns?storeUuid=...`
- `GET /api/v1/app/lottery-campaigns/{campaignUuid}?storeUuid=...`
- `POST /api/v1/app/lottery-campaigns/{campaignUuid}/draw` with `{commandUuid, storeUuid?}`
- `GET /api/v1/app/lottery-awards` and `/api/v1/app/lottery-awards/{awardUuid}`

Store staff (`ROLE_USER` + active Store membership + exact Store-scoped permission):

- `POST /api/v1/store/{storeUuid}/lottery/redemptions/lookup` (`store:lottery:read`) with `{code}`
- `POST /api/v1/store/{storeUuid}/lottery/redemptions/confirm` (`store:lottery:redeem`) with `{code, commandUuid, note?}`

## Admin interface

The composed admin adds a Lottery management menu using the same standard Core collection/CRUD pages as Coupon:

- Collections under `business/admin/config/collections/lottery/`: `LotteryCampaign`, `LotteryPrize`, `LotteryCampaignPrize`, `LotteryDraw`, `LotteryAward` and `LotteryRedemption`. Every list defines Core `list_filter` controls (text, select, boolean, campaign/prize/store option filters and date ranges) driven by standard `@filter` expressions; award status is derived from physical/redemption/expiry columns with a UTC timestamp. Routes are generated with the Coupon-style `...r(...)` entries in `business/admin/router.js`; writable collections open standard list/detail/create/edit/delete pages and the three history collections have all mutating actions disabled.
- Custom fields and displays under `business/admin/config/components/lottery/`: single-store and store multi-select pickers, timezone input, campaign/prize selectors, combination reward-item editor, mode/scope/status/result labels, grant table, item snapshot table and JSON configuration display.
- The campaign list toolbar provides standard action components for campaign statistics (calling the summary API) and a configured-weight probability/no-prize preview dialog (pure helper `lottery-preview.mjs`). The award and redemption list toolbars provide a shared redemption action dialog backed by the management lookup/confirm endpoints with store selection, code lookup, item/status/reason display, optional note and idempotent confirmation.
- No custom Lottery feature panels, custom admin endpoints or nested campaign-prize routes remain. The admin does not offer points or history row mutation (award void/reissue remains deferred).
- Coupon activity forms expose the issuance-channel field through `business/admin/config/components/coupon/CouponIssuanceChannelsField.vue`.

## Concurrency and limitations

- The draw service opens one transaction, locks the campaign row (MySQL), serializes same-user state, locks campaign-prize rows for quota checks and updates counters/snapshots/grants atomically. Confirmation locks the store and award rows so repeated commands and concurrent redemptions cannot create two records.
- Deterministic tests cover SQLite sequential conflict and rollback behavior. The local development MySQL smoke applies both migrations, exercises the real HTTP flow and ran a local multi-worker concurrency check covering shared-quota draws, idempotent replay and concurrent redemption; parallel MySQL race checks are not part of the automated PHPUnit suite, so high-volume production load/latency should be revalidated against the target deployment topology before launch.
- The first delivery is admin + API only. There is no customer H5, Store Console UI, admin void/reissue workflow, points issuance/deduction, multi-store campaign participation, inventory linkage, guaranteed prize, simulation workbench or advanced daily time-window rules. Administrator redemption is limited to the explicit management lookup/confirm action.
- Coupon validity/usage scope, order pricing and coupon redemption remain owned by the Coupon and Trade modules. Points remain only an extension boundary.

## Verification

```sh
php core/crud-skeleton/vendor/bin/phpunit -c integration/backend/phpunit.xml --filter 'Lottery|Coupon' --no-coverage
node --test integration/admin/*.test.mjs business/admin/config/components/*/*.test.mjs business/admin/config/features/*/*.test.mjs
npm --prefix core/crud-admin run type-check
make build
node scripts/check-doc-links.mjs
```
