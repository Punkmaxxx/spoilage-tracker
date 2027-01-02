# Spoiled Rotten — cloud apps (Cloudflare Worker + D1)

**Architecture invariant:** CoPOS has no working inventory — it only provides sales/spoilage movement. Barcode Inventory is the real-world count source of truth; Spoilage Tracker mirrors shelf/back lots. CoPOS QOH/count snapshots are reference checks; Qty (QOH) is unchecked by default on CoPOS item import.


One Cloudflare Worker + D1 backend serving two apps on **https://spoiled-rotten.date**:

| URL | App |
|---|---|
| `/` | landing page linking both apps (shared login session) |
| `/spoilage/` | **Spoilage Tracker** — expiration-date & incoming-stock log; Delivery check-in + Inventory check modes, **“Confirm this is all the stock”** inventory-check dialog, **merged shelf/backstock listing** (one row per product+expiration date, `S n · B n` split, shared note column; separate rows only for different date lots), **Details…** modal listing shelf/backstock lots with per-lot actions + shared note editor, **admin-only Audit stock…** quick recount (no wizard), **deep link** `?inventory_check=UPC&shelf=S&backstock=B&total=N` prefilled from Barcode Inventory audit overrides that mirrors shelf/backstock/total stock onto Barcode Inventory (absolute parity for checks, deliveries, edits, throws, deletes, undo, audit stock and desktop sync), thrown-away popup with strikethrough rows and remaining stock, color-coded 7-day week report with red flags, admin report recipients + Send email, **Undo changes…** per-user last-10 multi-select query modal, mobile browser gets camera barcode scanner + mobile card/bottom-sheet layout |
| Shared UI parity | Both `/inventory/` and `/spoilage/` mirror the desktop suite: compact title+subtitle headers with stats pill and **Theme: System / Light / Dark** selector (shared palette + readable dark contrast, persisted `spoil_theme_v1`); grouped dropdown toolbars in desktop order (`Databases ▾ / Sync ▾ / Product ▾ / Tools ▾ / Categories ▾ / Audit ▾` and `Entries ▾ / Email ▾ / Data ▾`), with **Populate from CoPOS…** under **Tools ▾**; quick-filter chips with match count; search-row **Category:** bulk setter + **Bulk ▾ → Set category** list, manual add, +1/−1 Qty and Reset audit marks; **Export selected** CSV/JSON; collapsible bottom **Activity Log** (Show log / Hide log, persisted per app); `/spoilage/` painted **expiration dashboard cards** (next-7-day unit bars, red-flag card, waste trend; clicks filter the list) and Ctrl/Shift multi-select rows with bulk **Thrown away selected**, **Delete selected**, **Export selected**; mobile card/table layouts force `width/max-width:100%` containment and ellipsis on overflowing cells so long titles never widen the page or desktop-size dialogs; shell `spoiled-rotten-shell-v75`. Shared helpers live in `public/ui.js`. |
| Shared workflow UI | **Inbox / Tasks / Access log / Users** header actions on both `/inventory/` and `/spoilage/` (`public/workflow.js` + `workflow.css`): unread badge, assignable tasks with notes and `@mentions`, activity feed, **admin-only Access log** (site access + global changes, filters/search), admin user/role/email/per-aisle permission editor; restricted users see only assigned aisles. |
| `/inventory/` | **Barcode Inventory** — labeled aisle databases, scanner (including phone camera on mobile browsers), per-database persistent lookup queue, SRP/Cost/Vendor fields + shelf/back stock split with recount warning, Audit lost tags (amber missing tags) / Audit product catalog (green new rows) & Audit inventory modes (own toolbar row; **Override stock count** confirm dialog + Spoilage dated-stock conflict prompt + deep link to Spoilage check), two-section Anomalies popup (**Missing tags** / **New items**), **Undo changes…** per-user last-10 multi-select query modal, **All databases** read-only combined view (Database column, combined stats, search/sort/export), **checkbox-only selection**, **multi-select bulk +1/−1 quantity, Move to another aisle database + discontinued changes, delete and re-lookup**, **Manage categories…** rename/delete dialog, product edit modal with **Save changes** (stay open) and **Save & close**, **Data quality…** report modal (duplicate UPCs, missing vendor/cost/category, GS1 validation, keeper fill / move / confirm-remove guided actions, bulk enrichment source+fields+scope preview/apply that never overwrites existing values), Sync Data modal (additive push/pull/merge or local wipe & refresh), 30s multi-user auto-refresh, online lookup, inline category picker on laptop; compact phone cards (plain-text category) + read-only scrollable Table mode; desktop table shows sortable **SRP, Cost, Vendor** with fixed compact columns (Size 92px, SRP/Cost 52px, Vendor 76px, Product flex; 1600px max-width) so price/cost/vendor stay visible at 1280/1440; **Populate from CoPOS…** per-product/pasted-UPC lookup with field checklist Keep existing/Fill empty only/Overwrite and normal PATCH apply; edit-dialog **Manually populated** checkbox hides Found/Not found highlight (neutral Manual status); unknown/not-found products are hidden by default and isolated via **Product ▾ → Show not found products (N)** / **Not found (N)** quick chip with unknown-last sorting (both catalog audit modes show all); product edit dialog omits legacy Allergens/Ingredients/Nutriment JSON inputs (values remain stored/exported/synced) |
| `/api/*` | REST API, auth, and sync endpoints |

Both apps share one password session (`APP_PASSWORD` Worker secret), one D1
database, and one reference catalogue: products added in `/inventory/` are
immediately visible to `/spoilage/` through the `reference_products` view.
Spoilage Tracker is an extension of the scanner inventory: its stock-changing
operations mirror the remaining shelf/backstock/total units onto the matching
`inventory_products` row (`shelf_stock`, `back_stock`, `quantity_on_hand`) so
both inventories stay in absolute parity. **Exception:** the web-only **Back-stocker** mode moves stock between spoilage shelf/backstock lots without changing totals or touching `inventory_products` — see the Back-stocker bullet below.

- **Deployed 2026-12-28 (local↔web feature/UI parity wave):** Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v71`** (slim shell **`groceryslim-shell-v20`**). `/inventory/` adds bulk category controls in the search row (`#bulkCategorySelect`, `Bulk ▾ → Set category` list), manual **+ Add product…** modal + `POST /api/inventory/products` (`handleCreateProduct`), desktop-congruent menu order with **Populate from CoPOS…** under Tools, +1/−1 Qty, and **Reset audit marks**; `/spoilage/` Data menu separator and thrown-away group count aligned; `/co-pos/bridge/` labels/default semantics aligned (`Create new items` off default, `Preview import`, `Apply daily movement`, **Auto-map new**, **Edit selected mapping…**); `/co-pos/sim/` gains desktop reports (movement/returns/missing-cost/on-sale), movement/TLOG exports, sale/location imports, merge items/categories, replace text, 8.9 price/sale processing, JSON backup download, disk usage, item count, department list, desktop-congruent menu labels and scope pages. Live verified `/api/health` 200, `/sw.js` v71, inventory/bridge/sim markers, unauth new endpoints 401. Tests web **155/155** (new `tests/copos-sim-parity.test.mjs`), inventory Qt **194/194**, staging inventory **194/194**; no D1 migration. Reload open tabs for shell v71.
- **Unknown-product quick add handoff (2026-12-30 — latest):** **Open Barcode Inventory** from the unknown-product dialog (`/inventory/?add=<UPC>`) now opens `#quickAddModal`: a database dropdown starting at **Select database…** with **Add product** disabled until a database is chosen, a confirmation dialog (`Add product <UPC> to database "<label>"?`), then a qty-0/no-details placeholder add (`POST /api/inventory/products`) that queues an online lookup (`inventory_lookup_queue` on `lookup_status !== 'found'`), switches to the chosen database, and keeps the new row visible until its lookup result can be seen — never opening `#manualAddModal` or the product edit modal. Requires `canCreateProducts` + `canWriteInventory` and a writable aisle. Web tests **168/168**. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v82`**, `/api/health` 200, live `/inventory/` has `quickAddModal`/`quickAddDb`/disabled `quickAddSaveBtn` and `openQuickAddModal`/`submitQuickAdd`, unauth POST products 401; no D1 migration. Reload open tabs for shell v82.
- **Unknown-product dialog + per-user permissions (2026-12-30):** 404 product scans now open `#unknownProductModal` with the exact Barcode Inventory App guidance and **Open Barcode Inventory** (→ `/inventory/?add=<UPC>`, quick-add database chooser, disabled without `canCreateProducts`) / **Cancel**; `/inventory/` supports `?add=`. Users get a 27-permission catalog with Admin/Manager/Staff/Read-only presets plus per-user overrides stored in `users.permissions` (migration `0024_user_permissions.sql` applied remote); `/api/session`/login return effective overrides; `/api/workflow/users` GET/POST/PATCH manage them with permission catalog/defaults and a last-Manage-users guard; server handlers enforce create/remove/reset/metadata/audit/price-batch/category-change permissions. Web tests **167/167** (new permissions + dialog/deep-link UI tests). Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v81`**, `/api/health` 200, live `/spoilage/` contains the dialog markup/labels; no production data rows written. Hotfix v81 fixes a JS parse error in `public/inventory/app.js` qty-minus tooltip (v80); all live public/src JS pass `node --check` and live `/inventory/` renders the sign-in view.
- **Alphabetical database dropdowns (2026-12-29):** every web database list/meta query now sorts labels case-insensitively (`ORDER BY label COLLATE NOCASE` for `/inventory/`, data quality, bridge catalog, app-source/sim, users/workflow/sync; `ORDER BY source COLLATE NOCASE` for `/spoilage/` meta labels), so every dropdown/scope/source picker is A–Z regardless of `sort_order`. Web tests **163/163**. Worker **`redacted-id`**, shell unchanged **`spoiled-rotten-shell-v79`**; `/api/health` 200; no D1 migration.
- **Default-new check + aisle-first duplicate keeper (2026-12-29):** movement `buildDefaultNewItems` now also checks scale-style PLU cross-check aliases for existing zero-padded unmatched products (both directions), so a UPC already in any aisle database (even out of update scope) is never added to Default as new; data quality `analyzeProducts` adds `keeper_slug` that prefers a real aisle database over `Default` (then stocked/most complete/higher qty) and the inventory duplicates table uses it before row 0. Web tests **163/163**. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v79`**; `/api/health` 200; no D1 migration. Reload open tabs for shell v79.
- **Negative stock in every database (2026-12-29):** daily movement preview/apply matching (`src/copos_daily_movement.js::pickProduct`, client `public/co-pos/lib/daily.js`) now prefers a non-`default` database over a stale Default duplicate (after `qty > 0`, before title/qty ties), so movement updates the sorted aisle row and can drive every database negative (`quantity_on_hand`/`shelf_stock` negative, `back_stock` 0, shelf first then backstock); unmatched numeric UPCs still auto-add to Default for manual sorting. Web tests **161/161**. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v78`**; `/api/health` 200; no D1 migration. Reload open tabs for shell v78.
- **Daily movement shelf-first split (2026-12-29):** CoPOS daily movement preview/apply (`src/copos_daily_movement.js`) now reads tracked Spoilage stock-lot shelf/backstock totals per UPC (excluding `entry_mode='spoilage'` markers) and, when they match the inventory total (e.g. after Back-stocker moves), uses that current split: sold/spoiled units come out of shelf stock first and then backstock, writing the same split to `inventory_products` and reconciling Spoilage lots. Falls back to the inventory row split shelf-first otherwise. Web tests **160/160**. Worker **`redacted-id`**, shell unchanged **`spoiled-rotten-shell-v77`**; live verified. Reload open tabs for shell v77.
- **Back-stocker web-only mode (2026-12-29):** the `/spoilage/` mode toggle adds a third **Back-stocker** button (`#modeBackstockBtn`) that hides the normal toolbar/filters/dashboard/table/activity for a stripped `#backstockPanel`: scan a UPC, see **Shelf now** / **Backstock now** / **Total · fixed**, type the answer to **How many did you stock on the shelf?** (`#bsMoveInput`, 1–Backstock available — the preview shows Shelf and Backstock before → after so the total stays constant), then press the full-width blue **Stock N on shelf** button. It calls `POST /api/expirations/backstock-move` with `move: N` (`handleBackstockMove`, FEFO lot moves: whole lot changes location, partial lot splits preserving note/source/entry_mode/thrown_away; idempotent `op_id`; `base_shelf`/`base_backstock` 409 checks; returns updated `entries`, `inventory_changed:false`) and records undoable history (`backstock-move`, undo skips inventory sync). **Barcode Inventory numbers are never modified in this mode**; requires a connection. Header chrome collapses; 390px phone layout fits without overflow. Web tests **159/159**. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v77`**; live verified. Reload open tabs for shell v77.
- **Mobile inventory-check UX (2026-12-28 — updated):** on phones, the Inventory-check total step puts **Back** (left) + **Cancel check** (right) on one row with the full-width blue **Continue** button below, and the lots step puts **Remove last** (left) + **Cancel check** (right) on one row with the full-width blue **Add lot** button below. Exactly one Cancel check is visible per step (footer Cancel check hidden on those mobile steps via `#checkModal[data-step]`; desktop keeps only the footer Cancel check). The spoilage toolbar mode toggle is again two buttons (**Delivery check-in** / **Inventory check**) instead of a `<select>`. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v73`** (slim **`groceryslim-shell-v20`**); web tests **156/156**; live verified. Reload open mobile tabs for shell v73.
- **Mobile inventory-check UX (2026-12-28):** on phones, the Inventory-check total step now puts **Continue** as a full-width blue button at the bottom of the card; **Back** sits above-left and a mobile-only **Cancel check** sits above-right; desktop keeps the original Back + Continue row. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v71`** (slim **`groceryslim-shell-v20`**); web tests **155/155**; live verified. Reload open mobile tabs.
- **Deployed 2026-12-28 (PLU reference prefix cross-check + PLU linking across CoPOS imports):** Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v69`** (slim shell **`groceryslim-shell-v18`**). Zero-padded local UPCs now also translate scale-style trailing-digit PLU references (`000000800235 → 80023`, `000000506670 → 50667`; significant 4/6/8-digit forms drop the final digit) in addition to last-3–6-digit/full-stripped candidates. Shared helpers updated in `public/co-pos/lib/format.js` (`pluCrossCheckCandidates`/`pluCrossCheckCanonicalKeys`) and `src/copos_daily_movement.js`; `handleBridgeLookup` (Populate from CoPOS) returns `match_method: "plu_suffix"` and the Populate modal labels it **PLU cross-check** with CoPOS code; bulk `plan.js` imports, `compareCounts`, Amend CoPOS DB and simulator code candidates resolve the same prefix; daily movement preview/apply matches padded local rows by PLU so sold PLU rows update the local UPC and are not added to Default. Live verified read-only: `GET /api/copos/bridge/lookup?upc=000000800235&db=cheese-island` → matched / `plu_suffix` / `80023` GEORGES MILL MILLSTONE WASH RIND; `000000506670` → `50667` APRICOT RESERVES; authenticated daily preview for both PLU rows matched `000000800235`/`000000506670` with `default_new: 0`; no production rows written. Tests web **151/151**, copos-bridge **68/68** (+ integration 1 = 69), copos-sim **43/43**, bridge Qt **42/42**. No D1 migration. Reload open tabs for shell v69.
- **Deployed 2026-12-28 (Automatic Default capture for new movement UPCs):** Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v68`** (slim shell **`groceryslim-shell-v17`**). `/co-pos/bridge/` daily movement preview now computes new unmatched numeric UPC/PLUs against the full cloud catalog and shows **New items → Default (N)**, `#dailyAddDefault` **Add new UPCs to Default** (default checked), per-row **add to Default** pills and meta text; preview returns `totals.default_new`, `default_new_items` and `entries[].default_new`. Apply inserts the pending rows into the cloud `default` database (creating the registry row if needed), records this period's applied quantities on those new Default rows (idempotent re-import), includes counts in the apply summary/notice, and returns `default_new`/`default_added`/`default_items`; `add_new_default:false` opts out. Desktop Qt/Tk daily movement and legacy 18-column movement import add the same Default rows to `databases/default.db` with preview counts and default-on checkboxes; CLI `import-daily-movement` adds `--no-default-new` and prints the count. Live verified: `/api/health` 200, unauth preview 401, `/sw.js` v68, `/co-pos/bridge/` contains `dailyAddDefault`, `/co-pos/bridge/app.js` contains `defaultTxt`/`default_new`, `/co-pos/lib/daily.js` contains `buildDefaultNewItems`; authenticated fixture preview (`db_slugs:["default"]`) returned `totals.default_new=4` with per-entry flags; no production rows written. Tests web **147/147**, copos-bridge **66/66** + integration 1, bridge Qt **42/42**, spoilage Tk **72/72**, Qt **59/59**, suiteqt **54/54**, staging **386/386**, slim web **110/110**. No D1 migration. Reload open tabs for shell v68.
- **Deployed 2026-12-28 (Trash can + hidden thrown-away filter):** D1 migration **`0023_trash_retention.sql`** adds `expirations.deleted_at` (indexed; pre-migration export `prod-backup/pre-0023-trash-retention.sql`); Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v67`**. Deleting entries now sets `deleted_at` and keeps them restorable for 14 days: `GET /api/expirations/trash` auto-purges rows older than 14 days and returns `{retention_days:14, purged, entries}`; `POST /api/expirations/trash/restore` (`{id, op_id}`, `canDeleteSpoilage`) reactivates the row, bumps rev, syncs inventory stock and logs `restore-checkin`; expired/missing ids 404, staff 403. `/spoilage/` adds **Entries ▾ → Trash can…** (`#trashBtn`), `#trashModal` with multi-select `#trashRestoreBtn`, and a default-off persisted **Thrown away (N)** quick filter (`#chipThrownBtn`) that hides fully thrown-away groups (same pattern as Not found). Desktop sync carries `deleted_at` for explicit deletes and applies cloud trash tombstones locally. Live verified: `/api/health` 200, unauth restore POST 401, `/sw.js` v67, `/spoilage/` has `trashBtn`/`trashModal`/`chipThrownBtn`, `/spoilage/app.js` has `openTrashModal`/`applyTrashRestore`/`isThrownAwayGroup`, token `GET /api/expirations/trash` returns `retention_days: 14, purged: 0, entries: []`; no production rows created. Tests web **147/147** (new Trash lifecycle/sync and hidden thrown tests), spoilage Tk **72/72**, spoilage Qt **59/59**, suiteqt **54/54**, staging **386/386**; slim web **110/110**.
- **Deployed 2026-12-28 (Short-dated delivery warnings + urgent admin tasks):** D1 migration **`0022_short_date_flags.sql`** adds `expirations.short_dated` (pre-migration export saved in scratch); Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v66`**. Delivery check-in for expirations ≤8 days away shows the red all-CAPS `#shortDateModal` warning (`#shortDateContinueBtn`/`#shortDateCancelBtn`); continuing saves with `short_dated = 1`, populates the separate `#shortDateBanner` section, and creates the urgent receiving task `Contact vendor for credit, investigate short-dated products` with all active admin users included (`@mentions` + notifications) and the aisle `db_slug`. `POST /api/expirations` dual and legacy paths return `short_dated`/`task` when triggered; `/api/report` returns `short_date_flags`; daily email text/HTML includes the short-date section; desktop↔D1 sync carries `short_dated`. Live verified: `/api/health` 200, unauth `POST /api/expirations` 401, `/sw.js` **v66**, `/spoilage/` has `shortDateBanner` + all-CAPS warning, `/spoilage/app.js` has `promptShortDateWarning`/`shortDateItems`. Tests web **144/144**, spoilage Tk **66/66**, spoilage Qt **57/57**, suiteqt **54/54**, staging **384/384**; slim web **107/107**, slim `.deb` 0.2.1 sha256 `9d2ee020cd292e68403309202a215072426d19233c48544ebfd111393edf3d8a`. Shell v66.
- **Deployed 2026-12-27 (Dual shelf/backstock delivery check-in):** Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v65`**. `/spoilage/` delivery modal shows **Shelf stock** (`#entryShelfQty`) and **Backstock** (`#entryBackQty`) together in `#entryDeliveryFields` (no location dropdown for new deliveries; editing keeps `#entryEditFields` qty/location). `POST /api/expirations` accepts `{shelf, backstock}` and atomically inserts one `delivery` lot per non-zero location, records per-lot history + one activity log, syncs Barcode Inventory stock once, and returns `{entries, entry, inventory, upc, shelf, backstock}`; legacy `{quantity, location}` requests still work unchanged. Offline delivery queues shelf/backstock POST ops separately (`offlineDeliverySave`). Live verification: `/api/health` 200, unauth POST `/api/expirations` 401, `/sw.js` **v65**, `/spoilage/` has `entryShelfQty`/`entryBackQty`, `/spoilage/app.js` has `offlineDeliverySave`. Tests web **141/141**, spoilage Tk **63/63**, spoilage Qt **55/55**, suiteqt **54/54**, staging **382/382**; slim web **104/104**, slim `.deb` 0.2.1 sha256 `c890bd8d29e429d5b634369d03e06874589cae80bc77ea0af444624a12d60aa0`, slim shell **v14**. Reload open tabs for shell v65.
- **Deployed 2026-12-27 (Movement top-10 preview + negative inventory exposure):** Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v64`**. `/co-pos/bridge/` adds `#dailyTopWrap` rendering `top_products` from daily-movement preview/apply (`dailyMovementTopProducts`/`movementTopProducts` in `public/co-pos/lib/daily.js`): top 10 report products by Qty Sold (legacy movement by 6-month units) shown before import, including unmatched rows. Daily movement target is now `current − deltaSold − deltaSpoiled` with **no clamp at zero**: preview returns `negative_rows`/`negative_units`, apply returns `negative`/`negative_items`; negative rows split as shelf = target, back = 0. `/inventory/` and the inventory APIs accept signed whole-number stock fields, add the **Negative (N)** quick-filter chip, red `.stock-negative` quantity cells, and signed edit/bulk inputs; `handleSyncInventory`/`handleSyncInventoryAdd` preserve negative stock with the same split. Live verification: `/api/health` 200, unauth daily preview/state 401, `/sw.js` **v64**, `/co-pos/bridge/` has `dailyTopWrap`, `/co-pos/lib/daily.js` has `dailyMovementTopProducts`, `/inventory/` has `chipNegativeBtn`, `/inventory/app.js` has `stock-negative`. Tests web **139/139**, spoilage Tk **61/61**, spoilage Qt **53/53**, suiteqt **54/54**, copos-bridge **65/65** + integration 1, bridge Qt **41/41**, inventory Tk **179/179**, Qt **194/194**, staging **380/380**. Reload open tabs for shell v64.
- **Deployed 2026-12-27 (CoPOS daily movement import → sales/spoilage stock + daily movement numbers):** Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v63`**. Main D1 migration **`0021_copos_daily_movement.sql`** applied (`copos_daily_movement_reports`, `copos_daily_movements`, `copos_daily_movement_applied`; pre-migration export saved in scratch `prod-backup/pre-0021-copos-daily-movement.sql`). `/co-pos/bridge/` Import adds **4. Apply daily movement (sales & spoilage)** for CoPOS Option 3.21 reports (`#dailyMovementOptions`, `#previewDailyBtn`, `#applyDailyBtn`): previews server-side against selected cloud databases, then applies in 100-row chunks via `POST /api/copos/bridge/import/daily-movement` (preview endpoint `POST .../daily-movement/preview`). Matched inventory rows subtract `Qty Sold` and `Qty Spoiled` (shelf first, `shelf+back=quantity_on_hand`); Qty Spoiled is stored as `entry_mode='spoilage'` thrown-away markers for every numeric report UPC (including unmatched deli/service items) and tracked spoilage lots reconcile to the new stock totals via stock parity; all daily movement rows/report metadata stored in D1 with delta-idempotent applied quantities. `GET /api/copos/bridge/daily-movement` returns stored reports/totals/rows (`date`/`from`/`to`/`upc`/`limit`). `/spoilage/` and stock parity ignore daily markers for stock math and preserve them through inventory checks/audit/undo. Live verification: `/api/health` 200, unauth `/api/copos/bridge/daily-movement` 401, unauth preview 401, `/sw.js?x=…` **v63**, `/co-pos/bridge/` contains `dailyMovementOptions`/`previewDailyBtn`/`dailyTableWrap`, `/co-pos/lib/daily.js` 200. Tests web **136/136**, spoilage Tk **61/61**, spoilage Qt **53/53**, suiteqt **54/54**, copos-bridge **63/63 + integration 1**, copos-sim **43/43**, inventory Tk **179/179**, Qt **193/193**, staging **379/379**. Reload open tabs for shell v63.

## Current production snapshot (deployed 2026-12-24; D1 snapshot 2026-12-23)

- **Analytics Dashboard (analytics-v1 — read-only; deployed shell `spoiled-rotten-shell-v99`):** no D1 migration; `GET /api/analytics` (auth required, 401 unauth) returns period/KPIs/breakdowns/top sellers/spoilage/insights over the Barcode Inventory snapshot, active Spoilage Tracker lots, staged `copos_daily_movements` and `COPOS_DB.copos_items` + shared aliases, with optional price-sync/replenishment health blocks; `src/analytics.js` is SELECT-only and never writes inventory/spoilage/CoPOS/price/workflow/ledger rows. Web bridge **Analytics** tab (`#tabAnalytics`, `#analyticsPanel`) after Replenish adds days/category/vendor/aisle filters, CSP-safe daily revenue/units + spoilage bar charts, period compare, rollups, top sellers, spoilage/expiring lots, health/insights, JSON + Daily/Top CSV exports, and log. Pure model `public/co-pos/lib/business_metrics.js`. Tests web **203/203** (`tests/copos-analytics.test.mjs` 3 tests).
- **Deployed 2026-12-31 (Replenishment & Par Suggestions):** no migration; Worker redeployed, shell **`spoiled-rotten-shell-v93`**, `/api/health` 200, live bridge HTML Replenish markers + app.js syntax OK, unauth `/api/replenishment` 401. Read-only par-v1 suggestions (lead/safety/par days, fallback par/floor, filters) over inventory+spoilage+CoPOS movement/sales/prices+aliases; vendor rollup + item table + JSON/CSV export; web Replenish tab + desktop Qt/Tk + CLI `replenish`; web **200/200**, copos-bridge **93/93** + integration 1 + Qt **51/51**.
- **Deployed 2026-12-31 (Scenario Lab):** D1 migration **0028_scenario_lab.sql** applied to `spoilage-tracker-db` (`scenario_lab_runs` + indexes verified; 33 tables total), Worker redeployed, shell **`spoiled-rotten-shell-v90`**, `/api/health` 200, live bridge HTML Scenario Lab markers + app.js syntax OK, unauth scenario GET/runs/preview 401. Read-only linear-v1 what-if projections over inventory+spoilage lots+CoPOS velocity/prices+aliases; web Scenario Lab tab (preview/save/shared runs/load/delete/JSON/CSV); desktop Qt/Tk Scenario Lab preview/export + CLI `scenario`. web **197/197**, copos-bridge **91/91** + integration 1 + Qt **50/50**.
- **Deployed 2026-12-31 (Unified Operations Ledger):** D1 migration **0027_ops_ledger.sql** applied to `spoilage-tracker-db` (`ops_ledger` table + indexes; verified), Worker redeployed, shell **`spoiled-rotten-shell-v89`**, `/api/health` 200, live bridge HTML Ops Ledger markers + live app.js syntax OK, unauth `/api/ops-ledger` and `/sync` 401. Real-time activity_log dual-write + idempotent backfill of price/daily movement/amend/provenance/workflow/category-change facts; web Ops Ledger tab (filters, summary, pagination, CSV/JSON export); desktop Qt/Tk local audit preview + CLI `ops-ledger`. web **194/194**, copos-bridge **89/89** + integration 1 + Qt **49/49**.
- **Deployed 2026-12-31 (Data-Quality Work Inbox):** D1 migration **0026_data_quality_inbox.sql** applied to `spoilage-tracker-db` (task source/dedupe columns + `data_quality_dismissals`), Worker redeployed, shell **`spoiled-rotten-shell-v88`**, `/api/health` 200, live bridge HTML Work Inbox markers + live app.js syntax OK, unauth inbox/sync 401. Web Work Inbox tab pushes idempotent tasks into shared workflow inbox (assignee, priorities, done respected, dismiss/restore); desktop bridge Qt/Tk Work Inbox preview + JSON/CSV export; CLI `data-quality`. web **191/191**, copos-bridge **87/87** + integration 1 + Qt **48/48**.
- **Deployed 2026-12-31 (Shared Mapping Registry):** D1 migration **0025_mapping_registry.sql** applied to `spoilage-tracker-db` (5 tables: settings/categories/locations/aliases/provenance), Worker redeployed, shell **`spoiled-rotten-shell-v87`** (SW adds `/co-pos/lib/registry.js`), `/api/health` 200, live Registry tab markers + app.js syntax OK, new route unauth 401. Category mapping now shared centrally; aisle/location map feeds CoPOS item Location; PLU aliases augment matching; field provenance tracked; legacy browser mapping migration + JSON import/export. web **188/188**, copos-bridge **85/85** + integration 1 + Qt **47/47**.
- **Deployed 2026-12-31 (Count Reconciliation + Price Sync tabs):** Worker redeployed, shell **`spoiled-rotten-shell-v86`**, `/api/health` 200, live `/co-pos/bridge/` Counts/Price Sync panels/markers + JS syntax OK, new `counts_reconcile.js`/`price_sync.js` 200, unauth counts source/export + price-sync/export endpoints 401. Counts tab reconciles cloud CoPOS counts with inventory + Spoilage lots (reason-gated apply with stock-parity mirror); Price Sync audits SRP/cost/sale drift and stages CoPOS → inventory drift as a draft price batch while building IPTMP001 for inventory → CoPOS. web **184/184**, copos-bridge **82/82** + integration 1 + Qt **46/46**; no D1 migration.
- **Deployed 2026-12-31 (Daily Close + Sell-By Risk tabs):** Worker redeployed, shell **`spoiled-rotten-shell-v84`** (adds `/co-pos/lib/sell_by.js`), `/api/health` 200, live `/co-pos/bridge/` tabs/markers + new JS `node --check` clean, unauth `/api/copos/bridge/daily-close/source` and `/api/copos/bridge/sell-by-risk` 401. Bridge now pulls cloud simulator sales for a date range into the idempotent daily movement path with a Qty Spoiled reconciliation table, and serves a read-only sell-by risk report joining CoPOS velocity, inventory stock and spoilage lots. web **179/179**, copos-bridge **79/79** + integration 1 + Qt **44/44**; no D1 migration.
- **Deployed 2026-12-31 (CoPOS 4.4 reference screens/Controller key commands + daily movement export + App↔CoPOS audit + spoilage expiry export):** Worker redeployed, shell **`spoiled-rotten-shell-v83`** (SHELL adds `/co-pos/lib/reference.js` + `/co-pos/lib/reconcile.js`), `/api/health` 200, live sim/bridge pages and new JS `node --check` clean, unauth `/api/copos/sim/report` 401. Local Qt/Tk + web simulators share identical key commands (`F10` Help, `.v` Version, `.o` export filenames, `ON` signed-on/status, `13`/`controller`/`Ctrl+Alt+F2` Controller, `.q` logout), 33 public reference pages, **3.21 Daily Sales Movement** report/export (`DAILYMOVEMENT.TXT`, 43 columns consumed by bridge `parse_daily_movement_report`; App mode report explains no sales, export 403) and **10.10 App↔CoPOS Catalog Audit** (exact + PLU aliases; app-only items, CoPOS-only/movers, cost/SRP/description mismatches). Bridge catalog now attaches spoilage-derived `expiry_days` (expiry − recorded date, excluding `spoilage` markers) and exports it into CoPOS `Default # Expiration Days` with mapping fallback; local bridge has the same feed. Tests web **173/173**, copos-sim Tk **47/47** + Qt **40/40**, copos-bridge **74/74** + integration 1 + Qt **42/42**; no D1 migration.
- **Deployed 2026-12-27 (Barcode Inventory audit split — Audit lost tags / Audit product catalog + split Anomalies):** Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v62`**. `/inventory/` Audit menu now has **Audit lost tags** (`#auditLostBtn`) and **Audit product catalog** (`#auditProductBtn`) mutually exclusive modes: lost tags marks known catalog items seen locally (unknown UPCs skipped; unscanned rows amber missing tags); product catalog ignores existing UPCs and adds new UPCs once (`audit:true`, green highlights + queued lookup). **Audit inventory** stays mutually exclusive with both. `#anomaliesModal` is split into **Missing tags** and **New items** sections (`#anomaliesMissingSection`/`Body`, `#anomaliesNewSection`/`Body`) with counts, hints and tables. Desktop Qt/Tk parity (two buttons, split `AuditAnomaliesDialog`, live/offline scan replay, separate marks) and contract `tests/ui-parity.test.mjs` updated. Tests **130/130**; live `/sw.js?x=…` v62, markers present, `/api/health` 200, unauth state 401; inventory Qt **193/193**, Tk **179/179**, staging **379/379**. Reload open tabs for shell v62.
- **Deployed 2026-12-26 (Inventory override → Spoilage stock parity):** Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v61`**. Browser-session inventory stock changes now reconcile D1 Spoilage lots: `reconcileSpoilageStockFromInventory` (`src/stock_parity.js`) preserves expiry dates/notes (FIFO decreases, latest-lot increases, `9999-12-31` placeholders only for `reconcile_spoilage: true` audit overrides on untracked UPCs); `/inventory/` audit override PATCHes include `reconcile_spoilage: true` and use returned `spoilage` totals so it closes without an extra prompt; offline/force PATCHes carry the flag; scans/edits/bulk quantity mirror already-tracked UPCs for session auth; token-auth requests skip the server mirror (desktop updates its local `spoilage.db` and syncs with `skip_inventory_mirror: true`). `handleSyncSpoilage` honors `skip_inventory_mirror` so desktop spoilage syncs do not double-write inventory. Tests **130/130** (new reconcile/placeholder/skip-mirror tests in `tests/stock-parity.test.mjs`); spoilage **60/60**, inventory Tk **179/179**, Qt **193/193**. Earlier 2026-12-25 deploy (shell v60) added `POST /api/inventory/products/quantity-batch` for desktop outbox batching + manual Sync Data pause fix.
- **Deployed 2026-12-25 (Bulk desktop outbox batching endpoint + pause fix):** Worker version **`redacted-id`**, shell **`spoiled-rotten-shell-v60`** (assets unchanged). New `POST /api/inventory/products/quantity-batch` applies up to 60 absolute stock updates in one D1 batch with per-field conflict checks, per-item `updated/unchanged/conflict/not_found/rejected` results, idempotent batch `op_id`, edit history + activity log. Desktop `CloudAgent` batches 40 leading `qty` outbox ops per request and yields to `Sync Data`'s pause between batches so manual sync no longer freezes; bulk quantity edits queue with one outbox save and skip unchanged rows. Live authenticated checks: empty batch 400, missing-product batch 200 `not_found`, unauth 401; tests **126/126** (new `inventory-bulk-qty.test.mjs`). Desktop app needs a restart to pick up the new outbox batch client.
- **Deployed 2026-12-25 (Mobile layout constrained + phone-sized dialogs):** Worker version **`redacted-id`**, service-worker shell **`spoiled-rotten-shell-v60`**. Fixed mobile inventory card overflow: `public/camera-scan.css` forces mobile table/row containment (`width/max-width:100%; overflow:hidden; min-width:0`) and `overflow:hidden !important; text-overflow:ellipsis !important` on inventory card cells so long titles truncate instead of widening the page; `public/inventory/style.css` stacks/widens Data quality controls on mobile. Live 390×844 logged-in check with 482 products: `innerWidth=390`, `scrollWidth=390`, all modals fit 390px (bottom sheets), no element past viewport; tests **124/124**. Reload open tabs for shell v60.
- **Deployed 2026-12-25 (Edit quantity in bulk from Product menu):** Worker version **`redacted-id`**, service-worker shell **`spoiled-rotten-shell-v58`**. `/inventory/` **Product ▾ → Edit quantity in bulk…** opens `#bulkQtyModal` with a native number field (`min=0 max=100000000 step=1`, prefilled when selected rows share a quantity); Apply validates then shows an extra `window.confirm` ("Are you sure you want to change the quantity on hand to N for X selected products?") before PATCHing every selected product's quantity with shelf/back adjustment. Desktop Qt matches with `BulkQuantityDialog` QSpinBox + confirmation dialog and new spin-button arrow assets. Tests: **123/123**; live `/sw.js?x=…` v58, `bulkQtyBtn`/`bulkQtyModal` in `/inventory/`, `applyBulkQuantity` marker, `/api/health` 200, unauth state 401. Reload open tabs for shell v58.
- **Deployed 2026-12-25 (Identified stat includes manually populated products):** Worker version **`redacted-id`**, service-worker shell **`spoiled-rotten-shell-v57`**. `/inventory/` header stats now count `lookup_status === "found"` **or** `manually_populated` as identified (same rule as the **Not found (N)** chip/filter), including `recomputeStats()`, Sync Data `calcSyncStats()` and server `GET /api/inventory/state` stats. Tests: **123/123**; live `/sw.js?x=…` v57, `/inventory/app.js` contains `!productIsNotFound` stat lines, `/api/health` 200, unauth state 401. Reload open tabs for shell v57.
- **Deployed 2026-12-25 (Not found hidden/view toggle + unknown-last sorting):** Worker version **`redacted-id`**, service-worker shell **`spoiled-rotten-shell-v56`**. `/inventory/` now hides unknown products (`lookup_status` not `found`, `manually_populated` off) from the normal table; **Product ▾ → Show not found products (N)** (synchronised with the **Not found (N)** quick-filter chip) isolates them for pruning, while in-flight scans and Audit catalog mode remain visible and manual-populated rows count as normal. Sorting groups unknown/no-info rows after identified/manual rows in both directions so blank titles never top the list. Tests: **122/122** (`ui-parity.test.mjs` coverage; `node --check` clean); live `/sw.js` v56, `/inventory/` HTML includes `chipNotFoundBtn`, `/inventory/app.js` includes `productMatchesQuickFilters` / `productIsNotFound`, unauth state 401, `/api/health` 200. Reload open tabs to pick up shell v56.
- **Deployed 2026-12-24 (PLU suffix cross-check for Populate from CoPOS / CoPOS Bridge):** Worker version **`redacted-id`**, service-worker shell **`spoiled-rotten-shell-v55`**. Zero-padded PLU-style UPCs with **5+ leading zeros** (e.g. `000000050128` / `000000050111`) now cross-check the **last 3–6 digits** as possible CoPOS PLU codes (`50128`, `050128`, `0128`, `128`, and `.PLU` forms) as a fallback after normal GTIN/PLU/alt matches. `src/copos_lookup.js` returns `match_method: "plu_suffix"`; the web Populate dialog labels it **Matched via PLU suffix cross-check (last 3–6 digits)**; `public/co-pos/lib/plan.js` bulk imports only use the fallback for incomplete/not-found local rows and skip ambiguous suffix collisions; `amend.js` and web simulator code candidates translate the same pattern. Verified live read-only lookup: `GET /api/copos/bridge/lookup?upc=000000050128&db=baking` → **matched / plu_suffix / CoPOS 50128 / POTATO SALAD**. Tests: **122/122** (new lookup/plan/amend coverage; `node --check` clean); live `/sw.js` v55, `/co-pos/lib/format.js` contains `pluCrossCheckCandidates`, `/inventory/copos-populate.js` contains the PLU label, unauth lookup 401, `/api/health` 200. Reload previously-open tabs to pick up shell v55.
- **Deployed 2026-12-24 (web UI parity):** Worker version **`redacted-id`**, service-worker shell **`spoiled-rotten-shell-v54`**; both `/inventory/` and `/spoilage/` now serve the shared `ui.js` (theme selector/light-dark-system, grouped dropdown toolbars, quick filters + match counts, selected-row export, collapsible bottom Activity Log), spoilage dashboard cards + multi-select bulk actions, and the simplified inventory product modal (legacy Allergens/Ingredients/Nutriment JSON inputs removed). Verified live: `/sw.js` v54, `/ui.js` 200, new HTML markers on `/inventory/` + `/spoilage/`, `/api/health` 200; no D1 migrations changed; native cron `*/15 * * * *` still deployed. Reload a previously-open tab to pick up v54.
- **Previous deployment:** Worker on `https://spoiled-rotten.date` version **`redacted-id`**, service-worker shell cache **`spoiled-rotten-shell-v53`**, native Cloudflare cron trigger **`*/15 * * * *`** (runs `scheduled()`: lookup drain, due price batches, report email schedule due gate); D1 `spoilage-tracker-db` has migrations `0001`–`0017` applied (`d1_migrations` 17 rows) plus `note` column from `0019_spoilage_entry_notes.sql` and `report_settings` table from `0020_report_schedule.sql`, both applied via `d1 execute`; CoPOS D1 `copos-tracker-db` also has amendment backup migration `0018_copos_amend_backups.sql` applied. Separate CoPOS D1 `copos-tracker-db` (`COPOS_DB`, ID `redacted-id`) holds 18,511 copied items.
- **Production D1 state (post-audit cleanup 2026-12-23):** 24 databases (23 with active products; `default` is empty), **5,095 active inventory products / 5,327 units**; data-quality report summary **93 duplicate groups (186 rows)**, missing **vendor 1,297 / cost 253 / category 978**, **4 invalid GS1** codes; 6 user accounts; spoilage active rows **15 / 136 units**. Local desktop SQLite databases match active cloud totals exactly (24 files, 5,095 active products, 5,327 units).
- **Production report schedule/list (2026-12-23):** D1 `report_recipients` now stores **4 addresses**; `report_settings` is `send_time=04:00`, `frequency=daily`, `timezone=America/New_York`, last sent date `2026-12-22`. Both scheduled daily runs and manual **Send email** send to every stored recipient (fallback `DAILY_EMAIL_TO` only when the saved list is empty). The initial two-address seed returned `sent:true`, `sent_to:2` on a live manual send and Brevo logged delivered events for both with zero bounces; desktop `spoilage-mail.json` is synced to the same 4-address / 04:00 daily schedule.
- **Tests (all green 2026-12-23):** `npm test` **112/112** (`tests/report.test.mjs` adds schedule validation/due-gate tests; `tests/report-schedule.test.mjs` adds in-memory D1 handler tests for recipient/schedule storage, due-gated daily send to all recipients, manual send, mark-sent and fallback; `tests/stock-parity.test.mjs` covers notes/audit-stock/inventory-check/sync; `tests/inventory-columns.test.mjs` adds Add-category select refresh + Move-to unit regression); desktop inventory `test_inventory` **171/171**, spoilage `test_spoilage` **57/57** (adds frequency/schedule_due + save_mail_settings + RecipientsDialog time/frequency tests), `copos-bridge` `test_copos_bridge` **55/55** (+ integration 1 = 56 total, clean under `-W error::ResourceWarning`), `copos-sim` `test_copos_sim` **42/42**. All `public/**/*.js` + `public/sw.js` pass `node --check`.
- **Latest web changes:** **Web GUI audit fixes + parity refresh** (full desktop-browser GUI pass against production fixed two `/inventory/` UI bugs: adding a category now refreshes inline row category selects immediately (`state.categories.push(res.name)` + `render()`), and bulk **Move to** updates source/destination database unit totals immediately via `trackMoved()`; regression test added in `tests/inventory-columns.test.mjs`; three stale cloud stock-parity rows were corrected to zero to match local Spoilage/Inventory, test artifacts cleaned, snapshot refreshed; shell v53; copos-bridge SQLite ResourceWarning fixed), **Report email recipients + schedule reliability** (shared D1 `report_recipients` list sends every saved address for both scheduled and manual **Send email**; D1 `report_settings` migration 0020 stores `send_time`, `frequency` — 2x a day / 1x a day / 1x 3 days / 1x week — plus `last_sent_at`/`last_sent_date`; `GET/PUT /api/report/recipients` includes `schedule`, PUT validates emails+schedule together; `POST /api/report/send-email` sends all saved recipients and records last sent; `POST /api/report/mark-sent` lets desktop/CLI SMTP sends update the shared schedule; `/api/run-daily-email` checks `scheduleDue` unless `?force=1`; native Cloudflare cron every 15 minutes is primary trigger, GitHub workflow hourly backup with dispatch force; `/spoilage/` recipients modal adds time input + frequency select with helper text; desktop `RecipientsDialog` mirrors fields and syncs cloud list/schedule when connected; shell v53; shared list now 4 recipients at 04:00 daily; production manual send verified delivered), **merged shelf/backstock listing + Details + shared notes + admin-only Audit stock** (web `/spoilage/` rows group by `(upc, expiration_date)`: one row shows `Stock` remaining, `Shelf / Back` split `S n · B n`, and a shared `Note`; different expiration dates remain separate rows. `Details…` opens `#detailsModal` listing every shelf/backstock lot with Edit lot / Throw away / Delete lot and a 1000-char shared note saved via `POST /api/expirations/note` to all lots in the date group. Admin-only `Audit stock…` (`canAuditStock`, `POST /api/expirations/audit-stock`, server 403 for non-admin) replaces that date's lots without the wizard, preserves notes, mirrors Barcode Inventory shelf/backstock/total, logs/undoes `audit-stock`. Mobile cards add note line + shelf/back cell; desktop web single-click selection updates in place so native double-click reliably opens Details), **CoPOS Bridge Amend CoPOS DB tab** (third web bridge tab; permanent cloud `copos_items` updates from ITEMS/XLSX, IPTMP pricing, movement report and sale files; preview old → new changes, field-group selection, blank protection, acknowledgement + confirm, automatic cloud backup in `copos-tracker-db` (`0018_copos_amend_backups.sql`: `copos_amend_backups`/`copos_amend_backup_rows`) before first write, backups list + admin Restore with pre-restore safety backup; chunked 500-row apply with base_rev expected checks; `src/copos_amend.js` + `public/co-pos/lib/amend.js` + bridge tab UI), **Barcode Inventory audit override + Spoilage check deep link**, **Inventory-check confirmation + absolute Barcode Inventory stock parity**, **Manually populated flag**, **Populate from CoPOS…** targeted UPC parity tool, inventory table fixed compact columns, CoPOS Bridge scope/target/safety improvements, price-batch auto-detect aisle, category parity/approval, multi-user workflow, admin-only Access log.

## Features

- **Shared multi-user cloud backend** — one Cloudflare Worker + D1 at `spoiled-rotten.date` with authenticated admin / manager / staff / read-only roles and per-aisle none/read/write/manage permissions.
- **`/spoilage/`** — delivery and inventory-check modes (final **Confirm this is all the stock** dialog before inventory-check save), **Trash can…** (14-day soft-delete restore, automatic purge after 14 days), hidden **Thrown away (N)** quick filter for fully thrown-away entries, **merged shelf/backstock listing** (one row per product + expiration date with Stock remaining, `Shelf / Back` `S n · B n` split, shared **Note** column; separate rows only for different expiration dates), **Details…** modal listing both shelf/backstock lots with per-lot Edit / Throw away / Delete + shared note editor, **admin-only Audit stock…** quick recount without the wizard, **deep-link launch** `/spoilage/?inventory_check=UPC&shelf=S&backstock=B&total=N`, absolute Barcode Inventory stock parity (including audit stock), thrown-away tracking with strikethrough, status list, 7-day color report with red flags, recipient management and immediate email.
- **Merged spoilage listing, Details notes, admin Audit stock** — `/spoilage/app.js` groups rows by `(upc, expiration_date)` via `groupEntries` (same-date shelf + backstock lots combine; different dates stay separate rows). `Details…` (`#detailsModal`) shows every Shelf/Backstock lot with per-lot actions and a shared note (max 1000 chars) saved through `POST /api/expirations/note` to every lot in the date group, shown on the table row and synced to desktop. Admin-only `Audit stock…` (`canAuditStock`, `POST /api/expirations/audit-stock`) opens `#auditModal` prefilled with current shelf/backstock totals, replaces that date's lots, preserves notes, mirrors Barcode Inventory stock, logs `audit-stock` history and supports Undo; non-admin sessions receive 403 server-side. Inventory checks preserve notes for matching dates; desktop↔D1 sync carries `note` in `base_fields` with field-level conflicts (`Note`). Mobile cards show the note line and shelf/back split. Tests: `tests/report.test.mjs` grouping/notes and `tests/stock-parity.test.mjs` note/audit/inventory-check/sync cases; desktop web single-click selection updates in place so native double-click opens Details; shell v53.
- **Barcode Inventory audit override** — web `/inventory/` Audit inventory mode opens `#inventoryAuditModal` titled **Override stock count**: entry (new overall units, current stock split, `GET /api/spoilage/stock?upc=…` dated total) → **Confirm override stock count** (current→new shelf/backstock/total and conflict warning when dated total differs/unavailable; nothing saved yet) → **Confirm override** saves and, on conflict, shows **Spoilage check needed** with **Open Spoilage check ↗** linking to `/spoilage/?inventory_check=UPC&shelf=S&backstock=B&total=N` (new tab desktop, same tab mobile). Back/Cancel/Escape/backdrop discard; next scanned UPC queues until confirmation; desktop has identical three-stage `InventoryAuditDialog`, local `spoilage_bridge.py` dated-stock reader/launcher, and locked-source stock parity.
- **Barcode Inventory absolute stock parity** — inventory check replies include `inventory: { updated, found, db_slug, db_label, shelf_stock, back_stock, quantity_on_hand, stock, before, after, rev, reason }`; create/update/delete/undo responses include the same status; desktop `/api/sync/spoilage` returns `inventory` entries for changed UPCs and updates D1 `inventory_products` after syncing lots. Missing inventory rows report `found: false` (“Barcode Inventory row not found — stock was not updated”) while the spoilage lots still save; a CAS conflict re-reads/retries and reports `inventory row changed during stock sync` rather than clobbering. Desktop writes `shelf_stock`/`back_stock`/`quantity_on_hand`/`updated_at`/`updated_by` directly into the matching local `databases/<aisle>.db` row so both binaries agree immediately, then auto-sync aligns D1. No schema migration required.
- **`/inventory/`** — labeled aisle databases + read-only **All databases** view, scanner and persistent per-database lookup queue, online enrichment and category inference, checkbox-only multi-select bulk actions (+1/−1 Qty, **Move to:** another aisle database with optional Discontinued change, Delete, Re-lookup selected), a **Manage categories…** rename/delete dialog mirrored with the desktop app, and **Data quality…** reports + enrichment previews (duplicate UPCs, missing vendor/cost/category, GS1 validation, keeper fill, move/remove guided actions, cross-aisle or external lookup source per batch, field/database scope, never overwrites existing values). The desktop table displays compact fixed-width **SRP, Cost, Vendor** columns (Vendor after Cost; Product takes remaining width; page max-width 1600px; no horizontal scroll at 1280/1440), with **Size fixed at 92px** instead of stretching; mobile cards keep SRP/Cost/Qty and mobile Table mode shows every column.
- **Report email recipients + schedule** — `/spoilage/` toolbar **Report recipients…** opens `#recipientsModal` (titled **Report email recipients & schedule**) with a one-per-line/comma recipient textarea, `#reportTimeInput` (24h, store time), `#reportFrequencySelect` (**2x a day**, **1x a day**, **1x 3 days**, **1x week**) and `#reportScheduleInfo` showing the saved `timezone` + last sent date. Saving calls `PUT /api/report/recipients` with `{emails, send_time, frequency}`; the server validates everything before replacing D1 `report_recipients` and updating `report_settings`. Schedule due logic is in `scheduleDue()` (`normalizeSendTime`, `normalizeFrequency`, `REPORT_FREQUENCY_OPTIONS`): twice-daily sends at chosen time and +12h; daily / 3-day / weekly require the chosen local store time and interval days since the previous local send date. `/api/run-daily-email` sends only when due unless `?force=1`, records `last_sent_at`/`last_sent_date`, and returns `sent:false, skipped:"not_due"` for repeated/early cron hits. Both scheduled daily runs and manual **Send email** send to **every** address on the saved list (fallback `DAILY_EMAIL_TO` only when saved list is empty); manual send also records last sent. `POST /api/report/mark-sent` records desktop/CLI SMTP sends for the same schedule. The Worker's native Cloudflare cron (`*/15 * * * *` in `wrangler.toml`) calls `scheduled()`; the data-repo workflow is hourly backup + manual dispatch with `force` default true. Desktop `RecipientsDialog` (spoilage-tracker) edits the same local time/frequency/list fields and syncs cloud list+schedule when cloud sync is connected; desktop manual SMTP uses the cloud effective list + marks sent; desktop local auto-check is skipped while cloud sync is connected to avoid duplicates. Tests: `tests/report.test.mjs` schedule validation/timezone/twice-daily due gates, `tests/report-schedule.test.mjs` in-memory D1 handler round-trips for GET/PUT recipients, due-gated daily send, manual send, mark-sent and fallback; desktop `TestMail` + `TestDesktopWorkflow` cover frequency/due/save settings and `RecipientsDialog`. Production: D1 migration `0020_report_schedule.sql` (`report_settings`), manual send delivered per Brevo events; current shared list 4 recipients at 04:00 daily; shell v53.
- **Multi-user workflow (both apps, shared backend)** — roles admin / manager / staff / readonly plus per-aisle none/read/write/manage assignments (admin all aisles; `users.aisles_restricted=0` preserves legacy role defaults until restricted). Assignable tasks (counts, markdowns, aisle resets, receiving, custom; open/in_progress/blocked/done; low/normal/high/urgent; assignee, aisle, UPC, due date, description) with claim/unclaim, staff status updates on assigned tasks, task notes + `@username` / `@"Display Name"` @mentions, admin user/email/notification editor, shared **Inbox** (unread-default list with Show read toggle; task assignments/updates/comments, mentions, edit conflicts; finished/deleted-task notifications auto-clear) + aisle-filtered **Activity**, explicit **Finished tasks** / **All tasks** filters + one-click Finished/Back-to-active toggle for completed work, **Aisle reset** task type (`planogram_reset` internal key), optional per-user Brevo email via the Worker. Server authority: `src/workflow.js` + per-aisle filters in state/data-quality/activity/history/queue/sync and write routes; shared UI `public/workflow.js` + `public/workflow.css` is loaded on both apps; desktop parity uses `workflow_client.py` + `workflow_ui.py` (**Workflow…** button, named-user sign-in cached in git-ignored `workflow-session.json` mode 0600, no password storage, last-known identity offline fallback).
- **Price batches (web + desktop parity)** — admin/manager **Price batches** workbench stages SRP/Cost changes per aisle product (manager writes only accessible aisles): draft header (title/effective date/note), lines with title/base/new/prev SRP+Cost snapshots, draft add/remove with `base_rev` CAS, admin approve (no date → approved/ready; future date → scheduled), due scheduled batches auto-apply lazily on GET and via `runScheduledTask` cron, manual apply blocked before effective date, apply writes only entered price fields (preserves other product fields/rev bump), rollback restores prev values and skips lines whose product changed since apply (conflict result). No CoPOS reads/writes yet — designed for future bridge translation. Tests in `tests/price-batches.test.mjs`. Web `public/price-batches.js/.css`; desktop shared `price_batches_ui.py` + WorkflowClient methods + **Price batches…** button in WorkflowWindow. Add-line supports **Auto-detect aisle (by UPC)** (web default; desktop first option), preserves failed form entries, and wrong-aisle errors name the actual aisle (production UPC `812813025510` resolves to dairy — Fruity Punch, cost 2.97).
- **CoPOS Bridge item imports** — web **Import ← CoPOS**: **2. Databases to match/update (import scope)** checkboxes populate the **Target database for new items** dropdown (each checked DB + **Write selected databases (N)** when >1 + New database label…; **Deselect all databases** clears scope). Single target matches/writes only that DB; **Write selected databases** updates matched rows in every checked DB containing the UPC and creates new items in each checked DB (unless Create new items is off; no new DB creation); counts/export share checked scope. **Create new items** is off by default; ticking it makes Apply import confirm **“Are you sure you want to write X new items?”** (X = new CoPOS codes × targets; Cancel writes nothing). Desktop bridge Import tab has **Database / source** bar (Folder… / DB file… / Barcode DBs / Reload), defaults to `barcode-inventory/databases` (sim DB fallback), shows 18 scopes, **Create new items** defaults off and confirms the new-item count when enabled. Field-selective imports, XLSX/counts/ZIP, backups/ledger/Restore, and clean contract/fixtures are documented in `copos-bridge`.
- **Populate from CoPOS… (targeted UPC parity tool)** — inventory header button opens a modal prefilled with selected UPC(s) or accepts a pasted newline/comma list (≤200 per lookup). `POST /api/copos/bridge/lookup` (or `GET ?upc=…&db=…`) queries read-only `env.COPOS_DB` `copos_items`/`copos_categories`, matching item code AND alternate code via UPC candidate normalization, prefetches current `inventory_products` rows for the target DB(s), and reuses `normalizeCoposItem`, `coposLookupCandidate`, `lookupFieldSpecs` and `effectiveCategoryMapping`. Preview shows one card per UPC with **Title, Brand, Vendor, Category, Size, SRP, Cost, Qty** current vs CoPOS values, checkbox per field + mode **Keep existing (default on populated values) / Fill empty only / Overwrite** (Qty unchecked by default), per-card **Fill blank fields** / **Overwrite metadata** shortcuts, target DB dropdown per card (re-looks-up that UPC), warnings for missing target/CoPOS rows, unmapped categories and duplicate matches, and staff-Qty-only safety. **Apply this product / Apply all ready** calls the existing `PATCH /api/inventory/products/:upc?db=…` with `base_rev`/`base_fields` (conflict checks, undo, activity log); Qty sets total quantity while preserving back-stock split; target rows are never created and CoPOS is never written. Desktop parity: `copos_populate_ui.py` + `WorkflowClient.copos_lookup` + local read-only `copos-sim.db` fallback via `copos-bridge/translator.py` `lookup_copos_items`.
- **Manually populated flag (edit dialog only)** — checkbox `pfManuallyPopulated` inside the product edit modal (no main-table/bulk control) sets `manually_populated=1`; the table drops the yellow `level-notfound` row background and displays a neutral **Manual** status cell (secondary text) for both found and not_found items while preserving `lookup_status`. Save flows through the existing `PATCH /api/inventory/products/:upc` path with `base_fields` conflict checks, undo history, activity log and additive sync; `mapProduct`/export/sync include the flag, staff/readonly cannot toggle metadata, and unchecking restores the normal Found/Not found display. Migration `0017_manually_populated.sql`; tests `tests/manual-populated.test.mjs` + `tests/fields.test.mjs`.
- **Clean CoPOS adapter contract** — field mappings, file templates, synthetic fixture packs, backups/ledger/restore contract live in [`copos-bridge/docs/ADAPTER_CONTRACT.md`](../../copos-bridge/docs/ADAPTER_CONTRACT.md) (GitHub: https://github.com/Punkmaxxx/copos-bridge/blob/main/docs/ADAPTER_CONTRACT.md); desktop bridge owns the backup ledger/Restore GUI+CLI, web `/co-pos/` docs link there.
- **Product fields** — Vendor, SRP, Cost, Shelf stock, Back stock, Discontinued and **Manually populated** (edit-dialog-only checkbox; preserves lookup_status and hides the Found/Not found highlight in the main table with a neutral Manual status); edit-window recount warning when the stock split does not match quantity on hand; discontinued products stay in the catalog (and sync/export) with a row badge and a details checkbox.
- **Audit lost tags / Audit product catalog** — Audit lost tags marks known catalog items seen and highlights unscanned items amber (missing tags); Audit product catalog ignores existing UPCs and adds new UPCs with green highlights; the **Anomalies** popup is split into **Missing tags** and **New items** sections; plus Audit inventory and bulk re-lookup/delete/quantity/category actions.
- **Category parity & change approval** — web header **Categories** modal and desktop **Workflow… → Categories…** window (shared `category_changes_ui.py`) audit category labels vs the shared registry, preview merges/renames across all active aisles, submit manager/admin approval requests, and let admins approve & apply (repairs `inventory_categories`, updates all active cloud products) or reject. Migration `0015_category_changes.sql`; request #1 `Bakery & Bread → Bread` was approved by Zack and applied to 109 cloud products. Web audit modal uses dedicated responsive `public/category-changes.css` (up to 1080px, stacked sections, CSS-grid fields, wrapping aisle chips, fixed-layout table with preserved form values; similar-name review normalized-equal or 1-letter variants).
- **Category management** — **Manage categories…** lists categories with usage counts for the current database; Rename (`PATCH /api/inventory/categories`) updates every active product across all databases and replaces the category row (tombstone old + active new) for desktop sync; Delete (`DELETE /api/inventory/categories`) refuses while any product still uses the category and otherwise tombstones the unused row. Desktop apps queue the same operations with `ensure:true` so unused preset defaults sync too; cloud category tombstones are applied to desktop registries on pull.
- **Undo changes…** — both web apps show a query window listing the last 10 edits by the signed-in user and allow selecting multiple entries; they are undone newest-first, stopping at the first conflict with a partial-success report. Undo a scan, quantity/field edit, add, delete, thrown-away mark, or inventory-check lot replacement. Stale same-field conflicts are refused (409) until newer edits are undone; entries are removed from history as they are undone.
- **Sync and offline support** — additive Sync Data plus admin override sync (push local deletes/moves/database changes to cloud), two-way desktop↔D1 sync, 30s auto-refresh, service-worker shell, localStorage caches and op-id outboxes.
- **Mobile support** — mobile camera barcode scanner, compact cards and a read-only scrollable Table mode with heading sorting.
- **Admin tooling** — users/roles, report recipients, activity log, trigger-protected daily email and lookup-queue drain.

## Cloud data model (D1 `spoilage-tracker-db`)

| Table / view | Purpose |
|---|---|
| `inventory_databases` | labeled aisle databases (slug, label, sort_order, rev, deleted) |
| `inventory_products` | full barcode-inventory schema per `(db_slug, upc)`: title, brand, vendor, description, category, gpc_category, size, image_url, srp, cost, shelf_stock, back_stock, discontinued (0/1), allergens, ingredients, nutriments, lookup_status/sources, quantity_on_hand, timestamps, rev, deleted, `field_updates` (per-field last editor/time/rev JSON) |
| `inventory_categories` | 60 preset categories plus custom additions |
| `inventory_lookup_queue` | per-database pending online lookups (`db_slug`, `upc`, `state`, `attempts`, timestamps); `UNIQUE(db_slug, upc)` |
| `expirations` | spoilage entries (soft delete with `deleted` + `rev`, `field_updates` per-field editor metadata, `location` shelf/backstock, `entry_mode` delivery/inventory, `thrown_away` units thrown away, `note` shared note per product/date group (migration `0019_spoilage_entry_notes.sql`), `client_key` stable desktop↔D1 sync id; remaining = quantity - thrown_away) |
| `report_recipients` | admin-managed running list of daily/week report email recipients (`email` PK COLLATE NOCASE, `created_at`, `created_by`) |
| `users` | named accounts (username, display_name, role admin/manager/staff/readonly, PBKDF2 password hash/salt, must_change_password, active, legacy, `email`, `aisles_restricted`, `notify_email`) |
| `activity_log` | audit trail: at, actor, actor_role, `device`, action, db_slug, target, detail |
| `reference_products` (view) | unique UPC product, first database by `sort_order`; used by Spoilage Tracker |
| `meta` | includes the monotonic `sync_rev` revision clock |
| `sync_ops` | idempotent operation cache keyed by `op_id` (offline outbox replays) |
| `edit_history` | per-user recent edit history for selective undo: `app` (`inventory`/`spoilage`), `scope` (inventory db slug; empty for spoilage), `username`, `actor`, `action`, `target`, `summary`, `before_json`, `after_json`, `changes_json`, `created_at`; indexed `(app, scope, username, id DESC)`; pruned to 20/user, last 10 listed |
| `user_aisles` | per-user aisle permissions: `(user_id, db_slug)` PK, `access` `read|write|manage`, timestamps; used only when `users.aisles_restricted=1` |
| `workflow_tasks` | assignable tasks: title, description, task_type (`counts|markdowns|planogram_reset` → UI label **Aisle reset**`|receiving|custom`), status (`open|in_progress|blocked|done`), priority, assignee id/username/name, `db_slug`, `upc`, `due_date`, created/completed/claimed metadata, timestamps, `rev`, `deleted` |
| `workflow_notes` | task notes (`task_id`) or aisle notes (`db_slug`, optional `upc`): body, `mentions_json` (resolved `@username` list), author metadata, timestamps, `deleted` |
| `category_change_requests` | category merge/rename approval requests: kind, old_name/new_name, note, status pending/applied/rejected, requester/approver/rejected_by, preview_json/result_json, rev |
| `price_batches` | staged price-change headers: title, note, `status` (`draft|approved|scheduled|applying|applied|rolled_back`), effective date, created/approved/applied/rolled-back actor+timestamps, `rev` CAS, soft delete |
| `price_batch_lines` | staged price lines: batch id, `db_slug`, `upc`, product title/note, `new_srp/new_cost`, `base_srp/base_cost` snapshot, `prev_srp/prev_cost` at apply, result/detail (`pending|applied|noop|missing|conflict|rolled_back`), line timestamps/rev |
| `workflow_notifications` | shared Inbox rows per user: kind (`task_assigned|task_updated|task_comment|mention|conflict|activity`), title/body, task_id/note_id/db_slug/upc, actor_name, `read_at`, `emailed_at`, `dedupe_key` |
| `site_access_log` | admin-only site access log (migration `0016_site_access_log.sql`): `at`, `user_id`, `username`, `display_name`, `role`, `event` (`page-load|login`), `page`, `path`, `device`, `user_agent`, `client_ip`; indexes on `at` and `username` |

`products` from the first Worker version is kept but unused.

## API summary

Public: `GET /api/health`, `POST /api/login`, `POST /api/logout`, `GET /api/session`; `GET/POST /api/run-cron` requires `Authorization: Bearer <CRON_SECRET>` (external scheduler trigger, runs the same `scheduled()` tasks as the native Cloudflare cron: lookup queue drain, due price batches and report email schedule); `GET/POST /api/run-daily-email` also requires `Authorization: Bearer <CRON_SECRET>` (D1 coming-week expiring report on the saved schedule due gate; `?dry=1` preview, `?force=1` bypass due gate, `?days=N` overrides `REPORT_DAYS`; uses D1 saved recipients when non-empty else `DAILY_EMAIL_TO`; records last-sent metadata on success).

Everything else accepts the browser session cookie **or** `Authorization: Bearer <SYNC_TOKEN>`.

**Spoilage**
```
GET    /api/meta
GET    /api/reference/catalog     all reference products (for offline cache)
GET    /api/products/:upc         reference match for a barcode scan
GET    /api/spoilage/stock?upc=  dated stock totals for audit override comparison {shelf_stock,back_stock,quantity_on_hand,total,lots,has_data,source}
GET    /api/expirations          list entries (?source=)
POST   /api/expirations          create delivery entry (location backstock default; entry_mode delivery; optional thrown_away, note)
POST   /api/expirations/check    inventory check: atomically replace lots for upc+location {lots:[{expiration_date,quantity}], location}; preserves existing note for matching dates
POST   /api/expirations/note     shared note for a product+expiration_date group {upc, expiration_date, note} (writes every lot in the group; max 1000 chars; logs note-edit)
POST   /api/expirations/audit-stock  admin-only quick recount {upc, expiration_date, shelf, backstock} (replaces date lots, preserves note, mirrors Barcode Inventory stock, logs audit-stock; non-admin 403)
PATCH  /api/expirations/:id      date / quantity / location / thrown_away / note (per-field conflicts)
DELETE /api/expirations/:id      soft delete (tombstone)
GET    /api/report?days=6        coming-week report + red_flags (default days=6 → 7 days; excludes fully thrown, remaining quantities)
GET    /api/report/recipients    admin: stored running list + env fallback/effective + schedule {send_time,frequency,frequency_label,timezone,last_sent_at,last_sent_date,updated_at,updated_by}
PUT    /api/report/recipients    admin: replace recipient list + schedule {emails:[…] or text, send_time:"HH:MM", frequency:"twice_daily"|"daily"|"every_3_days"|"weekly"}
POST   /api/report/send-email    admin: send coming-week report now to every effective recipient via Brevo; records last sent
POST   /api/report/mark-sent     admin: record a desktop/CLI SMTP send for the shared schedule (no email sent)
GET    /api/history              ?app=spoilage → last 10 edits by signed-in user; ?app=inventory&scope=slug → last 10 for that DB
POST   /api/spoilage/undo        {id} selectively undo one of your last-10 spoilage edits (409 when newer edits conflict; op_id idempotent; web UI applies multiple selected ids newest-first)
POST   /api/sync/spoilage        desktop↔D1 entry sync (push/pull/tombstones, per-field merge, restore:true resurrects an undone delete)
```

**Inventory**
```
GET    /api/inventory/state?db=slug     databases + categories + selected DB products; ?db=__all__ returns combined read-only All databases products (each with db_slug)
GET    /api/inventory/data-quality      combined read-only report across active databases (duplicate UPC groups, missing vendor/cost/category, GS1 validation, summary)
POST   /api/inventory/enrich/preview    {source: cross-aisle|external, fields?, db_slugs?, targets?/upcs?, source_slug?} dry-run proposals filling only empty fields (external capped at 50 UPC lookups) — nothing is written

POST   /api/inventory/databases         {label} create labeled database
PATCH  /api/inventory/databases/:slug   rename (Default protected)
DELETE /api/inventory/databases/:slug   delete (Default protected)
POST   /api/inventory/databases/:slug/clear
POST   /api/inventory/databases/:slug/copy {label}
POST   /api/inventory/categories        {name} add category
PATCH  /api/inventory/categories        {name, new_name, ensure?} rename category across all active products + category rows (admin; duplicate/unchanged 400/409)
DELETE /api/inventory/categories        {name, ensure?} delete category (409 while products still use it; admin)
POST   /api/inventory/scan              {db, upc, quantity_delta?, audit?} increment/audit-check + save placeholder + queue lookup
                                       audit:true => audit:{ignored:true} for existing active UPCs (no mutation), audit:{added:true} for new 
GET    /api/inventory/queue             per-database pending lookup counts
POST   /api/inventory/queue/drain       {limit?} process up to 3 queued lookups (admin/staff write permission; GET 405)
POST   /api/inventory/relookup          {db, upc}
PATCH  /api/inventory/products/:upc?db=slug
DELETE /api/inventory/products/:upc?db=slug
POST   /api/inventory/products/:upc/restore?db=slug  admin/desktop sync: restore a soft-deleted product snapshot (idempotent op_id; used by Undo delete)
POST   /api/inventory/products/:upc/move   move a product to another aisle database {from_db,to_db,base_rev,discontinued?,product?,force?,op_id}; undoable move-db history; optional local product snapshot
POST   /api/inventory/undo              {db, id} selectively undo one of your last-10 inventory edits (409 when newer edits conflict; web UI applies multiple selected ids newest-first)
POST   /api/inventory/products/quantity-batch  bulk absolute-quantity apply for desktop outbox batching (max 60 items; per-item statuses; idempotent op_id)
POST   /api/sync/inventory/add          additive-only Sync Data push (missing DBs/categories/products; never overwrites)
POST   /api/sync/inventory/override     authoritative Sync Data override (admin): local snapshot upsert + delete_keys/delete_databases soft-deletes
GET    /api/sync/inventory/export       active catalog snapshot (databases + categories + products + rev) for Sync Data pull
```

**Multi-user workflow**
```
GET    /api/workflow/users            admin: active/inactive users + roles/email/aisle assignments + databases
POST   /api/workflow/users            admin: create named account {username, password, display_name?, role?, email?, notify_email?, aisles_restricted?, aisles?:[{db_slug, access}]}
PATCH  /api/workflow/users/:id        admin: update display_name/role/active/email/notify_email/aisles_restricted/aisles (last active admin protected)
GET    /api/workflow/directory        authenticated: active user directory for assignee/mention pickers
GET    /api/workflow/tasks            ?status=&task_type=&db_slug=&assignee=&include_done=1 — tasks filtered by accessible aisles
POST   /api/workflow/tasks            manager/admin: create task (title, task_type, priority, db_slug?, assignee_user_id/username?, due_date?, upc?, description?)
GET    /api/workflow/tasks/:id        view task (accessible) [PATCH: edit fields, status, base_rev CAS, action claim|unclaim; DELETE manager/admin soft-delete]
GET    /api/workflow/notes            ?task_id= or ?db_slug=[&upc=] list notes (task comments/aisle notes)
POST   /api/workflow/notes            add note {task_id?|db_slug?, upc?, body} with @username/@"Display Name" mentions → notifications
DELETE /api/workflow/notes/:id        author/manager/admin soft delete
GET    /api/workflow/inbox            notifications for signed-in user + unread_count + aisle-filtered recent activity (?unread_only=1; finished/deleted task notifications excluded); finished/deleted task notifications auto-clear
POST   /api/workflow/inbox/read       {ids:[…]} or {all:true} mark notifications read
GET    /api/admin/access-log           admin session only: merged site access + global change log (?kind=all|access|changes&q=&limit=≤500; non-admin 403; token refused; no-op sync-add hidden)
```

**Price batches** (manager/admin; admin for approve/apply/rollback)
```
GET    /api/price-batches             ?status=draft|approved|scheduled|applied|rolled_back — lazy auto-apply due scheduled; returns batches + statuses + auto_applied + can_approve
POST   /api/price-batches             create draft {title, effective_date?, note?, lines?:[{db_slug, upc, new_srp?, new_cost?, note?}]}
GET    /api/price-batches/:id         batch header + lines + new/base/prev SRP/Cost + result
PATCH  /api/price-batches/:id         draft only: title/note/effective_date + base_rev CAS; add_lines[] / remove_line_ids[]
POST   /api/price-batches/:id/approve admin: draft → scheduled (effective_date set) or approved (no date); requires >=1 line
POST   /api/price-batches/:id/apply   admin: apply approved or due scheduled batch to inventory_products (future scheduled → 400)
POST   /api/price-batches/:id/rollback admin: restore previous SRP/Cost; skip lines changed since apply
```

**Undo changes… (per-user last 10 edits, multi-select, 2026-12-20):** both apps expose an
**Undo changes…** button (`#undoBtn`) opening `#undoModal`, which fetches
`GET /api/history?app=…` (scoped by current `db_slug` for inventory) and lists
the signed-in user's last 10 edits (timestamp + readable summary; toggle one or more rows; apply sends selected ids newest-first),
then **Undo selected change(s)**; multiple selected entries are undone newest-first and stop at the first conflict with a partial-success report). History is recorded best-effort in D1
`edit_history` by `src/history.js` from real mutation handlers only:
inventory scans/new adds, quantity/field edits, deletes; spoilage create
(`add-checkin`), edit/throw-away, delete, and inventory-check lot replacement
(sync/lookup writes are excluded). Undo handlers (`handleUndoInventory`,
`handleUndoSpoilage`) verify the current row still matches the recorded
after-values (per-field/stock/lot comparison), restore via normal validated
writes with fresh `rev` + `field_updates` merge, soft-delete entries for undo
of a new add, restore full snapshots for undo delete, and remove the history
row on success; conflicts return `409 {"error":"conflict",...}` without
changing anything. `POST /api/inventory/products/:upc/restore` resurrects a
soft-deleted product for desktop undo, and `POST /api/sync/spoilage` honors
`restore:true` for desktop spoilage restore rows (deleted tombstones are
reactivated). Clear/delete inventory DB removes its `edit_history` rows;
readonly accounts get 403; staff may undo their own scans/quantities and
spoilage edits, while restoring deleted rows requires admin. Browser flows
verified locally (login → Undo changes → select → undo → updated notice/data)
and production asset hashes/route status verified.

**Resizable inventory columns (2026-12-22):** the `/inventory/` table supports live header resizing: every `thead th` has a `.col-resizer` handle (hover/drag accent line, `col-resize` cursor, `role="separator"`). Pointer drag resizes the column preview; widths are stored per browser in `localStorage` (`inventory_column_widths_v1`), applied as exact pixel widths with the table `min-width` released while custom sizing is active, and Product keeps the flexible remainder by absorbing compact-column deltas. Double-click resets one column (`title` returns to flex); sorting still works and resize gestures do not sort. `updateHeader()` updates `.th-label` spans so resize handles survive re-render. Files: `public/inventory/app.js`, `public/inventory/style.css`; test `tests/inventory-columns.test.mjs`; shell cache v46; production asset hashes match and live page exposes 12 handles.

**Data quality & enrichment (2026-12-20):** `/inventory/` adds the **Data quality…** button/modal (`#dqModal`, `#dqPreviewModal`) backed by `src/data_quality.js` and the pure functions shared with `barcode-inventory/data_quality.py`. Reports: duplicate UPCs across aisle databases, missing vendor/cost/category (filterable, selectable), and GS1 check-digit/length validation (reported only; never blocks scans/imports). Guided duplicate actions: **Keeper** radio per group + **Fill blank fields from keeper…** preview, **Move** to another aisle database (destinations that already contain the same UPC are disabled), **Remove…** with explicit `window.confirm` + Undo history/cloud tombstone (never auto-delete), and **Open** to jump to the product modal. Bulk enrichment preview chooses source per batch (`cross-aisle` from other aisle DBs or `external` online lookup chain), fields (vendor/cost/category/SRP/title/brand/size/description), and database scope, shows proposals only for empty fields, then applies selected rows through the normal optimistic PATCH path with empty-only baselines; fields filled by another employee in the meantime return 409 and are kept, never overwritten. All apply/write guided actions require admin/manager metadata/delete permissions (`canEditProductMetadata`/`canDeleteInventory`); report viewing works for authenticated users; button is disabled in read-only All databases view. Shell cache at that deploy `spoiled-rotten-shell-v22` (now `spoiled-rotten-shell-v51`).

**Multi-user workflow (2026-12-20):** roles are admin, manager, staff, readonly. Admin has all aisles and can edit users/roles/emails/notifications/per-aisle access. Any user with `aisles_restricted=1` sees and writes only assigned aisles (`read/view`, `write/stock+metadata per role`, `manage`); admin and unrestricted users keep historical role defaults. Server enforces: `/api/inventory/state` & data-quality/enrich preview filter to accessible aisles and return 403 for hidden `?db=`; inventory scans/edits/deletes/moves/restores/relookups/undo and queue drain check the aisle; `/api/activity` & `/api/history` filter; sync data/export require admin; manager gets metadata edits/deletes/relookups/task management; staff gets stock edits/scans/assigned task updates/notes; readonly sees read/report only. Conflict 409s on inventory product/scan/delete/move and spoilage entry edit/delete call `notifyEditConflict`, adding `conflict` items to both actors’ Inbox. Inbox rows tied to done/deleted tasks are excluded and auto-marked read when a task is finished/deleted; `POST /api/workflow/inbox/read` is wired in the index router and supports `{ids:[…]}`/`{all:true}`. Task notes parse `@username` / `@"Display Name"` mentions and create mention/task-comment notifications; optional Brevo email sends only when `BREVO_API_KEY` is configured and the user has an email + `notify_email=1`. Web UI `public/workflow.js` injects **Inbox (unread badge) / Tasks / Users (admin)** into the shared header on both apps, offers phone-responsive tabs, task filters (including **Finished tasks**/**All tasks**) + one-click Finished/Back-to-active button, new/edit/claim/unclaim/status/delete, task detail notes with mention chips, activity feed, and admin user editor with role/email/notification/restriction + per-aisle access matrix. Inventory app computes effective per-aisle permissions from `window.StoreWorkflow.getSession()` and disables/block UI write/delete/move/relookup controls on read-only aisles. Shared desktop `workflow_client.py` + `workflow_ui.py` (both apps) add **Workflow…**, named-user sign-in cached in git-ignored `workflow-session.json` (0600; no password), cached last-known identity offline fallback, task/note/inbox/activity/users UI, local role/aisle gating, and the admin-only **Access log** tab (`workflow_client.access_log` → `GET /api/admin/access-log`; hidden for non-admins). Web adds header **Access log** (admin only) with All / Site access only / Changes only selector + search; server logs authenticated HTML page loads (`site_access_log`, Worker `run_worker_first = true` in `wrangler.toml`) and `/api/login` sign-ins, then merges them with global `activity_log` changes (DB edits, tasks, notes/@mentions, imports, price/category/user admin; no-op `sync-add` excluded). API endpoint is admin-session-only: manager/staff/readonly get 403 and machine sync tokens are refused. Tests: web 112/112, barcode-inventory 171/171, spoilage 57/57, copos-bridge 55/55 (+ integration 1 = 56 total), copos-sim 42/42. Shell cache `spoiled-rotten-shell-v53`.

**Move to another aisle database (2026-12-20):** `/inventory/` and desktop `barcode-inventory` **Move to:** moves selected products to a different aisle database (`POST /api/inventory/products/:upc/move`, body `{from_db,to_db,base_rev,discontinued?,op_id}`), not a different category. The modal/title reads **Move to another aisle database**, lists other databases, offers optional discontinued status, and preserves selection; notices read `Moved N of M selected product(s) to database "…"`. Server `performProductMove` copies the product field set, soft-deletes source, revives a destination tombstone, refuses active duplicates with 409, transfers pending lookup queue entries, and records undoable `move-db` history under the source DB. Undoing a move returns the product only while the destination row still matches the recorded after-rev. Categories are changed via the row category selector/details dialog, **Manage categories…**, or bulk category controls.

**Product modal Save changes / Save & close (2026-12-20):** `/inventory/` product details modal (also Amend stock for staff and mobile) now has two save buttons: `#pfSaveBtn` **Save changes** (`type=button`, saves and keeps the modal open, updating `state.editing` + modal meta/rev so subsequent edits use the fresh revision baseline) and primary `#pfSaveCloseBtn` **Save & close** (`type=submit`, saves then closes; Enter triggers it). Validation errors, server errors, offline saves and 409 conflict resolution all honor close-versus-stay; no-changes closes for Save & close and shows `No changes to save.`. Desktop `DetailPopover` has the same primary **Save & close** (`_save(close_after=True)`) beside **Save changes**; Xvfb/browser verified. Shell cache `spoiled-rotten-shell-v18`.

**Multi-select + bulk actions (inventory web app):** every product's Status
cell has a selection checkbox (`input.row-select`) and the Status header has a
tri-state **select-all-visible** checkbox. Checkboxes are the ONLY multi-select
trigger on laptop and phone; clicking/tapping the row/card bubble only
highlights that single item (clears checkbox selection and never checks a box
or re-renders the row, so double-click edit works). Phone compact cards show
category as plain text (no inline select). Selection survives re-renders and
auto-refreshes, and clears on database switch/logout. The toolbar has
**+1 Qty** / **−1 Qty** (staff/admin quantity permission; loops over all
selected rows, preserving shelf/back split and queueing offline PATCHes),
admin-only **↻ Re-lookup selected** (`#relookupBtn`, label shows the selected
count and `Re-lookup running…` while busy; sequential
`POST /api/inventory/relookup` with fresh `op_id`s, reports
`Re-lookup finished: …` and stops when offline), and **Move to:** on the
audit row (`#bulkCatBtn`, shows selected count as `Move to: (N)`; opens
`#bulkCatModal` titled **Move to another aisle database** listing other aisle
databases + optional Discontinued status = keep / mark discontinued / mark
active). Move to loops sequentially over selected rows via
`POST /api/inventory/products/:upc/move`, recording undoable `move-db` history,
updating local state once at the end, preserving selection, and queueing
offline POSTs; a 409 conflict stops cleanly with a notice.

**All databases view (inventory web + desktop):** the Database selector lists
**All databases** at the top. `GET /api/inventory/state?db=__all__` joins all
active databases and returns combined products (each with `db_slug`), combined
stats and the read-only flag; desktop loads each local DB similarly and adds a
Database column. Search, sorting (including Database sort key) and CSV/JSON
export work across the combined catalog; duplicate UPCs stay distinct by
`slug::upc` row keys. All mutations (scanning, edit, delete, quantity, Move to,
re-lookup, Undo, Sync Data, audits, database/category management) are disabled
and guarded in All databases view; phone compact cards show the database label
next to brand while Table mode shows the Database column. Switch back to a
specific database to edit.
**Edit product…** is enabled only when exactly one product is selected;
**Delete** deletes the single product (as before) or, with multiple selected,
confirms and deletes all selected products sequentially (stops on
conflict/connection loss). **Manage categories…** (`#manageCatBtn`, admin)
opens `#manageCatModal` listing categories with current-db usage counts and
Rename/Delete buttons; operations call the category endpoints, refresh state,
update cached category names, and show server refusals (e.g. in-use delete)
in `#manageCatError`. Rename fetches matching active products with
keyset-paginated 200-row pages, updates them with CAS retries in 80-statement
batches, and writes per-field `category` metadata. Row clicks, checkbox clicks, inline category
`<select>`s, and double-click editing operate independently. Browser-verified:
checkboxes + Ctrl/Shift range selection, select-all, bulk +1 Qty across 4
rows, Move to: with category + discontinued changes, keep-category
option, Manage categories rename/delete/unused and in-use refusal, admin bulk
Re-lookup of 2 selected products with sequential calls and refreshed rows, and
mobile card layout checkboxes/toolbar.

**Bulk actions & category management (2026-12-19):** desktop `barcode-inventory`
and web `/inventory/` now share the full multi-select command set. Desktop:
`+1 Qty`/`−1 Qty`, quick category dropdown, quick discontinued checkbox,
delete and re-lookup apply to every selected row, plus a **Move to:** button
(formerly Bulk category…) dialog on the audit row; **Manage categories…** lists preset/custom/orphan
categories with usage counts across local DBs and renames/deletes them
(rename updates every local DB and queues one cloud category op; delete is
refused while used). Web: `+1 Qty`, `−1 Qty`, **Move to:** (formerly
Bulk category…; with optional discontinued status and leave-category-unchanged
default for mixed selections), Delete, Re-lookup selected and **Manage categories…**. Server endpoints
`PATCH/DELETE /api/inventory/categories` require admin (`canAddCategory`),
validate names (normalized, ≤80 chars, duplicate/unchanged guards), update all
active matching products with CAS retries and per-field `category` metadata in
80-statement batches, tombstone the old category row and activate the new one
so desktop sync sees the rename/delete, write activity log entries, and honour
`op_id` replay caching. Optional `ensure:true` (from desktop ops) allows
renaming/deleting an unused preset default that has no cloud category row yet
by creating the new active row/tombstone so other desktops update their
registries via the change feed. Shell cache `spoiled-rotten-shell-v17`.

**Product fields, stock split, audit highlights, Anomalies, mobile compact/Table mode (2026-12-19):**
- **Product model:** `vendor` replaces `manufacturer`; numeric `srp` (SRP)
  and `cost` (Cost) are first-class fields; `shelf_stock` and `back_stock`
  replace `lowest_price` and `serving_size`; `color`, `currency`, `model`,
  `highest_price` are removed. Main table columns are now Status, UPC/EAN,
  Product, Brand, Category, Size, SRP, Cost, Qty, Last scanned (sorting applies
  to SRP/Cost/qty too). Migration `0008_product_fields.sql` renames/adds
  columns and migrates old values (`manufacturer`→`vendor`, old
  `highest_price`/`lowest_price`→`srp`, old total→`shelf_stock`, `back_stock`
  0), dropping the legacy columns after a pre-migration D1 backup export
  (`scratch/prod-backup/pre-0008.sql` at apply time). Desktop
  `inventory_db.py` makes a one-time `backups/<stem>-pre-fields.db` before
  migrating local SQLite files.
- **Stock split warning:** shelf + back stock should always equal quantity on
  hand. Both desktop product details and the web edit window show a
  `⚠ Stock needs to be rechecked…` recount warning whenever they differ
  (including invalid/negative values), telling staff to do a product recount;
  it updates live as shelf/back/qty fields are typed. Stock edits validate
  numeric SRP/Cost and whole-number stock. Audit inventory absolute counts
  preserve back stock and put the remainder on the shelf.
- **Audit modes, highlights + split Anomalies:** Audit lost tags marks known
  catalog items seen and highlights unscanned catalog items amber
  (`audit-missing-row`); Audit product catalog ignores existing UPCs and
  highlights newly added items green (`audit-new-row`). Neither mode shows the
  other mode's highlights; default and Audit inventory show none. Marks are
  stored per database in `localStorage` (`inventory_audit_marks_v1`), live only
  in the two catalog modes, and clear on logout or via the Anomalies popup's
  **Reset audit marks** button. The toolbar **Anomalies** button opens
  `#anomaliesModal`, split into two sections — **Missing tags**
  (`#anomaliesMissingSection`/`Body`) and **New items**
  (`#anomaliesNewSection`/`Body`) — each with a count heading, its own table
  and empty-state hint.
- **Mobile:** inventory cards are tighter 3-row cards (Status, Product, Qty |
  Brand, Size | Category select, SRP, Cost) hiding UPC/Last scanned so more
  products fit per screen. New **Cards / Table** toggle in the sort row
  persists the chosen view (`inventory_mobile_view_v1`). Table mode is a
  read-only scrollable table (all 10 columns, sticky headings, heading-click
  sorting) with row edit, inline category selects, selection checkboxes and
  add/edit toolbar controls hidden; row double-click does not open the editor.
- **Verification:** local mobile 390×844 browser run showed compact cards
  (~69–81px tall), Table mode horizontal scroll 645px vs 364px viewport,
  sort-by-Cost reordered rows, zero CSP violations; desktop browser verified
  SRP/Cost/Vendor persistence, 0+0 ≠ 2 recount warning, repaired 2+0 = 2 save,
  green new / amber unscanned highlighting, Anomalies listing and reset,
  mode-off removal of highlights; desktop GUI Xvfb run verified new table
  headings/columns and audit tags; migration applied to local + production D1
  with production counts intact (1,200 active products, qty 1,220, shelf
  1,220, back 0, SRP migrated 162), Worker deployed `redacted-id`
  (latest after undo feature: `redacted-id`; previous
  audit deploy was `redacted-id`).
  Undo feature re-verified: local API round-trips for inventory select/undo/
  conflicts/permissions + spoilage add/edit/throw/delete/inventory-check undo;
  browser UI dialogs for both apps; desktop dialogs under Xvfb; migration 0009
  applied to local + production D1 (backup before apply), 0 history rows and
  1,200 active products / 16 active expirations retained.
  Tests at that time: `npm test` **54/54**, `test_inventory` **115/115**, `test_spoilage` **35/35** (current: **112/112**, **171/171**, **57/57**).

- **Discontinued products (2026-12-19):** `migrations/0011_discontinued.sql`
  adds `inventory_products.discontinued INTEGER NOT NULL DEFAULT 0`.
  `/inventory/` product details has a **Discontinued / no longer available —
  keep in database** checkbox (metadata permission; staff cannot change it),
  rows show a `Discontinued` badge and muted title styling, exports and
  sync change feed/export/add include the flag, and edits are undoable and
  conflict-checked like other product fields. Copy database includes the flag.
- **Mobile camera overlay fix (2026-12-19):** on phones the camera `<video>`
  now has `playsinline`/`webkit-playsinline`/`x5-playsinline` and
  `disablePictureInPicture` in the overlay markup/start path, native controls
  hidden, `z-index: 0`, `pointer-events: none`, no `translateZ(0)`, and the
  stage uses `isolation: isolate` with `100dvh` overlay height so the video can
  never render full-screen over the title/viewfinder/status/Done buttons.

**Code audit hardening (2026-12-19):** session cookies are now `v3` and bound
to the user's current credential (named-user PBKDF2 hash+salt, or the legacy
`APP_PASSWORD` fingerprint), so changing a password or rotating the legacy
secret invalidates old sessions; login rejects oversized username/password
(input capped at 100/500 chars) and burns equivalent PBKDF2 time for unknown
usernames; `POST /api/inventory/queue/drain` requires `canWriteInventory`
(GET/non-POST → 405); PATCH `/api/inventory/products/:upc` has a route-level
`canWriteInventory` guard; malformed percent-encoded URL segments return 400;
product/entry updates and desktop↔D1 spoilage sync use compare-and-swap
retries (`rev = ?`) and re-run per-field conflict checks so concurrent writes
neither silently lose edits nor overwrite different fields; revive upserts use
`MAX(rev+1, excluded.rev)`, failed lookup retries count the claimed attempt
(max 3), and `ensureSyncRev` keeps the global change cursor at least at the
row's new revision; bulk sync normalizes `deleted` and bounds quantities;
CSV exports neutralize formula-leading cells (`=`,`+`,`-`,`@`,tab/CR); desktop
and web CSV exports (`csv_safe`/`csvCell`) are guarded. Verified locally with
Node 36/36, Python 32/32 and 111/111, and wrangler-dev HTTP tests (403/405,
400 bad encoding, concurrent PATCH one-200/one-409, spoilage sync conflict,
old-cookie invalidation after password change). **Existing production sessions
are invalidated by the v3 cookie change — users sign in again once.**

**CoPOS audit hardening (2026-12-19):** simulator returns now refund the
regular SRP (including inactive items) instead of an active sale price, and
report recap keeps sales totals separate from returns while dept/top reports
net returns; switching Register Sale/Return clears the cart; item/category/
location saves merge omitted fields, location delete and item delete require
admin with revision-checked item removal, and app-source locations return
empty read-only data. Bridge imports reuse the preview-selected duplicate for
counts and merge deterministic auto category codes via shared
`effectiveCategoryMapping` so category-only imports fill local categories.
Bridge/server imports prefetch rows and batch 80 statements; state/catalog
reads run in parallel; import chunks are 300 rows; date validation rejects
impossible calendar dates. Verified with browser export/preview, register
sale/return cart clearing and reports at 1280px (no bridge horizontal
overflow), plus local D1 API checks for returns, reports, partial saves,
deletes, category auto-mapping and duplicate counts.

**Second audit pass (2026-12-19):** web simulator write/register actions
guard against double-click double-submits (including scanner double-Enter),
the 8.1 price editor posts only edited fields instead of the stale full item,
items paging guards stale responses/navigation and clamps deleted last-page
offsets, selection changes refresh the choice bar, constants refuse to save
after a failed load, and file inputs reset for retry. Bridge polling skips
hidden tabs at 60s. XLSX parsing accepts mapped code aliases and inflates only
worker/worksheet entries with size/zip-bomb limits and backward EOCD scan;
category export deduplicates truncated codes and emits an Uncategorized row
when needed; catalog dedupe uses tuple comparison. Desktop `copos-sim` fixes
template rename sales/count migration, void filtering in sales summaries,
negative file counts rejection, movement-report single-pass aggregation with
sales indexes, xlsx duplicate Item Int# allocation, and backup self-target
protection; desktop `copos-bridge` fixes staged-category fills for matched
rows, interleaved/orphan TLOG grouping, return-time staging, tolerant
numeric parsing, atomic import commits, stale-plan invalidation and backup/
URI/duplicate-rank edge cases.

Lookup chain (`src/lookup.js`): Open Food Facts -> Open Beauty Facts -> Open
Pet Food Facts -> Open Products Facts -> UPCitemdb trial -> Open Library
(ISBN-13). English measure conversion, brand normalization, and the
60-category inference rulebook were ported from the desktop app.

**Per-database lookup queue (parity with desktop scanner):** every unknown/new
scan is saved immediately as a placeholder row (`lookup_status='not_found'`)
with its quantity, then a marker is inserted into `inventory_lookup_queue` for
that database and the scan request returns right away. A background
`drainLookupQueue()` enriches results into their owning database (`db_slug`)
in FIFO order; it is triggered by the scan request's `ctx.waitUntil`, the UI's
queue poll (`POST /api/inventory/queue/drain` while pending), and a scheduled
handler if cron trigger is configured. Switching/creating databases never
clears the queue; pending markers persist in D1 and resume when the app opens.
Clear/delete database and delete product endpoints prune their queue markers;
renaming only changes the label (slug stays stable). Network-failed lookups
retry up to 3 attempts and otherwise stay unknown with their placeholder row;
repeat scans increment quantity but dedupe via `UNIQUE(db_slug, upc)`.

**Audit lost tags mode:** the inventory toolbar has an **Audit lost tags**
toggle (`#auditLostBtn`, `state.auditMode === "lost"`; button shows
`Audit lost tags: ON`, `aria-pressed="true"`). Scanning a UPC already in the
current database marks it seen locally (`markAuditScan(..., "lost")`, no
quantity change, no request); an unknown UPC is skipped with a notice to use
Audit product catalog. Once any item is marked seen, unscanned catalog rows
highlight amber as missing tags. Marks persist per database across DB
switches/new databases.

**Audit product catalog mode:** the toolbar **Audit product catalog** toggle
(`#auditProductBtn`, `state.auditMode === "product"`) scans for new items.
Existing UPCs are ignored locally with a notice (no request, quantity
unchanged). A new UPC enters the scan queue with `audit:true` and
`auditMode:"product"`; server-side `handleScan` checks for an active existing
row first and returns `audit:{ignored:true, added:false}` with the unchanged
product if present — no increment, no timestamp bump, no lookup, no queue
write — otherwise it takes the normal new-UPC path (placeholder qty 1 + queue
lookup) and returns `audit:{ignored:false, added:true}`, and the client marks
it green as a new item. Offline outbox replay mirrors both cases using cached
rows. Both modes persist across database switches/new databases, are mutually
exclusive with each other and with Audit inventory, and replay safely from the
offline outbox.

**Audit inventory mode (override stock count):** toolbar green toggle **Audit inventory** (`state.inventoryAuditMode`, `Audit inventory: ON`, `aria-pressed`), mutually exclusive with Audit lost tags and Audit product catalog. Scanning a UPC present in the current DB opens `#inventoryAuditModal` titled **Override stock count** (`#inventoryAuditMeta`, `#inventoryAuditCurrent` showing current shelf/backstock/total, `#inventoryAuditSpoilageStock` filled from `GET /api/spoilage/stock?upc=…`, and `#inventoryAuditQty` prefilled with current stock). **Review override (Enter)** validates and switches to `#inventoryAuditStepConfirm` (**Confirm override stock count**): summary shows current → new total/split and dated spoilage total; `#inventoryAuditConfirmWarning` warns when new total ≠ dated total or lookup failed, explaining a Spoilage check will be requested. Nothing is written until **Confirm override** (`#inventoryAuditConfirmSave`), which calls the normal `PATCH /api/inventory/products/:upc?db=` body `{quantity_on_hand,shelf_stock,back_stock, op_id, base_rev, base_fields}` (shelf = new total − min(old back, new total); offline outbox; existing 409 keep/force conflict modal). On success with matching totals, modal closes and advances any queued next UPC; on conflict/unknown it shows `#inventoryAuditStepSpoilage` (**Spoilage check needed**) with `#inventoryAuditSpoilageMessage` and `#inventoryAuditSpoilageLink` → `/spoilage/?inventory_check=UPC&shelf=S&backstock=B&total=N` (`target=_blank` desktop, `_self` mobile). Cancel/Back/Escape/backdrop/mode-off discard without saving; next-item scanning still detected inside the entry input's rapid-burst handler, but the next UPC is queued and opened only after confirmation/save. Unknown UPCs are skipped with a notice to add them via Audit product catalog. Mode persists across DB switches; service-worker shell cache is `spoiled-rotten-shell-v48` (network-first, cached offline fallback). **External scheduler (implemented):** the Worker exposes protected
`GET/POST /api/run-cron` (`Authorization: Bearer <CRON_SECRET>`, checked with
timing-safe compare) that calls the same `runScheduledTask(env)` drain helper
as the native `scheduled()` handler and returns immediately via `ctx.waitUntil`.
The private `spoilage-tracker-data` repo has
`.github/workflows/lookup-queue-drain.yml` running every 5 minutes (GitHub's
minimum, may start late) plus manual dispatch; it calls that endpoint with the
`CRON_SECRET` GitHub Actions secret. The same secret is stored on the Worker
with `wrangler secret put CRON_SECRET`. Native Cloudflare cron remains
available if a `workers.dev` subdomain is created once in the dashboard
(omit `[triggers]` until then so deploys stay green). A free 1-minute
scheduler such as cron-job.org can also POST the same endpoint/header for
faster unattended draining.

### Daily email from D1 (Brevo HTTP API)

`GET/POST /api/run-daily-email` (`src/daily_email.js`) builds the **coming
7-day week** report (default `REPORT_DAYS=6` = today + next 6; `America/New_York`)
straight from D1 (`queryReport` shared with `/api/report`), renders plain text +
**color-coded HTML tables** (today red `#fee2e2`, tomorrow orange `#ffedd5`, in
2 days yellow `#fef9c3`, with a color key) plus a **red-flag banner** for
products with large quantities expiring in days 3-4, and sends through Brevo
`POST https://api.brevo.com/v3/smtp/email` with `api-key`. Protected by
`Authorization: Bearer <CRON_SECRET>` (timing-safe compare); `?dry=1` returns
`{subject,text,html,count,red_flags,config}` without sending; `?days=N`
overrides `REPORT_DAYS` (clamped 0..30). Report rows use remaining stock
(`quantity - thrown_away`), exclude fully thrown entries, and note
`(N thrown away)` for partial throws in both text and HTML/email tables. Responses: 200
`{ok:true,sent:true,today,days,count,subject,sent_to,recipients_source,messageId}`;
503 `server_not_configured` if `CRON_SECRET`, `BREVO_API_KEY`, or effective
recipients are missing; 502 `email_failed` with sanitized Brevo detail.
`config` in dry runs reports `brevo_key_configured`, `from`, `to_count`,
`recipients_source` (`list` or `env`), `report_days`, `red_flag_units`.

**Report recipients + schedule + Send email (admin only):**
`/api/report/recipients` GET returns `{recipients: stored, fallback: env
DAILY_EMAIL_TO, effective, source, schedule}`; `schedule` carries
`{send_time, frequency, frequency_label, timezone, last_sent_at,
last_sent_date, updated_at, updated_by}`. PUT/POST accepts
`{emails:[…] (or comma/semicolon/newline text), send_time:"HH:MM",
frequency:"twice_daily"|"daily"|"every_3_days"|"weekly"}` (schedule fields
optional; each validated/normalized; admin list max 50). It validates
everything before replacing the D1 list atomically via `env.DB.batch`,
upserts `report_settings`, and logs `update-report-recipients`.
`POST /api/report/send-email` sends the coming-week report now to **every**
effective recipient (D1 list when non-empty, otherwise `DAILY_EMAIL_TO`),
records `last_sent_at`/`last_sent_date`, and logs `send-report-email`; `?dry=1`
previews recipients/schedule/content without sending or recording.
`POST /api/report/mark-sent` records a desktop/CLI SMTP send in
`report_settings` and logs `mark-report-sent`. `POST /api/run-daily-email`
checks `scheduleDue(now, send_time, frequency, last_sent_at, STORE_TZ)` unless
`?force=1`; when not due it returns `{ok:true, dry:false, sent:false,
skipped:"not_due", today, days, schedule}` and never marks last sent. A
successful send returns `{ok:true, sent:true, sent_to, recipients,
recipients_source, messageId, subject, schedule}` and updates last-sent
metadata; partial/no recipients -> 503 `server_not_configured`, Brevo error
-> 502 `email_failed`, never marking last sent. Routes require
`canManageRecipients` / `canSendReportEmail` (admin); the `/spoilage/` toolbar
exposes **Report recipients…** (`#recipientsModal`: textarea,
`#reportTimeInput`, `#reportFrequencySelect`, `#reportScheduleInfo`; save
button **Save recipients & schedule**) and **Send email** (disabled for
non-admins). Changing the list to empty falls back to `DAILY_EMAIL_TO`.
Schedule semantics: `twice_daily` = chosen local time and +12h (wrapped across
midnight); `daily` = chosen time when last local send date is earlier than
today; `every_3_days` / `weekly` = chosen time when 3 / 7 calendar days have
passed since last local send date. Timezone is `STORE_TZ`
(`America/New_York` in production).

Worker config: `[vars]` `REPORT_DAYS` (`"6"`), `RED_FLAG_UNITS` (`"12"`,
minimum units per UPC expiring days 3-4 to raise a red flag),
`DAILY_EMAIL_FROM` (default `Spoilage Tracker
<spoilage@spoiled-rotten.date>`) and `DAILY_EMAIL_SUBJECT_PREFIX`; secret
`DAILY_EMAIL_TO` (fallback comma/semicolon recipients); secret
`BREVO_API_KEY` (Brevo **API v3** key `xkeysib-…`, not the SMTP relay key
`xsmtpsib-…`). `BREVO_API_BASE` may override the API host for local tests
(mock Brevo server returned 201 `{messageId}`). Local stage-one integration
(`STAGE1_LOCAL_INTEGRATION_OK`) verified the admin list save/validation/fallback,
Send email through mock Brevo with 3 recipients + colored HTML/red flag,
cron dry-run `to_count`/`recipients_source`/`report_days`/`red_flag_units`,
and activity logging.

The private data repo workflow `.github/workflows/daily-email.yml` calls this
endpoint first as an hourly backup + manual dispatch (`dry_run` and `force`
inputs; dispatch `force` defaults true); the Worker's native Cloudflare cron
trigger every 15 minutes is the primary scheduler and checks the saved due
slot itself. Scheduled GitHub runs get `skipped:"not_due"` outside the saved
slot and never double-send; if the endpoint is unavailable/unconfigured the
workflow falls back to the old snapshot + SMTP path. Local isolated-D1 +
mock-Brevo tests (`tests/report-schedule.test.mjs`) cover recipient/schedule
storage, timezone due gates, repeated cron no-op, forced send, manual send to
all recipients, dry previews, mark-sent and env fallback. Production
verification: live manual send `POST /api/report/send-email` returned
`sent:true`, `sent_to:2` for the 2 stored recipients; Brevo events show
`requests` and `delivered` for **both** addresses with zero bounces, and
`last_sent_at`/`last_sent_date` updated in D1.

**Brevo domain authentication (completed 2026-12-18):**
`scripts/setup_brevo_domain.py` gets/creates the Brevo domain config, upserts
its DNS records in Cloudflare DNS, waits for DNS-over-HTTPS visibility, then
calls Brevo `PUT /v3/senders/domains/spoiled-rotten.date/authenticate` and
reports `authenticated`. Brevo's current v3 API takes `{"name": …}` on
`POST /v3/senders/domains` and returns dual CNAME DKIM records
(`dkim1Record` @ `brevo1._domainkey` → `b1.spoiled-rotten-date.dkim.brevo.com`,
`dkim2Record` @ `brevo2._domainkey` → `b2.spoiled-rotten-date.dkim.brevo.com`,
plus legacy TXT `dkim_record` fallback); the script handles both TXT and CNAME,
publishes the DKIM CNAMEs, `brevo-code:…` TXT at root, DMARC at `_dmarc`
(`v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com`) and SPF at root
(`v=spf1 include:spf.brevo.com ~all`), and checks DoH by record type.
Production state: records created/visible, Brevo reports `verified: true,
authenticated: true` with all `dns_status` true, Worker secret
`BREVO_API_KEY` installed (dry-run shows `brevo_key_configured: true`).
Credentials are read without printing from git-ignored `.brevo-api-key` (or
env `BREVO_API_KEY`; must be the `xkeysib-…` v3 key, not the `xsmtpsib-…`
SMTP key) and `.cloudflare-dns-token` (or env `CLOUDFLARE_DNS_TOKEN`,
Cloudflare token needs Zone:Read + DNS:Edit).

Mutation endpoints accept an optional `op_id` in the body (or `X-Op-Id`
header); replaying the same `op_id` returns the cached result without applying
the change twice.

**Sync**
```
GET  /api/sync/changes?since=<rev>   change feed across inventory databases,
                                     categories, products, expirations (incl. tombstones)
POST /api/sync/inventory             bulk upsert snapshot {databases, categories, products}
```

`scripts/push_inventory.py` pushes local `barcode-inventory/databases/*.db`
files into `/api/sync/inventory` (used to seed production; also usable as a
local backup uploader).

## Accounts, roles, attribution, activity log

- **Login:** `POST /api/login {username, password}`. Usernames are matched
  case-insensitively (`lower(username)`), passwords are case-sensitive
  PBKDF2-SHA256 (100,000 iterations, per-user salt, constant-time compare).
  The legacy shared admin password remains valid as username `admin`
  (`users.legacy = 1`, compared to `APP_PASSWORD`). New/temporary-password
  accounts return `must_change_password:true`; all API routes except
  `/api/change-password` (and logout) are blocked with 403 until
  `POST /api/change-password {new_password, confirm_password}` succeeds.
  `POST /api/logout` clears the session cookie; `GET /api/session` returns
  `{authenticated,user:{username,display_name,role,must_change_password},
  permissions}`.
- **Roles (`users.role` / `permissionsFor`):**
  - `admin` — full read/write: metadata edits, deletes, DB/category management,
    Sync Data additive push, spoilage delete, users, **report recipients list +
    Send email**, all scan/audit modes.
  - `staff` — read/export + normal inventory scans, Audit lost tags / Audit product catalog / Audit inventory,
    spoilage check-ins, edits, and inventory checks (no deletes, metadata
    edits, DB/category management, relookup, Sync Data push, report recipients
    or Send email).
  - `readonly` — read/export only; sole write exception is inventory
    `audit:true` (Audit product catalog shelf checks); no spoilage/quantity/metadata/
    delete/Sync Data writes. Server enforces permissions; UI disables buttons
    and marks controls accordingly (`#userBadge` shows name + role; change
    password via header button).
- **Attribution:** `inventory_products` and `expirations` gained
  `created_by`/`updated_by`; mutations write display-name actor and responses
  include it. `activity_log` records timestamp/actor/role/**device**/action/
  db/target/detail; `GET /api/activity?limit=N` (default 100, max 500) feeds
  the collapsible “Recent activity / changes by user” panel in both apps.
  `getAuth` reads `X-Device` (sanitized 48-char label); web clients send a
  browser-derived `x-device` label, desktop `cloud-sync.json` supports
  `"device"` (env `BARCODE_SYNC_DEVICE`, defaults hostname) alongside
  `"operator"`/`X-Actor`; token fallback uses actor `desktop-sync`, device
  `desktop`. Entries display `actor on device (role)`.
- **Conflicts (409) — per-field:** `handleUpdateProduct` and
  `handleUpdateEntry` accept `base_fields` (the client's original value for
  each field it is changing). For every supplied field, its current stored
  value is compared with the client's baseline: edits to **different** fields
  edited elsewhere merge cleanly and the response adds `notices:
  [{field,label,updated_by,updated_at,rev}]` for fields changed since
  `base_rev`; **same-field** changes return 409 with
  `{error:"conflict", message, product|entry, conflicts:[{field,label,
  base_value,current_value,updated_by,updated_at}], conflict:{expected_rev,
  current_rev,updated_by,updated_at}}` and no mutation/cache write.
  `force:true` bypasses and overwrites; legacy clients without `base_fields`
  still get the whole-row `base_rev` conflict check. Successful edits stamp
  `field_updates[field]={by,at,rev}` (same for relookup/lookup enrichment).
  Scans of known products increment atomically (clients omit `base_rev`);
  new UPCs with `base_rev:0` still conflict if added/edited elsewhere; audit
  scans omit `base_rev` and rely on the conditional upsert. Clients show a
  modal “This item is being edited/added elsewhere” with per-field
  yours/theirs/editor/time lines; **Keep existing data** (default) keeps the
  cloud values for conflicting fields and still saves non-conflicting fields;
  **Force this add/edit** overwrites. Offline queued PATCH strips `base_rev`
  and `base_fields` so replay is last-write-wins. Activity/log panels refresh
  on mutations and every 30s.
- **Thrown-away marking:** `PATCH /api/expirations/:id` accepts
  `thrown_away` (absolute units thrown away for the entry; 0 clears the mark;
  validated `0 ≤ thrown_away ≤ quantity`, including when `quantity` is lowered
  in the same or a later edit — otherwise 400 `bad_input`). Per-field
  `base_fields`/`base_rev` conflicts cover `thrown_away` (label "Thrown away");
  activity logs action `throw-away` with device label. `mapEntry` returns
  `thrown_away` + `remaining_quantity = quantity - thrown_away`;
  `handleListEntries` keeps all rows (UI shows `thrown` rows struck through
  with stock `N (X thrown)`), while `queryReport` filters
  `(quantity - COALESCE(thrown_away,0)) > 0` and reports/daily email use
  remaining stock and note `(N thrown away)` for partial rows. Delivery
  stock summaries subtract thrown units too. `POST /api/expirations` accepts
  optional `thrown_away` (offline pending-create replay after marking a
  queued row thrown away).
- **Desktop ↔ D1 spoilage sync (`POST /api/sync/spoilage`, auth canWrite):**
  the desktop app (`spoilage_sync.py cloud_sync_now`) sends
  `{entries:[{client_key, cloud_id, legacy_id, base_rev, base_fields?, upc,
  expiration_date, quantity, location, entry_mode, thrown_away, source_db,
  recorded_at, updated_at}], deleted:[{client_key, cloud_id}], device}` and
  receives all active rows + tombstones:
  `{ok, server_time, entries:[…mapEntry incl. client_key/rev], deleted:[{id,
  client_key, rev, updated_at}], applied:{created, updated, unchanged,
  deleted, conflicts}, conflicts:[{field, label, local_value, cloud_value}],
  errors}`. Matching order: `cloud_id` → `client_key` → one-time **legacy
  adoption** for pre-sync rows (`id` + `upc` + matching `recorded_at` while
  D1 `client_key` is NULL/empty; sets the desktop key, never duplicates).
  With `base_fields` (last synced field snapshot from desktop
  `cloud_base_json`), only desktop-changed fields are considered; fields also
  changed in D1 keep the **cloud value** as a conflict, non-conflicting fields
  merge. Without `base_fields` (new/legacy first sync) newer `updated_at`
  wins. New entries require `client_key` + UPC/date/quantity and are inserted
  with `client_key`; existing rows adopt a missing `client_key`. Validation
  errors are returned per entry (non-fatal, 200 with `errors`). `deleted`
  soft-deletes matching active rows (requires `canDeleteSpoilage`; otherwise
  error in `errors`); deleted rows and tombstones are always returned so the
  client converges (cloud deletion wins). Updates stamp `field_updates` and a
  summary `sync-spoilage` activity row with device/actor; no `op_id` cache is
  required because rows are matched idempotently by key/cloud_id. Desktop
  sends `X-Actor`/`X-Device` labels and keeps local edits made while the HTTP
  request was in flight (row guard).
- **Migration:** `migrations/0004_users_attribution_conflict.sql` adds user
  table, activity log, attribution columns, legacy `admin` row;
  `migrations/0005_field_conflicts_device_labels.sql` adds `field_updates`
  to `inventory_products` + `expirations` and `device` to `activity_log`;
  `migrations/0006_stage_one_improvements.sql` adds `expirations.location`
  (default backstock), `expirations.entry_mode` (default delivery), and
  `report_recipients`; `migrations/0007_thrown_away.sql` adds
  `expirations.thrown_away INTEGER NOT NULL DEFAULT 0`;
  `migrations/0008_product_fields.sql` converts `inventory_products` to
  vendor/srp/cost/shelf_stock/back_stock and drops legacy fields.
  Production D1 schema was originally applied with `wrangler d1 execute
  spoilage-tracker-db --remote --file=...` (legacy files 0004-0008 etc.); after
  the 2026-12-20 `0013_workflow.sql` apply, `d1_migrations` records all
  0001-0013 rows so `wrangler d1 migrations apply --remote` works going forward.
  A fresh local D1 uses `wrangler d1 migrations apply --local --persist-to …`. User seed rows are
  inserted separately (never commit password hashes/temp passwords).
- **API additions:** `POST /api/change-password`, `GET /api/activity`,
  `GET /api/users` (admin). Protected `/api/users` returns public fields only.

## CoPOS area — simulator & bridge (`/co-pos`)

The CoPOS tools have their own area on the domain, sharing the same login cookie, roles and CSP as `/spoilage/` and `/inventory/`. **CoPOS data lives in a dedicated Cloudflare D1 database** `copos-tracker-db` (Worker binding `COPOS_DB`, ID `redacted-id`), completely separate from the inventory+spoilage database (`spoilage-tracker-db`, binding `DB`). Inventory catalog/bridge operations still use `DB`; simulator `copos_*` tables use `COPOS_DB`:

| URL | What it is |
|---|---|
| `/co-pos/` | Static portal linking both apps (pre-cached with the shell as part of v15). Linked from the home landing page and the Spoilage/Inventory nav bars. |
| `/co-pos/sim/` | Blue-screen clean-room **CoPOS simulator** as a web app (`public/co-pos/sim/index.html`, `app.js`, `style.css`). |
| `/co-pos/bridge/` | **CoPOS Bridge** web app (`public/co-pos/bridge/index.html`, `app.js`, `style.css`): cloud inventory → CoPOS files, CoPOS files → cloud inventory, and **Amend CoPOS DB** (permanent cloud `copos_items` updates from CoPOS export files with preview, confirmation, automatic cloud backup and admin restore). |

The static shells and their JS modules are served by Workers Assets; every `/api/copos/*` route is behind the normal session auth (`GET /api/session`, `/api/login`, role permissions). Read-only accounts can browse/preview/export; writes require `canWriteInventory`; deleting items/categories/locations and store constants require admin (`canManageDatabases` / `canDeleteInventory`). Browser JS and Node tests share the codec code in `public/co-pos/lib/`:

| File | Purpose |
|---|---|
| `public/co-pos/lib/format.js` | CoPOS column specs/preambles, cell/date/number/GTIN cleanup, TSV writer, text parsers (categories, pricing, counts, locations, sale files, movement reports, TLOG layouts/transactions), `detectTextKind`, category auto-mapping, catalog normalization/dedupe, `buildCoposExport` (ITMCAT/ITEMS###/IPTMP###/manifest). |
| `public/co-pos/lib/plan.js` | `ITEM_TEMPLATE` row parsing, normalized CoPOS items, field/heading selection (`FIELD_SPECS`/`resolveFieldSelection`), selected-database scope filter (`dbSlugs`/`filterCatalogByDbs`), `buildImportPlan` (matched/new/conflicts/duplicates, staged category references, `target_only` single-target and `multi_target` Write selected databases with per-DB matched rows/new `target_slugs`), `compareCounts` scope, `tlogSummary` (netted returns). |
| `public/co-pos/lib/xlsx.js`, `zip.js` | Stdlib browser/Node ZIP reader + CoPOS 4.1 Item Database `.xlsx` reader (shared strings, streaming sheet parse, Excel serial dates, dirty flags, apostrophe handling, extra headers) and store-only ZIP writer for downloads. |
| `public/co-pos/auth.js` | Shared login/session UI for `/co-pos` pages (same `/api/session` cookie; role labels; must-change-password flow; logout). |

### Web simulator (`/co-pos/sim/`)

- **Screens:** `1 Register` (sale/return, sale-price windows, member discount, 7% default tax, cash/card, persistent sales headers/lines, receipt preview; switching Sale/Return clears the cart; returns refund regular SRP even for inactive items), `3 Reports` (recap/dept/top/valuation with date range; recap separates sales from returns, dept/top net returns; **3.21 Daily Movement**), `4.1 Items`, `4.2 Categories`, `4.6 Locations`, `6.1.2 Periodic Counts`, `8.1 Price &amp; Sale Editor`, `8.2 Margin Calculator`, `9.1 Store Constants`, `9.8 Status/Valuation`, `10.6 Import/Export`, `11 Help`, `13 Controller`, plus clean-room public reference pages (`public/co-pos/lib/reference.js`: 4.11, 6.21, 6.26, 8.8.1/8.8.2, 8.9.8/8.9.9, 9.4/9.5/9.8/9.15/9.16/9.20/9.22/9.24, 10.5/10.14/10.17/10.20/10.28/10.30/10.31, 13.1-13.6) and **10.10 App ↔ CoPOS Catalog Audit** (`public/co-pos/lib/reconcile.js`, exact + PLU-alias comparison of App source vs `copos_items`: app-only items, CoPOS-only/movers, cost/SRP/description mismatches). Prompt (`Job =>:` / `Option =>:`) accepts option numbers; `Esc` closes dialogs or goes back one menu level; global keys match desktop Qt/Tk (`F10` Help, `.v` Version, `.o` export filenames, `ON` signed-on/status, `13`/`controller`/`Ctrl+Alt+F2` Controller, `.q`/`12` logout).
- **SOURCE bar:** `CoPOS database` (dedicated cloud D1 `COPOS_DB` / `copos_*` tables, writable by role) or `App database (READ-ONLY)` (live derived CoPOS view over the cloud Barcode Inventory catalog via `src/copos_app_source.js`: category/brand codes derived, dept 1, SRP/cost/QOH from `inventory_products`; deduped by canonical GTIN, no writes). Read-only accounts get disabled write controls and read-only editor dialogs.
- **Tables:** Items is server-side paged (100 rows) with server-side search and clickable headings (▲/▼, numeric-aware, blanks last; sort/search apply to the whole database, not just the rendered page). Categories/Locations sort client-side the same way. Double-click or Edit opens the full CoPOS item editor; item/category/location deletes confirm first; deletes refuse items with sales history and categories/locations still in use.
- **Reports/exports/imports (3, 6, 8, 10):** desktop-parity reports recap/dept/movement/returns/top/daily/valuation/missing-cost/on-sale/reconcile; exports ITEMS/ITMCAT/IPTMP/movement/**daily**/counts/TLOG; imports CoPOS 4.1 `.xlsx`, ITEMS template, ITMCAT, IPTMP, counts, `SA######.TXT` sale files and location files. `DAILYMOVEMENT.TXT` uses the 43-column movement report layout consumed by `copos-bridge` daily movement (net Qty Sold; Qty Spoiled 0). App-source mode shows the no-sales note for 3.21 report and returns 403 for daily/counts/movement/TLOG exports. Large files post to `/api/copos/sim/import/{rows,categories,counts,sale,locations}` in batches; `.xls` is refused. Extra parity screens: merge items/categories, replace text, 8.9 price/sale processing, 9.8.1 JSON backup download, disk usage, item count, 10.9 departments and desktop-style scope pages. Movement/TLOG remain export/report outputs, not imports.
- **Web limits:** movement/TLOG files are export/report outputs (not import files, same as desktop bridge); simulator backup downloads a JSON snapshot rather than a SQLite file; one store tax rate for all taxable classes; app source has no locations/cost/sales. CoPOS simulator data is cloud D1-backed (no local SQLite file).
- **API routes:** `GET /api/copos/sim/{state,items,categories,locations,counts,report,export}`, `GET|POST /api/copos/sim/items`, `POST /api/copos/sim/items` (save/rename), `GET|DELETE /api/copos/sim/items/:code`, `POST /api/copos/sim/categories`, `DELETE /api/copos/sim/categories/:code`, `POST /api/copos/sim/locations`, `DELETE /api/copos/sim/locations/:code`, `POST /api/copos/sim/{meta,count,sale}`, `POST /api/copos/sim/import/{rows,categories,counts}`. `source=app` is accepted on read/export/report routes.

### Analytics Dashboard (analytics-v1 — read-only)

- **API:** `GET /api/analytics` (auth required; 401 unauth). Query params `days` (1–365 default 30), `category`, `vendor`, `db_slug`/`db_slugs`/`aisle`/`aisles` (comma-separated or repeated, lowercased/deduped ≤50), `limit` (1–500 default 200), `today` (strict `YYYY-MM-DD`, else store-TZ today). Uses `loadBridgeCatalog(env, auth)` so aisle-restricted users only read accessible aisles; requesting an inaccessible aisle returns 403. Response includes `sources: {inventory_products, copos_items, daily_movement_rows, spoilage_lots, today}`.
- **Sources:** Barcode Inventory product snapshot (`inventory_products`/`inventory_databases`; canonical-UPC primary dedupe, on-hand/shelf/back, out-of-stock/negative counts, stock cost/SRP value), active Spoilage Tracker lots (`expirations` remaining units, expired/expiring 7d/14d units, spoilage-at-risk value), staged CoPOS daily movement rows (`copos_daily_movements` within previous+current periods; sales/spoilage/revenue/COGS/gross profit, matched via active `COPOS_DB.copos_items` + shared aliases/PLU matching), and the mapping registry. All reads are SELECT-only; no inventory, spoilage, CoPOS, price-batch, workflow or ledger writes; no new D1 migration.
- **Pure model `public/co-pos/lib/business_metrics.js`:** `normalizeAnalyticsParams`, `analyticsParamsText`, `buildAnalytics`, `analyticsText`, `analyticsDailyCsv`, `analyticsTopCsv`. `analytics-v1` returns UTC period bounds (`from`, `to`, `previous_from`, `previous_to` and day count), `summary` (`current`, `previous`, `delta`, `delta_pct`, `inventory`, optional `health`), `daily` series (D days), `by_category`/`by_aisle`/`by_vendor` rollups, `top_sellers` (limit), `spoilage` (top items, expiring/expired lots ≤14 days capped at 100 with estimated value), deterministic `insights` in fixed order (`no_sales`, `negative_stock`, `expired_stock`, `expiring_soon`, `out_of_stock`, `high_shrink`, `sales_drop`/`sales_growth`, then health `price_drift`/`replenishment`), assumptions and `rows_total`/`rows_returned`. Unmatched movement rows and orphan lots are included only when `includeUnmatched` and no category/vendor/aisle filters are active. JS half-up rounding: r2 for money/units, r1 for percentages/daily averages. CSVs use CRLF and formula-injection guards.
- **Optional health blocks (`src/analytics.js`, each isolated in try/catch so analytics never fails if a helper is unavailable):** price sync via `scorePriceSync` → `{drift_rows, clean, matched, local_only, copos_only}`; replenishment via `buildReplenishmentSuggestions` with recent 30-day canonical movement sales → `{order_lines, order_units, estimated_order_cost, by_status, vendors_with_orders}`.
- **Web UI (`/co-pos/bridge/`):** tab `#tabAnalytics` text **Analytics** after Replenish and before Amend; panel `#analyticsPanel`; controls `#analyticsDays`, `#analyticsCategory`, `#analyticsVendor`, `#analyticsAisles`, `#analyticsRefreshBtn`, `#analyticsExportJsonBtn`, `#analyticsDailyCsvBtn`, `#analyticsTopCsvBtn`; panels `#analyticsSummary`, `#analyticsMeta`, `#analyticsAssumptions`, `#analyticsCompareWrap`, `#analyticsTrendWrap`, `#analyticsSpoilageTrendWrap`, `#analyticsCategoryWrap`, `#analyticsAisleWrap`, `#analyticsVendorWrap`, `#analyticsTopWrap`, `#analyticsSpoilageWrap`, `#analyticsExpiringWrap`, `#analyticsHealthWrap`, `#analyticsInsightsWrap`, `#analyticsLog`. CSP-safe daily revenue/units and spoilage bar charts (`.analytics-bars` with escaped accessible title attributes), period comparison table, category/aisle/vendor rollups, top sellers, spoilage top items + expiring lots, health table, insights list, JSON + Daily CSV + Top CSV downloads, read-only/no-forecast/no-write hint and log. All user-derived text escaped via `esc()`; auto-loads on tab open and refreshes on filter changes.
- **Shell/tests:** `public/sw.js` cache deployed as `spoiled-rotten-shell-v99`. Tests web **203/203** (`node --test tests/*.test.mjs`; new `tests/copos-analytics.test.mjs` 3 tests covering pure model/KPIs/deltas/rollups/spoilage/insights/CSV/filters/no-mutation, D1 API auth/KPIs/health/sources/filters/aisle 403/params clamp/no rows changed, and UI markup/functions/shell). `node --check` clean on changed JS files. No D1 migration. Field-readiness pass (2027-01-02): synthetic 2-day movement simulation (sales/spoilage, new aisle inventory, new lots/dates, zero-padded PLU, unmatched quick-add, backups) passed 76 checks; field-fixture parity across analytics/replenishment/scenario/sell-by was 0 diffs; daily-movement reapply uses stable Default marker source (no extra backup); analytics matches PLU candidate keys; desktop sell-by normalizes raw spoilage rows; CLI `--store` works globally before `analytics`; live read-only browser smoke of all pages/bridge tabs showed no JS errors; standalone Android builds/tests passed. No production rows modified.

### Full repo code audit (2027-01-01)

- **Regression matrix all green (re-run after audit fixes unless noted):** web **203/203** (`node --test tests/*.test.mjs`), all first-party JS `node --check` clean, Worker index import OK; copos-bridge **95/95** + integration **1/1**, bridge Qt **52/52**; `barcode-inventory` Tk **185/185**, Qt **199/199**, suiteqt **55/55**; `spoilage-tracker` Tk **74/74**, Qt **59/59**, suiteqt **54/54**; `copos-sim` Tk **47/47**, Qt **40/40**, suiteqt **54/54**; `pyside6-conversion` staging `run_tests.sh` exit 0 (389 tests per README); Python `compileall` OK for all upstream app repos; `grocerystack` audit OK + sync UP TO DATE; `groceryslim` web **120/120**, audit OK + sync UP TO DATE.
- **Audit fixes:** Python desktop models now use JavaScript-compatible half-up rounding via `jsnum.py` (`scenario_lab.py`, `replenishment.py`, `sell_by.py`, `price_sync.py`, `count_reconcile.py`, `daily_close.py`) — closes web/desktop parity drift on `.5` cases; scenario/replenishment spoilage-lot input now accepts both raw `quantity - thrown_away` rows and normalized `remaining` rows; replenishment recent daily movement keys are canonicalized; parity regression assertions added for odd rates and lot remaining; public docs/example configs scrubbed of leaked Worker deployment IDs and personal email.
- **Live safety verification (read-only):** `/api/health` 200, shell **`spoiled-rotten-shell-v93`**, live bridge Replenish/Scenario Lab markers + app.js syntax OK; new endpoints unauth 401 (`/api/replenishment`, `/api/scenario-lab`, `/api/scenario-lab/runs`, `/api/ops-ledger`, `/api/data-quality/inbox`, `/api/mapping-registry`); production D1 `spoilage-tracker-db` has all expected tables/columns for migrations 0025–0028 (registry, inbox dismissals/task source columns, `ops_ledger`, `scenario_lab_runs`), `copos-tracker-db` has `copos_amend_backups`/`copos_amend_backup_rows`; no production rows modified by the audit. Blank-page follow-up (2027-01-02): CoPOS Bridge client metrics module renamed to `public/co-pos/lib/business_metrics.js` because ad-blockers block script URLs containing `analytics.js`, which broke the module graph and left both views hidden; added default-visible login, `/co-pos/boot-guard.js` error fallback and `/api/report-summary` alias (legacy `/api/analytics` kept); verified in a uBlock Origin Firefox profile (all 51 public assets and all six pages load; Analytics tab live); shell **`spoiled-rotten-shell-v99`**. Second independent audit pass: hardened ops-ledger sync/record and DQ dismiss/restore permissions (manager/admin/token only), added aisle-restricted filtering on shared catalog + replenishment/scenario/ops/DQ reads and request-scope 403s, fixed mapping-registry delete validation and made replace-import non-destructive, added CSV formula-injection guards, scenario facet null guard + ownership-aware delete button, LIKE-wildcard escaping, DQ sync race handling; aligned desktop/web PLU-suffix matching, inactive-item exclusion, null-quantity lot handling, zero-price fallback, margin rounding formula, strict UTC dates and count-export half-up rounding; regression assertions added. Remaining low-risk notes: migration 0026 is not rerunnable (SQLite ALTER ADD COLUMN), ledger FNV/hash watermark edge cases, and staging remains the older base reference.
- **Honest notes:** `pyside6-conversion` staging stays the base reference snapshot (its CoPOS bridge UI does not include the later upstream tabs; upstream `copos-bridge` is source of truth); `spoilage-tracker-data` is intentionally private and tracks the runtime snapshot for scheduled email/lookup workflows.

### Replenishment & Par Suggestions (2026-12-31)

- **No new migration.** API `GET /api/replenishment` (auth required; query `lead_days` 0–60 default 3, `safety_days` 0–60 default 3, `par_days` 1–120 default 10, `fallback_par_units` 1–1000 default 6, `fallback_reorder_floor` 0–998 default 2, `category`, `vendor`, `db_slugs`, `today`, `limit` 1–1000 default 300) returns read-only `par-v1` suggestions: summary (order lines/units/est cost, by status/priority/velocity source/category/aisle/vendor, vendors with orders), vendor rollup, rows (stock/usable, spoilage risk/expiry, daily rate/source/confidence, ROP, par target, projected at delivery, suggested order, est cost, status/priority/action/reasons), sources counts. Uses copos_daily_movements recent 30d (canonical keys) first, then copos_items sales_30d/3mo/6mo + prices, inventory products, expirations, mapping registry; inventory-only fallback when no velocity; negative stock count-first. Never mutates live data.
- **Pure lib `public/co-pos/lib/replenishment.js`** mirrors desktop `copos-bridge/replenishment.py` (normalize params, projection, text, CSV).
- **Web Replenish tab** (`#tabReplenish`, `#replenishPanel`, after Scenario Lab): lead/safety/par days, fallback par/floor, category/vendor/aisle selectors, status filter, hide no-order/overstock, summary cards, meta/assumptions, vendor table, item table, JSON/CSV export, log; auto-loads on tab open, refreshes on change.
- **Deployment:** shell **`spoiled-rotten-shell-v93`**; Worker redeployed; live `/api/health` 200, live sw v93, live bridge HTML Replenish markers, live app.js syntax OK, unauth `/api/replenishment` 401. Tests web **200/200** (`tests/copos-replenishment.test.mjs` 3 tests); copos-bridge **93/93** + integration 1 + Qt **51/51**.

### Scenario Lab (2026-12-31)

- **Migration `0028_scenario_lab.sql`** applied to production `spoilage-tracker-db` (verified `scenario_lab_runs` + indexes): stores name/note, horizon/demand/price/cost/shrink levers, category, db_slugs_json, params_json, result_json, creator fields, timestamps, rev, soft-delete.
- **Pure model (`public/co-pos/lib/scenario_lab.js`):** `normalizeScenarioParams` clamps/bounds and dedupes scope; `scenarioParamsText`; `buildScenarioProjection` linear-v1 read-only projection with daily velocity (sales_30d→sales_3mo→sales_6mo), FEFO lot-capacity spoilage risk × shrink multiplier, stockout/reorder vs on-hand, baseline/scenario/delta totals & %, category/aisle rollups, highlights, impact-ranked rows; `scenarioProjectionText`, `scenarioRowsCsv`. Never writes live data.
- **API (`src/scenario_lab.js` routes):** `GET /api/scenario-lab` (auth `canUseWorkflow`, migration 503 guard; defaults, model formula/disclaimer, facets, saved runs summaries); `POST /api/scenario-lab/preview` (auth; body params top-level or under `params`; returns projection; no writes/no migration needed; limit ≤500); `POST /api/scenario-lab/save` (auth; server recomputes, inserts `scenario_lab_runs`, logs `scenario-lab-save` activity/ops ledger); `GET|DELETE /api/scenario-lab/runs` (list/single `?id=`; DELETE creator/manager/admin/token only, soft-delete + `scenario-lab-delete` activity).
- **Web Scenario Lab tab** (`#tabScenarioLab`, `#scenarioLabPanel`, after Ops Ledger): name/note, horizon/demand/SRP/cost/shrink inputs, category select, multi-select aisle scope, Preview, Save, summary cards, baseline vs scenario compare table with Δ/Δ%, assumptions, highlights, item projection table, saved scenarios Load/Delete, Export JSON/CSV, log. Lazy-loads metadata on tab open.
- **Deployment:** shell cache **`spoiled-rotten-shell-v90`**; migration 0028 applied; Worker redeployed; live `/api/health` 200, live bridge HTML Scenario Lab markers, live app.js `node --check` clean, unauth GET `/api/scenario-lab`/`/runs` and POST `/preview` 401. Tests web **197/197** (`tests/copos-scenario-lab.test.mjs` 3 tests); copos-bridge **91/91** + integration 1 + Qt **50/50**; shell-cache regexes generalized to `v[0-9]+`.

### Unified Operations Ledger (2026-12-31)

- **Migration `0027_ops_ledger.sql`** applied to production `spoilage-tracker-db` (verified `ops_ledger` table): event_key UNIQUE, occurred_at/ingested_at/store_day, source_system/app, category, action, outcome, actor/actor_role/actor_id, db_slug, entity_type/key, reference, detail, qty_delta/amount_delta, before_json/after_json, correlation_id/source_ref, source_table/row_id/device/metadata_json + indexes (occurred/day/category/source/aisle/entity/reference).
- **Core + dual-write:** `src/ops_ledger_core.js` maps `activity_log` actions to ledger categories/source systems (`inventory`, `spoilage`, `bridge`, `copos`, `movement`, `counts`, `pricing`, `workflow`, `inbox`, `registry`, `email`, `admin`, `sync`, `other`), infers outcome, normalizes timestamps, builds `op:v1:activity:<id>` rows; `users.js::logActivity` calls it via dynamic import after inserting `activity_log`, so all new operations appear immediately. Missing ledger module/table is ignored safely (slim).
- **API (`src/ops_ledger.js`, routes in `src/index.js`):**
  - `GET /api/ops-ledger` — auth `canUseWorkflow`; 503 before migration; filters from/to (store_day), category, source, outcome, db_slug, actor, search/q, entity_key, reference, correlation_id; pagination limit ≤500 (≤5000 for CSV) + offset; returns entries (parsed before/after/metadata), pagination, summary (total, ledger_total, earliest/latest, qty/amount sums, by_category/source/outcome/aisle, last_ingested_at); `format=csv` returns downloadable filtered CSV.
  - `POST /api/ops-ledger/sync` — auth `canUseWorkflow`; idempotently ingests activity_log (incremental after max source_row_id, up to 6000 rows/call) plus price batches/lines, daily movement reports/applied lines, CoPOS amend backups (COPOS_DB), mapping_registry_provenance, workflow tasks/notes (author_id), category_change_requests; returns counts per source and ledger total; repeated sync inserts 0.
  - `POST /api/ops-ledger/record` — auth `canUseWorkflow`; up to 200 explicit events/request; caller event_key or deterministic hash fallback; requires action; duplicate keys skipped; actors default to session user/token, supports override, before/after/metadata, qty/amount deltas, correlation/source refs.
- **Web Bridge Ops Ledger tab** (`#tabOpsLedger`, `#opsLedgerPanel`, after Work Inbox): auto-syncs existing logs on first open; filters From/To date, Category, Source (with counts), Aisle, Outcome, Search, Limit; summary cards; Newer/Older pagination; entries table (when, category/action, source/app, actor, aisle, entity, ref, outcome, Δqty, Δamount, detail + expandable before/after & metadata); Sync existing logs, Refresh, CSV download (server), JSON download (filtered view); sync log.
- **Deployment:** shell cache **`spoiled-rotten-shell-v89`**; migration 0027 applied remote; Worker redeployed; live `/api/health` 200, live bridge HTML Ops Ledger markers present, live app.js `node --check` clean, unauth `/api/ops-ledger` and `/api/ops-ledger/sync` 401. Tests web **194/194** (`tests/copos-ops-ledger.test.mjs` 3 tests); copos-bridge **89/89** + integration 1 + Qt **49/49**.

### Data-Quality Work Inbox (2026-12-31)

- **Migration `0026_data_quality_inbox.sql`** applied to production `spoilage-tracker-db`: workflow task linkage columns `source_system`, `source_ref`, `source_key`, `finding_kind`, `last_seen_at` (unique partial index on non-empty `source_key`); `data_quality_dismissals(source_key PK, reason, dismissed_by, dismissed_at, until)`. Existing workflow tasks/notes/mentions APIs unchanged; `parseTask` exposes the new fields.
- **API (`src/data_quality_inbox.js`, pure `public/co-pos/lib/dq_inbox.js`):**
  - `GET /api/data-quality/inbox` — auth `canUseWorkflow`; computes findings from cloud inventory catalog, CoPOS `copos_items`, active `expirations`, mapping registry; annotates matched `existing_task`; summary counts by kind/severity/task-type and tasked/untasked/open/done/orphan/dismissed; 401 unauth; 503 before migration 0026.
  - `POST /api/data-quality/inbox/sync` — manager/admin `canManageTasks`; selects findings by `keys/kinds/severities/db_slugs` and optional `assignee_username || assignee_user_id`, `priority`, `due_date`; idempotent upsert by `source_key` into shared `workflow_tasks` (`source_system='data-quality'`), no duplicate tasks; `done` tasks skipped; soft-deleted revived; unknown assignee 400; enforces aisle access; creates `task_assigned` in-app notification (`sendEmail:false`); logs `dq-inbox-sync`.
  - `POST|DELETE /api/data-quality/inbox/dismiss` — auth `canUseWorkflow`; dismiss by key(s) with optional reason and `until` date; expired dismissals return automatically; DELETE restores.
- **Work Inbox web tab** (`#tabDqInbox`, `#dqInboxPanel`, after Registry): summary cards, severity/kind filters, Hide already tasked, assignee username, Refresh findings, Push all / Push selected, Dismiss selected (reason), log; findings table shows severity/kind/title/detail/suggestion/aisle/code, linked workflow task badge (#id/status/assignee) and source; lazy-loads on tab open. Existing shared workflow inbox/tasks UI shows pushed tasks with notes/@mentions and handles completion; completed tasks are respected by sync.
- **Finding coverage:** App↔CoPOS catalog audit (app-only items, CoPOS-only/movers, cost/SRP/description drift), Barcode Inventory negative stock/missing metadata/duplicate UPCs, Spoilage parity/orphan/expired lots, Sell-By Risk high non-expired rows, expired CoPOS sale windows, missing aisle location map and unmapped categories.
- **Deployment:** shell cache **`spoiled-rotten-shell-v88`**; D1 migration 0026 applied remote (5 task columns + dismissals table verified); Worker redeployed; live `/api/health` 200, live bridge HTML Work Inbox markers, live app.js `node --check` clean, unauth inbox/sync 401. Tests web **191/191** (`tests/copos-work-inbox.test.mjs` 3 tests); copos-bridge **87/87** + integration 1 + Qt **48/48**.

### Shared Mapping Registry (2026-12-31)

- **Migration `0025_mapping_registry.sql`** (applied production D1): `mapping_registry_settings` (seeded with default department/vendor/margin/flags/units/target/random-weight categories), `mapping_registry_categories`, `mapping_registry_locations`, `mapping_registry_aliases`, `mapping_registry_provenance`. No store data included.
- **API (`src/mapping_registry.js`, pure `public/co-pos/lib/registry.js`):** `GET /api/mapping-registry` (normalized defaults/categories/locations/plu_aliases/field_provenance + summary; 401 unauth, 503 before migration); `POST|DELETE /api/mapping-registry/category|location|alias|provenance|settings`; `POST /api/mapping-registry/import` (merge/replace bulk JSON). Edits require `canImportData`/`canEditProductMetadata`/`canManageCategoryChanges`; activity logged; alias upsert returns refreshed registry; provenance upserts unique `(entity_type, entity_key, field_name, source_system, source_ref)`.
- **UI:** new **Registry** tab (`#tabRegistry`, `#registryPanel`) with summary, Refresh, Download JSON, Import JSON, Migrate browser mapping → registry, aisle/location add/save/remove, PLU alias add/save/remove, field provenance add/filter/remove. Export tab category edits now save to `/api/mapping-registry/category`; `state.mapping` built by `registryToMapping()`; legacy localStorage `copos_bridge_mapping_v1` is only offline fallback and migration source. Export uses location map for item `Location`.
- **Integrations:** Sell-By Risk (`src/sell_by_risk.js` → `scoreSellByRisk`), Price Sync (`src/price_sync.js` → `scorePriceSync`), Count Reconciliation (`src/count_reconcile.js`/`compareCounts`) load registry aliases; counts apply (`handleBridgeImportCounts`) records field provenance for quantity/shelf/back; price-batch apply (`src/price_batches.js`) records SRP/Cost provenance. Counts apply continues to align Spoilage lots via `stock_parity.js`.
- **Deployment:** shell cache **`spoiled-rotten-shell-v87`** adds `/co-pos/lib/registry.js`; D1 migration 0025 applied remote (all 5 mapping_registry tables verified); Worker redeployed; live `/api/health` 200, live app.js `node --check` clean, live Registry markers present, unauth `/api/mapping-registry` 401. Tests web **188/188** (`tests/copos-registry.test.mjs` 4 tests); copos-bridge **85/85** + integration 1 + Qt **47/47**.

### Count Reconciliation + Price Sync (2026-12-31)

- **Counts tab (`#tabCounts`, `#countsReconcilePanel`)**: month field, `#countSourceBtn` loads `GET /api/copos/bridge/counts/source` (cloud `COPOS_DB` `copos_counts`), `#countFileInput` parses an `INYYYYMM.TXT` file in-browser, `#previewCountReconcileBtn` posts rows + `db_slugs` + reason map to `POST /api/copos/bridge/counts/reconcile`. Response uses `public/co-pos/lib/counts_reconcile.js::buildCountReconciliation`, adding Spoilage lot shelf/back/total, `spoilage_mismatch`, variance direction, reasons (`spoilage_waste`, `unrecorded_sales`, `receiving`, `theft_shrink`, `count_error`, `other`) and `summary.missing_reason/ready_to_apply`. Per-variance reason selects feed `#applyCountReconcileBtn`; apply chunks 200 rows to `POST /api/copos/bridge/import/counts` with `enforce_reasons:true` and `reasons` (server rejects missing/unknown codes, updates inventory shelf/back preserving backstock, then reconciles tracked Spoilage lots through `reconcileSpoilageStockFromInventory`, logs reasons + `spoilage_reconciled`). `#exportCountsBtn` downloads `INYYYYMM.TXT` via `GET /api/copos/bridge/counts/export?month=&db_slugs=` (inventory counts to CoPOS).
- **Price Sync tab (`#tabPriceSync`, `#priceSyncPanel`)**: `#refreshPriceSyncBtn` calls `GET /api/copos/bridge/price-sync` (`src/price_sync.js` + `public/co-pos/lib/price_sync.js`) comparing inventory SRP/Cost with `COPOS_DB.copos_items` and sale windows; table shows local/CoPOS prices, deltas, issues, sale state and action. `#priceBatchBtn` creates a draft in the existing `/api/price-batches` workflow for CoPOS → inventory differences (lines with `db_slug, upc, title, note, new_srp, new_cost`; requires manager/admin `canManagePriceBatches`). `#priceExportBtn` downloads `IPTMP001.TXT` (`GET /api/copos/bridge/price-sync/export?direction=local_to_copos`) for local → CoPOS mismatch rows. Audit is read-only.
- Shell cache **`spoiled-rotten-shell-v86`**; live Worker redeployed 2026-12-31, live JS syntax + new route markers checked; web tests **184/184** (`tests/copos-count-price.test.mjs` 4 tests); no D1 migration (uses existing `copos_counts`, inventory tables, `stock_parity.js`, price batches).

### Daily Close + Sell-By Risk (2026-12-31)

The bridge has two additional tabs backed by read/write-safe endpoints:
- **Daily Close** (`#tabDailyClose`, `#dailyClosePanel`): choose From/Thru dates (default yesterday), preview `GET /api/copos/bridge/daily-close/source` (builds 3.21 movement rows from cloud `COPOS_DB` `copos_sales_headers`/`copos_sales_lines` + `copos_items`, net S−R non-voided, Qty Spoiled 0), then POST the same rows to the existing `POST /api/copos/bridge/import/daily-movement/preview` / apply pipeline with `source=copos-db`, `db_slugs`, `add_new_default`, markers and idempotent period totals. Preview returns `spoilage_reconciliation` (`src/copos_daily_movement.js::buildSpoilageReconciliation`): compares CoPOS Qty Spoiled against Spoilage Tracker manual `thrown_away` quantities on normal lots dated in the period, labelling `matched` / `copos_higher` / `spoilage_tracker_higher`. History uses `GET /api/copos/bridge/daily-movement?limit=25`. Buttons `#previewDailyCloseBtn`, `#applyDailyCloseBtn`, checkbox `#dailyCloseAddDefault`; shows summary cards, top-10, reconciliation table and movement rows. Import ← CoPOS remains available for 3.21 files and shows the same reconciliation on its daily preview.
- **Sell-By Risk** (`#tabSellBy`, `#sellByRiskPanel`): `GET /api/copos/bridge/sell-by-risk?days=14&limit=200` (`src/sell_by_risk.js` + shared pure `public/co-pos/lib/sell_by.js`) loads cloud inventory products, `COPOS_DB.copos_items`, active main-DB `expirations` and recent `copos_daily_movements` (30-day velocity). Scores expired (`critical`), high sell-by risk (`high`), expiring soon / no-sales overstock / slow overstock (`medium`), out-of-stock reorder, with at-risk units, days left, sales/day basis, days supply, stock value and action; read-only. Controls `#sellByDays`, `#sellByLimit`, `#refreshSellByBtn`; table `#sellByTableWrap`.
- Shell cache **`spoiled-rotten-shell-v84`** includes `/co-pos/lib/sell_by.js`; live Worker redeployed 2026-12-31; web tests **179/179** (`tests/copos-daily-close.test.mjs` 6 tests); no D1 migration.

### Web bridge (`/co-pos/bridge/`)

- **Export → CoPOS:** pick any subset of cloud inventory databases (`GET /api/copos/bridge/catalog`, same D1 catalog as `/inventory/`); duplicates across DBs merge (stock &gt; 0, priced, titled, DB order). Each product's `Default # Expiration Days` is filled from Spoilage Tracker delivery lots (`loadBridgeCatalog` attaches `expiry_days` from `expirations`: expiry − recorded date, excluding `spoilage` markers), falling back to the mapping default when no lot exists. Editable category mapping table (code ≤8, description ≤30, dept, food, random weight, margin; deterministic auto codes, overrides saved in this browser's `localStorage` `copos_bridge_mapping_v1`); file prefix and pricing toggle. `Generate CoPOS files` builds ITMCAT/ITEMS###/IPTMP###/manifest in memory with a summary, warning/note list, per-file downloads and ZIP (`public/co-pos/lib/zip.js`). Inputs changed after generation invalidate the old result.
- **Import ← CoPOS:** browser-parsed `.xlsx` (CoPOS 4.1 export), `ITEMS###.TXT`, `IPTMP###.TXT` (converted to price rows), `ITMCAT.TXT` (staged as a category-code → description reference for item previews/apply), counts (`INYYYYMM.TXT`), location reference, and sale-file/movement/TLOG summary parsers. Checked databases in **2. Databases to match/update (import scope)** populate the **Target database for new items** dropdown (each checked DB, **Write selected databases (N)** when >1 checked, New database label…); **Deselect all databases** clears scope. Single target matches/writes only that DB (`target_only`, `target_slug`/`target_label`); **Write selected databases** (`write_mode:"selected"`, `db_slugs`, `multi_target`) plans one matched entry per checked DB containing the UPC and new entries targeting every checked DB, updating matches/creating new rows in each checked DB (unless Create new items is off) with no new DB creation; counts/export share checked scope. Items import field checkboxes (Title, Brand, Vendor, Category, Size, Price, Cost, Qty), presets `All fields` / `Vendors only` / `Costs only` / `Prices only`, overwrite / overwrite quantities / **Create new items (off by default)** switches, target DB or new DB label. If Create new items is checked, **Apply import** first opens `window.confirm` **“Are you sure you want to write X new items?”** where X = new CoPOS codes × target DBs (multi-write multiplies by checked DB count; Cancel logs declined and writes nothing). `Preview import` runs `buildImportPlan` locally against the filtered catalog and lists matched/new/conflicts/duplicate CoPOS rows with fill/conflict details before any write; vendor/cost follow fill-empty/conflict/overwrite rules independently; staged ITMCAT descriptions resolve category codes. `Apply import` posts batches (≤400) to `POST /api/copos/bridge/import`, which re-plans against fresh D1 state using the same target-only/multi-target contract and applies only selected fields through field-update metadata, with no silent overwrite unless overwrite enabled. Counts compare (`compareCounts` picks best-stocked duplicate per canonical GTIN, matching apply) then apply in batches to `POST /api/copos/bridge/import/counts` with the same checked `db_slugs` scope: matched rows set counted quantity preserving shelf/back split. Desktop parity (`copos-bridge`) has field selection, Vendor/Cost/Price isolation, XLSX/counts GUI, ZIP, source selection, backups/Restore and new-item defaults/confirmation.
- **Web bridge limits:** TLOG/sale/movement files are parsed for reporting summaries only (no staged sales DB writes in the browser); category writes back to inventory and live CoPOS terminal sync are not implemented; counts apply only to existing matched rows; creating a brand-new target database requires admin permission (enforced server-side). The desktop `copos-bridge` remains the local SQLite/CoPOS-file path (with matching scope, XLSX, counts GUI and ZIP features).
- **Amend CoPOS DB (third tab):** permanently updates cloud `copos-tracker-db` (`COPOS_DB`) `copos_items` from one CoPOS export file at a time. Auto-detects CoPOS 4.1 `.xlsx` / `ITEMS###.TXT` items, `IPTMP###.TXT` pricing, 18-col movement reports (`sales_6mo`, `date_last_sold`, `date_added`) and `SA######.TXT` sale files; blanks never wipe existing values. Field groups **Product details / Pricing & sale prices / Movement figures / Stock quantities (off default)**; **Allow creating new items** off default. Preview chunks (500 rows) via `POST /api/copos/bridge/amend/preview`, showing update/unchanged/new/not-found + old → new changes; **Apply** needs the acknowledgement checkbox then `window.confirm`. Apply first creates a cloud backup (`POST .../amend/backup` → `copos_amend_backups`/`copos_amend_backup_rows` in `copos-tracker-db`), then batches (`POST .../amend/apply`, 500 rows, expected `base_rev` checks; 409 on concurrent changes with backup kept), finalizes (`POST .../amend/finalize`, activity log `copos-amend`, retention newest 20), and refreshes backups (`GET .../amend/backups`). Admin-only **Restore** (`POST .../amend/restore`) restores affected rows or removes created ones and saves a `pre-restore` safety backup first. Mirrors desktop `copos-bridge` Amend CoPOS DB tab (local SQLite target + BackupLedger auto snapshot/restore).
- **API routes:** `GET /api/copos/bridge/catalog`, `POST /api/copos/bridge/import`, `POST /api/copos/bridge/import/counts`, `POST /api/copos/bridge/import/daily-movement/preview`, `POST /api/copos/bridge/import/daily-movement`, `GET /api/copos/bridge/daily-movement`, `POST /api/copos/bridge/amend/preview|backup|apply|finalize|restore`, `GET /api/copos/bridge/amend/backups` (`db_slugs` and `categories_by_code` accepted in import bodies, and read-only **`GET/POST /api/copos/bridge/lookup`** (`GET ?upc=&db=`; `POST {upcs:[…], db}` or `{items:[{upc, db}]}`, max 200; read access check per target aisle; returns fields, matched/not_in_inventory/not_in_copos/missing counts, local row snapshot incl. shelf/back/rev, CoPOS candidate metadata, per-field candidates and warnings; no writes to either database).

`migrations/0010_copos.sql` creates the simulator tables **in the dedicated `copos-tracker-db` database**: `copos_items` (73 template columns mirroring `copos-sim` minus `old_code`, with `rev`, timestamps, indices), `copos_categories`, `copos_locations`, `copos_counts`, `copos_sales_headers`, `copos_sales_lines`, and `copos_meta` (`store_name`, `tax_rate=7.0`, `member_discount_rate=10.0`, `next_category_int`, `rev`). Apply it to `copos-tracker-db` via `npx wrangler d1 execute copos-tracker-db --remote --file=migrations/0010_copos.sql`; `migrations/0012_drop_copos_from_main.sql` removes legacy `copos_*` tables from the main DB. Production `copos-tracker-db` was populated from the pre-split shared tables (18,511 items / 148 categories / 17 departments copied; full backup in hidden scratch `prod-backup/pre-split-20261220.sql`) before the switch. Import a terminal export via `10.6` (or batched `POST /api/copos/sim/import/rows`); the local 18,511-row `databasedec2026.xlsx` is git-ignored and not committed.

## Deployment history (current snapshot)

**Current production deployment (2026-12-23):** Worker version **`redacted-id`** on `spoiled-rotten.date`, service-worker shell cache **`spoiled-rotten-shell-v53`**, native Cloudflare cron `*/15 * * * *`; D1 `spoilage-tracker-db` migrations `0001`–`0017` applied (17 rows, latest `0017_manually_populated.sql`) plus `0019_spoilage_entry_notes.sql` (`note`) and `0020_report_schedule.sql` (`report_settings`) applied via `d1 execute`; separate CoPOS D1 `copos-tracker-db` holds 18,511 items. Current production state after audit cleanup (2026-12-23): 24 databases (23 with active products; `default` empty), **5,095 active products / 5,327 units**; data-quality 93 duplicate groups (186 rows), missing vendor 1,297 / cost 253 / category 978, 4 invalid GS1; 6 users; spoilage active rows 15 / 136 units; report list 4 recipients, 04:00 daily `America/New_York`, last sent 2026-12-22. Local SQLite active totals match cloud exactly. Tests: web **112/112**, desktop inventory **171/171**, spoilage **57/57**, `copos-bridge` **55/55** (+ integration 1 = 56 total), `copos-sim` **42/42**.

**Deployed 2026-12-23 (web GUI audit fixes + parity refresh):** Worker version **`redacted-id`** (shell cache `spoiled-rotten-shell-v53`; supersedes `redacted-id`; deployed asset diff was only `/sw.js` + `/inventory/app.js`). Full desktop-browser GUI exercise of production `/inventory/`, `/spoilage/`, `/co-pos/`, `/co-pos/sim/`, `/co-pos/bridge/`, workflow tabs, exports, data quality/undo, price batches, recipients, and 390px mobile layouts found two `/inventory/` bugs: **Add category** left inline row `<select>` options stale until reload, and bulk **Move to** updated database product counts but not source/destination unit totals; fixed via `state.categories.push(res.name)` + `render()`, and `trackMoved(fromDb, p)` adjusting source/dest `units` on online and offline move paths; regression test added to `tests/inventory-columns.test.mjs`. Three stale cloud stock-parity rows were corrected to qty 0 to match local Spoilage/Inventory, restoring exact parity at 24 databases / 5,095 active products / 5,327 units; 12 old deleted smoke-test database tombstones plus QA task/note/price batch/categories/expirations/test products/activity/history/access-log/sync-op rows were removed after testing; data-repo snapshot refreshed with the `note` column and 15 rows / 136 units; local `databases/default.db`, QA files, `cloud-sync-state.json`, and SQLite sidecars cleaned. Production checks: `/api/health` 200, `/sw.js?cb=1` returns `spoiled-rotten-shell-v53`, live `/sw.js` + `/inventory/app.js` SHA-256 match local, live app.js contains `trackMoved`; browser re-verified both fixes dynamically and all temporary data removed again. Tests: web **112/112**, `node --check` clean, copos-bridge **56 tests OK** under `-W error::ResourceWarning`.

**Deployed 2026-12-23 (report email recipients + schedule reliability):** Worker version **`redacted-id`** (shell cache `spoiled-rotten-shell-v52`; supersedes `redacted-id`). Fixed daily/manual email delivery so **every address on the shared recipient list receives both scheduled and manual sends**: the D1 `report_recipients` list had been empty while the desktop config held the 2 store addresses, so the Worker had only sent to the single `DAILY_EMAIL_TO` fallback; seeded the cloud list from the desktop list (2 addresses) and kept the existing 07:00 daily intent. Added D1 migration `0020_report_schedule.sql` (`report_settings`: `send_time`, `frequency` — `twice_daily` (2x a day, time + 12h), `daily` (1x a day), `every_3_days` (1x 3 days), `weekly` (1x week) — plus `last_sent_at`/`last_sent_date`, timezone from `STORE_TZ`). `/api/report/recipients` GET/PUT now returns/validates schedule with recipients; `POST /api/report/send-email` sends every saved recipient and records last sent; new admin `POST /api/report/mark-sent` records desktop/CLI SMTP sends; `/api/run-daily-email` checks `scheduleDue` unless `?force=1`, records last sent on success and skips (`not_due`) on repeated/early cron calls. Added native Cloudflare cron trigger `*/15 * * * *` on the Worker (subdomain created; `scheduled()` runs lookup drain, due price batches and daily email due check); data-repo `daily-email.yml` changed to hourly backup + manual dispatch `force` default true. `/spoilage/` `#recipientsModal` adds `#reportTimeInput` + `#reportFrequencySelect` + `#reportScheduleInfo` and button **Save recipients & schedule**. Desktop `spoilage_mail.py` gains `frequency`, `schedule_due`, `save_mail_settings`; `RecipientsDialog` adds time/frequency and syncs list/schedule to cloud via `spoilage_sync.py` helpers when connected; desktop manual SMTP sends refresh cloud effective list + `mark-sent`; desktop local auto-scheduler skips while cloud sync is connected; CLI `--daemon` honors frequency; `spoilage-mail.example.json` adds `frequency`/`daily_auto`. Local browser-verified recipients modal shows saved 08:30 / 2x a day / last-sent state, saves both recipients + schedule, no overflow; local `/__scheduled` 200; desktop cloud helpers round-trip fetch/save/mark against local Worker. Production checks: `/api/health` 200, `/sw.js` `spoiled-rotten-shell-v52`, `/spoilage/` has `reportTimeInput`/`reportFrequencySelect`/`1x 3 days`/`2x a day`, `/spoilage/app.js` has `REPORT_FREQUENCY_LABELS`/`reportScheduleText`, live `app.js`/`sw.js` SHA-256 match local, unauth `GET /api/report/recipients` 401 and `POST /api/report/mark-sent` 401; token GET lists 2 stored recipients with schedule `07:00` daily `America/New_York`. Live manual `POST /api/report/send-email` returned `sent:true`, `sent_to:2`, `messageId <202612230056.75973251321@smtp-relay.mailin.fr>`; Brevo events confirmed `requests` + `delivered` for both addresses with zero bounces. D1 backup before migration saved to `prod-backup/pre-0020-report-schedule.sql` (27 MB). Tests: web **111/111**, desktop spoilage **57/57**, inventory **171/171**.

**Deployed 2026-12-23 (desktop web spoilage double-click fix):** Worker version **`redacted-id`** (shell cache `spoiled-rotten-shell-v51`; supersedes `redacted-id`). Desktop web `/spoilage/` rows rebuilt the entire table on the first click (`selectEntry()` called `render()`), destroying the clicked `<tr>` before the browser could fire `dblclick`; row selection now updates `.selected` classes + action buttons in place and stores `data-ids`, so native double-click opens `#detailsModal` on desktop web as it already did on desktop/Tk and mobile. Local native mouse double-click verified: single click selected the merged row and enabled Details/Audit (modal stayed closed), then native clickCount=2 opened Details with Shelf/Backstock lots + saved shared note. Production checks: `/api/health` 200, `/sw.js` `spoiled-rotten-shell-v51`, `/spoilage/app.js` contains `applySelectionClasses`, `dataset.ids`, `dblclick`; live `/spoilage/app.js` and `/sw.js` SHA-256 match local. Tests: web **105/105**; no migration.

**Deployed 2026-12-22 (merged spoilage listing + Details notes + admin Audit stock):** Worker version **`redacted-id`** (shell cache `spoiled-rotten-shell-v50`; supersedes `redacted-id`). `/spoilage/` now merges shelf/backstock rows sharing a product + expiration date into one listing row (`Stock` remaining, `Shelf / Back` `S n · B n`, and shared `Note`), leaving separate rows only for different expiration date lots. Toolbar `Details…` / double-click opens `#detailsModal` with every shelf/backstock lot, per-lot Edit lot / Throw away / Delete actions, and a 1000-character shared note saved via `POST /api/expirations/note` to all lots in the date group; desktop `EntryDetailsDialog` + CLI grouped list mirror this. Admin-only `Audit stock…` (`canAuditStock`; `POST /api/expirations/audit-stock`, 403 for non-admins) opens `#auditModal` prefilled with current shelf/backstock counts and replaces that date's lots without the wizard while preserving the note and mirroring Barcode Inventory stock (desktop `StockAuditDialog` + local inventory parity). Undo/history supports `note-edit` and `audit-stock`; desktop↔D1 sync carries `note` with per-field conflicts; mobile card CSS updated for the new 11-column order. Local browser-verified: merged rows 3 (2 dates + chips) showed `S 4 · B 3` and note saved to table; admin Audit stock 2/6 updated row to `S 2 · B 6` with note preserved and Barcode Inventory stock parity; staff account had Audit stock + Delete disabled and shared note editable; mobile 390px card showed note line and shelf/back cell inside the card. API check: token GET `/api/expirations` 200 with 15 entries all carrying `note`; invalid-body POST to `/api/expirations/note` and `/api/expirations/audit-stock` returned 400 `bad_upc` without modifying rows; unauth `/api/expirations`, `/api/expirations/note`, `/api/expirations/audit-stock` returned 401. Production checks: `/api/health` 200, `/sw.js` `spoiled-rotten-shell-v50`, `/spoilage/` contains `detailsBtn`/`auditBtn`/`detailsModal`/`auditModal`, `/spoilage/app.js` contains `Shelf / Back`, `audit-stock`, `detailsNoteSaveBtn`, `openEntryDetails`; `/spoilage/style.css` and `/camera-scan.css` 200. D1 backup before migration saved to `prod-backup/pre-0019-spoilage-entry-notes.sql` (27 MB export); `0019_spoilage_entry_notes.sql` applied to `spoilage-tracker-db` (column `note TEXT DEFAULT ''` verified; active row/unit counts unchanged). Tests: web **105/105**, desktop spoilage **55/55**, inventory **171/171**.

**Deployed 2026-12-22 (CoPOS Bridge Amend CoPOS DB tab + cloud backups):** Worker version **`redacted-id`** (shell cache `spoiled-rotten-shell-v49`; supersedes `redacted-id`). New third `/co-pos/bridge/` tab **Amend CoPOS DB** permanently updates cloud `copos-tracker-db` (`COPOS_DB`) `copos_items` from CoPOS export files: browser parses local `.xlsx`/`ITEMS###.TXT`/`IPTMP###.TXT`/movement/`SA######.TXT` into normalized source rows (`public/co-pos/lib/amend.js`), previews in 500-row chunks via `POST /api/copos/bridge/amend/preview` (status update/unchanged/new/unknown + old→new field changes; field groups product/pricing/movement/stock with stock off; blanks preserved; allow-new off), requires an acknowledgement checkbox + `window.confirm`, then creates an automatic cloud backup (`POST .../amend/backup` → `copos_amend_backups` + `copos_amend_backup_rows`, migration `0018_copos_amend_backups.sql` applied to `copos-tracker-db` only), applies chunks (`POST .../amend/apply`, expected `base_rev` checks → 409 conflict keeps backup), finalizes (`POST .../amend/finalize`, activity log, newest-20 retention), and lists backups (`GET .../amend/backups`); admin-only Restore (`POST .../amend/restore`) restores affected rows/deletes created rows and saves a `pre-restore` safety backup. Local browser verified full flow: pricing preview `unit_cost 3.25→3.5`, `unit_srp 5.99→6.49`, `qty_case ∅→12`; Apply disabled until ack; confirm/apply saved D1 row + backup; backups list showed applied entry; Restore restored 3.25/5.99/null and created safety backup. Production checks: `/co-pos/bridge/` 200 with tabAmend/amendPanel/Amend CoPOS DB markers, `/co-pos/bridge/app.js` 200 with amend/backup/apply/restore markers, `/co-pos/lib/amend.js` 200, `/sw.js` shell v49, unauth `/api/copos/bridge/amend/backups` 401, token backup list 200 `[]`, token preview 200 read-only unknown. D1 backup before migration saved to `prod-backup/pre-0018-copos-amend-backups.sql`. Tests: web **100/100**, copos-bridge **55/55** (+ integration 1).

**Deployed 2026-12-22 (audit inventory override + Spoilage check deep link):** Worker version **`redacted-id`** (shell cache `spoiled-rotten-shell-v48`; supersedes `redacted-id`). Barcode Inventory Audit inventory mode now uses the three-stage **Override stock count** dialog (`#inventoryAuditStepEntry` / `#inventoryAuditStepConfirm` / `#inventoryAuditStepSpoilage`), explicit Review override → Confirm override, no 5s auto-save, live Barcode Inventory vs Spoilage Tracker dated stock, conflict/unknown warning, and **Spoilage check needed** prompt with **Open Spoilage check ↗** linking `/spoilage/?inventory_check=UPC&shelf=S&backstock=B&total=N` (new tab desktop, same mobile). New `GET /api/spoilage/stock?upc=…` (`src/stock_parity.js#handleSpoilageStock`, auth-gated) returns dated shelf/backstock/total/lots/source. `/spoilage/` deep link (`maybeOpenInventoryCheckDeepLink`) switches to Inventory check mode, shows `#checkPrefillNote`, removes the query string, and prefills Shelf/Backstock totals via `checkChooseLocation`. Desktop parity: `spoilage_bridge.py` reads local sibling `spoilage.db` and launches `spoilage_app.py --inventory-check UPC --shelf S --backstock B --total N`, whose `open_inventory_check_deeplink` opens `InventoryCheckDialog(prefill=…)`. Verified local browser: opening product with stock 4/shelf 4/dated 4, entering 9, Review showed `4 → 9`, `Shelf 4 → 9 · Backstock 0 → 0`, `Spoilage Tracker dated stock: 4 units` and warning `Count conflict … differs … +5 units`; D1 remained 4 until Confirm; Confirm updated D1 to shelf 9/back 0/total 9, showed `Spoilage check needed` prompt/link `/spoilage/?inventory_check=036000291452&shelf=9&backstock=0&total=9`; navigating to the link opened Spoilage Inventory check with note and Shelf 9/Backstock 0 prefills. Local API `/api/spoilage/stock` tested with token (`077741360007` 12/12/24, `736921300416` 12/0/12), unauth 401. Production static verification: `/inventory/` 200 with Override stock count/Confirm override/Spoilage check needed/Open Spoilage check markers; `/spoilage/` 200 with `checkPrefillNote`; `/spoilage/app.js` contains deep-link markers; `/sw.js` shell v48; `/api/spoilage/stock` unauth 401 and token reads dated totals. No D1 migration. Tests: web **96/96**, desktop spoilage **47/47**, inventory **171/171**.

**Deployed 2026-12-22 (inventory-check confirmation + absolute Barcode Inventory stock parity):** Worker version **`redacted-id`** (shell cache `spoiled-rotten-shell-v47`; supersedes `redacted-id`). `/spoilage/` inventory check now stops after the final lot at `#checkStepConfirm` heading **Confirm this is all the stock**, showing product/UPC/location/counted units/lots/stock on record and **Barcode Inventory stock will update to match: Shelf … · Backstock … · Total … units**; buttons **Back** (`#checkConfirmBackBtn`, returns to lots or total without saving) and **Confirm — this is all the stock** (`#checkConfirmSaveBtn`). Zero-count checks also show the confirmation before clearing the location. Confirming calls `POST /api/expirations/check` which atomically replaces the location's lots and runs new `src/stock_parity.js` (`syncInventoryStockFromSpoilage`) to write the same `shelf_stock`, `back_stock`, `quantity_on_hand` onto the matching D1 `inventory_products` row (source-label aisle preferred, then any active UPC row, optimistic rev CAS retry, `field_updates` metadata, actor/rev). Delivery check-in, edit/thrown-away, delete, undo and desktop `/api/sync/spoilage` handlers all mirror the resulting spoilage totals too; desktop `spoilage_app.py` + `inventory_parity.py` also write the local scanner SQLite DB and `spoilage_sync.py` returns `changed_upcs` for cloud pulls. Browser-verified locally: confirming 4 shelf units across 2 lots updated D1 `shelf_stock=4`, `back_stock=0`, `quantity_on_hand=4` and status notice `Barcode Inventory stock updated: Shelf 4 · Backstock 0 · Total 4`; Back/reconfirm preserved lots and saved nothing until Confirm. Production checks: `/api/health` 200, `/spoilage/` 200 with `Confirm this is all the stock`/`checkStepConfirm`/`checkConfirmSaveBtn`, `/spoilage/app.js` contains confirmation + parity notice markers, `/sw.js` shell v47, unauth `/api/expirations` 401. No D1 migration. Tests: web **95/95**, desktop spoilage **46/46**, inventory **165/165**. Historical note: one desktop GUI test initially reached the real `spoilage-sync.json`; its single test lot was deleted from production and `TestDesktopWorkflow` now patches `load_sync_config` to `SyncConfig(enabled=False)` so GUI tests stay fully offline.

Current release covers (newest first): **Inventory-check confirmation + absolute Barcode Inventory stock parity** (confirm dialog, mirrored shelf/backstock/total stock on all Spoilage stock mutations, local + D1), **Manually populated flag** (migration `0017_manually_populated.sql`; edit-dialog-only checkbox hides Found/Not found highlight with neutral **Manual** status while preserving `lookup_status`; web modal + desktop `DetailPopover`; normal PATCH/undo/activity/cloud sync), **Populate from CoPOS…** targeted UPC lookup/populate (read-only `/api/copos/bridge/lookup`, field checklist Keep existing/Fill empty only/Overwrite with Qty off default, per-item target DB, normal PATCH apply preserving conflict checks/undo/activity log/shelf-back split; web module + desktop parity, local fallback translator; production browser smoke on a temporary `__copos-smoke` database verified fill + Qty overwrite and every temp DB/product/edit_history/activity row was removed), **admin-only site access log** (`0016_site_access_log.sql`; server-side authenticated page loads via Worker `run_worker_first = true` + login events; admin-only `GET /api/admin/access-log` merged with global activity changes; web header/tab + desktop WorkflowWindow tab), fixed compact inventory table widths (Size 92px; SRP/Cost 52px; Vendor 76px; Product flex; no horizontal overflow at 1280/1440), sortable **SRP/Cost/Vendor** columns + wider 1600px desktop layout, CoPOS Bridge new-item safety defaults + new-item confirmation, scope-driven target dropdown + **Write selected databases** multi-write + **Deselect all databases**, desktop bridge source bar/default aisle folder and single-target restriction, price-batch Auto-detect aisle + category audit modal layout, category parity/approval layer (web + desktop), price batches, multi-user workflow with Finished tasks / Aisle reset / Inbox read-clear fixes, data quality/enrichment previews, multi-select Undo (last 10), All databases view, and the clean CoPOS adapter contract/backups/fixtures.

Older Worker versions/commit notes are preserved in git history (`git log`); superseded deployment entries were removed from this README to avoid stale Worker-ID/shell-cache references.

## Sync Data and multi-user operation

**Layout:** top toolbar row = Database selector, `+ New database`,
`Manage databases…`, **Sync Data**; a second `.toolbar.audit-row` below it
holds the audit mode buttons (`Audit lost tags`, `Audit product catalog`, `Audit inventory`).

**Sync Data modal (`#syncDataModal`, `state.modal === "syncData"`):**
- **Merge both ways (default):** flush pending outbox → additive push of local
  cached additions → pull cloud new items into local cache/current table.
- **Add local new items to cloud only:** `POST /api/sync/inventory/add`,
  batches of 80 cached products; existing cloud rows/quantities are untouched.
- **Bring cloud new items into local only:** `GET /api/sync/inventory/export`;
  adds missing products/databases/categories to `localStorage` snapshots and
  the current table without removing local-only rows.
- **Wipe local & refresh from cloud:** confirmation required; discards local
  cache/outbox and rebuilds all cached database snapshots from the active cloud
  export, then reloads the current database. Cloud is never modified.
- Info line shows online state, cached database/product counts and pending
  outbox ops; errors are shown in the modal and notices section.

**Concurrency/refresh behaviour:** inventory and spoilage web apps auto-refresh
from D1 every 30 seconds when authenticated, tab visible and no modal open
(inventory also waits for scan queue/lookup busy to drain). Cloud scans use an
atomic `INSERT ... ON CONFLICT DO UPDATE` on `inventory_products`, so two
employees scanning the same brand-new UPC simultaneously produce quantity 2
with no UNIQUE failure/lost count; audit scans use a conditional upsert and
one concurrent audit add is ignored. Product PATCH writes are field-level
last-write-wins (different fields merge; same field latest wins). D1 serializes
writes; additive Sync Data never overwrites cloud values, and desktop
sync uses `cloud_sync.py` with the same additive endpoints.

**Mobile browser UI + camera barcode scanner (web only):**

- **Detection / visibility:** `public/camera-scan.js` (`isMobileDevice`) checks
  the UA for Android, iPhone/iPad/iPod, mobile/Mobi, Windows Phone etc., plus
  iPadOS desktop-mode (`Macintosh` + `maxTouchPoints > 1`) and
  `navigator.userAgentData.mobile`. When mobile, each app adds `is-mobile` to
  `<html>/<body>` and unhides `#cameraScanBtn` (**Scan with camera**); on
  desktop `initMobileCamera` removes that button from the DOM and none of the
  `body.is-mobile` CSS applies. Desktop table/toolbar/modal layouts are
  unchanged. No desktop Python app changes.
- **Overlay (`CameraScanner.open`)**: full-screen fixed overlay with `<video
  playsinline webkit-playsinline muted autoplay disablepictureinpicture>`
  (explicit `playsinline`/`webkit-playsinline`/`x5-playsinline` set before
  `srcObject`, no native controls/PiP, `z-index:0` below stacked topbar/
  middle/bottom controls, no `translateZ(0)`, stage `isolation:isolate`,
  overlay height `100dvh`; `facingMode: ideal environment`, ideal
  1920×1080 with a `video:true` fallback), centered rounded viewfinder +
  animated scan line, title/hint/status/last-scan/count, **Done/Cancel** (X
  also closes), **Light** torch toggle (only if the track reports
  `capabilities.torch`), **Flip camera** (only if `enumerateDevices` lists >1
  video input). `camera-open` locks background scroll; app modals (`z-index`
  above the camera) pause the decode loop via `modal-open`. Escape closes when
  no app modal is open. Closing stops every media track, clears `srcObject`,
  removes the overlay and fires `onClose(reason)`; a single-scan detection
  closes first then invokes `onDetect(code, meta)`.
- **Audible scan feedback:** every accepted barcode calls `playBeep()` — one
  short single-tone Web Audio scanner chime (sine 1760 Hz for 140 ms, soft
  exponential gain envelope) alongside `navigator.vibrate(55)` where
  supported, so one UPC = one ding. `ensureAudioContext()` creates and
  resumes the shared `AudioContext` synchronously inside `CameraScanner.open`
  from the camera-button tap (and on overlay pointerdown) so the ding works
  on iOS Safari after the async camera permission prompt; it is a no-op if
  Web Audio is unavailable. Duplicate detections while a barcode remains in
  frame are rejected before `acceptCode`, so there is no repeated beeping for
  one stationary barcode; the next new UPC immediately beeps again.
- **Camera permission / errors:** `getUserMedia` is called synchronously from
  the camera-button click gesture (iOS Safari gesture requirement) and the
  browser prompts for permission; HTTPS (or localhost) is required via
  `isSecureContext` + `navigator.mediaDevices` checks. `NotAllowedError`/
  `SecurityError` show a recovery panel with iPhone/iPad (aA/lock → Website
  Settings → Camera → Allow, Safari settings) and Android (address-bar lock/
  tune → Permissions → Camera) steps, in-app-browser advice, and **Try again**;
  `NotFoundError`, `NotReadableError` (busy), `OverconstrainedError` and
  insecure/unsupported contexts get their own messages. Errors stop the
  stream, keep the manual barcode field available, and **Close** dismisses.
- **Decoding:** ROI is mapped from the viewfinder rect through `object-fit:
  cover` to the video frame, drawn to an offscreen canvas (≤1280px wide) every
  ~120 ms and decoded with: native `BarcodeDetector` when present + supported
  (Chrome/Edge Android), otherwise lazily loaded vendored
  `BarcodeDetectionAPI` ponyfill (`/vendor/barcode-detector.js` + ZXing-C++
  `/vendor/zxing_reader.wasm` via `prepareZXingModule({overrides.locateFile})`)
  for iOS Safari/Firefox. Formats: `upc_a`, `upc_e`, `ean_13`, `ean_8`,
  `code_128`, `code_39`, `itf`. `normalizeCode` trims spaces, requires 6–24
  digits by default, and strips the GS1 leading `0` from `ean_13` values
  (zero-prefixed UPC-A) to the 12-digit UPC-A used by the reference catalogue;
  non-numeric/non-retail values are ignored. Raw camera frames never leave
  the device; only the scanned barcode enters the existing flows.
- **App integration:** `/spoilage/` opens the scanner in single mode — a
  detection closes the overlay and calls `handleCode(code)`, which opens the
  existing delivery popup or inventory-check modal (permissions/`lookingUp`
  checked before opening; read-only accounts notice). `/inventory/` uses
  continuous mode for normal scanning and the two catalog audit modes: each detection goes
  through `enqueueScan(code)` → normal scan queue/outbox → server/offline path,
  while the overlay stays open and mirrors the app's `notice()` message in the
  overlay status (e.g. `036000291452 — Whole Milk · qty 1`). Audit inventory
  uses single mode and closes before the units-on-hand popup opens (unknown
  UPCs notify). The same code is not re-accepted while it stays in the frame:
  `acceptedCode` is held until it has been absent for ~0.9 s
  (`SAME_CODE_ABSENT_MS`), with a 1.5 s per-code cooldown; a different barcode
  scans immediately. Continuous mode increments the overlay scan counter.
  Vibration fires where supported (`navigator.vibrate`). Camera scans use the
  existing role checks, offline queue and conflict handling.
- **Mobile layout redesign (`body.is-mobile` only):** sticky compact header
  with pill nav links, title, stats and compact account links; full-width
  scanner card (mode toggle → big blue **Scan with camera** → manual input +
  Enter → hint), search field, mobile sort row (`#mobileSortSelect` +
  `#mobileSortDirBtn` wired to the same `sortCol`/`sortDesc` state as the
  desktop headers, populated from `COLUMNS` in both apps), stacked two-column
  table cards (`#entriesTable` rendered as grid cards with `data-label` meta
  and status color accents instead of a 940px horizontal table), fixed bottom
  action bar (`toolbar-actions` horizontally scrollable/snap, solid backdrop,
  distinct disabled styling), bottom-sheet modals with single-column fields
  and 16px inputs (no iOS auto-zoom), larger touch targets, safe-area insets,
  landing/login card styles, and `mobile-web-app-capable`/`apple-mobile-web-app-*`/
  `viewport-fit=cover` meta tags. On mobile the auto-focus of `#scanInput` is
  skipped so the keyboard does not pop over the camera CTA; manual field still
  works via tap/scan. Desktop CSS is untouched.
- **Worker routing for access logging:** `wrangler.toml` `[assets] run_worker_first = true` routes HTML/static requests through the Worker so authenticated page loads can be logged to `site_access_log` before `env.ASSETS.fetch(request)` serves the page; static responses are unchanged (non-HTML assets hash-match local).
- **Service worker:** shell cache `spoiled-rotten-shell-v53` pre-caches
  `/workflow.js`, `/workflow.css`,
  `/camera-scan.js`, `/camera-scan.css`, `/vendor/barcode-detector.js` and
  `/vendor/zxing_reader.wasm` (network-first; cache fallback offline), so the
  camera scanner and WASM fallback work offline after the shell installs.
- **Tests/verification:** `tests/camera.test.mjs` covers mobile UA/iPadOS/
  desktop detection, EAN-13→UPC-A normalization, error copy, API surface and
  the single-tone Web Audio ding/context unlock. Browser verification: real
  EAN-13 PNG decoded via the vendored WASM path to
  UPC-A `036000291452` (and via a mocked native `BarcodeDetector`) with the
  spoilage delivery modal and inventory-check modal opening; inventory
  continuous scan incremented once (2.5 s held, status showed qty) then closed
  with Done; cancel closes; permission-denied panel + Try again; iPhone and
  Android emulation screenshots; desktop check confirms the button is removed
  and the table stays a standard `<table>` (940px min-width).

## Local device copies, offline & backups

- **Offline-capable web apps:** `/sw.js` caches the app shell (`/`,
  `/spoilage/`, `/inventory/` and the `/co-pos/` portal, CSS/JS + workflow.js/workflow.css; shell cache `spoiled-rotten-shell-v53`
  with **network-first** fetch so online devices always pick up new shell
  assets immediately after a deploy, cache as offline fallback; also caches
  the shared camera scanner script/styles + self-hosted barcode decoder/WASM).
  Each app also stores its last server state in `localStorage`:
  `spoilage_local_cache_v1`, `spoilage_catalog_v1` (full reference catalogue),
  `inventory_local_cache_v1` (per aisle database). Delivery check-in works
  offline (queues in the outbox; thrown-away marks on offline entries update
  the queued POST body or queue a PATCH); **Inventory check requires a
  connection** and shows an explicit notice because it atomically replaces
  location lots.
- When offline (or a request fails at the network layer), the app opens from
  its local backup copy with an offline banner. Scans / expiry saves / product
  edits apply locally and are queued in `spoilage_outbox_v1` or
  `inventory_outbox_v1`. On reconnect (`online` event or next app load), the
  outbox replays with its original `op_id`, then state refreshes from D1.
- Logging out clears that device's cached data and outbox.
- `Export JSON` gives a manual full snapshot; the
  `spoilage-tracker` desktop app remains a local-first SQLite copy (local
  backups are its own files; its snapshot sync still uses `spoilage.db` +
  GitHub data repo). Desktop `barcode-inventory` has **Sync Data** manual
  additive push/pull/merge, an admin **Override cloud with local** mode
  (pushes local deletes/moves/database changes and backs up the cloud export),
  backed-up wipe-refresh, a **Live Mode** toggle
  that turns the desktop into a cloud client (disposable mirror, direct cloud
  scans/edits with conflict Keep/Force prompts, 30s background refresh;
  operator/device label via `cloud-sync.json` `"operator"`/`BARCODE_SYNC_ACTOR`
  sent as `X-Actor`), and — in default local mode with `cloud-sync.json`
  configured — a **background auto-pull + outbox adapter** (`cloud_agent.py`
  in that repo) that pulls `GET /api/sync/changes?since=rev` every ~30s into
  its local SQLite DBs (additive additions, refresh of cloud-tracked rows),
  pushes local-only additions via `/api/sync/inventory/add`, and replays local
  scans/product edits/quantity sets/deletes through a persistent op-id outbox
  (`POST /api/inventory/scan`, `PATCH/DELETE /api/inventory/products/:upc?db=`).
  Default local mode still merges additively on app exit when configured.
  No Worker/D1 change was needed for the desktop adapter — it uses the
  existing endpoints above.

## Layout

| Path | Purpose |
|---|---|
| `src/history.js` | per-user edit history: record (best-effort, pruned 20/user), recent-10 listing, history row get/delete |
| `src/access_log.js` | admin-only site access log: `logSiteAccess` inserts authenticated page-load/login rows (request UA/IP/device), `pageLabelForPath` maps app HTML routes, `handleAccessLog` merges `site_access_log` + global `activity_log` changes with kind/q/limit and rejects non-admin/token viewers |
| `src/workflow.js` | multi-user workflow API: user/role/aisle admin, tasks + CAS/claim/unclaim, notes/@mentions, shared inbox/activity, conflict notifications, optional Brevo email, per-aisle access checks |
| `src/price_batches.js` | price batch API/handlers: manager/admin drafts, admin approve/apply/rollback, scheduled/lazy auto-apply, prev-value rollback with conflict detection |
| `public/price-batches.js`, `public/price-batches.css` | shared web price-batch modal (header button, list/filter, draft header/line add/remove, approve/apply/rollback UI) |
| `public/workflow.js`, `public/workflow.css` | shared web workflow UI (header Inbox/Tasks/**Access log**/Users, unread badge, task/notes/mention modal, admin-only Access log modal with kind filter/search/tags, admin user/aisle editor; phone-responsive) |
| `src/index.js` | router + login/session |
| `src/util.js` | responses, dates, revision clock, auth, op cache |
| `src/spoilage.js` | expiry + reference catalog handlers (`queryReport` shared with daily email), desktop↔D1 sync (`handleSyncSpoilage`) |
| `src/inventory.js` | database/category management + state |
| `src/inventory_products.js` | scan / edit / delete / relookup + per-database lookup queue drain |
| `src/lookup.js` | lookup providers, inference, measures, brand normalization |
| `src/fields.js` | shared per-field normalization, conflict detection, edit metadata + version notices |
| `src/catalog.js` | generated 60 categories + 66 category rules |
| `src/sync.js` | change feed + bulk inventory import + additive push/export for Sync Data |
| `public/index.html`, `public/landing.css` | landing page |
| `public/spoilage/`, `public/inventory/` | each app's HTML / CSS / JS (spoilage: mode toggle, stock summary, inventory-check modal, throw-away modal, recipients modal, colored/struck table/report/flags; inventory: Sync Data modal, audit row, Populate from CoPOS modal; offline cache/outbox) |
| `src/copos_sim.js` | CoPOS simulator API on D1 (`copos_*` tables): state, items CRUD/sort/search, categories/locations CRUD, meta, counts, sale/return, reports, exports, chunked imports; read-only app source support |
| `src/copos_bridge.js` | CoPOS bridge API: cloud inventory catalog (`GET /api/copos/bridge/catalog`), field-selective safe item import (batch re-plan; single-target `target_only`/`write_mode:"single"` and multi-target `write_mode:"selected"` with checked `db_slugs`; new-item default/confirmation contract; field metadata; new-target creation permission), counts apply preserving shelf/back split |
| `src/copos_daily_movement.js` | Daily movement (CoPOS Option 3.21) web bridge: preview/apply endpoints; subtracts Qty Sold + Qty Spoiled from matched cloud inventory (shelf-first), writes `entry_mode='spoilage'` thrown-away markers for every report UPC with Qty Spoiled, reconciles tracked D1 spoilage lots FIFO via stock parity, stores all daily movement rows/report metadata/deltas (`0021_copos_daily_movement.sql`), delta-idempotent re-imports; `GET /api/copos/bridge/daily-movement` exposes stored daily numbers |
| `src/copos_lookup.js` | Read-only per-UPC CoPOS lookup for Populate from CoPOS: batch UPC candidate matching via `codeCandidates` (code + alt_code), inventory prefetch, category candidates from shared plan.js, `canAccessAisle` read checks, statuses/warnings/counts; no writes |
| `src/copos_app_source.js` | Read-only derived CoPOS view over cloud `inventory_products` / `inventory_databases` for simulator SOURCE=app |
| `public/co-pos/` | Portal (`index.html`, `style.css`, `auth.js`), simulator (`sim/`), bridge (`bridge/`), shared stdlib browser codecs (`lib/format.js`, `plan.js` incl. `lookupFieldSpecs`/`coposLookupCandidate`/`coposApplyPlan`, `xlsx.js`, `zip.js`) |
| `public/inventory/copos-populate.js`, `copos-populate.css` | Web **Populate from CoPOS…** modal (module importing plan.js): selected/pasted UPC lookup, per-item cards with target DB/current vs CoPOS rows, include checkbox + Keep existing/Fill empty only/Overwrite, safe/overwrite shortcuts, apply item/all ready, warnings/offline states |
| `public/sw.js` | service worker shell cache (`spoiled-rotten-shell-v60`, network-first + offline fallback; skips `/api/` and `/cdn-cgi/`; includes `/outbox.js`, `/workflow.js`, `/workflow.css`, `/camera-scan.js`, `/camera-scan.css`, `/vendor/barcode-detector.js`, `/vendor/zxing_reader.wasm`, `/co-pos/`, `/co-pos/style.css`; simulator/bridge pages require network login) |
| `public/_headers` | static-asset hardening headers (HSTS, CSP, XCTO, XFO, Referrer/Permissions-Policy) for Workers Assets responses; never served itself |
| `public/outbox.js` | shared offline outbox queue + device-label helper (classic script loaded before each app.js) |
| `public/camera-scan.js`, `public/camera-scan.css` | shared mobile-only camera scanner overlay (getUserMedia, viewfinder, native BarcodeDetector + ZXing WASM fallback, permission recovery) + `body.is-mobile` layout redesign |
| `public/vendor/` | self-hosted `barcode-detector.js` ponyfill + `zxing_reader.wasm` + third-party licenses |
| `tests/` | Node test suite (`npm test`, 203 tests): `fields`, `lookup`, `outbox`, `report` (incl. `groupEntries`/notes), `stock-parity` (incl. Trash retention/restore/sync, shared-note/audit-stock/inventory-check note/sync notes), `camera`, `session`, `history`, `inventory-all`, `data-quality`, `copos` (+ synthetic CoPOS 4.1 workbook fixture), `price-batches`, `category-changes`, `workflow`, `access-log`, `copos-lookup`, `manual-populated`, `copos-amend`, `copos-daily-movement`, `copos-analytics` `.test.mjs` files |
| `migrations/0001_init.sql` ... `0023_trash_retention.sql` | D1 schema: init/inventory/queue/users+conflict/per-field metadata+device/stage-one location+entry_mode+report_recipients/thrown_away/undo `edit_history`/CoPOS simulator tables/product discontinued flag/0013 multi-user workflow (users email+aisle restriction+notify, `user_aisles`, `workflow_tasks`, `workflow_notes`, `workflow_notifications`)/0014 price batches (`price_batches`, `price_batch_lines` with approval/schedule/apply/rollback snapshots)/0015 category change approval (`category_change_requests`)/0016 admin-only site access log (`site_access_log`)/0017 manually populated flag (`inventory_products.manually_populated`)/0018 CoPOS D1 amend backups (CoPOS D1 only)/0019 shared `note` column on `expirations`/0020 report schedule settings/0021 CoPOS daily movement (main D1)/0022 `expirations.short_dated` delivery flag/0023 `expirations.deleted_at` Trash retention timestamp |
| `src/daily_email.js` | D1 7-day report text/HTML (color tables + red flags), Brevo send, admin recipients + send-now endpoints |
| `scripts/setup_brevo_domain.py` | Brevo domain auth + Cloudflare DNS setup (needs local credential files) |
| `scripts/push_inventory.py` | local databases -> cloud snapshot |

## Deploy / update

```bash
cd web
npm install
npx wrangler login
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0001_init.sql
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0002_inventory.sql
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0003_inventory_queue.sql
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0004_users_attribution_conflict.sql
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0005_field_conflicts_device_labels.sql
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0006_stage_one_improvements.sql
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0007_thrown_away.sql
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0008_product_fields.sql
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0009_edit_history.sql
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0011_discontinued.sql
npx wrangler d1 execute copos-tracker-db --remote --file migrations/0010_copos.sql   # dedicated CoPOS D1
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0012_drop_copos_from_main.sql   # legacy partition cleanup (already applied)
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0013_workflow.sql            # multi-user workflow (applied 2026-12-20)
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0014_price_batches.sql       # price batches (applied 2026-12-20)
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0015_category_changes.sql    # category change approval (applied 2026-12-20)
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0016_site_access_log.sql  # admin-only site access log (applied 2026-12-21; d1_migrations now lists 0001-0016)
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0017_manually_populated.sql # edit-dialog manually populated flag (applied 2026-12-21; d1_migrations now lists 0001-0017)
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0019_spoilage_entry_notes.sql # shared notes on merged spoilage entries (applied 2026-12-22; d1_migrations stays at 0001-0017 because applied via d1 execute)
npx wrangler secret put CRON_SECRET
npx wrangler secret put DAILY_EMAIL_TO
npx wrangler secret put BREVO_API_KEY      # once the Brevo v3 API key exists
SYNC_TOKEN=... python3 scripts/push_inventory.py --url https://spoiled-rotten.date
npx wrangler secret put APP_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler secret put SYNC_TOKEN
npx wrangler deploy
```

`seed.sql`, `.dev.vars`, `node_modules`, `.wrangler` are git-ignored. Production
secrets live only in Cloudflare Worker secrets. Last production audit check (2026-12-23, post-cleanup): D1 `spoilage-tracker-db` has **24 databases (23 with active products; `default` empty), 5,095 active inventory products / 5,327 units**; data-quality summary **93 duplicate groups (186 rows)**, missing vendor 1,297 / cost 253 / category 978, and 4 invalid GS1 codes; 6 user accounts; spoilage active rows 15 / 136 units. Current schema fields: vendor/srp/cost/shelf_stock/back_stock/discontinued; legacy fields removed by `0008_product_fields.sql`.

### Security headers

Every Worker response — static assets and `/api/` alike — adds
`Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`,
`Referrer-Policy`, `Permissions-Policy` (`camera=(self)` so mobile camera
scanning keeps working while microphone/geolocation are disabled), and a
`Content-Security-Policy` (`script-src 'self' 'wasm-unsafe-eval'` for the
vendored ZXing-WASM decoder, `style-src 'self' 'unsafe-inline'`, same-origin
`connect-src`, images `self`/`data:`/`https:`, media `self`/`blob:`/`data:`,
`frame-ancestors 'none'`). The service worker bypasses `/api/` and
`/cdn-cgi/` (Cloudflare challenge scripts) so they are never cached.

## Tests

```bash
cd web
npm test        # Node built-in test runner: web/tests/*.test.mjs (203 tests)
```

Covers `src/fields.js` per-field normalization/conflicts/meta/notices,
`src/lookup.js` GTIN/measures/brand/category parity + mocked-fetch provider
mapping (`fields.test.mjs`, `lookup.test.mjs`), the shared offline outbox
(`public/outbox.js`: FIFO, 4xx drop, offline/401/5xx keep, op_id replay,
concurrent flush, device label — `outbox.test.mjs`), and stage-one report /
recipient helpers (`src/spoilage.js` red flags/7-day defaults/location
normalization + `src/daily_email.js` 7-day text/HTML color tables, red-flag
banner, recipient parsing/validation/report days, thrown-away remaining
stock/red-flag/report quantities, and `mapEntry` sync/parity fields —
`report.test.mjs`), the mobile camera scanner (`isMobileDevice` iPhone/
Android/iPadOS/desktop cases, EAN-13→UPC-A normalization, permission error
copy, API surface, single-tone Web Audio beep/context unlock — `camera.test.mjs`),
and per-user undo history helpers (`history.test.mjs`: username scoping,
record/prune, last-10 listing, app/scope validation, snapshot parsing),
inventory all-databases/data-quality (`inventory-all.test.mjs`, `data-quality.test.mjs`),
price batches (manager aisle access, draft/CAS, approval schedule, apply
field preservation, rollback conflict, auto-due, missing products — `price-batches.test.mjs`),
category parity/approval (`category-changes.test.mjs`), and multi-user workflow
roles/aisles/tasks/notes/inbox/conflicts/email (`workflow.test.mjs`), and admin-only site access log logging/merge/filter/permission (`access-log.test.mjs`).
`copos.test.mjs` covers the shared CoPOS codecs: reciprocal ITMCAT/ITEMS/IPTMP
export + duplicate GTIN merge, auto category code length/uniqueness, heading
field selection, import plan matches/conflicts/new fills/duplicate CoPOS rows,
count comparison/variances (best-stocked duplicate chosen), counts/pricing text
parsers, `.xlsx` parsing of the synthetic fixture (headers, serial dates,
dirty `Y2`/`Y3`/`UNFI`, apostrophes, blank QOH, extra headers) and ZIP
round-trip. Browser verification (local wrangler dev + disposable D1) exercised
the shared login, simulator main menu/prompt/Esc, item list sorting/search,
item/category/location editors, CoPOS ↔ App read-only source switch, register
sale with sale price + tax, reports, pricing editor, constants, counts, CoPOS
export download, TXT/ITMCAT/XLSX import, and the bridge export generation/ZIP,
import plan, prices-only overwrite, counts preview/apply and downloads.
Python desktop suites live in the sibling repos (`xvfb-run -a python3 -m
unittest test_spoilage` → **55 tests** incl. merged listings/shared notes/audit
stock/cloud sync push/pull/conflict/tombstone/guard; `barcode-inventory`
`test_inventory` → **171 tests** incl. undo history/cloud restore/workflow GUI;
`copos-bridge` `test_copos_bridge` → **55 tests** + integration 1; `copos-sim`
`test_copos_sim` → **42 tests**). Web `tests/` → **203 tests** including bridge target/multi-write/safety, price
batches, category changes, workflow, data quality, and all-databases coverage.
