# NS Finance Console

An independent, mobile-first React/TypeScript web workspace for headquarters finance staff to capture store purchase receipts, reconcile purchases with a store and record offline settlement receipts. It is a static frontend built with Vite, Ant Design Mobile, Tailwind CSS and `pdfjs-dist`. It does **not** include a backend, database migration, payment provider integration or deployment wiring.

The design and delivery plan is [the HQ finance console goal](../../docs/design/hq-finance-console-goal.zh-cn.md). Phase 1 (sections 1–7) is implemented in this package. Phase 2 (headquarters journal writes and cross-ledger association, section 8) is intentionally not implemented.

## Boundaries and non-goals

- All writes use existing Finance draft and `void-draft` endpoints against the selected accounting book. The app never writes via generic CRUD or a store membership endpoint, and it does not call the posting command.
- The headquarters ledger allows reading and voiding its own draft vouchers (requires `draft`). Purchase registration remains available only inside an explicitly selected store ledger; the reconciliation settlement module is hidden for now.
- A store purchase save creates two draft vouchers in the same book: an HQ-attributed procurement voucher (`store_uuid: null`) using the original item prices, and a store-attributed delivery voucher (`store_uuid` = the selected store) using the marked-up prices. The store ledger shows only the marked-up delivery voucher; the HQ ledger shows the procurement voucher. A journal is one `manual` journal in the selected book. The backend stores newly created journals in `draft` state, but this app does not use posting: drafts are displayed as formal vouchers without a draft state label and can be voided. There are no separate purchase, cost or settlement entities. Business context lives in the store-visible `metadata` envelope and attachments are existing media URLs. Voucher detail amounts omit the currency prefix; the detail item and journal-line tables keep four equal 25% columns in one row on narrow screens, with long item names or descriptions wrapping inside their column, so content stays readable without horizontal scrolling.
- The app never initiates a bank transfer, binds a settlement account or performs internal transfers. Placeholder blocks for future settlement-account and transfer capabilities are gated by capability names that the current backend does not return, so they stay hidden by default.
- No demo mode or mock data ships in the production bundle. Automated browser tests intercept the API only inside the test runner.
- Branch-store self-service is not part of this release. There is no reversal UI and no posting UI; posted journals are immutable and corrections remain in the existing administration workflow.

## Requirements and local development

- Node.js `>=22.13.0` (verified locally with Node 22.23.1 and npm 10.9.8). `pdfjs-dist` is loaded lazily only when a PDF is prepared for AI recognition.
- Existing backend reachable through the same origin `/api` path. The development server proxies `/api` to `FINANCE_CONSOLE_API_TARGET`, default `http://127.0.0.1:8000`.
- No environment variable contains credentials or AI keys; AI keys live only in the user's browser storage.

```sh
cd apps/finance-console
npm ci
npm run dev          # http://127.0.0.1:5190
```

For a non-default backend target, copy `.env.local.example` to `.env.local` and set `FINANCE_CONSOLE_API_TARGET`. That variable is only read by the Vite development proxy. Do not put secrets in `VITE_*` variables.

### Static hosting

```sh
npm run build        # type-check + dist/
npm run preview      # http://127.0.0.1:4190
```

`vite.config.ts` uses `base: './'`, so `dist/` can be served from a sub-path by a static host. The host must route `/api` to the existing backend on the same origin. The app uses only query-string deep links (`?book=&scope=&store=&journal=`), so no server-side SPA history rewrite is required.

Uploaded and existing attachment URLs are accepted only from the page origin or origins explicitly listed in `VITE_FINANCE_MEDIA_ORIGINS` (comma-separated, for example `https://media.example.com`). Relative upload paths such as `/uploads/2026/12/a.jpg` resolve against the page origin. Other `http(s)` origins, credentials in URLs, `javascript:` and `data:` URLs are rejected. Configure this variable in the static build if the media service uses a different trusted origin.

## Authentication and permissions

Sign in with an existing system account via `/api/auth/login`; refresh rotation and logout use the existing endpoints. Tokens are stored in this browser's local storage under `ns-finance-console.auth.tokens`. The app reads `/api/v1/app/users/me` and the selected book workspace; **permissions come from the workspace `capabilities` array, never from role names, route parameters, display names or local flags**. Every server request is still authorised by the backend.

| Capability (all require global Finance `read`) | Surfaces enabled |
| --- | --- |
| `read` only | Select book, choose Headquarters/store scope, read authorised journal summaries and detail lines. Draft-state vouchers are shown as formal vouchers |
| `draft` | Purchase registration from the store ledger, saving settlement receipts and voiding draft vouchers in the matching HQ or store scope. Uploading files also requires the existing media upload endpoint to accept the signed-in user |
| `audit` | Read attachments and store-visible metadata templates; reconcile and trial-calculation surfaces are hidden for now |
| `audit` + `draft` | Save a settlement receipt |
| `post` | Not used by this app: there is no posting UI. The backend posting capability can still be granted for the admin workspace |

HQ view shows no purchase, reconcile or settlement-save actions even when the account has write capabilities; it only offers void for HQ draft vouchers when `draft` is granted. Voiding also requires ownership: an HQ voucher needs `store_uuid: null`, and a store voucher needs the explicitly selected store UUID. A 403 response triggers a workspace reload; loss of `read` replaces the workspace with an access-restricted notice. Switching account, book, scope or store discards page state and aborts in-flight reads. While a create or void request is in flight or unresolved, workspace switching, scope/store selection, navigation and logout are disabled.

### Book, scope and store selection

The books list (`GET /api/v1/finance/accounting/books`, paginated) is always fetched completely and validated. A book is opened only after an explicit click or a valid `book` deep-link parameter. The app then shows a scope chooser unless `scope` is present in the URL; it does not treat "no store selected" as headquarters. A book bound to exactly one store skips both choosers and opens that store ledger directly (writes still submit the store UUID explicitly); an explicit `scope=hq` deep link is honoured.

- **Headquarters ledger**: only list rows with explicit `store_uuid: null`. Store-ledger rows and journals without attribution are excluded. The current Finance journal register is whole-book and not server-filterable by store, so all pages are fetched and attribution is filtered client-side; rows missing `store_uuid` are checked through the detail endpoint. Unresolved rows mark the view incomplete, withhold totals and disable settlement registration. Detail deep links verify ownership before displaying business content.
- **Store ledger / All stores**: lists `store_uuids` from the workspace and requires choosing one store when several are bound; a single bound store is selected automatically when entering the book or switching to the store ledger. Names and codes are shown only when the workspace returns the `stores` list (which the backend provides with `configure`); otherwise the full UUID is shown with a copy action. Selecting a store gives access to its journals, and all draft creation explicitly submits that `store_uuid`.
- The URL is synchronised with `book`, `scope`, `store` and `journal` for reload and deep-link support. A mismatched store journal opened from the HQ view or a store journal without a selected store is refused rather than rendered.

### Headquarters overview

The HQ home page currently hides the revenue overview metrics (gross revenue, discounts, refunds, net received) and does not call the management order or invoice endpoints. It shows **HQ purchase cost** with a detail sheet from HQ-attributed draft-state expense journals in the selected period, **Store purchase cost** from all store-attributed `delivery_cost` draft journals in the book, and **HQ purchase profit** calculated as store purchase cost minus HQ purchase cost. Home-page purchase metrics (HQ purchase cost, store purchase cost, HQ purchase profit, store purchase net) and the HQ cost detail sheet omit the currency prefix. If cost vouchers or any journal account cannot be verified completely, the affected amounts are withheld instead of showing partial sums. HQ vouchers remain read-only apart from voiding draft vouchers.

The home voucher list shows only draft and posted journals; voided journals are hidden. It can be filtered by state (all, draft, posted) and by account. The **Reconcile with store** home action, the **Reconciliation settlement** navigation entry and page are hidden for now; the underlying reconciliation code stays in the package for re-enabling. The **Capture purchase receipt** home action opens the purchase page with **Upload & recognise** selected.

## Store purchase registration

Open **Home → Capture purchase receipt** in a store ledger. The home action opens the purchase page with **Upload & recognise** selected; opening **Purchases** from the navigation keeps the restored or manual entry mode.

1. Choose **Manual entry** or **Upload & recognise**.
2. **Manual entry** records the purchase date and item lines only. Each line has a name, unit, quantity and ordinary unit price; there is no separate store-price/HQ-price mode, original price, per-kg difference or freight field. The purchase total is calculated automatically as the sum of `quantity × unit price`, and no image is required.
3. **Upload & recognise** activates the image chooser immediately when the operator clicks the **Upload & recognise** tab. After local validation of a selected purchase image, the app opens the AI confirmation sheet automatically; it sends nothing until the operator ticks consent and confirms. The recognised date and item rows replace the current form values. Every recognised line is selected for markup by default with a default markup of `5` per unit; saving adds the markup only to checked lines, and unchecked lines retain their recognised unit prices. The image is uploaded on save through `POST /api/v1/app/media/upload` (multipart field `file`) and attached to the journal.
4. Supported units are `kg` (up to 3 decimals), whole `g` and whole `piece`. Weight prices are per kg. Weight lines round half-up to minor units with `(price × grams + 500) ÷ 1000`; piece lines multiply by quantity. Zero lines, negative/over-precision values, overflow and currencies with mismatched scale are rejected.
5. Image formats are checked by magic bytes: JPEG, PNG, GIF and WebP up to 10 MB, with local image decoding; HEIC is rejected with guidance. At most 20 images are allowed. If an upload fails, no journal is created. Successfully uploaded files stay in the current form session and a retry uploads only unfinished files. Upload and journal creation are not atomic, so a failed later step can leave an uploaded file without a journal; the app does not delete remote files.
6. Building a purchase always creates two vouchers through the fixed route **debit `PURCHASE_COST` → credit `HQ_CLEARING`**: an HQ procurement voucher attributed to headquarters (`store_uuid: null`) with the original unit prices, and a store delivery voucher attributed to the selected store with the marked-up prices (all recognised lines receive the default per-unit markup unless unchecked). `PURCHASE_COST` must be an active, postable expense account with debit normal side; `HQ_CLEARING` must be an active, postable asset account with debit normal side. Neither account is configurable in local mapping, and creating a purchase voucher requires no local mapping at all. If either fixed account is unavailable, the page shows a clear warning and disables saving.
7. **Duplicate reminders**: this page session remembers the internal delivery-number/supplier snapshot and image digests of successful creations; before saving, a session duplicate or readable historical `delivery_cost` journal with the same internal number/supplier (when the account has `audit`) requires explicit acknowledgement. This is advisory only and cannot prevent concurrent or cross-device duplicates.

### What is saved

A confirmed purchase sends two sequential `POST /api/v1/finance/accounting/book/{bookId}/journals` requests, each with its own stable `command_id`: first the HQ procurement draft (`summary` `HQ purchase ...`, `store_uuid: null`, original prices), then the store delivery draft (`summary` `Store purchase ...`, `store_uuid` = the selected store, marked-up prices). Each request has the following shape:

```json
{
  "origin": "manual",
  "accounting_date": "2026-12-15",
  "summary": "Store purchase M-20261215-ABC123 2026-12-15",
  "lines": [
    { "account_code": "PURCHASE_COST", "side": "debit", "amount": "15750", "description": "Purchase M-20261215-ABC123" },
    { "account_code": "HQ_CLEARING", "side": "credit", "amount": "15750", "description": "HQ clearing M-20261215-ABC123" }
  ],
  "evidence": "",
  "attachments": ["https://finance.example.test/uploads/2026/12/a.jpg"],
  "metadata": {
    "schema": 1,
    "data": {
      "template": "delivery_cost",
      "deliveryNo": "M-20261215-ABC123",
      "deliveryDate": "2026-12-15",
      "items": [{ "name": "Beef", "quantity": "2.5", "unit": "kg", "grams": "2500", "storePriceMinorPerKg": "5500", "lineMinor": "13750" }],
      "freightMinor": "0",
      "totalMinor": "15750"
    }
  },
  "store_uuid": "11111111-1111-4111-8111-111111111111",
  "command_id": "uuid-v4"
}
```

Piece items use `unit: "piece"`, `storePriceMinorPerPiece` and no `grams`. Back-office compatibility still requires the existing `storePriceMinorPerKg` and `storePriceMinorPerPiece` metadata keys; in this UI they simply store the ordinary unit price, and the total is always recalculated from those lines. Manual entry saves an empty `attachments` array. Upload recognition may include a recognised supplier, while the form does not ask for one. The metadata limit is 8192 UTF-8 bytes compactly encoded and the summary limit is 240 UTF-8 bytes; exceeding either stops the save instead of truncating or splitting.

The form freezes both request bodies and their `command_id`s when confirmation starts. Double-click is locked. Timeouts, network failures and 5xx responses retain the exact intent and offer **Retry unchanged**; they never generate new command keys automatically, so replaying an already-created HQ voucher returns the same command receipt and continues with the store delivery voucher. Definitive 4xx responses release the intent when no voucher has been created; after a partial success the intent is kept for explicit retry or discard. Reloading the page discards in-memory pending intent, so check the journal lists before entering again. After saving, the app reads both created journals back; the backend keeps them in `draft` state, the app displays them as formal vouchers without a draft label, and this app offers no posting action. Authorised users can void either draft from its detail view through the existing `void-draft` command with the current `id`, `revision`, a required `reason` and a frozen `command_id`; a void with an unknown outcome keeps the same intent for exact retry, and other surfaces lock navigation while it is unresolved.

Detail views cross-check delivery metadata against journal lines, totals and trusted attachments. A malformed or mismatched snapshot shows **Needs review** instead of a trusted summary. Active vouchers (server `draft` or legacy `posted`) participate in reconciliation; voided journals are excluded.

### Local settlement receipt account mapping

Store purchases have no configurable mapping: they always use `PURCHASE_COST` → `HQ_CLEARING`. Local mapping is used only for settlement receipts. Open **My account → Local settlement receipt account mapping**; the prompt on the reconcile page is hidden with that module for now. Mappings are stored only in this browser under `ns-finance-console.mapping.v1:{userUuid}:{bookId}:{currency}` and are not server configuration. Each configurable field requires an active, postable account of the right class and normal side:

- store settlement debit: asset, debit normal;
- receivable from HQ credit: asset, debit normal.

These two roles are the only supported local mapping. Legacy browser mappings containing old purchase fields are ignored for those fields, and purchases never read them. A different device, browser profile or currency needs its own mapping for settlement receipts. The app does not auto-create accounts or guess by account name.

## Reconciliation and offline settlement

Open **Home → Reconcile with store** (requires `audit`). Pick a period (default: start of the current month to today in the book timezone) and reload.

### Purchase analysis

The page loads every page of the store's journal register for the period, verifies paginator consistency and attribution, then fetches details to validate each journal. It:

- Counts active (server `draft` or legacy `posted`) `delivery_cost` journals by accounting date (not delivery date), validating quantity/price/total math, balanced lines matching `totalMinor`, and trusted attachments. Draft-state vouchers are treated as formal vouchers and are not listed separately.
- Handles reversals by `reversal_of` and the reversal's accounting date. The reversed original is not subtracted twice just because `reversed_by` is present. Reversal lines must be exact opposites of the original; the original may be outside the selected period (fetched individually). Reversals of non-purchase templates are ignored. Missing originals, cross-store originals, malformed originals and mismatched lines are anomalies that withhold a net total and block registration.
- Ignores `store_income`, `store_expense`, `daily_cost`, opening entries and voided journals. Active journals with no recognised business template are shown under **Unclassified journals** and require an explicit per-period acknowledgement before registration; they are never silently treated as purchases.
- Fetches all store journals up to `9999-12-31` to scan existing settlement receipts for period overlap and duplicate references across past/future payment dates. `loadAllJournalDetails` caps this scan at 2000 journals; exceeding the cap or incomplete attribution marks the scan incomplete and blocks registration.

The missing-attribution, pagination and anomaly states always withhold the net purchase total rather than showing a partial sum.

### Per-journal review

Each normal purchase has editable **store-reported quantity**, **store-reported amount** and **difference reason** fields. The calculated difference against the document amount is shown live. Actions:

- **Quantity and amount match** records a matched review for the current journal revision (using the current locale's quantity summary and exact total). It is an operator note, not an online store signature.
- **Mark difference** requires a non-empty reason and blocks final registration.
- Editing any report field removes the prior review status. If the source journal revision or reversal state changes after a reload, matched/difference reviews are invalidated and must be redone.
- A reversed journal shows its original amount and has no review or deduction input; its deduction must remain zero.

### AI store statement

Add local statement photos/PDFs (never uploaded) and press **AI recognise store statement**. After the consent/confirmation sheet, AI suggestions are parsed into rows. The app matches rows by normalised delivery number only; multiple candidates are reported as ambiguous and never guessed. Unmatched rows, date mismatches, unparseable amounts and identity/currency mismatches are shown. **Fill blank store-reported values** fills only blank quantity/amount fields of matched journals and removes any previous review status for those journals; it never marks a journal matched. Currency mismatch with the book blocks applying values.

### Trial calculation

All amounts use integer minor units and the book currency/scale. Fields:

- `A` net collections this period (actual collections minus successful refunds, before purchase deductions and payouts), non-negative, required;
- `B` prior carry balance, signed (positive = payable to store, negative = store owes HQ), required;
- `C` active purchase net including freight and in-period reversals, derived from analysis (unavailable when anomalies or incomplete data exist);
- `D` per-purchase amount actually deducted this period; every non-reversed purchase needs an explicit amount (`0` included), each not exceeding that document, and the total not exceeding `C`;
- `E` already paid to store this period not removed from `A`/`B`, non-negative, required, with an explicit checkbox that prior receipts were checked.

The trial shows `available = A + B − D − E`, `remaining purchases = C − D`, and `net = A + B − C − E`. The fixed verification case (scale 2): `A = 9500.00`, `B = −200.00`, `C = 3000.00`, `D = 1000.00`, `E = 800.00` yields available `7500.00`, remaining purchases `2000.00` and payout `5500.00`; changing `D` to `0` or `3000.00` does not change the `5500.00` net. Positive net shows **Suggested payout to store**, zero shows **No payment needed**, negative shows **Carry to next period** with the gap. Zero or negative nets cannot create a payment receipt.

Registration is blocked by any anomaly, incomplete period/scan, unacknowledged unclassified journal, missing/invalid settlement mapping, unconfirmed/invalid `A`/`B`/`E`, missing or exceeded deductions, missing review, difference, invalid reference/payment date, closed/missing payment period, missing shared receipt, overlapping existing settlement receipt or duplicate reference, negative net, mismatched AI receipt, or a payload exceeding metadata bounds. Payment date cannot be later than today in the book timezone or earlier than the opening date.

### Offline settlement receipt

The form records only an **actual offline full payment** equal to the suggested positive net; partial payments, refund adjustments and overlapping periods are intentionally not supported and require manual review. The receipt reference must be redacted (no full bank/card numbers). At least one shared receipt file is required; masking before upload is the operator's responsibility.

Optional AI receipt recognition extracts date, amount, currency, reference, payee and status. Its result is re-evaluated whenever the trial net, currency or book scale changes: the status must be `succeeded`, currency must match the book, amount must equal the current suggested net, date must be valid and reference present. A mismatch blocks saving until the operator explicitly chooses **Discard AI suggestion and check manually**; the image never proves bank arrival, and the confirmation sheet still requires an explicit checkbox.

Saving creates one store-attributed `manual` journal (stored as a server draft and displayed as a formal voucher):

- lines: debit `settlementDebit`, credit `settlementCredit`, both for `netMinor`;
- summary: `Store settlement receipt {from} to {to}` (locale-independent);
- `accounting_date` = actual payment date;
- attachments = uploaded shared receipt URLs;
- metadata: `schema: 1`, `data.template: "store_settlement_receipt"` with period, currency, scale, `collectionsMinor`, `carryMinor`, `purchasesMinor`, `deductedMinor`, `paidBeforeMinor`, `netMinor`, `amountMinor`, `paymentDate`, `reference`, `sourceId`, `checkedOn`, and a `purchases` allocation list (`purchase` entries with `amountMinor`/`deductedMinor`; reversal entries with negative `amountMinor` and `reversalOf`).

The parser cross-checks allocations against `purchasesMinor` and `deductedMinor`, the net equation (`expected = A + B − C − E > 0` and `amountMinor == netMinor`), signed/unsigned bounds, UUID/revision formats and metadata bounds. Detail views validate template, allocations, balanced journal lines matching `netMinor`, and trusted attachments; mismatches show **Needs review**. Existing active receipts block an overlapping period or duplicate reference; a saved receipt refreshes the view and shows the overlap/duplicate blocker. Saving never posts the journal, and this app has no posting action; a saved receipt is displayed as a formal receipt without a draft label and can be voided from the detail view with the `draft` capability and a reason. A posted receipt does not mean a bank verified arrival, and reversal is not a cash refund. There is no server-side settlement lock, cross-device deduplication of receipts or automatic carry-forward; these are known frontend limits.

### Reserved future features

- **Settlement accounts**: a hidden slot in **My account** appears only if workspace capabilities ever include `settlement-accounts:read`. No account data, binding form or verification flow is implemented.
- **Internal transfers**: a hidden block in reconciliation appears only if capabilities include `internal-transfer:create`. No transfer form, request, provider key or simulated success exists.

## AI recognition (optional, user-supplied key)

AI can assist three flows: purchase-note recognition, store statement extraction and offline payment receipt extraction. It never saves, voids, confirms a review or creates attachments automatically. Manual entry remains available without a key, and every AI failure returns the operator to manual editing.

### Settings

Open **My account → AI recognition**.

1. **OpenCode Go** is preselected with endpoints configured in code and default candidate `deepseek-v4.1-flash`. Enter a personal API key. After a short debounce the app calls the provider's models endpoint, orders the default first when present, and preselects it; if the default is not in the returned list, no model is auto-selected and the operator must choose one. Choosing a model stores it locally.
2. Expand **Change provider / advanced settings** for declarative presets (DeepSeek, Alibaba Bailian/Qwen, Zhipu GLM, Moonshot Kimi, SiliconFlow, Volcengine Ark, MiniMax, Tencent Hunyuan, Baidu Qianfan) or **Custom OpenAI-compatible service**. Custom fields are display name, HTTPS base URL, optional model-list URL and optional manual model ID. Remote HTTP requires explicit acknowledgement for a trusted LAN; embedded credentials are rejected. Chat and model-list URLs derive from the base URL; changing the URL changes the provider storage identity, so an old key is never sent to a new endpoint.
3. If the provider does not offer a model list (404/405) or it fails, advanced settings offer a manual model ID field. Presets do not expose URLs in the simple flow.
4. Keys and selected models are stored in this browser under `ns-finance-console.ai.v1:{userUuid}`, isolated by account and provider storage ID. Keys are passed to the selected provider as `Authorization: Bearer …` and are never written to logs, URLs, AI prompts, journal metadata, attachments or Finance API requests. Clearing removes the active provider's key and model. OpenCode Go rejects browser cross-origin requests, so its fixed model-list and chat endpoints use same-origin paths under `/api/finance-ai/opencode/`; the Vite development and preview servers forward those paths to `https://opencode.ai/inference/go/`. A static production host must provide the equivalent same-origin reverse proxy for those paths. Domestic and custom presets still call their configured provider directly and require that provider to allow CORS for the app's origin. A browser can only read a model's declared image capability (`yes`, `no` or `unknown`); selecting a text-only model for images surfaces the provider's error and a clear message. Provider endpoints and model lists can change; presets are declarations and must be checked against current provider documentation in a live environment.
5. Removing browser storage or changing devices loses keys and models. The app warns that same-origin scripts can read local storage; use only trusted devices.

### Confirmation, masking and local preparation

Before any provider call, a confirmation sheet shows provider name, model, page count and previews, purpose, possible cost and an explicit consent checkbox (unchecked by default). Selecting or taking a purchase image opens this sheet automatically after local preparation, but nothing is sent until the operator ticks consent and confirms. Images can be opened in a local mask editor (drag to draw black rectangles; applied to a regenerated copy only). Duplicate pages are flagged. Text extracted locally from text PDFs is shown in an editable textarea; edits change only the sent copy. A single request is limited to 8 pages; images are corrected and resized locally, and PDFs are parsed locally: text PDFs use extracted text when at least 20 characters are readable, otherwise every page is rendered to a JPEG in a browser worker. PDFs with more than 8 pages are rejected with a split instruction. Pages can be removed from the send preview.

Prompts treat document content as untrusted data and instruct the model to return one JSON object with nulls for missing fields and decimal strings. Purchase notes preserve `斤` as the `jin` unit and keep its printed price per 斤; saving also stores the exact gram equivalent and converted per-kg price for compatibility with existing voucher readers. Responses are size-limited, stripped of fences, parsed as JSON and validated with strict, version-specific normalisers; HTML is never rendered as markup. Unit parsing accepts explicit kg/g/jin/piece terms; unknown units become missing and must be corrected. Reasoning-capable models can spend several thousand tokens before returning JSON: the OpenCode Go request uses a 16384 output-token budget, other compatible providers use 8192, and the request timeout is 180 seconds. If a model still returns empty content, the UI reports `ai_empty_output` and asks the operator to retry or choose another model instead of guessing a result. Low-confidence `uncertain_fields` are surfaced. Recognition renders the returned rows as a table (item, unit, unit price, quantity, adjustment and line amount); clicking a row opens an edit dialog, while batch adjustments can be applied to all selected rows before saving.

**Automatic fill rule:** when purchase recognition completes, the recognised purchase date and item rows replace the current form values and all rows are selected for markup. Missing or unrecognised values stay blank for the operator to supply. The program recalculates every line and the purchase total from quantity × unit price, applies the unit markup only to selected rows at save time, and validates metadata bounds. Receipt suggestions are checked against the trial net/currency/status/reference as described above.

**Existing accounts and previous similar entries:** settlement receipt recognition can suggest ledger accounts. Purchase recognition does not request or use account suggestions: it sends no chart/history context for account selection, ignores any `account_suggestion` returned by a model, and always uses the fixed `PURCHASE_COST` → `HQ_CLEARING` route. For settlement receipts, the confirmation sheet shows how many usable accounts and historical journals will be included, and the user must still tick the explicit consent box. The prompt context contains only active postable accounts from the selected book (code, name, classification, normal side) and up to 8 compact, store-scoped, read-only posted manual journals for the same book/store (id, date, summary, template, account codes/sides/descriptions; amounts and attachments are never included). It prefers `store_settlement_receipt` history and falls back to recent posted journals when no template match exists. The model returns an `account_suggestion` with a short reason and referenced history IDs. Settlement suggestions require both asset debit-normal accounts. The app validates suggested codes against the live chart, ignores invented codes, limits history IDs to the ones sent, and shows the result in the AI suggestion panel. Nothing is saved automatically: the operator must press **Adopt and save as local default accounts** to update the settlement mapping, or keep the existing mapping. If no reliable account is suggested, the panel says so and the current local mapping remains in use.

**Interruption protection:** while an AI sheet is preparing files or waiting for the provider response, workspace navigation, scope/store/book switching and logout are locked, backdrop/Escape/close dismissal is disabled (the footer cancel button remains available and aborts the request), and the browser shows a `beforeunload` confirmation if the user tries to reload or close the tab. The same unload guard applies while a journal create/void or settlement receipt request is in flight/unresolved. For the purchase form, form values, entry mode, markup selections and the last completed AI suggestion are saved in `sessionStorage` under `ns-finance-console.purchase-draft.v1:{userUuid}:{bookId}:{storeUuid}` and the current page is kept in the URL (`page=purchase`), so a forced reload restores the page, form, and completed suggestion with a restore notice. Uploaded purchase images are intentionally never persisted for privacy and must be re-selected after a forced reload; Reconcile-page inputs/statement results are not persisted across a forced reload (the unload warning is the protection there). Server requests cannot be resumed after a forced page unload; the operator re-runs recognition on the restored form/files.

## Local storage keys

| Key | Contents |
| --- | --- |
| `ns-finance-console.auth.tokens` | Access and rotating refresh tokens (local storage, cleared on logout) |
| `ns-finance-console.locale.v1` | `zh-CN` (default) or `en` |
| `ns-finance-console.theme.v1` | Selected theme colour |
| `ns-finance-console.mapping.v1:{userUuid}:{bookId}:{currency}` | Local settlement receipt account mapping |
| `ns-finance-console.ai.v1:{userUuid}` | Provider selection, API keys, selected models, custom provider definition |
| `sessionStorage`: `ns-finance-console.purchase-draft.v1:{userUuid}:{bookId}:{storeUuid}` | Recoverable purchase form and completed AI suggestion (tab lifetime only; never files or API keys) |

## Internationalisation

- Default language is Simplified Chinese (`zh-CN`), regardless of browser locale. English (`en`) is complete and switchable on the login page, top bar and **My account**; the choice persists across reload and logout.
- All interface copy, validation, errors and accessibility labels live in `src/i18n/zh-CN.ts` and `src/i18n/en.ts`. Unit tests enforce identical key sets, non-empty values, default Chinese, fallback and the absence of CJK copy in TSX outside `src/i18n`.
- Server/business text (store names, product names, summaries, model responses) is displayed as data and not fabricated as translated copy. Known error codes/statuses map to localised messages; unknown details remain in an expandable technical block.
- Locale changes affect formatting only (via `Intl` and exact BigInt-to-decimal formatting, never floating-point money); amounts, dates, time zones and submitted payloads do not change. Business documents such as journal summaries use fixed locale-independent strings.

## Verification

Run in `apps/finance-console/`:

```sh
npm ci
npm run type-check
npm test
npm run build
npm run test:e2e
```

- **Unit tests (Vitest)**: 11 files / 78 tests covering integer minor-unit money and rounding, `kg`/`g`/`piece` quantities, file magic/decode/URL trust, command idempotency, fixed `PURCHASE_COST` → `HQ_CLEARING` account validation, settlement-only mapping validation and legacy-field tolerance, purchase payload/metadata privacy and tamper detection, headquarters revenue/cost summaries, management order/invoice `403` local handling without global reload, period analysis/reversals/anomalies/unclassified journals, per-document deductions and fixed `5500` net case, settlement metadata cross-checks and detail validation, statement matching, receipt checks, AI provider presets/custom URLs/model parsing/response normalisation/replacement and unit-markup rules/local key isolation/HTTP adapter headers and errors, API token refresh/logout/403 hook/pagination/attribution/detail/create/void/upload, capability combinations, session duplicate reminders/local mapping storage, and i18n completeness/no hard-coded TSX copy.
- **Browser tests (Playwright)** in `tests/e2e/finance.spec.ts`: use the real built UI with intercepted `/api` and OpenCode routes. They cover default Chinese and language persistence, explicit book/scope/store selection, single-store auto selection, headquarters cost/profit overview while revenue metrics are hidden and management order/invoice endpoints are not called, HQ/store separation/stale-content refusal, settlement-only mapping UI, manual purchase entry with automatic totals and no image or local mapping, clicking upload recognition opens the image chooser directly, upload recognition with confirmation and no chart/history account context, all-row default markup selection and markup only on checked rows, image upload only on save, voucher creation payload privacy and store-scoped voiding, HQ draft voiding, AI settings auto-load/model persistence/provider switching/custom validation, navigation lock while recognizing, validated settlement receipt AI account suggestions and explicit adoption into local mapping, statement AI prefill without auto-confirm, fixed `5500` calculation, AI receipt pass/mismatch/discard blocking and receipt account suggestions, settlement creation and overlap blocker on refresh, read-only/audit-only capability surfaces with no write requests, upload failure with no journal, unknown 503 create outcome with navigation lock and exact same-key retry, deep-link ownership checks, and no horizontal overflow at 360/390/768/1024/1280 widths.
- **Build**: Vite production build with lazy PDF.js chunk; worker is emitted as an asset.
- **Manual live check (2026-12-17)**: with an operator-supplied OpenCode Go key and a redacted 13-row Chinese delivery note using 斤, `deepseek-v4.1-flash` returned the right delivery number/date, converted quantities to kg and prices to per-kg, kept rounded line totals and returned freight `100.00` plus total `2569.01`; recomputation matched every printed line and the total exactly. The model misread one product name (`顶级牛胸油` → `顶级牛喉油`) and reported no uncertain fields, confirming that product names require human comparison. The original `max_tokens: 1600` budget was too small for the model's reasoning usage; the request now uses a larger budget and longer timeout as described above.

### Not yet verified / production prerequisites

These were **not** run in this environment and must be verified before production use; the repository has no live backend or credentials provided here:

1. **Real backend integration** on an isolated test environment: login/refresh/logout against the running identity service, `/api/v1/finance/accounting/*` and `/api/v1/app/media/upload` CORS/headers, actual response shapes/error messages, real Chinese purchase/statement/receipt documents through `createJournalDraft` → `voidJournalDraft`, and cross-device readback. Browser E2E uses fixtures, not proof of backend acceptance.
2. **Real AI providers**: browser CORS and model-list endpoint behavior of OpenCode Go and the domestic/custom presets, and live coverage of every model/preset. A live manual check with OpenCode Go `deepseek-v4.1-flash` confirmed image input and realistic Chinese delivery-note extraction (see below); it also showed that the model can use several thousand hidden reasoning tokens, is relatively slow on a 13-row note, and can misread a visually similar product name, so human review remains mandatory. That manual check predated the settlement receipt chart/history account-suggestion prompt addition; the settlement account-suggestion flow is covered by mocked adapter and browser tests but still needs a live provider confirmation. Automated tests still do not use real API keys.
3. **Real devices**: physical iPhone and iPadOS Safari camera/gallery/HEIC behavior, soft keyboard and safe areas, PDF rendering performance/memory on low-end devices, masking gestures and rotation. Chromium viewport automation is not a substitute for device acceptance; these remain release-gate items.
4. **Static hosting**: deployment of `dist/` with the required same-origin `/api` route, media origin allowlist, and cache/storage-origin policy. No deployment files were changed.

## Known limitations

- Client-side filtering is required because the Finance register is whole-book and has no store filter. Large books are bounded by pagination and the 2000-row scan/load caps; exceeding them withholds totals rather than risking wrong sums.
- Local settlement receipt account mapping, AI keys and preferences are per browser profile; there is no server sync. Purchase accounts are fixed and are not part of local preferences.
- There is no cross-device uniqueness for purchases or settlement receipts, no authoritative lock/atomic cross-ledger transaction, no automatic carry-forward and no bank verification. Overlapping/duplicate checks are advisory frontend checks over readable journals.
- Attachment links are plain URLs, not proxied access-controlled downloads; the app can only enforce its origin allowlist, not media-server access policy.
- There is no built-in admin workflow for editing mappings; `configure` capability is not used to open books, change accounts, lock periods or grant permissions.
- Cancelled/resumed recognition is session-local; original local files and pending intents are not persisted across reloads.
