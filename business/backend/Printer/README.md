# Printer module

The module currently provides a print workbench preview endpoint and a restricted,
data-driven renderer for receipt and label content. Receipt and label templates
are separate; `each` nodes can expand order items or other arrays, and `repeat`
nodes can produce one label per integer item quantity, and `if` nodes can
conditionally render optional fields. Templates do not execute PHP or
JavaScript. Loop input is capped at 100 items, nesting at five levels, and
output at 200 pages. A submission is capped at 500 physical copies/pages after
combining page expansion with the requested copy count.

## Configuration

Create an Xpyun provider account through the admin API. Its developer key is
encrypted at rest with `PRINTER_CONFIG_KEY`. Configure a
private, stable encryption key before creating accounts and do not commit it.
Losing or changing the key makes saved account credentials unreadable. The
client uses the platform's fixed HTTPS API host and JSON requests. No credentials
are returned to the frontend.

Provider identity is stored on each printer account and is immutable after
creation. An account can be deleted only while no devices reference it; deleting
an account removes only the local record and encrypted credentials. Device registration/status and print-job submit/status go through the
`PrinterProviderInterface` registry; provider implementations translate their
protocol into the shared registration, status, and job result shapes. Xpyun is
the only registered live adapter currently. The existing DeliCloud protocol
codec only builds/parses protocol messages; it is not a transport or a usable
printer adapter, so DeliCloud accounts cannot be activated yet. Add its adapter
after the API/transport documentation and credentials are available.

Apply the `Printer` module migration after configuring the database. Management
routes under `/api/v1/manage/printer` require `ROLE_ADMIN`. Create an account,
register devices, save templates, submit print jobs with a unique
`idempotencyKey`, and query device/job status. The job endpoint persists a
snapshot before calling Xpyun; ambiguous transport outcomes are recorded as
`unknown` and are never automatically resubmitted.

## Automatic Trade order printing

The Printer module enqueues requests for enabled store-owned order print rules.
Use the order print rules page to select one or more events (order confirmed,
payment completed, Store acceptance) and optionally **Manual print**, a device,
template and copies. Rules with the manual or order-confirmed event are also
available to the store-scoped staff print API. Staff printing never fires
automatically and ignores the rule's automatic conditions.
Conditions match order status or bounded metadata paths using strict scalar
comparisons or existence checks, combined by one level of all/any. An empty all
list is unconditional; an empty any list is invalid. A rule produces requests
at most once per order across its events; use distinct rules for separate prints.

Administrators can delete individual order print rules from the admin list or
`DELETE /api/v1/manage/printer/order-rules/{id}` (numeric ID or UUID). Deletion
prevents future matching; already queued request snapshots, jobs and deduplication
claims remain unchanged. Deleting a rule does not cancel pending prints. Batch
deletion remains disabled in the admin UI.

The rule's store can also be changed in the edit form. Select a printer belonging
to the target store and a matching template; the API rejects mismatched outputs
and reassignment to a store already holding 50 rules. Reassignment preserves the
rule UUID and existing deduplication claims and does not rewrite queued requests.

Each template owns the output scenario:
`ticketMode` is `single` (one ticket for the whole order) or `per_unit` (one
ticket per purchased unit, with `item`, `item.index` and `item.total` in the
snapshot). `itemFilter` is an optional filter evaluated for each order item;
empty means every item. The filter has a read-only `entity` context with item
getters (`getQuantity()`, `getProductSettings()`, ...) and its product/category,
for example `entity.getProduct().getCategory().getName() == "Kitchen"`.
Templates reject invalid filter syntax when saved, an invalid result excludes the
item, and an order with no matching item produces no print. Existing templates
default to `single` and no filter.

The legacy `all` and `kitchen` filter tokens are **DEPRECATED**, not removed.
`all` still includes every item (and preserves whole-order receipts for empty
orders); `kitchen` still includes only items whose resolved product settings have
`kitchenPrinterEnable === true`. Missing flags and non-boolean truthy values do
not opt an item in. Both tokens remain valid on create/update and are stored
unchanged, so older clients and full-form saves keep working. New expressions
are additive; upgrading the designer does not require rewriting filters or the
print-template language.

The expression-storage migration now widens the column without clearing legacy
values. Its historical version previously cleared `all` and `kitchen`; databases
which already ran that version cannot distinguish those former values from
intentional empty filters. Review backups/configuration history before any
operator-approved recovery; do not guess or bulk-fill filters. This compatibility
fix does not restore already-cleared values or require rerunning that migration.

Legacy `Store.settings.printing` cases are no longer read or automatically
migrated. Before deploying, record each store's intended routes and configure
equivalent rules; without rules there is no automatic printing. Existing values
remain stored but have no effect. Merged orders follow the same rules; deduplication
is per order, so previously printed source orders can still produce repeated tickets.

New requests freeze rule configuration, template definition, and order/product
data before dispatch. Drain pending legacy requests before upgrading: old queued
requests without template snapshots fail closed and require operator investigation.

Order snapshots also expose demo-compatible `order.id` (nullable numeric database
ID), `createdTime` (`Y/m/d H:i:s`, using the stored creation timestamp's timezone),
`counterName`, `counterLabel`, `labelHeader`, `isAdd`, `totalPrice`, `discount`, and
`amountDue`. Counter fields use the order's store-scoped Counter bindings,
ordered by binding ID, and freeze the binding's name snapshot (falling back to its
code snapshot). Multiple counters are joined with `, `; no bindings produce empty
strings. `counterLabel` adds `(#id)` for each counter's database ID, and
`labelHeader` matches `counterName`. `isAdd` is derived at snapshot time from
the durable Counter session bindings: an order bound after the session's first
order is an add-on, replacements inherit the replaced order's classification,
and a merged target is an add-on only when every merge source is an add-on.
Unbound orders are not add-ons; reprints reuse the saved snapshot.
Items expose `product`, `spec`, `subTitle`, `quantityLabel`, and `price` aliases for
`name`, `specification`, the product display subtitle, `x{quantity}`, and `amount`.
`subTitle` reads the current product metadata `subtitle` (display-only, not part of
the core Trade item snapshot) and is an empty string when it is missing; it never
falls back to the product or specification name. Both whole-order and per-unit
tickets include these fields.
`totalPrice` is the recorded line subtotal, `amountDue` is the stored order
`totalAmount`, and `discount` is `totalPrice - amountDue` clamped at zero. All
monetary snapshot fields, including `totalPrice`, `discount`, `amountDue`,
`unitPrice`, `amount`, `price`, and `totalAmount`, are integer minor units; format
them in the template (for example `{order.amountDue|money}`) when needed. Payment
links are not snapshotted: compose them in the template from `order.uuid` and
`store.uuid` with a `string` or `qr` `template` property. Demo-only
staff/booking/waiter names and labels, `laterPay`, and item `tags` have no
validated equivalent in this adapter and are not fabricated from arbitrary order
metadata. Existing queued requests and job reprints retain their saved snapshots
without enrichment.

Events never call printer providers. Run
`app:printer:dispatch-orders` periodically (or as a supervised worker command)
to submit pending requests. Dispatch atomically claims requests and prunes
deduplication claims older than 90 days. A crash may leave
a request in `dispatching`; investigate the job/provider outcome before any manual
intervention. Ambiguous provider outcomes are never automatically resubmitted.
Missing or undecryptable account credentials are definitive failures
(`missing_credentials` / `invalid_credentials`), so the job is marked `failed`
instead of `unknown`. Failed requests remain visible in `printer_order_request`
for investigation.

Run `app:printer:refresh-jobs` periodically (for example after dispatching in
the same worker) to refresh submitted jobs without opening the admin page. It
queries at most `--limit=50` `submitted` jobs created within the last 7 days,
newest first, that have a provider order ID and an enabled device/account.
Submitted jobs older than 7 days are marked `failed` with
`status_query_timeout` instead of being queried, because provider orders may
have expired. The provider `printed` result marks a job `printed`;
`order_not_found` marks it failed. A pending result keeps the job
`submitted`, and a provider query failure keeps its current state, so both
remain eligible on later runs. Terminal jobs and jobs without a provider order
ID are not queried, individual query failures do not stop the batch, and the
command never submits a new print or reprint. Manual admin and Store Console
status refresh remains available. Choose the worker interval to match the
provider's query rate limits; no additional database column or migration is
required.

`GET /api/v1/manage/printer/jobs/{id}/preview` returns the stored job's
`document` and `copies` in the standard success envelope, without re-rendering
or contacting a provider. Document pages come from the saved print content;
dimensions come from the template snapshot. Both this endpoint and the POST
workbench preview include `widthMm` and `heightMm`: receipts default to 80 mm
wide with variable height (`null`), and labels default to 40 x 30 mm.

## Offline demo data (dev/test only)

After configuring a local development/test database and applying the module
migrations, run from the repository root:

```sh
php integration/backend/bin/console app:printer:seed-dummy
```

The command refuses environments other than `dev` and `test`. It directly
persists one disabled fake account (empty credentials), two disabled devices
(receipt and 50 x 40 mm label), two usable demo templates, and two locally rendered
sample jobs. Jobs have terminal `failed` status with `local_demo_not_submitted`
and no provider order IDs; they are UI examples, not actual print attempts.
No provider APIs or credential encryption keys are used. Re-running reuses the
reserved `local-printer-demo` account, device serials, template names, and job
idempotency keys without duplicating records or overwriting existing content.
Keep the fake account and devices disabled for normal development. They may be
enabled temporarily in `dev` or `test` for the local check below, but must be
disabled again afterwards; the seed command refuses reserved records that were
changed or left enabled. Never enable them in a deployed store.

### Local end-to-end check (dev/test only)

This verifies rule execution, request snapshots, dispatch and job recording
without contacting a printer:

1. Apply migrations and run `app:printer:seed-dummy`.
2. Temporarily enable the reserved account and receipt device through the admin
   API, and point the receipt device at the test store.
3. Create store-owned rules for the triggers under test. A typical table flow
   uses production on `confirmed` with condition
   `metadata.counterSettlement` `not_exists`, and settlement on `paid` with
   `metadata.counterSettlement` `equals true`, both using the demo receipt
   template.
4. Create confirmed orders bound with `metadata.counterUuid` (payment is not
   required), merge the table's confirmed orders, then pay the merged order with
   the mock gateway.
5. Run `app:printer:dispatch-orders`. Expect one request per confirmed source
   order, one for the paid merged order, and none from the merged order's own
   confirmation. Because the demo credentials are empty, each request produces a
   `failed` job with `missing_credentials`.
6. Paying the merged order does not close the table. Ending the counter session
   requires every bound order to be `completed`, `cancelled`, `refunded` or
   `merged`.

Disable the demo account and device after the check.

## Admin integration

### Print reconciliation

**Printer management → Print reconciliation** is read-only: it does not enqueue,
send, refresh provider status, or modify any database row. It uses the existing
Trade order, Store lifecycle, print request, and print job records and needs no
schema migration. The board filters by store, receipt/label, and inclusive order
creation dates in the backend timezone. It evaluates at most 31 days and 1,000
store-bound orders per request and rejects overly broad scopes; orders without an
verifiable Store lifecycle are outside this print flow. Counts are job copies, not
physical pages, and dates filter the orders, not the jobs.

- **Confirmed match:** all recorded expected copies have a provider-confirmed
  job, with no detected differences. `submitted`, `submitting`, `unknown`, and
  requests still in flight are not proof of printing.
- **Needs review:** the output is unresolved, a job cannot be attributed to a
  unique request, or a replay of current rules suggests absent requests. Rule
  replay uses current order/product/template data; there is no historical record
  of which rules did not enqueue. Estimates never add to the confirmed shortfall.
- **Underprint / overprint:** a known request fell short, or confirmed matching
  jobs exceeded the recorded copies. Copies are reconciled per request, so an
  extra ticket never cancels out an unrelated missing ticket. Both differences
  can appear on the same order. Known staff manual requests are separate intent.
- **No print recorded:** no existing request or job was found and no applicable
  current-rule estimate flagged a gap. This is not proof that nothing was due.

The dispatch key joins an original job directly to its request. An additional
job with a trusted rule/Trade reference matches only a unique request with the
same device, copies, and immutable template and data snapshots. Ambiguous jobs
are shown separately. Historical reprints without a rule reference and ad-hoc
jobs are not attributable. The detail links to the original order and job
records; it does not prove that a correctly formatted physical ticket was
collected. A fixed type only shows evidence attributable to that type; choose
**All print types** to see untyped records.

Administrators use `GET /api/v1/manage/printer/order-audit` (`store`, `kind`,
`from`, `to`), `GET /api/v1/manage/printer/order-audit/{orderUuid}` (optional
`kind`), and `GET /api/v1/manage/printer/order-audit/stores` (optional `q`). The
overview returns `items`, inclusive date bounds, and `timeZone`; the detail
additionally returns order item summaries, recorded rule groups, and job links.
Invalid filters or excessive result scopes return `422`.

### Staff printing and administration

Store employees can manually queue an order through the scoped
`GET /api/v1/store/{storeUuid}/operations/print-options` and
`POST /api/v1/store/{storeUuid}/operations/trade-orders/{tradeOrderUuid}/print`
APIs with active membership and the separately assigned `store:order:print`
grant. They select a configured rule that includes the `manual` or `confirmed`
event; the backend builds trusted order data and queues immutable requests under a durable
command UUID. The existing dispatcher
submits them; acceptance never proves physical output. See the
[manual printing contract](../../../docs/contracts/store-console-operations.md#manual-order-printing)
for payloads, limits, retry semantics and permission setup. This does not connect
the Store Console UI or expose administrator/provider APIs to staff.

The same grant can inspect store-owned jobs with the Core list/detail lifecycle
under `/api/v1/store/{storeUuid}/print-jobs`, read the stored preview document
at `/{id}/preview`, and reprint through the existing administrator reprint
service at `/{id}/reprint`. See the
[print job contract](../../../docs/contracts/store-console-operations.md#print-job-inspection-preview-and-reprint).
Reprint is a new job from the immutable snapshots and is submitted immediately;
it does not add a command receipt or retry layer.

The admin menu uses the project's EasyAdmin entity configuration for accounts,
devices, templates, and jobs. Device creation uses the standard CRUD create
form and API lifecycle; the backend registers the device with Xpyun before
persisting it. Device status refresh, preview, and print submission/status use
dedicated actions. Preview never submits a print job.

Template create and edit forms include a business-owned visual/JSON designer:
labels use free positioning and printer-supported resizing; receipts use ordered
blocks, alignment, emphasis and columns. Both edit the existing `definition`,
without converting legacy commands or dropping unknown properties. See the
[designer contract](../../../docs/contracts/printer-template-designer.md) for
draft validation, synchronization, history and preview limitations.

Sample data is not part of the stored template. The designer has an editable,
in-memory sample for automatic previews. The separate paper preview action
owns an editable sample JSON that is saved in the browser and can be restored to
the bundled default. Save-time rendering is only performed when an API client
explicitly supplies `sampleData`; otherwise the template is stored as supplied
and the preview or dispatch render is the validation step. Live printing always
uses order data, not this sample. No database migration is needed for sample data.

Account and job dialogs use labeled forms, loading guards and separate
error/result alerts. Job templates are filtered to match the selected device
kind; without enabled devices, templates can still be previewed locally. The
preview and submit handlers unwrap the shared request helper's `data` envelope.
Disabled devices/accounts cannot be queried for provider status, and toolbar
refresh skips disabled demo devices. Job status refresh queries the jobs currently
shown on the list page, skips an individual provider/query failure, continues with the
remaining jobs, and refreshes the list afterwards. Live submission requires confirmation.
A provider `false` result means not printed yet and leaves the job pending; it is
not treated as a printing failure. A provider response that the order no longer
exists is saved as a terminal `order_not_found` failure and is not queried again.
Status queries require an enabled device and account and share a short cooldown
through the application cache. The scheduled `app:printer:refresh-jobs` command
also refreshes submitted jobs in the background at the configured worker
interval. Provider errors retain their bounded `providerCode` without returning
credentials.
Job detail displays the saved template/data/rendered-content snapshots, while
the preview action renders the stored paper document. Jobs are immutable after
creation; deletion is allowed only for definitively failed jobs without a
provider order ID. Submitted, printed, submitting and unknown jobs remain
protected from deletion. Orders use the Trade admin lifecycle: draft orders can
be viewed, have notes/metadata edited, or be deleted; other order states are
protected from those mutations.
Printer devices can be viewed and updated in the admin (name, model, store,
label dimensions and enabled state). Their account, serial number and kind are
identity/registration data and are not editable. Devices with print-job history
cannot be deleted; deleting an unused device removes only the local record and
does not unregister it from Xpyun.

## Receipt and label layout

Layout nodes are compiled to the allowlisted commands documented in the
[Xpyun receipt and label API](https://www.xpyun.net/open/index.html). Existing
templates keep their previous output, except that `qr` on a receipt now emits
the documented `QRCODE` command instead of the label-only `QRC` command, and
receipt loops now append their item lines within one ticket instead of
duplicating a surrounding header and footer for every item. Label loops retain
their individual-page behavior. Existing saved job content is never rewritten.

- `style` (receipt only): `align` is `left`, `center`, or `right`; `width` and
  `height` are independent integer multipliers from 1 to 2; `bold` is boolean.
  `children` contain regular nodes. A terminating line break is inserted inside
  the paired alignment/size commands, as required by the provider. Size and
  emphasis are distinct: `B` enlarges text, while `BOLD` makes it bold.
- `receiptCommand` (receipt only): `value` is one allowlisted formatting tag
  (`L/C/R/N/HB/WB/B/BOLD/CB`, opening or closing, or `BR`). This preserves
  legacy stateful/unpaired commands without adding closing tags or line breaks.
  Compose literal LF characters using `text`, and dynamic content using escaped
  `field` nodes. This is not arbitrary printer markup or executable code.
- `string`: `value` combines literals and fields without executing code. A
  placeholder is `{path}` or `{path|filter:argument}`; `{{` and `}}` emit literal
  braces. Filters are `upper`, `lower`, `trim`, `truncate:N` (1-500),
  `default:text`, `money[:decimals]` (integer minor units, 0-6 decimals, default
  2, thousands separators) and `date[:format]` (default `Y-m-d H:i:s`), and they
  chain left to right. Missing paths insert an empty string; invalid paths,
  filters or unbalanced braces reject the template when it is rendered (save,
  preview or dispatch). Output is escaped like `text` and `field`.
  `columns` cells, `labelText`, `qr` and `barcode` accept the same syntax through
  a `template` property instead of `path`/`value`.
- `columns` (receipt only): `columns` contains 1-8 cells, each with `width`
  (display cells), `align`, and either `path`, a literal `value`, or a `template`
  string. Text is truncated and padded by Unicode display width before escaping.
  CJK characters occupy two cells. Total widths are capped at 96; choose widths
  that fit the physical printer (normally 32 cells for 58 mm or 48 for 80 mm
  before width scaling). Format amounts upstream or with the `money` filter;
  templates do not calculate order totals.
- `labelText`: accepts `path`, literal `value`, or a `template` string, font 1-9,
  `w`/`h` multipliers 1-10, and `r` rotation 0/90/180/270. Optional `align` computes the
  x coordinate for unrotated font 9: ASCII cells are 12 dots, CJK cells 24 dots,
  multiplied by `w`. Center/right alignment uses the configured label width
  at 8 dots/mm and clamps overlong text to x=0, matching the legacy behavior.
  Long text can still clip; physical fitting is not guaranteed.
  Set `widthMode: "legacy"` with `align` to reproduce `OrderService::labelCenterX`:
  trim only for measurement and count every multibyte code point as two
  half-cells, including accented letters. The emitted text remains unchanged.
  The default `display` mode retains Unicode display-width measurement.
- `qr`: accepts `path` or a `template` string, `size`, `errorCorrection`
  (`L/M/Q/H`). Receipts use
  `size` 0-16 (default 6) and `align` (default `center`); whitespace in receipt
  QR payloads is rejected as required by Xpyun. Labels use `size` 1-10 (default
  2), `x`/`y` and UTF-8 `QRC`. Both kinds cap content at 256 characters. Compose
  payment URLs from trusted application fields or operator-authored template
  literals; never derive them from user-supplied order metadata.

The paper preview interprets these commands without injecting HTML and renders
QR matrices locally. Fonts, line wrapping and QR sizing are approximations;
verify the target model, paper width and actual output before production use.
Preview receipt wrapping uses 32 display cells for widths up to 58 mm and 48
for wider receipts, with fixed 12-dot ASCII/24-dot CJK character pitch rather
than scaling fonts with paper width. Receipt glyph height is estimated at 24
dots with a 6-dot interline gap; line spacing and feed margins still require
model-specific physical calibration. Label fonts 1-9 use their documented dot
cell dimensions. Browser glyph shapes are not printer bitmap fonts. Receipt QR
size 0 (provider auto-sizing) is estimated using size 6 in the preview.
Mixed receipt sizes share a bottom-aligned row whose height follows the tallest
glyph box, with the interline gap added once. Enlarged cells cannot shrink to
fit: excess text wraps at the printable column boundary. Preview-only support
for `HB2`/`WB2`/`B2` uses three native cells on the enlarged axes; these tags
do not imply bold. This does not change the legacy templates or their commands.
Category filtering, promotion selection, amount calculation, payment status and
per-unit receipt dispatch remain caller responsibilities, not template rules.

### Legacy template fidelity

The local `Legacy -` templates follow `MainBundle\Service\OrderService`'s
`sendToPrinter`, `renderScene1Ticket`, `renderScene1LabelTicket`,
`renderSceneListTicket`, and `renderSettleTicket` output. Preserve their command
order, literal line breaks, punctuation and size tags; do not substitute
`BOLD` for `B`, add automatic `BR` nodes, or rewrite unpaired commands as
`style` blocks. Labels opt into `labelEnvelope: "legacy"` to preserve the
original `PAGE` envelope, indentation and absence of `SIZE`; the three `TEXT`
commands use the legacy coordinates and centering algorithm. Other labels keep
the default `sized` envelope. Omitting `SIZE` intentionally follows the old
code, not the current provider recommendation; verify label feeding on hardware.
Fields must carry legacy-formatted data (including currency, short uppercase
order numbers, and the correct names rather than annotated scene labels).
Payment URLs remain supplied data rather than a hardcoded production host.
These local template records do not migrate or rewrite existing saved jobs.

## DeliCloud protocol support

`DelicloudPrintProtocol` implements message construction and validation for the
[DeliCloud Cloud Print IoT protocol V1.9](https://doc.delicloud.com/v3/iot/print/): device-info queries, print-task
notifications, V2 task-pull messages, same-context acknowledgements, and device
information/print-progress report parsing. DeliCloud's documented flow is
device-to-cloud messaging: the device pulls converted HTTPS print files and
reports progress. This codec deliberately does not claim to submit jobs: MQTT/
HTTP platform transport, DeliCloud application-side task conversion/file upload,
application credentials, and platform test-environment access are not part of
the supplied protocol page. The current EasyAdmin print-submission operation
remains Xpyun-only; DeliCloud devices are not enabled for live submission until
those integration details are available.

The Xpyun adapter exposes receipt (`print`) and label (`printLabel`) separately.
Xpyun currently documents label support for XP-T271U and XP-320B; verify the
physical model before sending label jobs. Management is currently admin-only;
store-scoped permissions and live printer render calibration remain follow-up
work. Templates can be edited through the configured CRUD lifecycle. Reprints
create a new job from the immutable stored snapshot after explicit frontend
confirmation; `unknown` and `submitting` jobs are rejected to prevent
accidental duplicate output. A reprint uses a fresh provider idempotency key
and the source copy count, and requires the source device and account to be
enabled.
