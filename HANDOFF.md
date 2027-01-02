# HANDOFF.md — Spoilage Tracker / Spoiled Rotten

**Architecture invariant (user-confirmed 2026-12-31):** CoPOS has **no working inventory** — it only supplies sales/spoilage movement and item/price data. Barcode Inventory is the authoritative real-world count source; Spoilage Tracker mirrors shelf/back lots. CoPOS QOH/count snapshots are reference checks only; count applies remain reason-gated, and the web/desktop CoPOS item-import Qty (QOH) field defaults off.


> Read this first if you are taking over. Current state, deploy/run notes,
> cloud architecture, pitfalls, and next steps.

## Project at a glance

| | |
|---|---|
| **Name** | Spoilage Tracker (cloud umbrella: Spoiled Rotten) |
| **Repos** | https://github.com/Punkmaxxx/spoilage-tracker (public, `main`) · private data repo `Punkmaxxx/spoilage-tracker-data` |
| **Live** | https://spoiled-rotten.date (`/` landing, `/spoilage/`, `/inventory/`, `/co-pos/` simulator & bridge area; also `www`) |
| **Local path** | `/home/zoat/Public/sandbox/spoilage-tracker` |
| **Runtime** | Python 3.10+ stdlib + PySide6 6.12 desktop UI (legacy Tk one-release escape hatch) + Cloudflare Worker + D1 (`web/`) |
| **Entry points** | `spoilage_app.py` (desktop GUI), `spoilage_cli.py`, `web/` (Worker) |

## Analytics Dashboard (2027-01-01 — latest)

- **Read-only `analytics-v1` dashboard** built from Barcode Inventory product snapshot (on-hand/shelf/back, stock cost/SRP values, out-of-stock/negative counts), Spoilage Tracker active lots (expired/expiring 7d/14d, at-risk value), staged CoPOS daily movement rows (`copos_daily_movements`, matched to products via active CoPOS items + PLU/alias registry) and shared aliases. **No new migration; SELECT-only; never writes inventory, spoilage, CoPOS, price batches, workflow or ledger data.**
- **Server/API:** `src/analytics.js` `GET /api/analytics` (auth required; 401 unauth; uses `loadBridgeCatalog(env, auth)` so aisle-restricted accounts only see accessible aisles and get 403 for inaccessible requested scope). Params: `days` 1–365 default 30, `category`, `vendor`, `db_slugs`/`db_slug`/`aisle`/`aisles`, `limit` 1–500 default 200, strict optional `today` (store-TZ today default). Returns `{ok, model_version:"analytics-v1", period, summary:{current,previous,delta,delta_pct,inventory,health:{price_sync,replenishment}}, daily, by_category, by_aisle, by_vendor, top_sellers, spoilage:{top_items,expiring,expired_units,expiring_units_7d,expiring_units_14d,spoilage_at_risk_value}, insights, rows_total, rows_returned, sources}`. Optional health blocks (isolated try/catch): price-sync drift counts + replenishment suggestion summary; no data-quality block (desktop local findings differ; Work Inbox owns data quality).
- **Pure model `public/co-pos/lib/business_metrics.js`:** `normalizeAnalyticsParams`, `analyticsParamsText`, `buildAnalytics`, `analyticsText`, `analyticsDailyCsv` (header `date,units_sold,revenue,cogs,gross_profit,qty_spoiled,items_sold`), `analyticsTopCsv` (header `upc,description,category,db_slug,vendor,units_sold,revenue,cogs,gross_profit,margin_pct,qty_spoiled,on_hand,srp,cost`); strict UTC period math; JS half-up rounding; inventory summary expiry counts matched-product lots only while top-level spoilage counts include orphan lots; unmatched movement/orphan lots included only when `includeUnmatched` and no category/vendor/aisle filters; deterministic rollup sorting and fixed-order insights (`no_sales`, `negative_stock`, `expired_stock`, `expiring_soon`, `out_of_stock`, `high_shrink`, `sales_drop`/`sales_growth`, health `price_drift`/`replenishment`); CSV formula-injection guards and CRLF.
- **Web UI (`/co-pos/bridge/`):** **Analytics** tab (`#tabAnalytics`, `#analyticsPanel`) after Replenish and before Amend; days/category/vendor/aisle filters, Refresh analytics, summary cards, period compare table, CSP-safe daily revenue/units and spoilage bar charts, category/aisle/vendor rollups, top sellers, spoilage/expiring lots, health table, insights, meta/assumptions/log; Export JSON / Daily CSV / Top CSV. Auto-loads on tab open, refreshes on filter changes; all user-derived text escaped. Desktop Qt/Tk **Analytics** tabs + CLI `analytics` use the same `analytics-v1` math locally with JSON/CSV export (shared team UI lives in web).
- **Verification/deploy:** web **203/203** (`tests/copos-analytics.test.mjs` 3 tests), copos-bridge **95/95** + integration **1/1**, bridge Qt **52/52**; Worker redeployed, shell **`spoiled-rotten-shell-v99`**, live `/api/health` 200, live bridge Analytics markers + app.js syntax OK, unauth `/api/analytics` 401. Cross-language parity fixture matched exactly (including orphan-lot split, PLU/unmatched rows, health price/replenishment blocks); no production rows modified. Field-readiness pass (2027-01-02): synthetic 2-day movement simulation (sales/spoilage, new aisle inventory, new lots/dates, zero-padded PLU, unmatched quick-add, backups) passed 76 checks; field-fixture parity across analytics/replenishment/scenario/sell-by was 0 diffs; daily-movement reapply uses stable Default marker source (no extra backup); analytics matches PLU candidate keys; desktop sell-by normalizes raw spoilage rows; CLI `--store` works globally before `analytics`; live read-only browser smoke of all pages/bridge tabs showed no JS errors; standalone Android builds/tests passed. No production rows modified.

## Full repo code audit (2027-01-01 — latest)

- **Regression matrix all green (re-run after audit fixes unless noted):** web **200/200** (`node --test tests/*.test.mjs`), all first-party JS `node --check` clean, Worker index import OK; copos-bridge **93/93** + integration **1/1**, bridge Qt **51/51**; `barcode-inventory` Tk **185/185**, Qt **199/199**, suiteqt **55/55**; `spoilage-tracker` Tk **74/74**, Qt **59/59**, suiteqt **54/54**; `copos-sim` Tk **47/47**, Qt **40/40**, suiteqt **54/54**; `pyside6-conversion` staging `run_tests.sh` exit 0 (389 tests per README); Python `compileall` OK for all upstream app repos; `grocerystack` audit OK + sync UP TO DATE; `groceryslim` web **120/120**, audit OK + sync UP TO DATE.
- **Audit fixes:** Python desktop models now use JavaScript-compatible half-up rounding via `jsnum.py` (`scenario_lab.py`, `replenishment.py`, `sell_by.py`, `price_sync.py`, `count_reconcile.py`, `daily_close.py`) — closes web/desktop parity drift on `.5` cases; scenario/replenishment spoilage-lot input now accepts both raw `quantity - thrown_away` rows and normalized `remaining` rows; replenishment recent daily movement keys are canonicalized; parity regression assertions added for odd rates and lot remaining; public docs/example configs scrubbed of leaked Worker deployment IDs and personal email.
- **Live safety verification (read-only):** `/api/health` 200, shell **`spoiled-rotten-shell-v93`**, live bridge Replenish/Scenario Lab markers + app.js syntax OK; new endpoints unauth 401 (`/api/replenishment`, `/api/scenario-lab`, `/api/scenario-lab/runs`, `/api/ops-ledger`, `/api/data-quality/inbox`, `/api/mapping-registry`); production D1 `spoilage-tracker-db` has all expected tables/columns for migrations 0025–0028 (registry, inbox dismissals/task source columns, `ops_ledger`, `scenario_lab_runs`), `copos-tracker-db` has `copos_amend_backups`/`copos_amend_backup_rows`; no production rows modified by the audit. Blank-page follow-up (2027-01-02): CoPOS Bridge client metrics module renamed to `public/co-pos/lib/business_metrics.js` because ad-blockers block script URLs containing `analytics.js`, which broke the module graph and left both views hidden; added default-visible login, `/co-pos/boot-guard.js` error fallback and `/api/report-summary` alias (legacy `/api/analytics` kept); verified in a uBlock Origin Firefox profile (all 51 public assets and all six pages load; Analytics tab live); shell **`spoiled-rotten-shell-v99`**. Second independent audit pass: hardened ops-ledger sync/record and DQ dismiss/restore permissions (manager/admin/token only), added aisle-restricted filtering on shared catalog + replenishment/scenario/ops/DQ reads and request-scope 403s, fixed mapping-registry delete validation and made replace-import non-destructive, added CSV formula-injection guards, scenario facet null guard + ownership-aware delete button, LIKE-wildcard escaping, DQ sync race handling; aligned desktop/web PLU-suffix matching, inactive-item exclusion, null-quantity lot handling, zero-price fallback, margin rounding formula, strict UTC dates and count-export half-up rounding; regression assertions added. Remaining low-risk notes: migration 0026 is not rerunnable (SQLite ALTER ADD COLUMN), ledger FNV/hash watermark edge cases, and staging remains the older base reference.
- **Honest notes:** `pyside6-conversion` staging stays the base reference snapshot (its CoPOS bridge UI does not include the later upstream tabs; upstream `copos-bridge` is source of truth); `spoilage-tracker-data` is intentionally private and tracks the runtime snapshot for scheduled email/lookup workflows.

## Replenishment & Par Suggestions (2026-12-31)

- **No new migration** (uses existing inventory products/stock, expirations, copos_items, copos_daily_movements, mapping registry; read-only). API `GET /api/replenishment` (auth required; 401 unauth) with params `lead_days`, `safety_days`, `par_days`, `fallback_par_units`, `fallback_reorder_floor`, `category`, `vendor`, `db_slug`/`db_slugs`, `today`, `limit`; returns par-v1 suggestions + sources counts + summary (order lines/units/est cost, by status/priority/velocity source/category/aisle/vendor, vendors with orders).
- **Pure model `public/co-pos/lib/replenishment.js`** (mirrored `copos-bridge/replenishment.py`): `normalizeReplenishmentParams`, `replenishmentParamsText`, `buildReplenishmentSuggestions`, `replenishmentText`, `replenishmentRowsCsv`. Uses Barcode Inventory stock, Spoilage lots/expiry, CoPOS recent daily movement 30d (canonical keys) then CoPOS item sales_30d/3mo/6mo velocity/prices, shared aliases; falls back to explicit inventory-only par 6u/floor 2u low-confidence when no velocity; negative stock is `count_first`; FEFO lot risk subtracted from usable stock; order qty to par target after lead-time projection; statuses order_now/count_first/watch/overstock/no_order with priorities/reasons/actions. Never writes any live data.
- **Web Replenish tab** (`#tabReplenish`, `#replenishPanel`, after Scenario Lab): lead/safety/par days, fallback par/floor, category/vendor/aisle/status filters, hide no-order/overstock, summary cards, assumptions/meta, vendor order table, item suggestions table (status/priority, stock/usable, spoilage risk/expiry, daily rate/source/confidence, ROP, par target, projected delivery, suggested order, est cost, action/reasons), JSON/CSV export, log. Auto-loads on tab open and refreshes on filter/lever changes.
- **Deployment:** shell **`spoiled-rotten-shell-v93`**; Worker redeployed (`redacted-id`); live `/api/health` 200, live sw v93, live bridge HTML Replenish markers, live app.js syntax OK, unauth GET `/api/replenishment` 401. Tests web **200/200** (`copos-replenishment.test.mjs` 3 tests); copos-bridge **93/93** + integration 1/1, Qt **51/51**.

## Scenario Lab (2026-12-31 — latest)

- **D1 migration `migrations/0028_scenario_lab.sql`** (applied to production `spoilage-tracker-db`; verified `scenario_lab_runs` table, 33 tables total): `id`, `name`, `note`, `horizon_days`, `demand_change_pct`, `price_change_pct`, `cost_change_pct`, `shrink_change_pct`, `category`, `db_slugs_json`, `params_json`, `result_json`, `created_by_id/username/name`, `created_at`, `updated_at`, `rev`, `deleted`; indexes on created/creator.
- **Pure model `public/co-pos/lib/scenario_lab.js`** (mirrored desktop `copos-bridge/scenario_lab.py`): `normalizeScenarioParams` (horizon 1–365, demand/price/cost -90..500%, shrink -100..500%, category, db_slugs unique ≤50), `scenarioParamsText`, `buildScenarioProjection` (linear-v1: CoPOS daily velocity from sales_30d/3mo/6mo, SRP/cost scaling, FEFO lot-capacity spoilage risk × shrink multiplier, on-hand stockout/reorder/ending, category/aisle rollups, highlights, rows ranked by impact, limited top rows), `scenarioProjectionText`, `scenarioRowsCsv`. **Read-only** — never writes inventory/spoilage/CoPOS/pricing.
- **API (`src/scenario_lab.js` + routes):**
  - `GET /api/scenario-lab` (`canUseWorkflow`) — migration guard 503; defaults/model/assumptions/facets (categories with counts, databases with counts) + saved run summaries (newest 50).
  - `POST /api/scenario-lab/preview` (`canUseWorkflow`) — body `{name?, note?, params?, limit?}` (params accepted top-level or under `params`), returns normalized params + full projection; no writes and no workflow migration required; limit cap 500.
  - `POST /api/scenario-lab/save` (`canUseWorkflow`) — server recomputes projection (limit 200 rows stored), inserts shared `scenario_lab_runs` with params/result snapshots, auto-generates fallback name when blank, logs `scenario-lab-save` activity (dual-writes ops ledger), returns run summary + projection.
  - `GET /api/scenario-lab/runs` (`canUseWorkflow`) — list summaries (`?limit=`) or single full run (`?id=`; 404 missing/deleted). `DELETE /api/scenario-lab/runs` — `?id=` or body `{id}`; creator or admin/manager/token only (others 403); soft delete (`deleted=1`, rev+1) + logs `scenario-lab-delete`; never deletes any live data.
- **Web Scenario Lab tab** (`#tabScenarioLab`, `#scenarioLabPanel`, after Ops Ledger): scenario name/note, horizon days, demand %, SRP %, cost %, shrink/waste %, category select, multi-select aisle scope; ▶ Preview scenario; ★ Save scenario (confirm read-only save); summary cards; Baseline vs Scenario comparison table (units/revenue/COGS/gross/margin/spoilage units & cost/stockout/ending/reorder, deltas & Δ%); assumptions text; highlights (profit up/down, spoilage risk, stockout risk, reorder); item projection table (stock, rate, units/revenue/gross/spoilage B→S, stockout/reorder/ending, SRP B→S, expiry, alias/code); saved scenarios table with Load (fetch full result, restore params/name/note into form) and Delete; Export JSON/CSV (current projection rows); log pane. Metadata lazy-loads on tab open.
- **Deployment:** migration 0028 applied remote; Worker redeployed; shell **`spoiled-rotten-shell-v90`** (markup/style; pure lib Worker-only, no new shell asset; all shell-cache tests generalized to `v[0-9]+`). Live `/api/health` 200, live bridge HTML Scenario Lab markers, live app.js `node --check` clean, unauth GET `/api/scenario-lab` + `/runs` and POST `/preview` 401. Tests web **197/197** (`tests/copos-scenario-lab.test.mjs` 3 tests); copos-bridge **91/91** + integration 1/1, Qt **50/50**.

## Unified Operations Ledger (2026-12-31 — latest)

- **D1 migration `migrations/0027_ops_ledger.sql`** (applied to production `spoilage-tracker-db`, verified `ops_ledger` table): columns `event_key UNIQUE`, `occurred_at`, `ingested_at`, `store_day`, `source_system`, `source_app`, `category`, `action`, `outcome`, `actor`, `actor_role`, `actor_id`, `db_slug`, `entity_type`, `entity_key`, `reference`, `detail`, `qty_delta`, `amount_delta`, `before_json`, `after_json`, `correlation_id`, `source_ref`, `source_table`, `source_row_id`, `device`, `metadata_json`; indexes on occurred/day/category/source/aisle/entity/reference.
- **Core (`src/ops_ledger_core.js`):** action→category/source mapping (`mapLedgerAction`), outcome inference, timestamp normalization, `ledgerRowFromActivity` (`op:v1:activity:<id>` keys), idempotent `INSERT OR IGNORE` insertion helper. `src/users.js::logActivity` now dual-writes every new activity_log row into `ops_ledger` in real time via dynamic import (keeps POS-free slim snapshot valid when ledger module/table is excluded).
- **API (`src/ops_ledger.js` + routes):**
  - `GET /api/ops-ledger` (`canUseWorkflow`) — migration guard 503; filters `from`, `to`, `category`, `source`/`source_system`, `outcome`, `db_slug`, `actor`, `search`/`q`, `entity_key`, `reference`, `correlation_id`; pagination `limit` (≤500; ≤5000 for csv) + `offset`; returns entries, pagination, summary (total, ledger_total, earliest/latest, qty/amount sums, by_category, by_source, by_outcome, by_aisle, last_ingested_at). `format=csv` returns downloadable CSV with the same filters.
  - `POST /api/ops-ledger/sync` (`canUseWorkflow`) — idempotent ingestion of `activity_log` (incremental after max ingested row, 1000/batch up to 6 passes) and structured sources (`price_batches`/`price_batch_lines`, `copos_daily_movement_reports`/`copos_daily_movement_applied`, `copos_amend_backups` in `COPOS_DB`, `mapping_registry_provenance`, `workflow_tasks`/`workflow_notes`, `category_change_requests`); returns per-source inserted counts + total; second run inserts 0.
  - `POST /api/ops-ledger/record` (`canUseWorkflow`, ≤200 events) — explicit desktop/API events with caller event_key or deterministic fallback hash; validates action required; duplicate keys skipped; supports before/after/objects, metadata, qty_delta/amount_delta, actor override (defaults current user/token).
- **Web Bridge Ops Ledger tab** (`#tabOpsLedger`, `#opsLedgerPanel`, after Work Inbox): auto-syncs existing logs on first open; From/To date, Category, Source (dynamic counts), Aisle, Outcome, Search, Limit filters; summary cards; Newer/Older pagination; entries table (when, category/action, source/app, actor, aisle, entity, reference, outcome, Δqty, Δamount, detail + expandable before/after & metadata); Sync existing logs, Refresh, CSV download (server, filtered up to 5000), JSON download (current filtered view up to 2000); log pane.
- **Deployment:** migration 0027 applied remote; Worker redeployed; shell **`spoiled-rotten-shell-v89`** (markup/style changes, no new browser shell asset; pure JS ledger libs are Worker-only; tests `copos-ops-ledger.test.mjs` 3 tests). Live `/api/health` 200, live bridge HTML has Ops Ledger tab/panel markers, live app.js syntax OK, unauth `/api/ops-ledger` and `/api/ops-ledger/sync` 401. Tests web **194/194**; copos-bridge **89/89** + integration 1/1, Qt **49/49**.

## Data-Quality Work Inbox (2026-12-31 — latest)

- **D1 migration `migrations/0026_data_quality_inbox.sql`** (applied to production `spoilage-tracker-db`; verified columns/table): adds `source_system TEXT`, `source_ref TEXT`, `source_key TEXT`, `finding_kind TEXT`, `last_seen_at TEXT` to `workflow_tasks` with unique partial index `idx_workflow_tasks_source_key(source_key) WHERE source_key <> ''`; adds `data_quality_dismissals(source_key PK, reason, dismissed_by, dismissed_at, until)`. Existing workflow task API/UI unchanged; `parseTask` surfaces source fields.
- **Pure findings builder `public/co-pos/lib/dq_inbox.js`** same keys as desktop `dq_inbox.py`: 10.10-style App↔CoPOS catalog audit (`reconcileCatalogs` app-only, CoPOS-only/movers, cost/SRP/description drift), Barcode Inventory negative stock/missing metadata/duplicate UPC groups, Spoilage parity/orphan/expired lots, Sell-By Risk high non-expired lots, expired CoPOS sale windows, mapping-registry gaps (missing aisle locations/categories). Keys `dq:v1:<kind>:<db_slug>:<code or extraKey>` are deterministic idempotent workflow source keys.
- **API `src/data_quality_inbox.js` + routes:**
  - `GET /api/data-quality/inbox?limit=600` (`canUseWorkflow`) — live findings from cloud inventory (`loadBridgeCatalog`), CoPOS DB `copos_items`, active `expirations`, mapping registry; annotates `existing_task` by `workflow_tasks.source_key`; summary by kind/severity/task-type + tasked/untasked/open/done/orphan tasks/dismissed; 401 unauth, 503 before migration 0026.
  - `POST /api/data-quality/inbox/sync` (`canManageTasks`, manager/admin) — body `{keys?, kinds?, severities?, db_slugs?, assignee_username?, assignee_user_id?, priority?, due_date?}`; inserts or updates shared workflow tasks idempotently by `source_key` (`source_system='data-quality'`, `source_ref`, `finding_kind`, `last_seen_at`), rejects unknown/inactive assignees (400), respects aisle access/manage scope, **does not reopen done tasks** (`skipped_done`), revives soft-deleted tasks, creates in-app `task_assigned` notification (no bulk email flood; `sendEmail:false`), logs `dq-inbox-sync` activity.
  - `POST|DELETE /api/data-quality/inbox/dismiss` (`canUseWorkflow`) — body `{key|keys, reason?, until?}`; hides findings via `data_quality_dismissals` (expired `until` auto-returns; DELETE restores), logs `dq-inbox-dismiss`.
- **Web Bridge Work Inbox tab** (`#tabDqInbox`, `#dqInboxPanel`, after Registry): summary cards, severity/kind filters, Hide already tasked, assignee username input, Refresh findings, Push all / Push selected to shared workflow inbox, Dismiss selected (reason), log; table severity/kind/title/detail/suggestion/aisle/code/status badge (#id status assignee)/source. Work Inbox lazy-loads on tab open. Pushed tasks appear in existing shared workflow inbox/tasks UI with notes/@mentions and optional email notification handled there.
- **UI/offline:** `public/sw.js` cache **`spoiled-rotten-shell-v88`** (no new shell asset; markup changed). Worker redeployed 2026-12-31; live `/api/health` 200, live bridge HTML has Work Inbox markers, live app.js `node --check` clean, unauth `/api/data-quality/inbox` and `/api/data-quality/inbox/sync` 401. Tests web **191/191** (`tests/copos-work-inbox.test.mjs` 3 tests; existing workflow tests pass); copos-bridge **87/87** + integration 1/1, Qt **48/48**.

## Shared Mapping Registry (2026-12-31 — latest)

- **D1 migration `migrations/0025_mapping_registry.sql`** adds `mapping_registry_settings`, `mapping_registry_categories`, `mapping_registry_locations`, `mapping_registry_aliases`, `mapping_registry_provenance` (seeded default settings; no store data). **Applied to production `spoilage-tracker-db`** 2026-12-31; verified all 5 tables exist.
- **API (`src/mapping_registry.js`, pure `public/co-pos/lib/registry.js`):** `GET /api/mapping-registry` returns full normalized registry + summary; writes go through `/api/mapping-registry/{category,location,alias,provenance,settings,import}` (POST/DELETE; permission `canImportData` or `canEditProductMetadata`/`canManageCategoryChanges`; logs `mapping-registry` activity; missing migration returns 503). `import` merges registry JSON (or replace mode); supports desktop registry JSON/browser migration.
- **Web bridge Registry tab** (`#tabRegistry`, `#registryPanel`): shared cloud registry summary; Refresh, Download JSON, Import JSON, **Migrate browser mapping → registry** (legacy `copos_bridge_mapping_v1` local categories imported once); aisle/location add/save/remove; PLU alias add/save/remove; field provenance add/filter/remove. Category mapping edits in Export tab now persist directly to `mapping_registry_categories`; Export uses `registryToMapping()` and location map writes CoPOS item `Location`. Browser localStorage is offline fallback only.
- **Integrations:** Sell-By Risk, Price Sync, Count Reconciliation handlers load registry from D1 and feed PLU alias candidates into matching (JS pure functions + compareCounts); Counts apply writes product provenance (`quantity_on_hand`, `shelf_stock`, `back_stock`, source `Barcode Inventory count reconciliation`, ref month+reason); price-batch apply writes `srp`/`cost` provenance (`source_system: Price batch`, ref `#batchId`). Counts apply continues to align tracked Spoilage lots.
- **UI/offline:** `#tabRegistry`, `#registryPanel`, `#registrySummary`, `#registryRefreshBtn`, `#registryExportBtn`, `#registryImportFile`, `#migrateBrowserMappingBtn`, `#locSlug/#locLabel/#locDept/#locLocation/#locNote/#addLocationBtn`, `#registryLocationBody`, `#aliasCanonical/#aliasCode/#aliasKind/#aliasLabel/#aliasNote/#addAliasBtn`, `#registryAliasBody`, `#provType/#provKey/#provField/#provValue/#provSource/#provRef/#addProvenanceBtn/#provFilter`, `#registryProvenanceBody`. `public/sw.js` cache **`spoiled-rotten-shell-v87`** includes `/co-pos/lib/registry.js`. Worker redeployed 2026-12-31; live `/api/health` 200, live page has Registry tab/markers, live app.js `node --check` clean, `/co-pos/lib/registry.js` 200, unauth `/api/mapping-registry` 401. Tests web **188/188** (`copos-registry.test.mjs` 4 tests); copos-bridge **85/85** + integration 1 + Qt **47/47**.

## Count Reconciliation + Price Sync bridge tabs (2026-12-31 — latest)

- **Web bridge Counts tab** (`#tabCounts`, `#countsReconcilePanel`): month (YYYYMM), **Load CoPOS counts** via new `GET /api/copos/bridge/counts/source?month=` (reads cloud `COPOS_DB` `copos_counts`, latest/selected month, read-only), or choose an `INYYYYMM.TXT` file (parsed client-side with `parseCountsText`), then **Reconcile** via new `POST /api/copos/bridge/counts/reconcile` (`src/count_reconcile.js` + pure `public/co-pos/lib/counts_reconcile.js`). Reconcile extends existing `compareCounts` with Spoilage Tracker lot totals from main-DB `expirations` (shelf/back/total remaining), parity mismatch flags, variance direction, suggested reasons and reason-required state. Each variance row gets a Reason `<select>` (`spoilage_waste`, `unrecorded_sales`, `receiving`, `theft_shrink`, `count_error`, `other`); **Apply reconciled counts** is disabled until all variance rows have a reason. Apply reuses `POST /api/copos/bridge/import/counts` in 200-row chunks with `enforce_reasons:true` and `reasons` map; `handleBridgeImportCounts` validates reasons server-side (400 missing/unknown), updates inventory quantity preserving back split, then calls `reconcileSpoilageStockFromInventory` (existing `src/stock_parity.js`) to align tracked Spoilage lots date-preservingly; response includes `spoilage_reconciled`, and activity log records reasons. **Export INYYYYMM.TXT** uses new `GET /api/copos/bridge/counts/export?month=&db_slugs=` building CoPOS count rows from cloud inventory (canonical dedupe, selected scope).
- **Web bridge Price Sync tab** (`#tabPriceSync`, `#priceSyncPanel`): new `GET /api/copos/bridge/price-sync` (`src/price_sync.js` + pure `public/co-pos/lib/price_sync.js`) compares cloud inventory SRP/Cost with cloud `COPOS_DB.copos_items` prices/margins/sale windows (`sale_price`, dates, member sale) with PLU/alt-code matching, tolerance, missing-price flags and drift deltas. Summary cards count matched/clean/mismatch/SRP/cost/missing/sale-expired/sale-active/local-only/CoPOS-only. **Create price-batch draft (CoPOS → inventory)** posts difference rows to the existing `POST /api/price-batches` staged workflow (draft → approve → scheduled/effective-date apply → rollback; manager/admin permissions enforced there) with `db_slug`, `upc`, `title`, `new_srp`, `new_cost`, and note. **Download IPTMP001.TXT (inventory → CoPOS)** uses `GET /api/copos/bridge/price-sync/export?direction=local_to_copos` (existing 8.1 pricing format) for local → CoPOS mismatch rows. Audit is read-only; no inventory or CoPOS data changes on refresh.
- **UI/offline:** `#tabCounts`, `#countsReconcilePanel`, `#countMonth`, `#countSourceBtn`, `#countFileInput`, `#previewCountReconcileBtn`, `#applyCountReconcileBtn`, `#exportCountsBtn`, `#countsReconcileSummary`, `#countsReconcileTableWrap`; `#tabPriceSync`, `#priceSyncPanel`, `#refreshPriceSyncBtn`, `#priceBatchBtn`, `#priceExportBtn`, `#priceSyncSummary`, `#priceSyncTableWrap`. `public/sw.js` cache bumped **`spoiled-rotten-shell-v86`** (no new browser-imported public libs; service modules are server-side). **Worker redeployed 2026-12-31**, live `/sw.js` v86, `/co-pos/bridge/` panels/markers present, live app.js `node --check` clean, `/co-pos/lib/counts_reconcile.js` + `/co-pos/lib/price_sync.js` 200, unauth counts source/export + price-sync/export 401. Tests web **184/184** (`copos-count-price.test.mjs` 5 tests); copos-bridge Tk **82/82** + integration 1 + Qt **46/46**. No D1 migration, no production data written by deploy.
- **Desktop parity:** copos-bridge Qt and Tk both now have **Counts** (per-variance reasons, apply with ST parity and backup, export INYYYYMM) and **Price Sync** (audit, pull backed up, export IPTMP) tabs; CLI `count-reconcile`, `export-counts`, `price-sync`.

## Daily Close + Sell-By Risk bridge tabs (2026-12-31 — latest)

- **Web bridge (`/co-pos/bridge/`) gains Daily Close and Sell-By Risk tabs** (alongside Export/Import/Amend). Daily Close pulls net sales for the chosen From/Thru dates from the cloud CoPOS simulator DB (`COPOS_DB` `copos_items`/`copos_sales_*`) via `GET /api/copos/bridge/daily-close/source` (defaults to yesterday in `STORE_TZ`), then previews through the existing idempotent daily-movement endpoint (`POST /api/copos/bridge/import/daily-movement/preview`) and applies in 100-row chunks (`POST /api/copos/bridge/import/daily-movement`, final marker cleanup). Preview includes **Qty Spoiled reconciliation** (`buildSpoilageReconciliation` in `copos_daily_movement.js`) comparing CoPOS Qty Spoiled with manual Spoilage Tracker throw-aways (`thrown_away > 0`, non-`spoilage` lots whose update date falls in the period); `matched` / `copos_higher` / `spoilage_tracker_higher` listed with summary cards. No new D1 migration; existing period idempotency and activity log apply.
- **Sell-By Risk tab** calls `GET /api/copos/bridge/sell-by-risk?days=14&limit=200` (`src/sell_by_risk.js`, shared pure scoring `public/co-pos/lib/sell_by.js`) combining cloud inventory stock/aisle, `COPOS_DB.copos_items` sales_6mo/last sold, recent `copos_daily_movements` 30-day velocity, and active `expirations` lots. Flags expired (`critical`), high sell-by risk (`high`), expiring/overstock/no-sales (`medium`), and out-of-stock reorder rows; read-only. Browser shows risk summary cards and sortable-by-score table (risk, action, UPC, description, aisle, on-hand, shelf/back, lots remaining, earliest expiry, days left, sales/day basis, days supply, at-risk units, value).
- **UI/offline:** tabs `tabDailyClose`/`tabSellBy`, panels `dailyClosePanel`/`sellByRiskPanel`, markers `previewDailyCloseBtn`, `applyDailyCloseBtn`, `dailyCloseReconcileWrap`, `dailyCloseHistoryWrap`, `refreshSellByBtn`, `sellByTableWrap`; `public/sw.js` cache bumped **`spoiled-rotten-shell-v84`** and offline SHELL includes `/co-pos/lib/sell_by.js`. **Worker redeployed 2026-12-31**, live `/sw.js` v84, `/co-pos/bridge/` markers + `/co-pos/lib/sell_by.js` 200, live app.js `node --check` clean, unauth daily-close/sell-by endpoints 401. Tests web **179/179** (new `copos-daily-close.test.mjs` 6 tests), copos-bridge Tk **79/79** + integration 1 + Qt **44/44**. No D1 migration, no production data written by deploy.
- **Desktop parity:** copos-bridge Qt and Tk now both have Daily Close and Sell-By Risk tabs backed by upstream `daily_close.py` / `sell_by.py`; CLI `copos_bridge_cli.py daily-close` / `sell-by`.

## CoPOS sim/bridge fidelity + two-system data feed (2026-12-31 — latest)

- **CoPOS simulator replica upgrades (local Qt/Tk + web):** shared public reference screens (`/co-pos/lib/reference.js`, local `copos_reference.py`) and identical key commands — `F10` Help, `.v` Version, `.o` export filenames, `ON` signed-on/station status, `13` / `controller` / `Ctrl+Alt+F2` Controller, `.q` logout — with menu references for 4.11, 6.21, 6.26, 8.8.1/8.8.2, 8.9.8/8.9.9, 9.4/9.5/9.8/9.15/9.16/9.20/9.22/9.24, 10.5/10.14/10.17/10.20/10.28/10.30/10.31, 13.1-13.6, plus 3.21 Daily Sales Movement report/export (`DAILYMOVEMENT.TXT`) and 10.10 App ↔ CoPOS Catalog Audit on both desktop and web.
- **Two-way feed:** simulator's 3.21 export matches the bridge 43-column movement layout; bridge/inventory export now fills item `Default # Expiration Days` from Spoilage delivery lots (per-UPC expiry minus recorded date, excluding spoilage markers) with mapping default fallback; 10.10 audit reports app-only items, CoPOS-only movers and cost/SRP/description mismatches with the bridge next step. All new public screens/commands are clean-room reference summaries; no live CoPOS server/network/vendor call.
- **Assets/shell:** `public/sw.js` bumped **`spoiled-rotten-shell-v83`** and offline SHELL now includes `reference.js` + `reconcile.js` (slim strips CoPOS area unchanged). Web tests **173/173**; Worker redeployed 2026-12-31, live shell **`spoiled-rotten-shell-v83`** (offline SHELL includes `reference.js`/`reconcile.js`), `/api/health` 200, live `/co-pos/sim/app.js` + reference/reconcile JS `node --check` clean, unauth sim report 401. No D1 migration.
## Override cloud sync + local moves/deletes (2026-12-30)

- **Worker `POST /api/sync/inventory/override` (admin `canSyncWrite`):** override sync endpoint for the desktop Barcode Inventory app. Full local snapshot upsert for inventory databases/categories/products (reviving destination tombstones, overwriting fields/quantities), clears lookup-queue rows for locally-found products, and soft-deletes cloud products/databases listed in `delete_keys`/`delete_databases`. Returns the resulting `rev`; logs `sync-override` activity. Desktop saves a JSON backup of the pre-override cloud export (`databases/backups/sync-override-cloud-<timestamp>.json`) before calling it.
- **Move snapshot support:** `POST /api/inventory/products/:upc/move` accepts an optional `product` snapshot from the desktop; after the server move it applies the snapshot columns to the destination (preserving local edits/quantities), then records history/activity against the final moved row. Destination-active duplicate and stale-revision conflicts still return 409 with conflict metadata (desktop retries stale revision with `force: true` and points at Sync Data override for destination duplicates).
- **Desktop outbox parity:** pending deletes/moves are protected from additive pull in `cloud_sync.pull_cloud_additions`; moves no longer send `base_rev=0` for locally-owned rows.
- **Tests/deploy:** web **168/168** (`tests/sync-override.test.mjs`), barcode Tk **184/184**, barcode Qt **199/199**, suiteqt **55/55**. Worker **`redacted-id`**, shell unchanged **`spoiled-rotten-shell-v81`**; live endpoint verified (unauth 401, authenticated empty override 200). No D1 migration; no production data rows changed by deploy (empty smoke probe logged one zero-count activity row).

## Unknown-product handoff quick add (2026-12-30 — latest)

- **One-step add from the unknown-product dialog:** **Open Barcode Inventory** (`/inventory/?add=UPC` web, `--add-upc` desktop) now opens a minimal quick-add flow instead of the item edit/add dialog: a database dropdown starts at **Select database…** and **Add product** stays disabled until an aisle/database is chosen; clicking it shows a confirmation (`Add product <UPC> to database "<label>"?`, qty 0, no details, online lookup runs automatically); confirming adds the placeholder, queues the online lookup, switches to that database, and leaves you in Barcode Inventory on that database with the new row visible (revealed even while/if not found) so you can see whether it was automatically found.
- **Web:** new `#quickAddModal` in `/inventory/` (`openQuickAddModal`/`submitQuickAdd`); deep-link handling no longer opens `#manualAddModal`; `handleCreateProduct` inserts a queued `inventory_lookup_queue` row when the created product has no title/`lookup_status !== 'found'`; the new row is kept visible via `state.revealUnknown`; existing normal **+ Add product…** manual flow remains for manual adds outside the unknown-product handoff.
- **Desktop:** Qt `QuickAddProductDialog` (database placeholder, disabled Add, yes/no confirm), `quick_add_product_to_label` switches DB, adds qty-0 placeholder, queues lookup and keeps the row visible via `_quick_add_reveal`; legacy Tk Toplevel does the same. Requires `canCreateProducts` + `canWriteInventory` and a writable aisle DB.
- **Tests:** web **168/168**, Tk inventory **185/185**, Qt inventory **199/199**; shell **`spoiled-rotten-shell-v82`** (slim **`groceryslim-shell-v28`**); Worker **`redacted-id`**, `/api/health` 200, live `/inventory/` quickAddModal/quickAddDb/disabled Add and `openQuickAddModal`/`submitQuickAdd` verified; unauth POST `/api/inventory/products` 401; no D1 migration.

## Unknown-product dialog + granular per-user permissions (2026-12-30)

- **Unknown-product scan dialog (web + local):** scanning any UPC absent from the reference databases now opens a dialog with **"This product isn't in the database, please add this item with the Barcode Inventory App. Make sure you're in the right aisle/database when adding new items."** and two buttons: **Open Barcode Inventory** and **Cancel**. Web goes to `/inventory/?add=<UPC>` (inventory deep-link opens the quick-add database chooser); local Qt/Tk use new `inventory_link.py` to launch sibling `barcode-inventory/scanner_app.py --add-upc <UPC>`. The open button is disabled with a note when the account lacks `canCreateProducts`; Cancel closes and returns to scan. Applies to every scan mode; 404 only (offline local-catalog behavior unchanged).
- **Granular permissions system:** migration `0024_user_permissions.sql` (`users.permissions` JSON overrides) applied to production D1 after backing up the users rows to scratch `users-pre-0024.json`. 27-permission catalog with Admin/Manager/Staff/Read-only presets; workflow Users dialog (web form + Qt/Tk UserEditor) has grouped per-user toggles, role-change resets, and a guard keeping at least one active user with `Manage users & permissions`. Server enforces `canCreateProducts`, `canRemoveStock`, `canResetStock`, metadata/measure overrides, price batches/category changes; spoilage desktop guards throw-away with `canRemoveStock`, inventory check/audit with `canResetStock`, write checks via shared presets. Receipt of overrides works through `/api/login`, `/api/session`, and desktop workflow cached identity.
- **Hotfix v81:** live `/inventory/` JavaScript was failing to parse on `v80` from the new qty-minus tooltip ternary (missing closing `)` in `public/inventory/app.js` line ~1138). Fixed, `node --check` passes for every live public/src JS file, Worker redeployed, shell bumped **v81** (slim **v27**), live `/sw.js` v81, live `/inventory/app.js` `node --check` OK, and live `/inventory/` renders the sign-in view cleanly.
- **Tests/deploy:** spoilage Tk **74/74**, spoilage Qt **59/59**, web **167/167** (new `permissions.test.mjs` + dialog/deep-link UI parity tests; slim **119/119**), barcode Tk **180/180**, barcode Qt **198/198**, suiteqt **54/54**, copos-bridge **72/72** + Qt **42/42**, copos-sim **44/44** + Qt **39/39**. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v81`**, `/api/health` 200, live `/sw.js` v80, live `/spoilage/` includes `unknownProductModal`/`unknownOpenInventoryBtn`/**Open Barcode Inventory**. No production data rows written by these changes (migration only).
## Alphabetical database dropdowns (2026-12-29)

- **Spoilage & shared catalogs:** desktop Tk (`spoilage_app.py::_refresh_source_choices`) and Qt (`spoilage_qt/app.py` source filter + move-to-aisle chooser) sort `catalog.labels` case-insensitively for dropdowns while `ReferenceCatalog` keeps its load order for lookup/CLI parity. Web `/spoilage/` `/api/spoilage/meta`/`/api/meta` labels now `ORDER BY source COLLATE NOCASE`; shared `/inventory/`/CoPOS DB lists sort `label COLLATE NOCASE` (inventory, data-quality, bridge catalog, app-source/sim, users/workflow/sync).
- **Tests/deploy:** spoilage Tk **72/72**, spoilage Qt **59/59** (workflow test now feeds reversed `order.json` and expects alphabetical `Dairy, Produce`), web **163/163** (slim **115/115**), copos-bridge **72/72**, copos-sim **44/44**. Worker **`redacted-id`**, shell unchanged **`spoiled-rotten-shell-v79`** (no public asset change), `/api/health` 200. No D1 migration.
## Default auto-add check covers every aisle + PLU aliases (2026-12-29)

- **No Default duplicates for existing aisle products:** `movement_defaults.catalog_existing_keys` now adds scale-style PLU cross-check aliases (`plu_crosscheck_plu_keys`) for existing zero-padded unmatched (`not_found` / empty-title) aisle products, and `build_new_items` checks candidate movement codes against both their canonical key and PLU aliases (symmetric in web `buildDefaultNewItems`). A movement UPC already present in any aisle database — including via PLU reference or when that database is outside the selected update scope — is never imported as a new Default product; only genuinely unmatched numeric codes are staged in `default` for manual sorting.
- **Tests/deploy:** copos-bridge **71/71** (9 skipped; new `test_daily_movement_default_new_skips_plu_match_in_out_of_scope_database`), web **163/163** (new `daily movement does not add a PLU match already in an out-of-scope aisle to Default`; slim **115/115**). Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v79`**, `/api/health` 200. No D1 migration; no production rows written.

## Negative stock across every database — movement matching prefers the real aisle (2026-12-29)

- **Root cause fixed:** daily movement matching (`_pick_local`) could select a stale **Default** duplicate instead of the sorted aisle row when a UPC existed in both databases (Default sorts earlier and often had a title while the new aisle row was still `not_found`, or all scores tied). Those aisle databases never went negative because their movement rows were being applied to the Default copy. Matching now prefers a non-Default database after stock (`qty > 0`) and before title/qty ties, so movement updates the proper aisle product; positive stock in Default still wins if Default is the stocked row. Sales/spoilage then subtract shelf stock first and backstock after, and inventory can go negative (`quantity_on_hand` and `shelf_stock` negative with `back_stock = 0`, preserving `shelf + back = quantity_on_hand`) in every database.
- **Default staging still works:** unmatched numeric UPCs still auto-add to the `default` database for manual sorting; the full-catalog key check keeps existing UPCs (including out-of-scope databases) from being duplicated into Default.
- **Tests/deploy:** copos-bridge **70/70** (9 skipped; new `test_daily_movement_prefers_proper_database_over_default_duplicate`: same UPC in `default.db` and `grocery.db` → grocery `−4/−4/back 0`, Default unchanged `0`); spoilage web **161/161** (new `daily movement prefers proper aisle database over a Default duplicate and goes negative there`; slim **114/114**, CoPOS tests excluded). Web Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v78`**, `/api/health` 200. No D1 migration; no production rows written by this fix.

## Daily movement takes sold units from shelf stock first (2026-12-29)

- **Shelf-first split with live spoilage placement:** daily movement already deducts Qty Sold and Qty Spoiled shelf-first then backstock (`_split_for_target`/`splitForTarget`; negative totals expose negative shelf stock). It now also reads the Spoilage Tracker's tracked stock-lot shelf/backstock totals per UPC (excluding informational `entry_mode='spoilage'` markers): when they add up to the inventory row's `quantity_on_hand` — e.g. after web-only **Back-stocker** moves, which update spoilage shelf/back counts without changing totals — preview and apply start from that current shelf/back split instead of a stale inventory split, then take sold/spoiled units out of shelf stock first and backstock afterwards. Inventory rows and Spoilage lots finish with the same shelf/back split. Falls back to the inventory row split when totals disagree or no tracked lots exist.
- **Tests/deploy:** copos-bridge **69/69** (9 skipped; new `test_daily_movement_shelf_first_then_backstock_with_spoilage_split`: inventory 0 shelf / 18 backstock + spoilage 6 shelf / 12 backstock, sold 9 → 0 shelf / 9 backstock in inventory and spoilage; fixture tracked lots aligned to inventory split); spoilage web **160/160** (slim **114/114**, CoPOS tests excluded; new API preview/apply test `daily movement uses current spoilage shelf split and subtracts sold shelf first then backstock`). Web Worker **`redacted-id`**, shell unchanged **`spoiled-rotten-shell-v77`**; `/api/health` 200. No D1 migration; no production rows written.

## Back-stocker web-only third mode (2026-12-29)

- **Third spoilage mode (web only):** `/spoilage/` toolbar adds **Back-stocker** next to Delivery check-in / Inventory check (`#modeBackstockBtn`). It swaps the normal toolbar, filters, dashboard, table and activity log for a stripped, single-purpose panel (`#backstockPanel`) focused on scan → move backstock → shelf.
- **Flow:** scan/enter a UPC (or camera scan) → panel shows **Shelf now** / **Backstock now** / **Total · fixed** tiles and one large numeric input asking **How many did you stock on the shelf?** (`#bsMoveInput`). Enter the units put out on the shelf (1–Backstock available); the preview shows Shelf and Backstock before → after, the total never changes, and Save (full-width blue **Stock N on shelf**) posts `POST /api/expirations/backstock-move` with `move: N` (`handleBackstockMove`), which moves units FEFO by expiration date from backstock lots to shelf lots (whole lot switches location; partial lot splits preserving note/source/entry_mode/thrown_away), records undoable history (`backstock-move`) and activity. **Barcode Inventory numbers (`shelf_stock`, `back_stock`, `quantity_on_hand`) are never changed or synced in this mode**; the spoilage total stays identical and no offline queue is used (needs a connection like Inventory check). Header chrome collapses in the mode; the 390px phone layout fits scan, tiles, the question input and the full-width blue **Stock N on shelf** button with no horizontal overflow.
- **API/undo:** `POST /api/expirations/backstock-move` (`canWriteSpoilage`; idempotent `op_id`; accepts `shelf`, `backstock`, or `move`; optional `base_shelf`/`base_backstock` 409 checks; returns `moved`, `shelf`, `backstock`, `total`, `moved_lots`, `inventory_changed:false`, updated `entries`); `POST /api/spoilage/undo` restores back-stocker moves (`undo-backstock-move`) without syncing inventory.
- **Tests/deploy:** web **159/159** (2 `stock-parity` API/undo tests + 1 UI parity test), `node --check` clean. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v77`**; live `/api/health` 200, live `/sw.js` v77, `/spoilage/` has `modeBackstockBtn`/`backstockPanel`/`bsMoveInput` (placeholder `Units`)/`bsSaveBtn` and the label **How many did you stock on the shelf?**; browser-verified with a mocked API at 390px and 1280px (scan → enter 6 → preview Shelf 0 → 6 · Backstock 18 → 12 → **Stock 6 on shelf** → Shelf 6 · Backstock 12 · Total 18 unchanged; zero inventory-endpoint calls; zero overflow; mode switch restores normal UI). No D1 migration; no production rows written.

## Mobile inventory-check action row + spoilage mode toggle buttons (2026-12-28)

- **Inventory check steps (mobile ≤700px):** total step = **Back** (left) + **Cancel check** (right) on the top row with the full-width blue **Continue** button below; lots step = **Remove last** (left) + **Cancel check** (right) on the top row with the full-width blue **Add lot** button below. The footer Cancel check is hidden on those steps on mobile (`#checkModal[data-step]`) so exactly one Cancel check shows; desktop hides the inline cancels (`.check-inline-cancel`) and keeps the single footer Cancel check.
- **Mode control:** spoilage toolbar mode toggle is again two buttons — **Delivery check-in** / **Inventory check** (`#modeDeliveryBtn` / `#modeInventoryBtn`, active accented, disabled for read-only roles) instead of the `<select>` dropdown.
- **Verified/deploy:** web tests **156/156**, `node --check` clean. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v73`**; live `/api/health` 200, live `/sw.js` v73, `/spoilage/` has `modeDeliveryBtn`/`modeInventoryBtn` and no `modeSelect`, has `checkCancelLotsBtn` + `check-footer-cancel`; mobile 390px geometry verified (1 visible Cancel check each step; desktop 1280 footer Cancel only). No D1 migration; no production rows written.

## Local↔web UI & feature parity wave (2026-12-28)

- **Barcode Inventory web parity:** `/inventory/` now exposes bulk category editing directly in the toolbar/search area — a **Category:** dropdown plus **Bulk ▾ → Set category ▾** list that applies the chosen category to every selected product through the normal PATCH/CAS path (including offline queueing). Added **+ Add product…** manual-add modal matching desktop `ManualAddDialog`, backed by new `POST /api/inventory/products` (`handleCreateProduct`); **Tools ▾ → Populate from CoPOS…** now sits under Tools exactly like desktop; menus follow desktop order **Databases ▾ / Sync ▾ / Product ▾ / Tools ▾ / Categories ▾ / Audit ▾**; Product has **+1 Qty / −1 Qty** (desktop Qt also gained those two actions); Audit has **Reset audit marks**. Web keeps platform-specific column resize/hide and mobile layouts.
- **Spoilage web parity:** Data menu ordering matches desktop (`Sync now`, `↻ Reload`, separator, `Expiring report…`, exports); hidden **Show thrown away (N)** count uses grouped entries; mobile remains intentionally different.
- **CoPOS Bridge web parity:** labels/controls aligned with desktop — **Preview import**, **Apply daily movement**, **Generate CoPOS files…**, **Save ZIP…**, **Create new items** (unchecked by default, same meaning as desktop), **Overwrite existing fields**, **Databases to match/update (import scope)**, **Target database for new items**, plus **Auto-map new** and **Edit selected mapping…** (inline edits remain available).
- **CoPOS Simulator web parity:** added missing desktop screens/capabilities — reports **3.4 Movement**, **3.7 Returns**, **8.10.7 Missing Cost**, **8.10.2 On Sale**; exports **MOVEMENT.TXT** and **TLOG (txMMDDYY.txt)**; imports for **SA######.TXT sale files** and **location files**; **4.1.1 merge items**, **4.2 merge categories**, **6.9 replace text**, **8.9 price/sale file processing**; **9.8.1 JSON backup download**, **9.8.3 disk usage**, **9.10.6 item count**, **10.9 department list**; desktop-congruent main/submenu labels and informational scope pages (menus 2/5/7, 4.7, 6.10). Platform differences: cloud backup is a JSON snapshot rather than SQLite; movement/TLOG remain export/report outputs (not import files, same as desktop).
- **Verified/deploy:** web tests **155/155** (new `tests/copos-sim-parity.test.mjs`), upstream inventory Qt **194/194**, staging inventory **194/194**, `node --check` clean. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v71`** (slim **`groceryslim-shell-v20`**); live `/api/health` 200, live `/sw.js` v71, `/inventory/` has `bulkCategorySelect`/`manualAddBtn`/`resetAuditBtn`, `/co-pos/sim/app.js` has merge/replace/TLOG/department/backup markers, `/co-pos/bridge/` has new labels, unauth `POST /api/inventory/products`, `GET /api/copos/sim/backup` and `POST /api/copos/sim/merge/items` return 401. No D1 migration; no production rows written.

## PLU reference prefix cross-check across CoPOS imports (2026-12-28 — latest)

- **Rule:** zero-padded PLU-style local UPCs (5+ leading zeros) now recognise scale-style codes carrying one trailing check/sequence digit after the CoPOS PLU: significant 4-, 6- or 8-digit forms drop the final digit (`000000800235 → 80023`, `000000506670 → 50667`, `000000003032 → 303`), while the prior last-3–6-digit/full-stripped candidates remain. Mirrored in `copos-bridge/normalize.py`, web `public/co-pos/lib/format.js` and `copos-sim/copos_sim_db.py`.
- **Populate + imports:** web `POST/GET /api/copos/bridge/lookup` and desktop Populate from CoPOS resolve the PLU reference (`match_method: "plu_suffix"`, dialog note **PLU cross-check (CoPOS PLU N)**); web/desktop bulk import plans, counts compare/apply, daily movement preview/apply and Amend CoPOS DB use the same cross-check. Daily movement matched PLU sales update the padded local UPC/stock and skip Default creation.
- **Verified/deploy:** live read-only lookup `000000800235` (`cheese-island`) → matched / `plu_suffix` / `80023 GEORGES MILL MILLSTONE WASH RIND`; `000000506670` → `50667 APRICOT RESERVES`; authenticated daily preview for both PLU rows matched both local UPCs with `default_new: 0`; no production rows written. Tests web **151/151**, copos-bridge **68/68** (+ integration 1 = 69), copos-sim **43/43**. Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v69`** (slim **`groceryslim-shell-v18`**); no D1 migration.

## Automatic Default capture for new movement UPCs (2026-12-28 — latest)

- **Web `/co-pos/bridge/`** daily movement preview computes every numeric UPC/PLU absent from the **full** cloud catalog (all inventory DBs, not just selected scope) and reports `totals.default_new`, `default_new_items` and `entries[].default_new`; UI adds **New items → Default** summary card, meta line, per-row `add to Default` pills, and `#dailyAddDefault` **Add new UPCs to Default** checkbox (default on; toggling invalidates preview). Apply inserts pending rows into cloud `inventory_products` with `db_slug='default'` (ensuring `inventory_databases` `default` exists), records `copos_daily_movement_applied` rows for them so same-period re-import stays idempotent, returns `default_new`/`default_added`/`default_items` and logs the added count; `add_new_default:false` opts out.
- **Desktop/CLI:** desktop Qt/Tk daily movement and legacy 18-column movement import auto-add unmatched numeric UPCs to `databases/default.db` via new `movement_defaults.py` with preview counts (`N new UPC(s) will be added to Default database` / `N movement new → Default`), default-on checkboxes, backup snapshot including `default.db`, and old-schema field mapping; CLI `import-daily-movement` prints `New items → Default database: N UPC(s) will be added automatically for manual sorting` and supports `--no-default-new`.
- **Tests/deploy:** web **147/147**, copos-bridge **66/66** + integration 1, bridge Qt **42/42**; Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v68`** (slim **`groceryslim-shell-v17`**); no D1 migration; live `/api/health` 200, unauth preview 401, `/sw.js` v68, bridge markers confirmed, authenticated fixture preview returned `totals.default_new=4`; no production rows created. See `copos-bridge/README.md` / `HANDOFF.md` and `web/README.md`.

## Trash can (14-day soft delete/restore) + hidden thrown-away filter (2026-12-28 — latest)

- **Trash can, 14-day restore:** deleting an entry no longer removes it immediately. Desktop `SpoilageStore.delete_entry()` snapshots the row into a new local SQLite `trash` table (`entry_id`, `client_key`, `cloud_id`, `deleted_at`, `snapshot_json`; auto-created and auto-migrated) before the active-row delete + sync tombstone; an automatic purge removes snapshots whose `deleted_at` is older than 14 days on app open, `list_trash()` / `trash_count()` and refresh. Qt and legacy Tk get **TrashDialog** (newest deleted first; columns Deleted, Kept for, Product, UPC, Expires, Units, Source; multi-select **Restore selected entry**), opened from **Entries ▾ → Trash can (N)…** (button label carries live count), gated by `canDeleteSpoilage`; restoring re-inserts the snapshot, clears the local tombstone, sets `cloud_restore_pending = 1` so the next sync sends `restore: true`, logs `Restored from Trash: …` and syncs inventory stock. Undo-history delete restores now remove the matching Trash snapshot; explicit delete history remains independent. `web/migrations/0023_trash_retention.sql` adds `expirations.deleted_at TEXT NOT NULL DEFAULT ''` + index. Web `DELETE /api/expirations/:id` and desktop cloud-sync deletes store `deleted_at`; `GET /api/expirations/trash` returns `{retention_days: 14, purged, entries}` (enriched with title, `deleted_at`, `days_left`) after purging Trash rows older than 14 days; `POST /api/expirations/trash/restore` (`{id, op_id}`, `canDeleteSpoilage`) clears `deleted`/`deleted_at`, bumps rev, syncs inventory stock, logs `restore-checkin` and returns the active entry; expired/missing ids return 404 and staff get 403. Web `/spoilage/` adds **Entries ▾ → Trash can…**, `#trashModal`/`#trashList`/`#trashRestoreBtn` with multi-select restore. **Cross-device Trash:** `spoilage_sync.cloud_sync_now` sends `deleted_at` only for explicit-delete tombstones (via `store.trash_deleted_at()`, empty for inventory-check/audit tombstones), and `remove_cloud_deleted(..., deleted_at=)` moves a matching local row into Trash instead of hard-deleting when `deleted_at` is present; `apply_cloud_entry` drops stale Trash snapshots when an active cloud row returns. Inventory-check/audit-stock lot replacements still soft-delete with `deleted_at = ''` and never enter Trash. No production rows were created.
- **Hidden thrown-away filter:** fully thrown-away groups (remaining quantity 0 AND `thrown_away > 0` or any lot `entry_mode='spoilage'`, e.g. CoPOS daily markers) are hidden from the normal table by default like Barcode Inventory's **Not found** filter. `spoilage_db.is_thrown_away_group()` + `trash_entries()` centralize the rules; Qt adds the `thrown` chip `Thrown away (N)` and synchronized checkable **Entries ▾ → Show thrown away (N)** action, Tk adds the **Show thrown away (N)** checkbutton, and web adds `#chipThrownBtn` (`Thrown away (N)`, persisted in `spoilage_quick_filters_v1` when enabled; default off). Checking it isolates only fully thrown-away groups; partial thrown lots with remaining stock stay visible; counts update after source/search filtering.
- **Tests/deploy:** spoilage Tk **72/72**, spoilage Qt **59/59**, web **147/147**, suiteqt **54/54**, staging **386/386**; slim web **110/110**, slim packaging **13+10**. Live deploy **2026-12-28**: Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v67`** (slim shell **`groceryslim-shell-v16`**); D1 migration `0023` applied after pre-migration export `prod-backup/pre-0023-trash-retention.sql`; live `/api/health` 200, unauth `POST /api/expirations/trash/restore` 401, `/sw.js` v67, `/spoilage/` has `trashBtn`/`trashModal`/`chipThrownBtn`, `/spoilage/app.js` has `openTrashModal`/`applyTrashRestore`/`isThrownAwayGroup`/`setThrownFilterCount`, authenticated `GET /api/expirations/trash` → `{"retention_days":14,"purged":0,"entries":[]}`. Slim `.deb` rebuilt **0.2.1** after the wave (hash/bytes recorded in `AGENTS.md` / packaging notes).

## Short-dated delivery warnings, red flags and urgent admin tasks (2026-12-28)

- **Warning gate (red, all CAPS):** delivery check-in on desktop Qt/Tk (`ExpiryDialog`) and web `/spoilage/` (`#shortDateModal`) checks the expiration date before saving. If it is **8 days or fewer** away (including already expired), a red dialog displays: `YOU MAY HAVE BEEN SHORT-DATED BY THE VENDOR. PLEASE CONTACT YOUR MANAGER AND APPROPRIATE VENDOR, TO REPORT THIS INCIDENT AND RECIEVE CREDIT.` Cancel returns to the entry dialog; **Continue check-in** proceeds and saves the inventory. The entered shelf/backstock lots are stored with `short_dated = 1`.
- **Separate short-date red-flag section:** desktop Qt/Tk show a second red short-date banner/label below the normal red flag (`short_date_label`/`short_date_var`, text `SHORT-DATED DELIVERY: … — CONTACT VENDOR FOR CREDIT`); web `/spoilage/` adds `#shortDateBanner` below `#redFlagBanner`; daily text/HTML reports and web report modal/email include a separate `SHORT-DATED DELIVERY — contact vendor for credit` section from `short_date_items`/`shortDateFlagItems`. Web `/api/report` returns `short_date_flags`.
- **Urgent admin task:** saving a short-dated delivery creates one receiving task titled exactly `Contact vendor for credit, investigate short-dated products` with `priority: urgent`, `db_slug` resolved from the reference database label (`Dairy` → `dairy`), `upc`, and a description with product/expiry/quantity/aisle plus all active admin users mentioned (`Admin users included: @admin1 @admin2`). Web `createShortDateTask` assigns the first active admin and notifies every active admin; desktop `spoilage_sync.create_short_date_task_cloud` fetches `/api/workflow/directory` with the cloud token, builds the same payload, and posts `/api/workflow/tasks` (signed-in workflow fallback). Worker workflow task creation now notifies `@mention` users from task descriptions, and token auth synthesizes a service actor when no matching user row exists.
- **Schema/sync:** local SQLite `expirations.short_dated` (auto-migrated via `_migrate_columns_locked`); D1 migration **`web/migrations/0022_short_date_flags.sql`** adds `short_dated INTEGER NOT NULL DEFAULT 0` (applied remote via `d1 execute` after a pre-migration export). Desktop↔D1 `SYNC_DATA_FIELDS` now carries `short_dated`; `add_entry`/`add_delivery_entry` set the flag for delivery rows within 8 days; legacy single `POST /api/expirations` also flags/task-creates while keeping its old response shape plus `short_dated`/`task` when triggered.
- **Tests/deploy:** spoilage Tk **66/66** (slim **66/66**), spoilage Qt **57/57** (slim **57/57**), web **144/144** (slim web **107/107**), suiteqt **54/54**, staging **384/384**; slim packaging **13+10**. Live deploy **2026-12-28**: Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v66`** (slim shell **`groceryslim-shell-v15`**); D1 migration `0022` applied; `/api/health` 200, unauth `POST /api/expirations` 401, live `/spoilage/` has `shortDateBanner` + the all-CAPS warning text, `/spoilage/app.js` has `promptShortDateWarning`/`shortDateItems`, `/sw.js` v66. No production data rows were created by the feature deploy. Slim `.deb` rebuilt 0.2.1, 1,664,562 bytes, sha256 `9d2ee020cd292e68403309202a215072426d19233c48544ebfd111393edf3d8a`.

## Dual shelf/backstock delivery check-in (2026-12-27/28)

- **Two fields entered together:** new delivery check-in shows **Expiration date**, **Shelf stock**, and **Backstock** on desktop Qt (`ExpiryDialog`), legacy Tk (`ExpiryDialog`), CLI interactive mode, and web `/spoilage/` (`#entryDeliveryFields`: `#entryShelfQty`, `#entryBackQty`). Both fields accept whole numbers; blank counts as 0 and at least one must be >0; the stock hint previews resulting shelf/backstock/total. No location dropdown on new delivery; editing a single existing lot keeps the single quantity + location dialog (`#entryEditFields` on web).
- **Atomic split storage:** `SpoilageStore.add_delivery_entry(upc, expiration_date, shelf_quantity, backstock_quantity, ...)` validates both sides with `parse_split_quantity` and inserts one delivery lot per non-zero location (shelf and/or backstock) with the same expiration date in one transaction, recording per-lot add history; `save_delivery_entry` in Qt/Tk calls it and logs/toasts the split. Web `POST /api/expirations` accepts `{shelf, backstock}` and inserts both lots via one D1 `batch`, records per-lot `add-checkin` history, one combined activity entry, returns `{entries, entry, inventory, upc, shelf, backstock}`; legacy `{quantity, location}` requests keep their old single-entry response. Offline web delivery queues separate shelf/backstock `POST` ops and shows both temp lots. Stock parity mirrors the combined shelf/backstock totals to Barcode Inventory once per delivery.
- **Tests:** spoilage Tk **63/63** (Xvfb; new DB split test + Tk dialog/scan wiring), spoilage Qt **55/55** (new delivery dialog validation, edit dialog, dual-split parity test), web **141/141** (new dual `handleCreateEntry` stock-parity test + delivery modal HTML/JS test), suiteqt **54/54**, staging **382/382**; slice sync: stack spoilage Tk **63**, Qt **55**, web **141**; slim spoilage Tk **63**, Qt **55**, web **104**, inventory Tk **176** / Qt **174**, packaging **13+10**. **Live deploy 2026-12-27:** Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v65`** (slim shell **`groceryslim-shell-v14`**); no migration; verified `/api/health` 200, unauth `POST /api/expirations` 401, `/sw.js` **v65**, `/spoilage/` HTML has `entryShelfQty`/`entryBackQty`, `/spoilage/app.js` has `offlineDeliverySave`. Reload open tabs for shell v65. Slim `.deb` rebuilt 0.2.1, 1,656,220 bytes, sha256 `c890bd8d29e429d5b634369d03e06874589cae80bc77ea0af444624a12d60aa0`.

## CoPOS daily movement / thrown-away markers (2026-12-27)

- **Top-10 movement preview + negative stock exposure (2026-12-27):** bridge preview now shows top-10 products before import (desktop Qt/Tk, web `#dailyTopWrap`, CLI) ranked by Qty Sold (legacy movement by 6-month sales); matched stock target no longer clamps at zero, exposing negative Barcode Inventory quantities (`negative_rows`/`negative_units` preview, `negative`/`negative_items` apply) with shelf = total, back = 0 for negative rows while spoilage lots clamp at zero. Barcode Inventory desktop/web accepts and shows negative stock (**Negative (N)** quick filter on Qt/web, red cells), with cloud sync preserving signed values. Tests: web **139/139**, spoilage Tk **61/61**, spoilage Qt **53/53**, suiteqt **54/54**, inventory Tk **179/179**, Qt **194/194**, copos-bridge **65/65** + integration 1, bridge Qt **41/41**, staging **380/380**. **Live deploy:** Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v64`**; verified `/api/health` 200, unauth preview/state 401, `/sw.js` v64, bridge `#dailyTopWrap` + `dailyMovementTopProducts`, `/inventory/` `chipNegativeBtn` + `stock-negative`. No data re-import was applied (feature deploy only).
- **Sibling `copos-bridge` daily movement import (`import-daily-movement FILE... --apply`; desktop Import tab Preview/Apply daily movement; web `/co-pos/bridge/` daily movement card):** applies the CoPOS Option 3.21 daily sales/spoilage report. Qty Sold + Qty Spoiled are subtracted from matched Barcode Inventory stock (shelf-first, shelf+back=quantity_on_hand); tracked Spoilage lots are reconciled FIFO to the same shelf/back totals so stock parity stays absolute. For every numeric report item with Qty Spoiled (matched or unmatched, including deli/service items) it upserts one informational **`entry_mode='spoilage'`** entry: `quantity == thrown_away`, `expiration_date` = report Thru Date, `location='shelf'`, `note` = `CoPOS daily movement spoilage · <start>→<end> · Qty Spoiled (thrown away): N · description`, deterministic `client_key=copos-dm-<start>-<end>-<upc>`. Re-import is delta-idempotent and removes stale markers when a corrected report drops an item's Qty Spoiled.
- **Core handling:** `spoilage_db.py` `ENTRY_MODES` + `normalize_entry_mode` include `spoilage`; history/cloud-sync/row signatures preserve the mode; stock totals, `apply_inventory_override`, `replace_count_lots` (inventory check), `audit_stock`, desktop undo and web inventory-check/audit/undo restore ignore `entry_mode='spoilage'` rows (never allocated stock and never deleted/altered by recounts). Web `src/spoilage.js` adds `normalizeEntryMode`/`stockLotsOnly` and applies the same filters in inventory check, audit stock, undo and sync; `src/stock_parity.js` `stockTotalsFromRows`/`reconcileSpoilageStockFromInventory`/`spoilageStockTotals` ignore markers and leave them untouched. Markers still appear in `/spoilage/` listings/details and count as thrown-away entries where reported.
- **Main D1 migration `web/migrations/0021_copos_daily_movement.sql`** adds daily movement report/row/applied-delta tables for the web bridge (excluded from slim, which is POS-free). API: `POST /api/copos/bridge/import/daily-movement/preview|daily-movement` (chunked apply + `final`/`marker_set`), `GET /api/copos/bridge/daily-movement?date=&from=&to=&upc=&limit=`. Web tests now **136/136** (6 new in `tests/copos-daily-movement.test.mjs`), spoilage Tk **61/61**, spoilage Qt **53/53**, suiteqt **54/54**, shell cache **`spoiled-rotten-shell-v63`**; copos-bridge **63/63** + integration 1, bridge Qt **41/41**, staging **379/379**. **Live deployment (2026-12-27):** D1 backup exported to scratch `prod-backup/pre-0021-copos-daily-movement.sql`; migration `0021_copos_daily_movement.sql` applied (3 tables verified); Worker **`redacted-id`** deployed (triggers intact `*/15 * * * *`); shell **v63**; `/api/health` 200; unauth `/api/copos/bridge/daily-movement` 401 and unauth preview 401; live `/co-pos/bridge/` contains `dailyMovementOptions`/`previewDailyBtn`/`dailyTableWrap`; `/co-pos/lib/daily.js` 200; `/sw.js` v63. Live movement import was NOT applied to production data (feature-only deploy; preview read-only). See `web/README.md`.

## Web UI parity (2026-12-25 — live, shell v62)

- **Barcode Inventory audit split — Audit lost tags / Audit product catalog + two-section Anomalies (2026-12-27):** the single catalog audit mode is now two mutually exclusive modes (both also mutually exclusive with Audit inventory) across desktop Qt, legacy Tk and `/inventory/`: **Audit lost tags** marks known catalog items seen with no quantity change, skips unknown UPCs, and highlights unscanned catalog items amber as missing tags; **Audit product catalog** ignores existing UPCs with no quantity change and adds new UPCs once as green highlights + queued lookup. The **Anomalies** popup/dialog/modal is split into **Missing tags** and **New items** sections with separate counts, empty hints, tables and reset-marks. Desktop Qt/Tk buttons `audit_lost_btn`/`audit_product_btn`, web `#auditLostBtn`/`#auditProductBtn`; marks stay separated (`scanned` vs `new`) and live/offline scan replay mirrors product-catalog audit requests. **Deployed live Worker `redacted-id`, shell `spoiled-rotten-shell-v62`**; verified `/sw.js?x=…` v62, `/inventory/` HTML has `auditLostBtn`/`auditProductBtn`/`anomaliesMissingBody`/`anomaliesNewBody`, `/inventory/app.js` contains `renderAnomaliesModal` / `auditMode === "lost"` / `"product"`, `/api/health` 200, unauth inventory state 401; tests inventory Qt **193/193**, Tk **179/179**, web **130/130** (shell version assertion updated), staging **379/379**.
- **Repository audit — test isolation + stock parity hardening (2026-12-26):** spoilage Qt `MainWindowTests` windows now use temp sync/mail/workflow config paths with `auto_timer=False` so test entries never touch production cloud sync; `port_ops.py` integration windows also disable the auto timer. Barcode Inventory Live Mode scans, undo history, manual add and CoPOS populate now mirror tracked Spoilage lots as well; all four `suiteqt` test suites/copies aligned (`54/54` each). Production cleanup (backed up local DB/D1 export first) removed fixture Milk/Chips spillover lots and activity rows, reconciled 11 tracked Dairy UPCs to 3 units each (11 active lots / 33 units local + D1 matching inventory), refreshed `spoilage-tracker-data`; spoilage Qt **53/53**, Tk **60/60**, suiteqt **54/54**, web **130/130**; barcode-inventory Tk **179/179**, Qt **193/193**, suiteqt **54/54**.
- **Desktop bulk-quantity outbox batching endpoint + inventory override → spoilage stock parity (2026-12-26):** `SpoilageStore.apply_inventory_override` / `spoilage_bridge.apply_inventory_override(s)_many` mirror Barcode Inventory Audit inventory overrides, scans, qty +/−, edits and bulk quantity changes into Spoilage Tracker lots while preserving expiry dates/notes (FIFO reductions, latest-lot increases, placeholder `9999-12-31` lots only for untracked audit overrides, `inventory-override` history + undo); desktop saves the local store and schedules `spoilage_sync.cloud_sync_now(..., extra_payload={"skip_inventory_mirror": True})`; `handleSyncSpoilage` honors `skip_inventory_mirror` so D1 inventory is not written twice. Web `src/stock_parity.js#reconcileSpoilageStockFromInventory` reconciles D1 `expirations` lazily for browser-session audit overrides (`reconcile_spoilage: true`), scans, edits and bulk quantity; token requests skip the server mirror. Web `/inventory/` audit override reads returned `spoilage` totals to close without an extra prompt; offline/force PATCH bodies carry `reconcile_spoilage: true`. **Deployed live Worker `redacted-id`, shell `spoiled-rotten-shell-v61`**; live `/sw.js?x=…` v61, `/inventory/app.js` has `reconcile_spoilage`; tests web **130/130** (new reconcile/placeholder/skip-mirror tests), spoilage **60/60**, inventory Tk **179/179**, Qt **193/193**. Earlier 2026-12-25 wave added `POST /api/inventory/products/quantity-batch` (desktop outbox batches 40 leading `qty` ops, yields to manual Sync Data pause; per-item conflict results; idempotent `op_id`) and fixed manual Sync Data freezing during big queues; bulk quantity local edits write once with `enqueue_edits` and skip unchanged quantities.
- **Mobile layout constrained to phone width + phone-sized dialogs (2026-12-25):** fixed the mobile inventory card overflow (long product titles spilled right, expanding the layout viewport to ~707px so menus/text ran into blank space and modals rendered near-desktop width). `public/camera-scan.css` now contains mobile `tbody`/`tr` at `width/max-width:100%; overflow:hidden; min-width:0` and forces `overflow:hidden !important; text-overflow:ellipsis !important; max-width:100%; min-width:0` on inventory card cells; `public/inventory/style.css` stacks/widens Data quality selects on mobile. Live 390×844 verification with 482 products: `innerWidth=390`, `scrollWidth=390`, all modals (product/sync/DQ/undo/anomalies/CoPOS/bulk quantity) fit 390px, DQ preview select no longer overflows. **Deployed live**: Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v60`**; live `/sw.js?x=…` v60, `/inventory/` mobile check via browser, `/api/health` 200, unauth state 401; web tests **124/124** (new mobile containment assertion). Reload open tabs for v60.
- **Edit quantity in bulk from Product menu (2026-12-25):** desktop InventoryQt `Product ▾ → Edit quantity in bulk…` (`BulkQuantityDialog` QSpinBox up/down counter, prefilled when selected rows match, extra confirmation dialog default No; uses `set_quantity` preserving shelf/back + undo/log/parity) and web `/inventory/` matching **Edit quantity in bulk…** menu entry + `#bulkQtyModal` number input (`min=0 max=100000000 step=1`), validation, and `window.confirm` extra confirmation. Shared `suiteqt` theme now styles `QSpinBox`/`QDoubleSpinBox` up/down buttons with bundled `arrow-up-{light,dark}.png` + `arrow-down-{light,dark}.png` assets. **Deployed live**: Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v58`**; live `/sw.js?x=…` v58, `/inventory/` has `bulkQtyBtn`/`bulkQtyModal`, `/inventory/app.js` has `applyBulkQuantity`, confirm text, `/api/health` 200, unauth state 401; web tests **123/123** (Qt **192/192**, staging **378/378**). Reload open tabs for v58.
- **Identified stat counts manually populated rows (2026-12-25):** web `/inventory/` `recomputeStats`, Sync Data stats, and Worker `/api/inventory/state` (`src/inventory.js`) now count a product identified when `lookup_status === "found"` **or** `manually_populated` is truthy — exactly the complement of `productIsNotFound`, so the header identified count matches the **Not found (N)** chip/filter (manual rows no longer undercount identified). **Deployed live**: Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v57`**; live `/sw.js?x=…` v57, `/inventory/app.js` includes the `!productIsNotFound` stat/sync lines, `/api/health` 200, unauth state 401; web tests **123/123**. Reload open tabs for v57.
- **One congruent dropdown arrow in desktop Qt apps (2026-12-25):** shared `suiteqt/theme.py` paints `QComboBox` dropdowns via `QComboBox::down-arrow` and menu buttons via `::menu-indicator` (native Qt indicator hidden) using bundled `suiteqt/assets/arrow-down-{light,dark}.png` arrow images (10×6 in QSS); `suiteqt.widgets.menu_button` strips literal `▾`/`▼` from labels so toolbar menus show one arrow instead of two. Applied to Inventory, Spoilage, CoPOS Sim/Bridge shared theme (CoPOS Sim keeps its blue QSS; native combo arrows remain single); columns buttons use the same `hasMenu` padding. Tests: suiteqt **54/54**, spoilage Qt **53/53**.
- **Not found hidden/view toggle + unknown-last sorting (2026-12-25):** `/inventory/` hides unknown products (`lookup_status` not `found`, `manually_populated=0`) from the normal table; **Product ▾ → Show not found products (N)** (synced with the **Not found (N)** quick chip) isolates them, counts update live, Clear filters restores the normal view; in-flight scans and Audit catalog mode stay visible, manual-populated products are normal rows, all-databases view works too. Sorting groups unknown/no-info rows after identified/manual rows in both directions. **Deployed live**: Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v56`**; verified live `/sw.js` v56, `chipNotFoundBtn` in `/inventory/`, JS markers, `/api/health` 200, unauth state 401; web tests **122/122** (slim web omits CoPOS tests and mirrors the same inventory resolution files). Reload open tabs for v56.
- **PLU suffix cross-check for zero-padded UPCs (2026-12-24):** web `src/copos_lookup.js` + `public/co-pos/lib/{format,plan,amend}.js` and desktop `copos-bridge` now translate zero-padded PLU-style UPCs (5+ leading zeros) by checking the last **3–6 digits** against CoPOS code/alt_code (`000000050128 → 50128 POTATO SALAD`, `000000050111 → 50111 TURKEY & BRIE SANDWICH`; `.PLU` forms included). Target lookup returns `match_method: "plu_suffix"` and the Populate modal shows **Matched via PLU suffix cross-check (last 3–6 digits)**; bulk imports only fall back on incomplete/not-found local rows and skip ambiguous suffix collisions; amend and web simulator candidates use the same helper. **Deployed live**: Worker **`redacted-id`**, shell **`spoiled-rotten-shell-v55`**; live read-only lookup `000000050128` → matched / `plu_suffix` / `50128` POTATO SALAD; web tests **122/122** (narrowed `tests/copos-lookup.test.mjs`, `copos.test.mjs`, `copos-amend.test.mjs`); live `/sw.js` v55, unauth lookup 401, `/api/health` 200. Reload open tabs for v55.
- **Web UI parity (local shell v54)**:

- **Modern-minimal Graphite + Teal desktop UI refresh (2026-12-24):** shared
  `suiteqt/theme.py` now ships neutral graphite surfaces, restrained teal
  accent, regular-weight controls (primary 500, KPI values 600), 6–8px radii,
  flat 1px cards, compact combobox drop-downs, and a color-scheme hint for
  matching native window title bars; status pills use medium weight. Shared
  `button_row` action rows wrap via `FlowLayout`; legacy Tk keeps its old
  palette synced to the new light tokens. Spoilage Qt **53/53** green.

- **Shared helpers `public/ui.js`:** light/dark/system theme selector in both headers
  (shared desktop palette, dark contrast tuning, `spoil_theme_v1` persisted, no light
  flash), `<details class="menu-btn">` dropdown positioning/closing (outside click,
  Escape, resize/scroll, viewport clamp), and collapsible bottom Activity Log
  (`Show log` / `Hide log`, per-app persisted open state).
- **Compact headers + grouped dropdown toolbars:** both apps put title + subtitle on
  one row beside the stats pill, user/theme controls; old standalone buttons (plus
  price batches / category changes injected header buttons) now live inside
  `Databases ▾ / Sync ▾ / Product ▾ / Tools ▾ / Categories ▾ / Audit ▾` (inventory)
  and `Entries ▾ / Email ▾ / Data ▾` (spoilage). All existing button IDs preserved.
- **Quick filters + export selected:** desktop chip parity — inventory `Not found (N)` (unknown rows hidden from the normal view by default; the chip / Product ▾ **Show not found products (N)** toggles isolation for pruning, with unknown rows sorted after identified rows), `Missing info`
  / `Low stock` / `Discontinued`, spoilage `Expiring ≤3d` / `Expired` / `Backstock
  only` / `Shelf only` — with `Clear filters`, match counts, persisted chip state,
  and selected-row CSV/JSON export. Activity Log moved below the table on both apps.
- **Spoilage expiration dashboard cards:** next-7-day units bars, red-flag count/units
  card, and 7-day waste-trend card (recent vs prior 7 days). Clicking a day bar or
  red-flag card filters the table; clicking again or `Clear filters` clears (with
  active filter hint). Pure local data from the loaded entries.
- **Spoilage multi-select rows:** plain click selects one; Ctrl/⌘-click toggles;
  Shift-click selects a range in the current sorted order. Multi-selection enables
  bulk **Thrown away selected** (marks every remaining unit across selected entries
  with one confirmation, stock parity via normal PATCH), **Delete selected**, and
  **Export selected**; single-row Details/Edit/Audit stay single-selection.
- **Service worker:** `spoiled-rotten-shell-v54`, `/ui.js` added to the shell cache.
  Tests: `tests/ui-parity.test.mjs` (7 tests; web **119/119** green) covering the shared
  theme helpers, HTML parity markers, dashboard/filter/selection JS, CSS palette and
  shell cache. Verified in a local browser harness at 780px and 1440px (light + dark):
  headers, menu clamping, theme/dark contrast, dashboard filter clicks, multi-select
  bulk labels and collapsible log all behaved. Deployed 2026-12-24: Worker version
  `redacted-id`, live shell **`spoiled-rotten-shell-v54`**;
  verified live `/sw.js` v54, `/ui.js` HTTP 200, new HTML markers on `/inventory/` +
  `/spoilage/`, `/api/health` 200, and `SuiteUi` loaded on the live login page. A
  previously-open tab needs a reload / hard refresh to replace its old v53 page.
- **Inventory product modal simplification (2026-12-24):** `/inventory/` edit modal
  omits the legacy **Allergens**, **Ingredients**, and **Nutriments (JSON)** inputs
  (`pfAllergens`/`pfIngredients`/`pfNutriments` removed from markup, `FORM_FIELDS`,
  metadata ids and element cache). Values remain in product data/exports/sync and
  untouched when other fields save. `tests/ui-parity.test.mjs` asserts the removed
  inputs are absent; desktop `ProductDetailsDialog` / Tk `DetailPopover` mirror this
  and renamed the image button to **Image** (barcode-inventory commit).

## PySide6 desktop UI port-back (2026-12-24 — latest)

- **Compact non-bold buttons (2026-12-24):** shared `suiteqt/theme.py` now
  sizes `QPushButton`/`QToolButton` at `0.84×` base font, weight 400 (primary
  500), 4×9px padding / 6px radius so labels fit; no behavior/count changes.
- **GUI feature wave (#11/#14/#16a/#20)**: painted expiry dashboard cards
  (`spoilage_qt/dashboard.py`: next-7-day unit bars, red-flag card, waste
  trend card; click bars/red-flag card to filter, Clear filters resets; waste
  trend converts UTC `updated_at`/`recorded_at` timestamps to the local
  calendar day so evening throw-aways count as today);
  multi-select ExtendedSelection with bulk **Thrown away selected** (marks
  every remaining unit per selected entry with one confirmation + stock parity
  sync), bulk **Delete selected**, and **Export selected** CSV/JSON; compact
  dropdown toolbar (**Entries ▾ / Email ▾ / Data ▾ / Columns ▾**) retaining
  QAction-compatible attributes; shared Settings dialog (Help → Settings… /
  Ctrl+,) with theme light/dark/system, table font size, default aisle/source,
  auto-refresh interval, confirm-before-delete, auto-sync and scheduled-email
  toggles. **Contrast/log polish:** compact two-row header (title + subtitle
  shared row, workflow badge/button right, stats pill + red flag strip below),
  tighter margins, wrapping dashboard captions, collapsible Activity Log
  (Hide log / Show log, persisted `ui/spoilage/log_collapsed`), dark-mode
  pill/level colors registered for live swaps, brighter secondary/disabled
  text, and theme-aware dialog status colors. Tests: `spoilage_qt` **53**,
  `suiteqt` **54**.
- **Table UX + parity fixes**: expiry Status pills (Expired/Today/Tomorrow/
  In 2 days/upcoming/OK) with Columns menu (show/hide/reorder/reset via
  QSettings), sticky Status column, Ctrl+C/copy context menu, non-blocking
  toasts, consistent Interactive headings; screenshot-only 180 s safety
  timer (no forced normal-use exit), read-only deep-link parity, Enter
  no-op on location step, pre-dialog export emptiness check, 10M Audit
  stock spin range, cloud-Worker recipients copy, conflict(s) summary
  wording, prototype title/stub removal. Tests: `spoilage_qt` 45,
  `suiteqt` 40.
- **Qt-native workflow polish**: QSettings window/search/source/sort/quick
  filters persistence; quick filter chips (Expiring ≤3d / Expired /
  Backstock only / Shelf only) + visible match counts; shortcuts and Help→
  Keyboard shortcuts; unsaved-change guards on expiry/audit/throw-away
  dialogs; Help→Health & diagnostics copyable local report. Tests:
  `spoilage_qt` 49, `suiteqt` 45 (now 52 / 51 after the GUI feature wave).
- **Typography follows the desktop**: `suiteqt/theme.py` reads GNOME
  `font-name` / `monospace-font-name` / `text-scaling-factor` via `gsettings`
  and derives every QSS/inline font size from the effective base size (so a
  85% system text scale is respected). Overrides: `SUITEQT_UI_FONT`,
  `SUITEQT_MONO_FONT`, `SUITEQT_FONT_PT`, `SUITEQT_FONT_SCALE`,
  `SUITEQT_DISABLE_SYSTEM_FONT`.
- **`spoilage_app.py` launches the PySide6 (Qt 6 Widgets) UI by default** via
  `spoilage_qt.app.main()`; the Tk module stays importable (`test_spoilage.py`
  imports its classes/messagebox patches unchanged) and is the one-release
  escape hatch (`--legacy-tk`, `GROCERY_UI=tk` / `tkinter`; PySide6 import
  failure warns and falls back to Tk).
- **New layout:** `spoilage_qt/` (`app.py`, `dialogs.py`, `models.py`,
  `tracker_bridge.py`, `prepare_demo.py`, `tests/`), shared `suiteqt/`
  (byte-identical across the four desktop repos: theme/models/widgets/scan/
  dialogs/workers/workflow_ui/upstream) + `suiteqt/tests/` (framework 27,
  workflow UI 14, cross-app integration 4). Upstream data/logic modules are
  untouched; `tracker_bridge.py` still imports local modules via
  `suiteqt.upstream` (`SPOILAGE_REPO` / `SUITE_ROOT` overrides).
- **Parity:** full desktop spoilage feature set ported (merged listing,
  delivery/inventory check with confirm + deep-link prefill, throw-away/edit/
  delete/details + shared notes, admin Audit stock, undo, expiring report,
  CSV/JSON export, absolute stock parity mirror, workflow roles/permissions,
  recipients dialog local + shared cloud schedule, email/sync workers,
  15s scheduler + shutdown sync). Final CLI flag set adds `--no-parity`,
  `--shot`, `--mail-config`, `--sync-config`, `--workflow-session`.
- **Defaults preserved:** `spoilage.db`, `spoilage-mail.json`,
  `spoilage-sync.json`, `workflow-session.json` next to the scripts; reference
  folder defaults to sibling `barcode-inventory/databases` (upstream
  `ReferenceCatalog` default); no prototype `data/` requirement in `main()`
  (`prepare_demo.py` optionally copies into git-ignored `data/`).
- **Tests (2026-12-24, all green):** `test_spoilage.py` **58/58** (Xvfb);
  `spoilage_qt/tests` **49/49**; `suiteqt/tests` **45/45** (offscreen, temp
  synthetic data, no network):
  `QT_QPA_PLATFORM=offscreen python3 -m unittest discover -s spoilage_qt/tests -q`
  and `… -s suiteqt/tests -q` (run with the PySide6 venv interpreter).
- **Remaining / next:** field sign-off then retire Tk escape hatch/modules;
  Linux `.deb` PySide6 runtime + data-root split; Windows PyInstaller onedir +
  per-user Inno Setup on Windows CI. Web/D1 behavior unchanged.

## Current snapshot (2026-12-23 — authoritative)

- Working trees clean and synced with GitHub `main`; `README.md`, `web/README.md`, this HANDOFF, and sibling repo docs audited together.
- **MULTI-USER RULE (standing):** the entire system — inventory app, spoilage app, and shared D1 database — is meant for multiple employees at once. Every change must be safe for concurrent writes and timely refresh.
- **Production deployment:** Worker **`redacted-id`**, shell cache **`spoiled-rotten-shell-v53`**, native Cloudflare cron **`*/15 * * * *`** (web GUI audit fixes + report schedule reliability; supersedes `redacted-id` / shell v52). D1 `spoilage-tracker-db` has `0001`–`0017` applied (`d1_migrations` 17 rows, latest `0017_manually_populated.sql`) plus `0019_spoilage_entry_notes.sql` (`expirations.note TEXT NOT NULL DEFAULT ''`) and `0020_report_schedule.sql` (`report_settings` table) applied via `d1 execute`. Separate CoPOS D1 `copos-tracker-db` (`COPOS_DB`, ID `redacted-id`) holds 18,511 copied CoPOS items and applied `0018_copos_amend_backups.sql`; legacy `copos_*` tables were dropped from main by `0012_drop_copos_from_main.sql`.
- **Production D1 state (post-audit cleanup 2026-12-23):** 24 databases (23 with active products; `default` empty), **5,095 active inventory products / 5,327 units**; data-quality report summary **93 duplicate groups (186 rows)**, missing **vendor 1,297 / cost 253 / category 978**, **4 invalid GS1** codes; 6 user accounts; spoilage active rows **15 / 136 units**. The read-only All databases view combines them and keeps duplicate UPCs distinct by `db_slug::upc`. Local desktop SQLite databases match active cloud totals exactly (24 files, 5,095 active products, 5,327 units), after correcting three stale cloud stock-parity rows to zero. Shared report list stores **4 recipients**; schedule is `04:00` daily `America/New_York`, last sent `2026-12-22`; desktop `spoilage-mail.json` is synced to the same list/schedule.
- **Tests (all green 2026-12-23):** web `npm test` **112/112** (adds `tests/inventory-columns.test.mjs` regression asserting Add-category select refresh and Move-to source/destination unit accounting; earlier schedule validation/timezone/twice-daily tests in `report.test.mjs` and in-memory D1 handler tests in `report-schedule.test.mjs`); desktop `test_inventory` **171/171** (Xvfb); `test_spoilage` **57/57** (Xvfb; adds frequency/schedule_due/save_mail_settings and `RecipientsDialog` time/frequency tests); `copos-bridge` `test_copos_bridge` **55/55** (+ integration 1 = 56 total, clean under `-W error::ResourceWarning`); `copos-sim` `test_copos_sim` **42/42** (Xvfb); all `public/**/*.js` + `public/sw.js` pass `node --check`; shared desktop modules (`workflow_client.py`, `workflow_ui.py`, `price_batches_ui.py`, `category_changes_ui.py`) are byte-identical between `barcode-inventory` and `spoilage-tracker`.
- **Production vs local parity:** `/inventory/app.js` and `/sw.js` SHA-256 match local; live `/sw.js` is `spoiled-rotten-shell-v53` and `/api/health` returns 200; live `/api/report/recipients` (token) returns 4 stored recipients, `04:00` daily `America/New_York`; unauth report endpoints 401. Production GUI audit exercised every web app function against the empty `default` database; all test artifacts were cleaned from D1, local SQLite sidecars/test rows, and `cloud-sync-state.json`.
- **Latest features/fixes (see README + web/README for details):**
  - **Web GUI audit fixes + parity refresh (2026-12-23):** full desktop-browser GUI pass over `/inventory/`, `/spoilage/`, `/co-pos/`, `/co-pos/sim/`, `/co-pos/bridge/`, workflow tabs, exports, data-quality/undo, price batches, recipients, mobile 390px layouts, and native double-click found and fixed two `/inventory/` UI bugs: adding a category now refreshes inline row category selects immediately (`state.categories.push(res.name)` + `render()`), and bulk **Move to** now updates source/destination database unit totals immediately (`trackMoved()`); regression test added to `web/tests/inventory-columns.test.mjs`; Worker `redacted-id`, shell v53. Three stale cloud stock-parity rows (cheese-kraut/dairy) were corrected from qty 1 to 0 to match local inventory/spoilage, restoring exact parity at 24 databases / 5,095 active products / 5,327 units; 12 old deleted smoke-test database tombstones, QA task/note/price batch/categories/expirations/test products/activity/history/access-log/sync-op rows were removed. Data-repo snapshot was refreshed to include the `note` column and 15 rows / 136 units (`5526387`); local `databases/default.db`, QA database files, `cloud-sync-state.json`, and SQLite sidecars were cleaned; copos-bridge test ResourceWarning fixed. Worker deployed with only `/sw.js` + `/inventory/app.js` changed.
  - **Report email recipients + schedule reliability (2026-12-23):** root cause of missed daily mail: D1 `report_recipients` was empty while the desktop config held both store addresses, so the Worker only sent to the single `DAILY_EMAIL_TO` fallback, and the GitHub cron could run hours late. Seeded the shared D1 list from the desktop list (2 addresses; both now receive scheduled and manual sends) and kept `07:00` daily intent. New `web/migrations/0020_report_schedule.sql` (`report_settings`: `send_time`, `frequency` = `twice_daily` / `daily` / `every_3_days` / `weekly`, `last_sent_at`, `last_sent_date`, audit columns; default 07:00 daily). `GET/PUT /api/report/recipients` include schedule; `POST /api/report/send-email` sends every saved recipient + records last sent; new admin `POST /api/report/mark-sent` records desktop/CLI SMTP sends; `/api/run-daily-email` checks `scheduleDue` (store timezone `STORE_TZ`) unless `?force=1`, skips `not_due` without marking, records last sent on success. Native Cloudflare cron `*/15 * * * *` runs `scheduled()` (lookup drain, due price batches, daily email due check) with a created workers.dev subdomain (workers_dev still false); data-repo `daily-email.yml` is hourly backup + manual dispatch `force` default true. `/spoilage/` recipients modal adds `#reportTimeInput`, `#reportFrequencySelect` (2x a day / 1x a day / 1x 3 days / 1x week), `#reportScheduleInfo`, button **Save recipients & schedule**. Desktop `spoilage_mail.py` adds `frequency`, `schedule_due`, `save_mail_settings`; `RecipientsDialog` edits time/frequency and syncs local config + cloud list/schedule via `spoilage_sync.py` helpers; desktop manual SMTP sends refresh cloud effective list + mark sent; desktop `_check_scheduled_email` skips while cloud sync is connected (no duplicate), offline desktop/CLI `--daemon` honor frequency; `spoilage-mail.example.json` updated; local `spoilage-mail.json` has `frequency=daily`, `daily_auto=true`. Local browser verified modal prefill/save/no-overflow and `/__scheduled` 200; production `/sw.js` v52 matches local, `/spoilage/app.js` + `/sw.js` hashes match, unauth report endpoints 401. Live manual `POST /api/report/send-email` returned `sent:true`, `sent_to:2`, Brevo events confirmed `requests` + `delivered` for both addresses and zero bounces. Tests web **111/111**, spoilage **57/57**, inventory **171/171**.
  - **Desktop web spoilage double-click fix (2026-12-23):** `/spoilage/` row single-click selection previously called `render()` which rebuilt the entire table, destroying the clicked `<tr>` before the browser could fire native `dblclick`; now `selectEntry()` updates `.selected` classes (`applySelectionClasses`, rows store `data-ids`) and action buttons in place, so desktop web double-click opens `#detailsModal` like desktop Tk/mobile. Local native clickCount=2 browser-verified merged row → Details lots + shared note; production Worker **`redacted-id`**, shell **v51**, live `/spoilage/app.js` + `/sw.js` SHA-256 match local. Tests web 105/105; no migration.
  - **Merged shelf/backstock spoilage listing + Details/shared notes + admin-only Audit stock (2026-12-22):** desktop `spoilage_app.py`/`spoilage_db.py` and web `/spoilage/` now group entries by `(upc, expiration_date)`: shelf and backstock lots for the same date render as one listing row (`Stock` remaining, Shelf / Back `S n · B n`, Note) while different expiration dates stay separate. `Details…` (desktop `EntryDetailsDialog`; web `#detailsModal`) lists every shelf/backstock lot with Edit lot / Throw away / Delete lot actions and edits a shared note (max 1000 chars; writes every lot in the group; `note` column via `web/migrations/0019_spoilage_entry_notes.sql`; desktop migration). Web routes `POST /api/expirations/note` (`canWriteSpoilage` → `handleSetEntryNote`) and `POST /api/expirations/audit-stock` (admin-only `canAuditStock` → `handleAuditStock`; non-admin 403); `PATCH /api/expirations/:id` and inventory-check preserve/accept notes. Desktop↔D1 sync carries `note` in `field_updates`/`base_fields` with field conflicts; history/undo supports `note-edit` and `audit-stock`; CLI `--list` prints grouped rows with `S n B n` + notes. Admin-only `Audit stock…` dialog (desktop `StockAuditDialog`; web `#auditModal`) prefills shelf/backstock counts and atomically replaces that date's lots without the wizard, preserving notes and mirroring Barcode Inventory shelf/backstock/total (desktop local DB + toast; web D1 `inventory_products`), audit result/error shown and stock audit logged. Mobile card CSS updated for the new 11-column order. Local browser verified admin flow (merge row `S 4 · B 3`, shared note save, audit 2/6 → `S 2 · B 6` with inventory parity, note preserved), staff permissions (Audit stock disabled + server gate, Delete disabled, notes editable), and mobile 390px card layout; production checks `/api/health` 200, `/sw.js` shell v50, `/spoilage/` + `/spoilage/app.js` markers, unauth `/api/expirations/note` + `/api/expirations/audit-stock` 401, invalid token-body POSTs 400 no row changes, token GET `/api/expirations` 200 with `note` on all 15 rows. D1 backup before migration `prod-backup/pre-0019-spoilage-entry-notes.sql`; production Worker **`redacted-id`**, shell **v50**. Tests web **105/105**, spoilage **55/55**, inventory **171/171**.
  - **CoPOS Bridge Amend CoPOS DB tab (2026-12-22):** new third tab in desktop `copos-bridge` and web `/co-pos/bridge/`; permanently updates CoPOS database `items` from CoPOS export files (ITEMS###.TXT / CoPOS 4.1 XLSX, IPTMP###.TXT pricing, movement report, SA######.TXT sale file). Preview shows old → new changes/counts; field groups product / pricing / movement / stock (stock off default); blank values never wipe; allow-new-items off default; acknowledgement + confirmation. Desktop auto `BackupLedger` `amend-copos` snapshot + existing Backups restore. Web writes cloud `COPOS_DB` (`copos-tracker-db`): new `migrations/0018_copos_amend_backups.sql` applied to `copos-tracker-db` only (`copos_amend_backups`, `copos_amend_backup_rows`); endpoints `POST /api/copos/bridge/amend/preview`, `/backup`, `/apply`, `/finalize`, `/restore`, `GET .../amend/backups`; chunked 500-row apply with backup-before-write and admin pre-restore safety backup; accessible from the tab backups list. Browser-verified local: upload IPTMP pricing → preview `unit_cost 3.25→3.5`, `unit_srp 5.99→6.49`, `qty_case ∅→12`, Apply disabled until ack, confirm/apply saved backup + D1 row, backups list showed applied entry, admin Restore restored 3.25/5.99/null + created pre-restore safety backup. Tests web **100/100**, copos-bridge **55/55** + integration 1; production Worker **`redacted-id`**, shell **v49**, backup D1 export saved before 0018 migration (`prod-backup/pre-0018-copos-amend-backups.sql`).
  - **Barcode Inventory audit override dialog + Spoilage check deep link (2026-12-22):** Barcode Inventory's Audit inventory mode now opens a three-stage **Override stock count** dialog (entry → **Confirm override stock count** → **Spoilage check needed**). Nothing saves until explicit Confirm override (no 5s auto-save; Cancel/Escape/close/mode-off discard; next scan queued after confirmation). It compares the new total with Spoilage Tracker dated stock via new `GET /api/spoilage/stock?upc=…` (web `src/stock_parity.js#handleSpoilageStock`, returns shelf/backstock/total/lots/source; desktop reads local sibling `spoilage.db` via new `barcode-inventory/spoilage_bridge.py`). When new total ≠ dated total (or lookup unavailable), confirming saves the override and prompts a Spoilage check with direct link: web opens `/spoilage/?inventory_check=UPC&shelf=S&backstock=B&total=N` (new tab desktop, same tab mobile) and desktop launches sibling `spoilage_app.py --inventory-check UPC --shelf S --backstock B --total N`. Spoilage web `maybeOpenInventoryCheckDeepLink()` (called from `enterApp`) parses those params, switches to Inventory check mode, opens `#checkModal` with `#checkPrefillNote` and prefills Shelf/Backstock totals in `checkChooseLocation`; desktop `open_inventory_check_deeplink` + `InventoryCheckDialog(prefill=...)` do the same and `main()` accepts `--inventory-check/--shelf/--backstock/--total`. Matching totals close without a prompt. Verified local browser: product stock 4/shelf 4/dated 4 → review 9 showed conflict (`4 → 9`, `+5 units`) with nothing saved; Confirm updated D1 shelf 9/back 0/total 9 and showed the spoilage prompt with link; direct link opened Spoilage check prefilled Shelf 9/Backstock 0/Total 9. Local API `/api/spoilage/stock` verified with token (`077741360007` shelf12/back12/total24) and unauth 401. Production Worker **`redacted-id`**, shell **v48**; `/inventory/` contains Override stock count/Confirm override/Spoilage check needed/Open Spoilage check markers, `/spoilage/` contains `checkPrefillNote`, `/spoilage/app.js` contains deep-link + override note. Tests: web **96/96**, spoilage **47/47**, inventory **171/171**.
  - **Inventory-check confirm dialog + absolute Barcode Inventory stock parity (2026-12-22):** Inventory check mode now stops after the last lot and shows **“Confirm this is all the stock”** with product, UPC, location, counted units, lots, stock on record and resulting Barcode Inventory shelf/backstock/total stock; Back returns to the lots without saving and zero-count checks also confirm before clearing a location. Confirming replaces the location's lots and updates the matching Barcode Inventory product's `shelf_stock`, `back_stock` and `quantity_on_hand` to the exact same split/total (absolute parity across both inventories). Every other Spoilage stock-changing operation (delivery check-in, edit, thrown-away mark, delete, undo, desktop cloud sync) mirrors the resulting remaining totals too. Web adds `src/stock_parity.js`, calls it from all stock handlers in `src/spoilage.js`, and includes `inventory` status in create/check/update/delete/undo/sync responses; `handleSyncSpoilage` tracks changed UPCs and mirrors them server-side. Desktop adds `inventory_parity.py`, `ReferenceCatalog.paths_by_label`/`path_for_label`, dialog confirm step in `spoilage_app.py`, local scanner DB writes after all stock mutations/undo, `spoilage_sync.py` `changed_upcs` on pulls, and `_maybe_sync_auto()` kicks cloud sync. `TestDesktopWorkflow` now patches `load_sync_config` to disabled so GUI tests never use real `spoilage-sync.json`/cloud tokens. UI labels: web `#checkStepConfirm`, heading `Confirm this is all the stock`, summary `Barcode Inventory stock will update to match: Shelf … · Backstock … · Total … units`, buttons `Back` / `Confirm — this is all the stock`, notice `Barcode Inventory stock updated: Shelf … · Backstock … · Total …`; desktop dialog matches. Verified: Node **95/95**, spoilage **46/46** Xvfb, inventory **165/165** Xvfb; local wrangler dev browser flow (confirm/back/reconfirm/save) updated D1 shelf 4/back 0/total 4; production Worker **`redacted-id`**, shell **v47**, `/spoilage/` + `/spoilage/app.js` contain confirmation markers, `/sw.js` v47, unauth `/api/expirations` 401.
  - **Inventory web table:** sortable **SRP, Cost, Vendor** columns (after Size, Vendor after Cost) with fixed compact widths — Status 84, UPC 118, Brand 100, Category 138, **Size 92**, SRP 52, Cost 52, Vendor 76, Qty 44, Last scanned 104, Database 90; Product takes remaining width; `.app` max-width 1600; table fits 1280/1440 without horizontal scroll (`wrapScroll == wrapClient`); mobile compact cards nth-child updated (hidden 2/9/11/12, stock cell 10), mobile Table mode shows all columns.
  - **CoPOS Bridge:** scope checkboxes drive the target dropdown; single target writes only that DB; **Write selected databases** multi-writes matched rows and new items across all checked DBs (unless Do not create new items); **Deselect all databases** clears scope; **Do not create new items** defaults checked on web and unchecked Apply confirms “Are you sure you want to write X new items?”; desktop **Create new items** defaults off and confirms count; desktop Import tab has **Database / source** bar, defaults to `barcode-inventory/databases` (sim DB fallback), shows 18 aisle scopes; safety change added after a mistaken 4-DB multi-write created 71,280 rows, which was rolled back via D1 Time Travel to 4,191 active products and is re-protected by these defaults/confirmation.
  - **Category parity & approval:** web header **Categories** + desktop Workflow… → **Categories…** (shared `category_changes_ui.py`), migration `0015_category_changes.sql`; web audit modal dedicated responsive CSS (1080px card, stacked panels, grid fields, wrapping aisle chips, fixed-layout table, preserved form state; similar-name review normalized-equal or 1-letter variants); production request #1 `Bakery & Bread → Bread` approved/applied to 109 cloud products.
  - **Price batches:** migration `0014_price_batches.sql`; draft → approve → scheduled effective date auto-apply (cron + lazy GET) / manual apply → rollback with prev snapshots and conflict skip; add-line **Auto-detect aisle (by UPC)** default on web, preserved failed inputs, wrong-aisle errors name actual aisle; desktop/workflow parity.
  - **Workflow:** Finished tasks filter/button + All tasks, `planogram_reset` displays as **Aisle reset**, Inbox mark-read route and finished/deleted-task notification auto-clear, unread-default inbox with Show read; desktop/web parity.
  - **Admin-only site access log:** migration `0016_site_access_log.sql` adds `site_access_log`; authenticated page loads logged by the Worker (`run_worker_first = true` added in `web/wrangler.toml` so HTML requests hit Worker before assets; path → app label) and successful `/api/login` logs `login`; `GET /api/admin/access-log` requires a signed-in admin session (manager/staff/readonly 403, sync token refused) and merges site access events with global `activity_log` changes (edits/tasks/notes/imports/price/category/user changes; no-op `sync-add` hidden). Web header **Access log** admin button/modal + desktop WorkflowWindow **Access log** admin tab with kind filter/search/tags; shared workflow_client/UI parity; production browser verified admin UI and filters (access-only/changes-only); smoke rows cleaned. Tests web 89/89 (+`tests/access-log.test.mjs`), desktop 165/165.
  - **Populate from CoPOS…** (web `/inventory/` toolbar + inventory PATCH path; desktop inventory dialog via `WorkflowClient.copos_lookup`): read-only `POST/GET /api/copos/bridge/lookup` queries `copos-tracker-db` (`env.COPOS_DB`) and returns CoPOS candidates vs current inventory rows using shared `FIELD_SPECS`/`normalizeCoposItem`/`coposLookupCandidate` + category reverse mapping. Single selected product or pasted UPC list (≤200); fields Title/Brand/Vendor/Category/Size/SRP/Cost/Qty (Qty off default), per-field checkbox + Keep existing (populated default)/Fill empty only/Overwrite; target DB defaults current aisle and batch items can be reassigned (re-lookup); warnings for missing target/CoPOS rows, unmapped category codes and multiple matches; staff limited to Qty; apply uses existing PATCH with `base_fields` conflict checks, undo history, activity log, shelf/back split for Qty; no CoPOS writes. Web module `public/inventory/copos-populate.js` + CSS; server `src/copos_lookup.js`; tests `tests/copos-lookup.test.mjs`; production smoke on temporary `__copos-smoke` DB verified CoPOS fill + Qty overwrite and cleaned every temp row. Worker redacted-id, shell v46.
  - **Inventory web resizable columns (2026-12-22):** `/inventory/` header cells now render `<span class="col-resizer" role="separator">` handles; pointer drag resizes the column live, persists exact widths in `localStorage` key `inventory_column_widths_v1`, uses exact pixel table width while custom sizing is active (`min-width: 0px`), lets **Product** absorb compact-column deltas, and double-click resets a column (`title` returns to flex remainder). Each `th` keeps a `.th-label` span so `updateHeader()` sorting arrows never wipe labels/handles; clicks within a drag are guarded. Mobile Table mode uses the same table/headers; large touch targets via 9px edge handle + `touch-action:none`. Files: `public/inventory/app.js` (COLUMN_WIDTHS_KEY, MIN/DEFAULT_COL_WIDTHS, apply/freeze/set/reset/bindColumnResizer), `public/inventory/style.css` (`.col-resizer`, `body.col-resizing`), `public/sw.js` → **v46**; new `tests/inventory-columns.test.mjs`. Verification: Node **89/89**; local browser drag/resize/persist/reload/reset checks exact widths (Product 320→240 with table 1180→1100 then reset 320/1180); production Worker **`redacted-id`** deployed, `/sw.js` v46, `/inventory/app.js` + `/inventory/style.css` SHA-256 match local, `/inventory/` 200, 12 handles present in production DOM.
  - **Manually populated flag (edit dialog only):** `inventory_products.manually_populated` (D1 migration `0017_manually_populated.sql`; desktop auto-migrates SQLite). Checkbox in web product edit modal (`#pfManuallyPopulated`) and desktop `DetailPopover` after Discontinued; toggles preserve `lookup_status`, hide the automatic lookup highlight in main tables (web: no `level-notfound` background, neutral **Manual** status cell; desktop: Lookup column removed from the table, pale-yellow `not-found` row tag `#FFF8E1`/`#5C4A00` cleared while ticked and restored when unticked, **✎ Manually populated** badge in Details), and save through normal PATCH/update_fields (conflict base_fields, undo, activity log, cloud sync, exports). No table toggle; staff/readonly cannot toggle metadata. Tests: web `tests/manual-populated.test.mjs` + `tests/fields.test.mjs` (web 89/89); desktop `TestNotFoundHighlight` + `TestManualPopulatedGui` + flag DB/cloud-sync/undo tests (inventory 165/165); production browser smoke on temporary `__manual-smoke` DB verified both not_found and found rows flipped to Manual with no highlight, D1 flags and preserved lookup_status, then temp rows/history/activity/access-log smoke cleaned.
  - **Shared workflow session refresh / desktop paste fix (2026-12-21):** `workflow_ui.WorkflowWindow` refreshes cached session via `WorkflowClient.restore()` on open and refresh when not signed in (no false sign-in-required banner); shared module copied byte-identically. Inventory `DetailPopover` paste now replaces selected text in Entry and Text widgets. Tests inventory 165/165 (new paste/session tests), spoilage 39/39.
  - **Data quality / undo / all-databases:** duplicate/missing/GS1 reports, keeper/cross-aisle/external enrichment previews (fill-empty-only, never overwrite), guided duplicate removal with confirmation + undo history, per-user last-10 multi-select undo, read-only All databases view.
- **Older dated development notes below** are chronological history; any older deploy IDs, shell caches, test counts, or behavior described there (e.g., old import target/scope wording or earlier shell versions) are superseded by this snapshot unless confirmed above.

## Development history (2026-12-20 and earlier — historical; older counts/deploy IDs superseded)

- Working tree clean on `main`; `README.md` + `web/README.md` + this HANDOFF
  describe the unified cloud apps.
- **MULTI-USER RULE (standing):** the entire system — inventory app, spoilage
  app, and shared D1 database — is meant for multiple employees at once.
  Every change must be safe for concurrent writes and timely refresh.
- **Inventory web compact fixed widths (2026-12-20)** — `#entriesTable table-layout: fixed` with explicit th widths (Status 84, UPC 118, Brand 100, Category 138, Size 92, SRP 52, Cost 52, Vendor 76, Qty 44, Last 104, DB 90; Product flex remainder); removed td max-width 300, inline-category min-width 0; Size no longer takes 20–25% blank space. Production browser verified 1280/1440: Size 92, SRP/Cost 52, Vendor 76, no horizontal scroll (`wrapScroll == wrapClient`); all columns visible. Worker `redacted-id`, shell v41; tests web 89/89.
- **Inventory web table SRP/Cost/Vendor + wider desktop layout (2026-12-20)** — `/inventory/` table gains sortable **Vendor** column after Cost (Status, UPC/EAN, Product, Brand, Category, Size, SRP, Cost, Vendor, Qty, Last scanned, Database); `.app` max-width 1600, compact 8px cell padding, SRP/Cost/Vendor right-side cells compact (49px/90px at 1280), table fits 1440 without scroll; mobile camera-scan card nth-child updated (stock cell 10; hidden 2/9/11/12; mobile table mode shows all). Production browser verified desktop 1440/1280 + 390px mobile cards. Worker `redacted-id`, shell v40; tests unchanged web 89/89.
- **CoPOS Bridge new-item safety (2026-12-20)** — Web **Do not create new items** defaults checked; if unchecked, Apply import opens confirm "Are you sure you want to write X new items?" (X = new CoPOS codes × target DBs with breakdown; Cancel applies nothing). Desktop **Create new items** defaults off; if on, `_apply_clicked` confirm askyesno before apply. Fixed SW `CACHE_NAME` to v37 (`node --check` passes). Worker `redacted-id`, shell v37; tests web 89/89, bridge 50/50 (+confirmation default/decline), inventory 165/165, spoilage 39/39, sim 42/42.
- **CoPOS Bridge target follows scope + Write selected databases (2026-12-20)** — Target dropdown filtered by checked DBs; adds Write selected databases option for multi-write. `buildImportPlan` multi_target emits matched entries per selected DB containing UPC and new entries with target_slugs; server `handleBridgeImportItems` supports `write_mode:"selected"` (requires db_slugs, matched updates each DB, new items each selected DB unless apply_new false, no DB creation), single-target mode stays target-only. UI title Databases to update / scope; counts/export unchanged. Production browser verified 18→20 options, Deselect all→only New, Water+Bread→Write selected(2)/Water/Bread/New; Worker redacted-id shell v35; web tests 89/89 (+multi_target plan test).
- **CoPOS Bridge Deselect all + SW fix (2026-12-20)** — Import ← CoPOS Counts & export scope gained **Deselect all databases** (`#importDbNoneBtn`) clearing all scope checkboxes, re-rendering pickers/target (all DB targets stay available), invalidating export and clearing item plan with clarifying notice. Fixed mangled `public/sw.js` line 2 back to `const CACHE_NAME = "spoiled-rotten-shell-v46";` and verified `node --check public/sw.js`; Worker **`redacted-id`**, shell v34; production browser verified 18→0 checked + notice; tests unchanged 81/149/39/48/42.
- **CoPOS Bridge import target + desktop source fixes (2026-12-20)** — web Import ← CoPOS: bottom Import target database is authoritative single destination for item imports and now lists all cloud databases (+ New database label…); `buildImportPlan` target_only filter and server `handleBridgeImportItems` restrict matched updates + new items to that target, even if multiple top checkboxes are selected; top bar renamed Counts & export scope (counts compare/apply unchanged). Desktop: `default_barcode_dir` prefers barcode-inventory databases folder over copos-sim.db; Import tab adds visible Database/source bar with Folder/DB file/Barcode DBs/Reload; Xvfb smoke verified 18 scope vars and all target choices. Web tests 89/89 (+target isolation/new-target), bridge 48/48; Worker `redacted-id`, shell v32.
- **UI fixes — category audit layout + price-batch auto-detect (2026-12-20)** — category audit modal got dedicated responsive CSS (`public/category-changes.css`): wider card (up to 1080px), stacked bordered panels, CSS-grid fields, wrap-friendly aisle chips/table with min-width override, mobile breakpoints; similar-name review now only normalized-equal or 1-letter edit-distance variants (false substring warnings like Meat↔Frozen Meat removed); form values persist across re-renders and stale Working… notice removed. Price batches add_lines now supports auto-detect by UPC when db_slug is blank/auto (manager only editable aisles), with explicit wrong-aisle error naming where product actually exists (`found in dairy`); web Add price line defaults to Auto-detect aisle, preserves failed inputs, desktop combo gains Auto-detect option. Production diagnosed screenshot: UPC **812813025510** (`Fruity Punch`) is in cloud **dairy** (cost $2.97, no SRP), not baking. Shell cache `spoiled-rotten-shell-v46`; Worker **`redacted-id`**; browser read-only check verified Auto-detect default + layout metrics; tests web **89/89**, inventory **165/165**, spoilage **39/39**, copos-bridge **48/48**, copos-sim **42/42**.
- **Category parity & approval layer (2026-12-20)** — diagnosed a real
  desktop→cloud category mismatch: local desktop category edits/new labels
  (`Bread`, `Deserts`) did not propagate all cloud product rows (`Bakery &
  Bread` had 110 cloud / 2 local rows; 108 differing products across aisles).
  Added D1 migration `0015_category_changes.sql` (`category_change_requests`
  with kind/old/new/note/status/requester/approver/preview/result/rev; applied
  production after 20 MB pre-0015 export; `d1_migrations` now 15 rows) and
  `src/category_changes.js`:
  - `GET /api/category-changes/audit` — categories with active product counts
    per aisle, registry membership, missing_registry, unused_registry,
    near_variants, pending count;
  - `POST /api/category-changes/preview` — read-only preview old→new with
    product_count, affected aisles, registry state, warnings, sample;
  - `GET/POST /api/category-changes` — manager/admin list/create pending merge
    request (duplicate pending conflict), 403 staff/readonly;
  - admin-only `POST /api/category-changes/:id/approve|reject` — approve
    recomputes preview, moves all active `inventory_products` rows old→new
    across aisles (keyset pagination, rev/update attribution), repairs
    `inventory_categories` (activate target, soft-delete old), logs activity,
    stores result; reject leaves products untouched.
  Web shared `public/category-changes.js` loaded on `/inventory/` and
  `/spoilage/` adds admin/manager header **Categories** modal (audit table,
  source/target/note preview, submit approval button, request list with admin
  Approve & apply / Reject). Desktop parity added same day: shared
  `category_changes_ui.py` + WorkflowClient category methods + **Categories…**
  button in WorkflowWindow (manager preview/submit, admin Approve & apply /
  Reject confirmations, audit tab with category counts/registry/aisle breakdown
  and missing/unused/similar notes). Production request **#1**
  `Bakery & Bread → Bread` was approved by **Zack** and applied to **109 cloud
  products** across 12 aisles (old registry label soft-deleted); desktop
  production window loaded 62 categories/1 request read-only (button disabled
  because request now applied). Run desktop Sync Data pull to align local old
  labels. Shell cache `spoiled-rotten-shell-v46`;
  deployed Worker **`redacted-id`**. Live read-only
  checks: unauth 401, admin audit 200 (62 categories, 0 missing registry, 10
  unused, 0 pending before request), preview 109 products, production browser
  header **Categories** + modal + pending request + Approve button verified.
  Tests: web **89/89** (+3 category-change suites: audit/roles, preview/request/
  approve merge+registry repair/CAS/duplicate, reject/orphan merge); desktop
  inventory **165/165** (+1 smoke for the new desktop window run manually, suite
  count unchanged), spoilage **39/39**, copos-bridge **48/48**, copos-sim
  **42/42**. Desktop approval parity complete; request #1 was applied by Zack.
- **Price batches layer (2026-12-20)** — staged SRP/Cost changes with
  approval, scheduling, auto/manual apply and rollback landed web + desktop,
  without any CoPOS reads/writes (works solely on cloud inventory; ready for a
  later bridge translation contract). D1 migration `0014_price_batches.sql`
  adds `price_batches` and `price_batch_lines`; applied to production after a
  20 MB `pre-0014.sql` export; ledger now 14 rows. Server module
  `src/price_batches.js` routes `/api/price-batches` (GET/POST), `/:id`
  (GET/PATCH draft header/add/remove lines with base_rev CAS), `/:id/approve`
  (admin; draft -> scheduled if effective_date else approved), `/:id/apply`
  (admin; approved or due scheduled; future scheduled 400), `/:id/rollback`
  (admin; restores previous SRP/Cost unless current differs, marks conflict and
  skips); manager/admin view; manager drafts only aisles with write/manage;
  staff/readonly 403. Apply only writes entered SRP/Cost fields and preserves
  all other product fields, bumps rev/updated_at; previous values are
  snapshotted at apply time. `applyDuePriceBatches(env)` is invoked from
  `runScheduledTask` (cron) and lazily by price-batch GETs. Web
  `public/price-batches.js/.css` loaded on both apps adds admin/manager header
  **Price batches** modal (list/filter, new draft, header edit, line table +
  add/remove, approve/apply/rollback confirmations); desktop shared
  `price_batches_ui.py` + `WorkflowClient` price methods adds **Price batches…**
  button inside WorkflowWindow. Latest deployed Worker
  **`redacted-id`**, shell
  `spoiled-rotten-shell-v46`. Live read-only checks: unauth `/api/price-batches`
  401, admin GET 200 with 0 batches/can_approve true; production browser showed
  header button, modal, empty state and new-draft form; desktop Xvfb logged-in
  PriceBatchesWindow showed Connected/0 batches with fake client and production
  WorkflowClient (no writes). Tests: web **76/76**, inventory **165/165**,
  spoilage **39/39**, copos-bridge **48/48**, copos-sim **42/42**. Roadmap under
  current constraint (no CoPOS integration until real-world validation): build
  interface/translation/roadmap around clean internal contracts; next
  replenishment with inventory+spoilage fallback and adapter stubs, then
  analytics.
- **Multi-user workflow layer (2026-12-20)** — roles, per-aisle permissions,
  assignable tasks, @mention notes and shared Inbox/activity/conflict feed
  landed across Worker/web and both desktop apps. D1 migration
  `0013_workflow.sql` added `users.email|aisles_restricted|notify_email`,
  `user_aisles`, `workflow_tasks`, `workflow_notes`, `workflow_notifications`;
  applied to production `spoilage-tracker-db` after a 20 MB export backup, and
  `d1_migrations` backfilled with all 13 migration rows (production had only
  0001 recorded while later files had been applied manually). Server:
  `src/workflow.js` (+ `src/util.js` manager role & aisle helpers,
  `src/users.js` session aisles, per-aisle filters in inventory/data-quality/
  activity/history/sync, conflict notifications in inventory/spoilage, Brevo
  email helper); endpoints `GET/POST /api/workflow/users`, `PATCH
  /api/workflow/users/:id`, `GET /api/workflow/directory`, `GET/POST
  /api/workflow/tasks`, `GET/PATCH/DELETE /api/workflow/tasks/:id`,
  `GET/POST /api/workflow/notes`, `DELETE /api/workflow/notes/:id`,
  `GET/POST /api/workflow/inbox` (+read). Web: shared `public/workflow.js` +
  `workflow.css` loaded on `/inventory/` and `/spoilage/` — header
  Inbox(unread)/Tasks/Users, phone-responsive modal, task form/detail/notes/
  @mention chips, claim/unclaim/status, admin role/email/notify/restrict and
  per-aisle access matrix; inventory app effective read-only permissions per
  aisle; restricted state/data-quality filtering; shell cache
  `spoiled-rotten-shell-v23`. Desktop: `workflow_client.py` (stdlib cookie
  client, git-ignored `workflow-session.json` mode 0600, no passwords saved,
  cached last-known identity offline fallback) + `workflow_ui.py`
  (WorkflowWindow tabs Inbox/Tasks/Activity/Users, sign-in/switch/logout,
  TaskEditor notes+mentions, UserEditor per-aisle rows; **Workflow…** header
  button in both apps; Barcode Inventory filters/locks local aisles &
  read-only controls; Spoilage Tracker disables write/delete/email/recipient/
  sync controls by identity and filters reference source labels). Tests:
  **inventory 165/165**, **spoilage 39/39** (36 + 3 Xvfb GUI workflow tests),
  **web 73/73** (incl. node:sqlite D1 workflow tests), **copos-bridge 48/48**,
  **copos-sim 42/42**. Local API integration verified role/aisle filtering,
  read-only blocks, task lifecycle/CAS conflicts, claim/unclaim, notes/
  @mentions, inbox, event conflicts, email request; browser verified admin
  Inbox/Tasks/notes/Users UI, staff filtered read aisle UI; desktop
  WorkflowWindow/UserEditor/TaskEditor Xvfb verified, real WorkflowClient
  login/list/restore/logout against local Worker. Latest deployed Worker
  **`redacted-id`** (shell `spoiled-rotten-shell-v46`); finished-task visibility
  added: web/desktop task filters expose **Finished tasks** (status done) and
  **All tasks**, task type `planogram_reset` displays as **Aisle reset** (corrected
  spelling of the request), and Inbox fixes: missing `POST /api/workflow/inbox/read`
  route wired in `src/index.js`; GET inbox/POST read count now exclude rows tied
  to done/deleted tasks and finishing/deleting a task auto-marks its notifications
  read; web Inbox defaults to `unread_only=1` with a Show read/Show unread only
  toggle and desktop adds a Show read checkbox; production stale unread rows for
  the finished test task were cleared (2 rows marked read; Zack inbox unread 0);, plus a one-click Finished/Back-to-active button, and the
  completion UI label is `Finished`; notices point to Finished tasks after
  completing a task. Production read-only check confirmed the finished task
  created on the store account rendered under Finished tasks with completed-by
  metadata; earlier checks passed `/workflow.js`, `/workflow.css`, `/sw.js`,
  unauth workflow 401, admin session 18 aisles/6 users, UI header/modal.
  Note: `d1_migrations` now lists 0001-0013; future migration commands use
  `migrations apply` or the documented `--file` flow.
- **Data quality tools + CoPOS adapter contract/backups quick wins (2026-12-20)** —
  `/inventory/` and desktop `barcode-inventory` gained **Data quality…** reports
  (duplicate UPCs across aisle DBs, missing vendor/cost/category, GS1
  validation) with jump-to-product, keeper/cross-aisle/external enrichment
  previews, field + database scope choice per batch, fill-empty-only apply
  (existing values kept, stale/conflict fields skipped), guided move-to-aisle
  and explicit confirmed duplicate removal with Undo history; never automatic
  deletion. Web endpoints `GET /api/inventory/data-quality`,
  `POST /api/inventory/enrich/preview` (`src/data_quality.js`;
  `public/inventory/app.js` `#dqModal`/`#dqPreviewModal`); desktop
  `data_quality.py` + `data_quality_ui.py`. `copos-bridge` now owns the clean
  adapter contract (`docs/ADAPTER_CONTRACT.md`, header-only
  `docs/templates/`, synthetic `fixtures/pack-basic` + `pack-edge`) and
  reversible local import backups (`backups.py`: timestamped snapshots +
  `manifest.json` + JSONL ledger, 20 per target retention, `backups
  list|restore|delete|prune` CLI, header **Backups…** GUI dialog with Restore /
  Delete / Prune; restore takes a pre-restore safety snapshot and removes
  files the import created). `copos-sim`/`spoilage-tracker` docs link the
  contract. At that stage Worker deploy:
  **`redacted-id`** (shell
  `spoiled-rotten-shell-v22`; supersedes `redacted-id`,
  `redacted-id`). Live verified `/api/health`,
  `/inventory/`, `/inventory/app.js`, `/inventory/style.css`, `/sw.js` markers
  (`Data quality…`, `dqModal`, `dqPreviewModal`, `dq-tab`, `data-quality`,
  `inventory/enrich/preview`, `spoiled-rotten-shell-v22`); unauth data-quality
  and preview 401; authenticated production `hermes-llm` report 4,188 products
  / 17 active-product databases / 81 duplicate groups (162 rows) / missing
  vendor 866, cost 720, category 842 / 3 invalid GS1; read-only cross-aisle
  preview 1 proposal; local browser verified report, keeper preview+apply
  (existing fields kept), missing filter + preview, GS1 tab, jump-to-product
  modal, and external preview via Open Food Facts; local D1 endpoints and
  desktop Xvfb GUI verified. Tests: **web 69/69** (incl. data-quality shared
  rules + handlers), **barcode-inventory 143/143**, **spoilage 36/36**,
  **copos-bridge 48/48**, **copos-sim 42/42**. Older entries below are dated
  historical snapshots.
- **Multi-select undo, All databases view & debug fixes (2026-12-20)** — both
  desktop apps and web apps now list the last 10 edits per user and support
  selecting multiple history entries to undo newest-first
  (`undo_history_entries` on desktop; web loop stops at first conflict and
  reports partial success). Inventory desktop/web Database selectors gained a
  read-only **All databases** view combining every active aisle database with a
  Database column, combined stats, search, sort and export; duplicate UPCs use
  `slug::upc` row keys. **Move to:** now moves selected products to another
  aisle database (not a category), with optional discontinued status and an
  undoable `move-db` history row; web inventory laptop/phone selection is
  checkbox-only (row/card bubble only highlights), phone cards show plain-text
  category, and desktop lookup results post to
  `POST /api/sync/inventory/lookup` so cloud lookup queues are cleared after
  desktop identification. **At that stage Worker:
  `redacted-id`** (shell cache
  `spoiled-rotten-shell-v21`; superseded above). Live verified `/api/health` 200 + security
  headers, `/inventory/`, `/inventory/app.js`, `/inventory/style.css`,
  `/camera-scan.css`, `/spoilage/app.js`, `/sw.js`; authenticated production
  all-databases state returned 4,188 products across 18 DBs and the
  authenticated UI rendered the read-only view; local D1 API verified move,
  move undo, all-state, lookup sync clearing cloud/local queues, 10-entry
  history, and local browser verified multi-select undo + desktop/phone All
  databases view. Tests: **barcode-inventory 135/135**, **spoilage 36/36**,
  **web 62/62**, **copos-bridge 42/42**, **copos-sim 42/42**. Older entries
  below are dated historical snapshots (where they say last 4 or Move to
  category, current behavior is last 10 + multi-select and Move to database).
- **Dedicated CoPOS Cloudflare D1 + bridge parity/scope (2026-12-20)** — the CoPOS area now has its **own D1 database** `copos-tracker-db` (ID `redacted-id`, Worker binding `COPOS_DB`), completely separate from the inventory+spoilage DB (`spoilage-tracker-db`, binding `DB`). Migration `migrations/0010_copos.sql` was applied to the new DB; production CoPOS data already present in the shared DB (18,511 items / 148 categories / 17 departments) was exported (backups in hidden scratch `prod-backup/pre-split-20261220.sql` and `copos-data-20261220.sql`) and copied into the new DB before the switch, then `migrations/0012_drop_copos_from_main.sql` dropped the legacy `copos_*` tables from `spoilage-tracker-db`. `src/copos_sim.js` now uses `env.COPOS_DB` for every `copos_*` query; app source stays on `env.DB` inventory tables and bridge inventory writes stay on `env.DB`. **Worker deploy `redacted-id`** — live `/co-pos/`, `/co-pos/sim/`, `/co-pos/bridge/`, `lib/format.js`, `bridge/app.js` return 200 with new markers; unauthenticated `/api/copos/*` return 401; new DB holds 18,511 items. **Bridge parity & import scoping:** desktop and web Export/Import have database-scope selectors (desktop shared checkboxes; web shared picker; server `db_slugs`, CLI `--db-scope`), so selecting one database only matches/updates that database; adding an existing target outside scope is refused (new target label explicit). Sequential price → vendor/cost imports have desktop + local D1 API regression tests proving all three values persist. Desktop bridge gained `.xlsx/.xlsm` item import, counts Compare/Apply GUI, Save ZIP, Reset auto codes, editable target combobox; web bridge gained staged ITMCAT category reference for item preview/apply, sale/movement/TLOG summary parsers (TLOG nets returns), selected-scope target choices, and corrected import section numbering. Tests: web **60/60**, `copos-bridge` **42 + 1 integration**, `copos-sim` **42**, spoilage **35/35**, `barcode-inventory` **124/124**.
- **Bridge runs on CoPOS sim database (2026-12-20)** — desktop `copos-bridge` now defaults to the built `copos-sim/copos-sim.db` CoPOS `items` database for preview/export/import (18,511 items) instead of `barcode-inventory/databases`. The top **Database** field can temporarily switch to another `.db` or barcode-inventory folder for an import (`DB file…`, `Folder…`, `Sim DB`, `Reload`); changes are not persisted, so a fresh launch / **Sim DB** returns to the built simulator DB. Imports update CoPOS `items` fields directly (description/brand_code/vendor_code/category_code/pack_size/unit_srp/unit_cost/qty_on_hand), insert new items into `items`, fill empty target rows only, and back up next to the sim DB; counts apply update `qty_on_hand`. Legacy barcode-inventory folder imports remain supported. Tests at that stage: `copos-bridge` 39 + 1 integration (now 42 + 1; web now 60/60; sim 42).
- **CoPOS vendor/cost field imports (2026-12-20)** — desktop `copos-bridge` and web `/co-pos/bridge/` now expose **Vendor (Vendor Code)** and **Cost (Unit Cost)** as independently selectable import fields with 8 field checkboxes and `Vendors only` / `Costs only` / `Prices only` / `All fields` presets. Matched rows fill empty fields or report conflicts; overwrite amends only selected fields; new rows contain only selected fields; `--no-new` / **Create new items** off / **Do not create new items** restricts imports to existing entries. Desktop applies to modern `vendor`/`cost` columns (legacy schema capability-gated); web updates existing rows via field metadata and inserts/revives target rows with vendor/cost. Tests at that stage: web 57/57, `copos-bridge` 39 + 1 integration, `copos-sim` 42 (now 60/60 and 42 + 1). Deployed Worker `redacted-id` (supersedes `redacted-id`); verified live assets/markers and local D1 vendor-only/cost-only amend flows (price untouched).
- **Move to: category UI (2026-12-20)** — renamed the selected-products
  category action from **Bulk category…** to **Move to:** on desktop
  `barcode-inventory` and web `/inventory/` (web button `#bulkCatBtn` shows
  `Move to:` / `Move to: (N)`; modal heading “Move to category”, destination
  category select, optional discontinued status, primary **Move selected**;
  notices read `Moved N of M selected product(s) to "…"`). Works for one or
  many selected rows and preserves selection; desktop dialog title “Move to
  category” / `Move N selected product(s) to category:` / `Move selected`
  button and logs `Moved … to category …`; Manage categories delete refusal
  now directs users to `Move to:`. No backend or D1 change. Shell cache bumped
  to `spoiled-rotten-shell-v19`. Deployed Worker
  **`redacted-id`** (supersedes
  `redacted-id`); live `/inventory/` and
  `/inventory/app.js` contain `Move to:`/`Move to category`/`Move selected`,
  `/sw.js` shows v19, health 200 with security headers, unauth state 401.
  Desktop Xvfb and local browser verified button/modal + moving 4 selected
  rows to `Chips & Crisps` with preserved selection. Tests: **inventory
  124/124**, **web 55/55**, **spoilage 35/35**.
- **Save changes vs Save & close (2026-12-20)** — desktop `DetailPopover` now
  shows a primary **Save & close** button beside **Save changes** (`_save(close_after=True)`):
  Save changes saves and keeps the edit window open (Saved ✓), Save & close
  validates/saves and destroys only on success; validation/save errors keep it
  open, and no-changes closes for Save & close. Same class covers Local and
  Live Mode. Web `/inventory/` product modal (`#pfSaveCloseBtn`) adds matching
  **Save changes** (stays open; updates `state.editing` + meta/rev and shows
  notice) and **Save & close** (form submit; enters/saves/closes) with
  offline/conflict paths honoring closeAfter. Shell cache bumped to
  `spoiled-rotten-shell-v18`. Deployed Worker
  **`redacted-id`** (supersedes
  `redacted-id`); live `/inventory/` and
  `/inventory/app.js` contain `pfSaveCloseBtn`/`Save &amp; close`/
  `updateProductModalMeta`/`submitProductForm`, `/sw.js` shows v18, health 200
  with security headers, unauth state 401. Desktop Xvfb and web browser
  verified both save modes. Tests: **web 55/55**, **inventory 124/124**,
  **spoilage 35/35**.
- **Bulk actions, bulk category change & category management (2026-12-20)** —
  desktop `barcode-inventory` multi-select now applies every row command to all
  selected rows (`+1`/`−1` quantity, quick category dropdown, discontinued
  checkbox, delete, re-lookup); a **Move to:** button (formerly Bulk category…)
  on the audit row opens a category picker for the whole selection, and a **Manage categories…**
  dialog (with cross-database product counts) renames or deletes categories
  across all local DBs. Web `/inventory/` got **+1 Qty** / **−1 Qty**,
  **Move to:** (also optional discontinued status, leave-category-
  unchanged default for mixed selections) and **Manage categories…** using
  new admin endpoints `PATCH /api/inventory/categories` (rename all matching
  active products with CAS retries/batched field metadata + tombstone old/active
  new category rows; duplicate/unchanged 400/409) and
  `DELETE /api/inventory/categories` (409 while products still use it; else
  tombstone unused row). Rename fetches matching products in keyset-paginated
  200-row pages so categories larger than one D1 result page update completely.
  `ensure:true` from desktop ops lets unused preset
  defaults rename/delete cleanly and propagate through cloud category
  tombstones/active rows to other desktops' registries on pull.
  `CategoryRegistry` now treats `categories.json` as authoritative (built-in
  defaults can be renamed/removed) with `rename()`/`remove()`;
  `InventoryDB.products_in_category()`/`category_counts()` added; `CloudAgent`
  gained `enqueue_category_rename()`/`enqueue_category_delete()` and pull-side
  category removal. Shell cache bumped to `spoiled-rotten-shell-v17`. No D1
  migration required. Deployed Worker
  **`redacted-id`** (keyset-paginated category
  rename fetch; supersedes `redacted-id`, which
  superseded `redacted-id`); live checks verified
  `/api/health`
  200 with security headers, `/inventory/` + `/inventory/app.js` markers
  (`bulkCatModal`, `manageCatModal`, `qtyPlusBtn`, `bulkCatBtn`,
  `manageCatBtn`, `adjustSelectedQty`, `openBulkCatModal`,
  `openManageCatModal`), `/sw.js` shell v17, unauth `/api/inventory/state` and
  `PATCH /api/inventory/categories` 401. Local wrangler-dev API verified
  create/rename/delete/409-in-use/403-staff/replay/ensure and cross-DB
  rename; browser verified bulk +1, bulk category + discontinued, keep-category
  default, Manage categories rename/delete/in-use refusal; desktop Xvfb
  verified bulk qty/categories, manage dialog, cross-DB rename/delete, audit
  row fit 928px ≤ 1060px. Tests: **web 55/55**, **inventory 124/124**,
  **spoilage 35/35**.
- **Field feedback fixes (2026-12-19)** — mobile camera scanner overlay fixed
  for phones (`playsinline`/`webkit-playsinline`/`x5-playsinline` +
  `disablePictureInPicture`, no native controls, video `z-index:0`/no
  `translateZ(0)` below isolated stacked top/middle/bottom controls, overlay
  `100dvh`) so `/inventory/` no longer shows a bare full-screen camera with no
  scan UI; `/inventory/` gained the **Discontinued / no longer available** flag
  (`migrations/0011_discontinued.sql`, `discontinued INTEGER NOT NULL DEFAULT
  0`; product-details checkbox, row badge, metadata permission gating, sync
  export/change-feed/add + copy database support, undoable edits); desktop
  `barcode-inventory` got matching discontinued controls and multi-select
  **⌫ Delete**. Shell cache bumped to `spoiled-rotten-shell-v16`. Production
  D1 backup `scratch/prod-backup/pre-0011.sql`; migration 0011 applied remote
  (3,784 active products / 3,874 units / 0 flagged retained). Deployed Worker
  **`redacted-id`**; live assets/health/security
  headers verified (`webkit-playsinline`, `disablePictureInPicture`,
  `z-index: 0`, `pfDiscontinued`, `discontinued-badge`, shell v16), unauth
  `/api/inventory/state` 401. Local wrangler-dev API verified
  flag edit/conflict/invalid/scan-preserve/undo/history/restore/sync-add/
  export/copy; mobile 390×844 emulation verified camera controls above video
  and a synthetic scan; desktop Xvfb GUI verified multi-select delete +
  discontinued controls. Tests: **web 55/55**, **inventory 121/121**,
  **spoilage 35/35**, `copos-bridge` 33 (2 skipped), `copos-sim` 42 (6 skipped).
- **CoPOS area (`/co-pos/`, 2026-12-19):** dedicated area with portal
  (`public/co-pos/`), blue-screen web simulator (`/co-pos/sim/`) and bridge
  (`/co-pos/bridge/`), sharing the existing session cookie/roles and D1.
  Worker modules `src/copos_sim.js`, `src/copos_bridge.js`,
  `src/copos_app_source.js`; browser/Node shared stdlib codecs
  `public/co-pos/lib/{format,plan,xlsx,zip}.js`; migration `0010_copos.sql`
  creates empty `copos_*` tables (no store data seeded). Routes `/api/copos/*`
  behind normal auth. Home landing card + Spoilage/Inventory nav links added;
  shell cache bumped to `spoiled-rotten-shell-v15` and now pre-caches
  `/co-pos/` + `/co-pos/style.css`. `npm test` now **54/54** (adds
  `tests/copos.test.mjs` + synthetic `.xlsx` fixture). Browser-verified
  end-to-end with wrangler dev + disposable D1 (login, all simulator screens,
  register sale with sale price + tax, XLSX/TXT import, bridge export/ZIP,
  field-only price overwrite, new target DB, counts preview/apply preserving
  shelf/back). **Deployed 2026-12-19:** Worker
  `redacted-id`; production D1 has migration
  `0010_copos.sql` applied (7 `copos_*` tables, meta defaults, 0 seeded
  items/categories/etc.). Live checks: `/co-pos/`, `/co-pos/sim/`,
  `/co-pos/bridge/`, new assets 200; home + Spoilage/Inventory links;
  shell cache v15; CSP headers; unauthenticated `/api/copos/*` 401. Deploy/
  migration details in `web/README.md` → "CoPOS area". Web limits (current): movement/TLOG are export/report outputs, not import files;
  simulator backup is a JSON snapshot; single tax rate; cloud D1 replaces the
  local SQLite simulator DB. Reports, sale/location imports, merge items /
  categories, replace text, 8.9 price/sale processing, disk usage, item count
  and department list are all implemented in the web simulator now.
- **Code audit hardening (2026-12-19)** — audited all five repos and fixed
  concrete findings: Worker sessions are `v3` and bind to the current
  credential (named-user PBKDF2 hash+salt or legacy `APP_PASSWORD`), so
  changing a password/rotating the legacy secret invalidates older cookies
  (existing production sessions must sign in once); login rejects
  oversized username/password and burns PBKDF2 time for unknown usernames;
  legacy admin password change clears `legacy=1`; `POST
  /api/inventory/queue/drain` requires `canWriteInventory` (non-POST 405);
  PATCH `/api/inventory/products/:upc` has route-level `canWriteInventory`;
  malformed percent-encoded path params return 400; product PATCH, spoilage
  PATCH/DELETE and desktop↔D1 bulk spoilage sync use compare-and-swap
  retries and re-run per-field conflict checks; revive upserts use
  `MAX(rev+1, excluded.rev)`; lookup retry limit counts the claimed attempt
  (max 3); `ensureSyncRev` prevents sync-cursor lag; bulk sync normalizes
  `deleted` and caps quantities; all CSV exports neutralize spreadsheet
  formulas; desktop quantity input/bounds validated, image links restricted
  to http(s), and `SyncedInventoryDB.set_quantity` pushes shelf/back stock;
  CoPOS bridge count/import writes preserve shelf/back split; bulk spoilage
  sync re-reads via `findSyncTarget` on CAS retry. Verified `npm test` 36/36,
  `test_inventory` 111/111, `test_spoilage` 32/32, `copos-bridge` 29 (2
  headless skips), `copos-sim` 38 (xvfb), wrangler-dev HTTP concurrency and
  permission checks, and production deploy `redacted-id`
  with matching asset hashes, hardening headers, 405 drain GET, 400 malformed
  path, and live D1 state read.
- **CoPOS web + desktop audit hardening (2026-12-19)** — web simulator returns now refund regular SRP on inactive items, report recap separates returns from sales totals, and dept/top reports net returns like the desktop simulator; changing Register Sale/Return clears the cart so prices can't mix modes; item/category/location partial saves preserve omitted fields and delete requires admin with revision-checked item deletion; bridge import uses the exact preview-selected duplicate for count apply and applies deterministic auto category codes during import via shared `effectiveCategoryMapping`; bridge import/export batches are prefetched and batched at 80 statements, simulator state reads run in parallel, and web Xlsx/TXT import chunks are 300 rows. Desktop `copos-bridge` apply now fills empty `srp` on modern-schema existing target rows and count preview applies the best-stocked duplicate. Tests: web **54/54**, `copos-bridge` **32 + 1 integration**, `copos-sim` **42**. Browser-verified bridge layout at 1280px (no horizontal overflow), export preview, simulator register sale/return cart clearing, and reports. Second pass additionally fixed simulator double-submit/double-ring races, stale price-editor spreads, paging/choice/constants edge cases, XLSX zip-bomb/alias/category-code export edge cases and polling; desktop rename/reference migration, voided-sales summaries, negative counts, movement single-pass/index efficiency, TLOG interleaving/orphans, staged-category matched fills, atomic bridge imports, stale plan invalidation and xlsx backup/Item Int#/URI edge cases. Deployed Worker `redacted-id` (supersedes `redacted-id`); live `/co-pos/`, `/co-pos/sim/`, `/co-pos/bridge/` and updated `format.js`/sim/bridge `app.js` return 200 with audit markers present, CSP headers intact, and unauthenticated `/api/copos/*` returns 401.
- **Per-user Undo changes… (2026-12-19)** — `edit_history` tables in desktop
  `spoilage.db` and D1 (`0009_edit_history.sql`: app/scope/username/actor/
  action/target/summary/before_json/after_json/changes_json/created_at,
  indexed `(app, scope, username, id DESC)`, 20 kept/4 listed) store each
  user's real edits. Desktop: `Button "Undo changes…"` on toolbar row 2 +
  `UndoHistoryDialog` (Xvfb-verified fit 1092px, no overflow) supports add,
  edit, throw-away, delete (restores snapshot) and inventory-check undo
  (restores prior lot rows/ids); cloud-synced deletes get
  `cloud_restore_pending=1` and the sync payload sends `restore:true`, which
  Worker `handleSyncSpoilage` resurrects from the tombstone (rows pending
  restore are protected from `remove_cloud_deleted` until acknowledged;
  verified against local wrangler-dev round trip: sync create → synced delete
  → undo → sync restore → D1 active + local pending cleared 0). `apply_cloud_entry`
  clears pending and cloud sync/pull writes never record history. Web:
  `/spoilage/` **Undo changes…** modal (same flow) with GET `/api/history?app=spoilage`
  and POST `/api/spoilage/undo`; `/inventory/` gets GET `/api/history?app=inventory&scope=slug`,
  POST `/api/inventory/undo` (plus POST `/api/inventory/products/:upc/restore`
  for desktop sync). Undo supports actions on inventory scans/new-product adds/
  edits/quantities/deletes; spoilage adds/edits/throw-away/deletes and
  inventory-check lot restores; per-user filtering by authenticated username;
  stale conflicts return 409 with a human explanation. Clear/delete DB clears
  `edit_history` for that scope; undo itself removes the history row (older
  entries surface so you can continue undoing). GUI dialogs + browser flows
  verified locally (inventory + spoilage) and desktop dialogs under Xvfb; tests
  now **41 Node** (new `tests/history.test.mjs`), **35 spoilage** and
  **115 inventory**. Production D1 migration `0009_edit_history.sql` applied
  (bookmark `0000005c-00000006-00005146-9bd99a45ef63e66cdec68a1cf46b1f9c`;
  backup `.../scratch/prod-backup/pre-0009.sql`); production remains 1,200
  active products / 16 active expirations / 0 history rows; Worker deployed
  **`redacted-id`** with shell cache `v14` and
  matching asset hashes verified.
- `python3 -m unittest test_spoilage`: **36 offline tests** (now including
  multi-select newest-first undo, undo history add/edit/throw/delete/inventory-check, conflicts, per-user
  listing, restore sync payload/pending protection); desktop GUI verified
  under Xvfb (delivery dialog, inventory-check lot loop, thrown-away
  dialog/strikethrough, report, recipients, plus new table headings and audit
  tags, and undo dialogs), plus browser flow checks, desktop↔D1 cloud sync
  integration, and mobile compact cards / Table mode.
- **Unified Cloudflare Worker + D1** (`web/`, deployed at
  `https://spoiled-rotten.date`):
  - `/` landing page; `/spoilage/` expiry log; `/inventory/` barcode scanner.
  - Named accounts (session cookie `Path=/`; legacy `APP_PASSWORD` admin
    fallback plus D1 users: legacy `admin`, `zack` admin, `boone` admin,
    `ira` admin, `novi` admin — PBKDF2 hashes, forced first-login password
    change, case-insensitive usernames, role permissions for
    admin/staff/readonly) and
    shared D1 (`spoilage-tracker-db`).
  - D1 tables: `inventory_databases`, `inventory_products` (incl.
    `field_updates` per-field editor metadata), `inventory_categories`
    (60 presets + custom), `expirations` (incl. `field_updates`, `location`,
    `entry_mode`, `client_key`, and `thrown_away` units — >0 shown struck
    through; remaining stock used in reports), `report_recipients` (admin
    email running list), `users`,
    `activity_log` (incl. `device` label), `sync_ops`, `meta`,
    `inventory_lookup_queue`, `edit_history` (per-user inventory/spoilage undo
    history) and the
    `reference_products` view (unique UPC, first-wins by database sort order)
    used by Spoilage Tracker.
  - Migration `0002_inventory.sql` added inventory tables, `rev`/`deleted`
    tombstones, `sync_rev` clock and `sync_ops`; legacy `products` table unused.
  - Production D1 (verified 2026-12-19, in sync with local): 7 DBs /
    **1,200** active products (Cheese Kraut 111, Chips 320, Crackers cookies
    269, Dips dinners deserts 100, Dairy 329, Default 2, Register 69);
    reference view exposes **1,197** unique UPCs; **16** active expiry entries
    (102 units, 7 thrown away; 6 soft-deleted rows); 5 users (5 admins, all
    active). `inventory_products` now uses vendor/srp/cost/shelf_stock/
    back_stock (1,220 total units, shelf 1,220, back 0, SRP migrated on 162
    rows); old fields dropped by `0008_product_fields.sql`.
  - Latest deployed Worker version: `redacted-id`
    (per-user Undo changes: `edit_history` migration 0009, `/api/history`,
    `/api/inventory/undo`, `/api/spoilage/undo`, product restore endpoint,
    restore flag in spoilage sync, shell v14; supersedes
    `redacted-id`).
- **Inventory web app** (`/inventory/`):
  - Labeled databases: new/rename/copy/clear/delete (Default protected);
    scanner bursts + manual entry; scans save a placeholder row + quantity
    immediately in their database and enqueue an online lookup in D1
    (`inventory_lookup_queue`, per `db_slug`); results enrich the owning DB
    via a FIFO `drainLookupQueue` (Open Food Facts family → UPCitemdb → Open
    Library) with English measure conversion, brand normalization, category
    inference; product details editor; categories add; export CSV/JSON.
  - **Persistent per-database lookup queue** (parity with desktop): scan
    requests return immediately with `lookup.queued=true`; queue markers are
    stored per DB, survive database switches/new databases and page reloads,
    dedupe repeated UPC scans (`UNIQUE(db_slug, upc)`, qty still increments),
    and are drained by scan `ctx.waitUntil`, the UI queue poll
    (`/api/inventory/queue` + `POST /api/inventory/queue/drain`), and the
    Worker `scheduled()` handler if cron is enabled (or via the protected
    `/api/run-cron` endpoint pinged every 5 min by the private data repo's
    GitHub Actions workflow). Clear/delete DB and delete product prune queue
    markers. Label rename keeps the same slug, so queue entries follow
    automatically.
  - **Sync Data + multi-user backend** (2026-12-17): toolbar audit buttons
    moved to a second `.toolbar.audit-row` below database selector; top row has
    **Sync Data** button + `#syncDataModal` (merge/push/pull/wipe; additive
    cache push via `/api/sync/inventory/add` in 80-row batches, pull via
    `/api/sync/inventory/export`, wipe rebuilds localStorage snapshots from
    cloud after confirm; info line; SW cache later bumped through v9).
    `src/sync.js` adds `handleSyncInventoryExport` and
    `handleSyncInventoryAdd` (INSERT OR IGNORE / ON CONFLICT DO NOTHING only;
    never overwrites existing rows/quantities; concurrency-safe). `src/index.js`
    routes both; `inventory_products.js` `handleScan` now uses one atomic
    `INSERT ... ON CONFLICT DO UPDATE` (normal scans increment atomically;
    audit scans conditional `WHERE deleted=1` upsert + ignored response on
    concurrent active row) after local concurrency tests passed two parallel
    scans (qty 2) and one-added/one-ignored audit race. Web `/inventory/`
    auto-refresh is verified 30s (new remote item appeared in 7s test phase);
    spoilage web also auto-refreshes 30s and skips open modals/hidden tabs.
    Deployed Worker Version `redacted-id`;
    live Sync Data layout/modal smoke passed; temp prod DBs cleaned.
  - **Accounts, roles, attribution, conflicts, activity log** (2026-12-18):
    migration `0004_users_attribution_conflict.sql` (applied remote manually —
    remote D1 has no d1_migrations table; local applied via file execute too)
    adds `users` (legacy `admin` + seeded `zack` admin / `boone` staff / `ira`
    admin — Ira promoted from read-only 2026-12-18 — with temporary PBKDF2
    passwords + `must_change_password=1`; never commit temp passwords/hashes),
    `created_by`/`updated_by` on
    inventory_products + expirations, `activity_log`. `src/users.js` handles
    case-insensitive username / case-sensitive password login, first-login
    forced change-password view, header Change password modal, `/api/session`
    user+permissions, `/api/activity`, `/api/users`; `util.js` v2 session token
    includes uid, `getAuth` resolves DB user or machine `SYNC_TOKEN` (X-Actor),
    `permissionsFor` matrix (admin/staff/readonly; readonly sole write
    exception = audit catalog scans). `index.js` enforces permissions per
    route and must_change gate; `inventory.js`/`inventory_products.js`/
    `spoilage.js`/`sync.js` record attribution/activity actors. Optimistic
    conflict checks: scan/update/delete accept `base_rev` + `force`; 409
    `conflict` payload with current row; concurrent scan conflict when
    `base_rev:0` hits a row added/edited elsewhere; force retries at latest
    rev. Both web apps get `#loginUsername`, `#changePwForm`, `#passwordModal`,
    `#conflictModal` (Keep existing data default / Force this add/edit),
    `#userBadge`, disabled controls by role, and collapsible activity panel
    with 30s refresh. Verified locally: API permissions/conflict/activity
    script (`AUTH_PERMISSIONS_CONFLICT_API_OK`), browser inventory
    `WEB_AUTH_UI_CONFLICT_OK`, spoilage `SPOILAGE_AUTH_UI_CONFLICT_OK`;
    production auth API `PROD_AUTH_VERIFY_OK` (admin legacy, temp users
    forced change, read-only/staff roles, rotated token). Worker deployed
    Version `redacted-id`; SW shell v7.
  - **D1 daily email + Brevo domain-auth setup** (2026-12-18): new
  `web/src/daily_email.js` (`handleRunDailyEmail`, report text/HTML builders
  mirroring `spoilage_mail.py`, `POST https://api.brevo.com/v3/smtp/email`,
  `BREVO_API_BASE` test override). Protected public route
  `GET/POST /api/run-daily-email` requires `Bearer CRON_SECRET`, supports
  `?dry=1` (returns subject/text/html/count/config) and `?days=N`; responses
  200 / 401 / 503 `server_not_configured` (CRON_SECRET/BREVO_API_KEY/
  DAILY_EMAIL_TO) / 502 `email_failed`. `spoilage.js` exports `queryReport`
  used by both `/api/report` and daily email. `wrangler.toml` vars
  `DAILY_EMAIL_FROM="Spoilage Tracker <spoilage@spoiled-rotten.date>"`,
  `DAILY_EMAIL_SUBJECT_PREFIX="Spoilage report"`; production secret
  `DAILY_EMAIL_TO` installed. Isolated-D1 + mock
  Brevo test `DAILY_EMAIL_D1_BREVO_OK` verified 401, dry count 3 (deleted
  and +3 excluded, HTML escaping, headings), real POST sender/to/subject/text/html
  payload match, missing-key 503. Data repo commit `f31acf5` rewrites
  `.github/workflows/daily-email.yml`: primary calls D1 endpoint (existing
  `CRON_SECRET`), `dry_run` workflow input, fallback snapshot SMTP steps only
  when D1 fails; production dry-run workflow run `50208513223` succeeded
  (`HTTP 200`, count 2, `brevo_key_configured: false`; fallback steps skipped).
  Added `web/scripts/setup_brevo_domain.py`: reads `.brevo-api-key` /
  `.cloudflare-dns-token` (or env) without printing, creates/gets Brevo domain
  config, upserts DKIM, Brevo code, DMARC `_dmarc`, SPF
  `v=spf1 include:spf.brevo.com ~all` via Cloudflare DNS API, checks DoH,
  `PUT /senders/domains/{domain}/authenticate` and reports verified/auth.
  `.gitignore` adds `.brevo-api-key`, `.cloudflare-dns-token`. Worker deployed
  version `redacted-id`; SW unchanged v7 (only API
  code changed).
- **Brevo domain auth completed + production D1 daily email verified**
  (2026-12-18): Brevo's live v3 API required two fixes to
  `setup_brevo_domain.py` — `POST /v3/senders/domains` takes `{"name": …}`
  (`{"domain": …}` returns `400 EMPTY_DOMAIN`), and the new domain config
  returns dual **CNAME** DKIM records (`dkim1Record` @ `brevo1._domainkey`
  → `b1.spoiled-rotten-date.dkim.brevo.com`, `dkim2Record` @
  `brevo2._domainkey` → `b2.spoiled-rotten-date.dkim.brevo.com`) instead of
  the old TXT `dkim_record` (script now handles both plus classic TXT DKIM;
  DoH checks TXT/CNAME by type; Cloudflare upsert supports CNAME with
  `proxied:false`). Run output: Cloudflare created the two DKIM CNAMEs,
  `brevo-code:…` TXT at root, DMARC TXT at `_dmarc`
  (`v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com`) and root SPF TXT
  `v=spf1 include:spf.brevo.com ~all`; DoH visible; Brevo authenticate HTTP
  200 "Domain has been authenticated successfully"; GET reports
  `verified: true, authenticated: true` with all `dns_status` true. Note the
  first `.brevo-api-key` attempt was the SMTP key `xsmtpsib-…` (401); the v3
  `xkeysib-…` key is required. Worker secret `BREVO_API_KEY` installed via
  `npx wrangler secret put BREVO_API_KEY < ../.brevo-api-key` (secret list
  now has BREVO_API_KEY, CRON_SECRET, DAILY_EMAIL_TO, SESSION_SECRET,
  SYNC_TOKEN). Production workflow dry-run run `50220815293`: HTTP 200
  `ok:true dry:true sent:false count:2 subject "Spoilage report — 2026-12-17
  (2 items expiring)"`, config `brevo_key_configured: true`, from
  `Spoilage Tracker <spoilage@spoiled-rotten.date>`, to_count 1. Real send run
  `50220864664`: HTTP 200 `{ok:true, sent:true, count:2, messageId
  "<202612180356.60015671733@smtp-relay.mailin.fr>"}`; Brevo event log shows
  `delivered` then `opened` for store@example.com. Credential files remain
  local-only (git-ignored, mode 600); no Worker code change/deploy needed.
- **Per-field conflicts + device labels + web test suite** (2026-12-18) —
  migration `0005_field_conflicts_device_labels.sql` (applied remote manually
  then Worker deployed) adds `field_updates` JSON to `inventory_products` +
  `expirations` and `device` to `activity_log`. New shared `src/fields.js`
  normalizes editable values (`valuesEqual`, `changedUpdateFields`,
  `parseFieldMeta`, `mergeFieldMeta`, `detectFieldConflicts`,
  `otherFieldNotices`, `FIELD_LABELS`). `handleUpdateProduct` and
  `handleUpdateEntry` now accept `base_fields` (the client's original values
  for every field it is changing): each supplied field is compared with its
  current stored value; **different** fields edited elsewhere merge cleanly
  and the response adds `notices:[{field,label,updated_by,updated_at,rev}]`
  for fields changed since `base_rev`; **same-field** changes return 409 with
  `conflicts:[{field,label,base_value,current_value,updated_by,updated_at}]`
  plus the current row and legacy `conflict` block. `force:true` bypasses and
  overwrites; legacy clients without `base_fields` still get the whole-row
  `base_rev` conflict. Successful edits stamp `field_updates[field] =
  {by, at, rev}`; relookup/lookup enrichment also stamps changed fields.
  `mapProduct`/`mapEntry` expose parsed `field_updates`. Web clients
  (inventory + spoilage) now send only changed fields + `base_fields`; the
  conflict modal lists per-field yours/theirs/editor/time lines and Keep
  existing keeps the cloud values for conflicting fields while still saving
  non-conflicting fields; Force overwrites; save notices report fields
  changed elsewhere. Known-product web scans omit `base_rev` (atomic
  increments merge regardless of rev); new UPCs still send `base_rev:0` for
  the creation race; audit scans omit it (conditional upsert handles races).
  `getAuth` reads `X-Device` (`sanitizeDevice`, 48 chars), desktop
  `cloud-sync.json` supports `"device"`/`BARCODE_SYNC_DEVICE` (defaults
  hostname) alongside `"operator"`/`X-Actor`; `logActivity` writes
  `device`; `/api/activity` returns it; both web UIs send a browser-derived
  `x-device` label (`SpoiledOutbox.deviceLabel()`, cached in localStorage) and
  display `actor on device (role)` (desktop token fallback actor
  `desktop-sync`, device `desktop`). Shared offline outbox logic extracted to
  `public/outbox.js` (`SpoiledOutbox.create` / `.deviceLabel`, classic script
  loaded before each app.js, `sw.js` shell v8 adds `/outbox.js`). New Node
  test suite `web/tests/*.test.mjs` (22 new tests then; 26 now, `npm test`, stdlib
  `node:test`): `fields.test.js` conflict/meta/notices, `lookup.test.js`
  provider mapping + measures/brand/category parity (surfaced & fixed JS↔
  Python drift: `gtin14("")`/last-14, English canonicalization + mg,
  OFF manufacturer/image_front_url), `outbox.test.js` FIFO/4xx drop/offline/
  401/5xx keep/op_id replay/concurrent flush/device label. Verified local
  wrangler-dev integration (`H3_LOCAL_INTEGRATION_OK`: per-field merge +
  notices, product/entry conflict 409 + force, known scan merge + new-UPC
  race, activity devices, token fallback) and browser flows on both apps
  (`conflictFields` lines, partial Keep, activity device labels). Production
  D1 migration 0005 applied; Worker deployed version
  `redacted-id`; production static `/outbox.js`,
  shell v8 and `/api/activity` `device` field verified. Python suites:
  test_spoilage 25/25, barcode-inventory test_inventory 101/101.
- **Stage one spoilage improvements** (2026-12-18) — migration
  `0006_stage_one_improvements.sql` adds `expirations.location TEXT NOT NULL
  DEFAULT 'backstock'`, `expirations.entry_mode TEXT NOT NULL DEFAULT
  'delivery'`, and `report_recipients(email PK COLLATE NOCASE, created_at,
  created_by)`. Local `spoilage.db` auto-migrates the two columns.
  **Delivery check-in:** `ExpiryDialog` / web entry modal include Location
  (Backstock default / Shelf), show current stock total + shelf/backstock
  split and resulting total after typed units; saving adds units to stock.
  **Inventory check mode:** desktop Mode dropdown and web mode toggle
  (`spoilage_scan_mode` localStorage); workflow asks shelf vs backstock →
  total units counted → expiration date + unit count lots, refreshing for
  another lot while assigned < total (over-remaining and ≤0 rejected; remove
  last / cancel discards). Completion replaces that product/location's stored
  lots atomically (`SpoilageStore.replace_count_lots` locally, `POST
  /api/expirations/check` via `env.DB.batch` in D1; backstock also clears
  legacy blank locations; 0 total clears the location). Web inventory check
  requires a connection; offline delivery still queues. Entry update allows
  changing location; exports include `location`/`entry_mode`.
  **Report + red flags:** default window `REPORT_DAYS=6` (today + next 6 =
  coming 7-day week; desktop `spoilage_db.REPORT_DAYS=6`, `spoilage.py` and
  `daily_email.js` fallback 6, wrangler var 6). `redFlagItems` (Python
  `spoilage_db.red_flag_items` / JS `spoilage.js redFlagItems`) aggregates
  units per UPC across expiration days 3 and 4 and flags when total ≥ threshold
  (`RED_FLAG_UNITS` Worker var / `SPOILAGE_RED_FLAG_UNITS` desktop / default
  12). Text report, HTML email, web report modal/banner and desktop header
  show `🚩 RED FLAG — plan a sale`. Default daily window/red flag used by CLI,
  desktop email, sync bundle report files, `/api/report`, `/api/run-daily-email`
  and the web app.
  **Admin email recipients + Send email:** `/api/report/recipients` GET/PUT/POST
  and `/api/report/send-email` POST are admin-only (`canManageRecipients`,
  `canSendReportEmail` permissions). Admin **Report recipients…** modal in
  `/spoilage/` lists saved addresses (or effective fallback), validates email
  addresses, replaces the D1 list atomically, logs
  `update-report-recipients`; **Send email** sends the coming-week report now
  via Brevo to the effective list and logs `send-report-email`. Daily cron
  `/api/run-daily-email` uses the saved D1 list when non-empty otherwise
  `DAILY_EMAIL_TO`; dry-run reports `to_count`, `recipients_source`,
  `report_days`, `red_flag_units`. Desktop has **Email recipients…** editing
  local `spoilage-mail.json` `to_addrs` (`save_mail_recipients`, preserving other
  keys, mode 600).
  **Colors:** table/status levels `today` red, `tomorrow` orange, `two_days`
  yellow (expired dark red; desktop Treeview tags + web CSS). HTML emails use
  inline row/background colors with a color key (even if a day has no items)
  and a red-flag banner; report/email tables include Status and Location.
  Tests: Python `test_spoilage` 29/29 (migration, location replacement/current
  stock, red flags/7-day default, colored HTML, recipient save); Node `npm
  test` 26/26 incl. `tests/report.test.mjs`. Verified local wrangler-dev
  integration (`STAGE1_LOCAL_INTEGRATION_OK`: delivery/inventory check/location
  merge, 7-day report + red flags, recipient admin list/fallback/validation,
  Send email via mock Brevo with colored HTML/red flag, cron dry run, activity
  devices, static shell) and browser admin flows on `/spoilage/` (delivery
  stock dialog, inventory-check lot loop, table color classes, report flags,
  recipient save, Send email → mock Brevo) and desktop Xvfb GUI smoke
  (`STAGE1_GUI_OK`: dialogs/loop/report/recipients). See production deploy
  line below for migration 0006 + Worker version.
- **Thrown-away tracking** (2026-12-18) — migration
  `0007_thrown_away.sql` adds `expirations.thrown_away INTEGER NOT NULL
  DEFAULT 0`; local `spoilage.db` auto-migrates it. Desktop toolbar2
  **Thrown away…** (`ThrowawayDialog`, popup asks "How many units were thrown
  away?", prefilled with full `quantity` when unmarked or current
  `thrown_away` when marked; 0 clears) and web toolbar **Thrown away…**
  (`#throwModal`/`#throwInput`; validation error above units). Saves are
  absolute totals via existing per-field PATCH `{thrown_away, base_fields:
  {thrown_away}, base_rev}` (conflicts show Keep/Force; offline delivery
  entries store thrown_away in pending POST body and replay via
  `handleCreateEntry`, which accepts optional `thrown_away`; offline PATCH
  queues in outbox). Rows with `thrown_away > 0` stay listed with
  **strikethrough** (desktop Treeview tag `thrown` using overstrike font;
  web `tr.thrown td { text-decoration: line-through }`) and show remaining
  stock (`remaining_quantity = quantity - thrown_away`): desktop Stock
  `N (-thrown)`, CLI `N(-thrown)`, web `N (X thrown)`. Thrown units are
  subtracted from current-stock summaries, location stock, delivery popup
  totals, inventory check counts, report/red-flag quantities, and export
  fields `thrown_away`/`remaining_quantity`; fully thrown entries
  (`remaining_quantity <= 0`) stay in the active table struck through but are
  excluded from `/api/report`, `queryReport`, desktop expiring entries and
  email/daily reports. Validation rejects `thrown_away > quantity`, negative/
  non-integer values, or lowering `quantity` below an existing `thrown_away`
  (400 `bad_input` desktop ValueError). Server activity uses action
  `throw-away` (`marked entry #id thrown away: N unit(s)` / `cleared
  thrown-away mark for entry #id`; device label preserved). Report text/HTML
  lines for partial throws show remaining units + `(N thrown away)`. CLI
  interactive adds `throw <id> <units>`. Tests: Python `test_spoilage`
  30/30 (fill/partial/full/clear, stock/report/red-flag remaining, validation,
  old-schema migration); Node `npm test` 27/27 incl. thrown-away report
  remaining/red flag/HTML stock. Verified local wrangler-dev integration
  (`THROW_AWAY_INTEGRATION_OK`: partial list/report/email dry remaining,
  full excluded from report but kept in list, validation 400s, clear,
  create-with-thrown_away, conflict/force field label "Thrown away", activity
  `throw-away` + device), browser flow on `/spoilage/` (popup prefill, >qty
  error, partial row class `thrown` + computed `line-through`, stock
  `6 (4 thrown)`, report remaining/notes, full thrown absent from report,
  clear 0 restores row), desktop Xvfb GUI (`THROW_AWAY_GUI_OK`: dialog
  prefill/validation, Treeview thrown tag + overstrike font, stock
  `6 (-4)` / `0 (-10)` / `10`, report notes, clear). Production deploy line
  below records migration 0007 + Worker version.
- **Desktop ↔ D1 spoilage sync parity + stale shell fix** (2026-12-18) —
  root cause of "thrown-away strikethroughs not on web": desktop synced only
  to the GitHub data repo backup while `/spoilage/` reads D1 (production had
  D1 rows 1/2 with thrown_away 0 and a web-only row 3; desktop local had
  thrown 24/12 and lacked row 3). Also `/sw.js` used cache-first, so PWAs
  could keep serving older shell assets after deploy.
  **Local SQLite** (`spoilage_db.py`) auto-migrates columns `client_key`,
  `cloud_id`, `cloud_rev`, `cloud_synced_at`, `cloud_synced_local_at`,
  `cloud_base_json` + table `sync_deleted`; every row gets a stable
  `desk-…` client_key on open/new inserts. New store methods:
  `ensure_sync_keys`, `list_sync_deleted`/`clear_sync_deleted`,
  tombstones on `delete_entry` and `replace_count_lots`, `apply_cloud_entry`
  (upsert with in-flight local edit guard; stores base snapshot JSON),
  `remove_cloud_deleted`. Local `stats.units` now counts remaining units.
  **Worker** (`web/src/spoilage.js`): `POST /api/sync/spoilage`
  (`handleSyncSpoilage`, auth canWrite; deletes need canDelete) — matches by
  `cloud_id` → `client_key` → one-time legacy adoption (`id` + `upc` +
  matching parsed `recorded_at` while D1 `client_key` NULL/empty). With
  `base_fields` (desktop last synced snapshot) only locally-changed fields
  apply if unchanged in D1; fields changed both sides keep the **cloud value**
  and are reported in `conflicts` (non-conflicting fields merge); without
  base_fields newer `updated_at` wins. New rows require client_key; existing
  rows adopt missing keys. Returns all active `mapEntry` rows (now incl.
  `client_key`/rev) + deleted tombstones; per-entry validation errors are
  non-fatal in `errors`; updates stamp `field_updates` and log summary action
  `sync-spoilage` (actor/device headers). `POST /api/expirations` etc
  unchanged. `mapEntry` exposes `client_key`.
  **Desktop client** (`spoilage_sync.py`): `cloud_sync_now` /
  `resolve_cloud` / `cloud_configured` + `_post_cloud_sync`; config
  `web_url` added (local git-ignored config + example; docs);
  cloud token resolution env `SPOILAGE_CLOUD_TOKEN(_FILE)` → config
  `web_token(_file)` → sibling `barcode-inventory/cloud-sync.json`
  (`url`/`token`/`operator`) → `./cloud-sync.json`; env `SPOILAGE_WEB_URL`,
  `SPOILAGE_ACTOR`, `SPOILAGE_DEVICE`. `cloud_sync_now` sends local entries
  with `base_fields`/`legacy_id` + tombstones, applies returned cloud rows
  with per-row guard, removes cloud-deleted local rows, clears acknowledged
  tombstones, records `last_cloud_sync_at`/`last_cloud_sync_result`. Desktop
  app (`spoilage_app.py`) now does D1 push+pull first then GitHub backup:
  dirty pushes on background tick (~5 s debounce; tick 15 s), clean periodic
  pull every 15 s (initial tick ~3 s) so web edits appear without restart,
  refreshes table on local changes, logs summaries/conflicts, clears dirty
  when no GitHub backup is configured, and final exit sync includes D1 +
  backup. CLI `--sync` runs D1 sync then GitHub backup and reports counts.
  **Service worker** shell cache bumped v10 → **v11** and switched to
  **network-first** (cache offline fallback) so online devices pick up new
  shell assets immediately after deploys; offline production reload verified
  (`title: Spoilage Tracker`, offline banner, cached shell).
  **Production repair performed:** ran `spoilage_cli.py --sync` against
  production — D1 row 1 Colby Jack thrown_away 24/24 (remaining 0), row 2
  Blue Eggs thrown_away 12/12 (remaining 0), pulled web-only row 3 Colby
  Jack (expires 2027-01-14, qty 12) into desktop local DB; second sync
  up-to-date (0 changes, 3 cloud entries); GitHub data repo backup updated
  (sync commits at 06:17 & 06:20 UTC). Current deployed Worker version:
  `redacted-id` (supersedes
  `redacted-id`). Tests: Python `test_spoilage`
  32/32 (new fake-cloud push/pull/base_fields conflict/cloud delete/local
  tombstone/guard + config resolution); Node `npm test` 28/28 (+ mapEntry
  client_key/thrown/remaining). Verified local wrangler-dev integration
  `SPOILAGE_CLOUD_SYNC_INTEGRATION_OK`: real client↔Worker create, web row
  pull, local edit push, thrown_away conflict cloud-wins reported, per-field
  non-conflict merge (cloud qty + local location/thrown), web delete pull,
  desktop delete tombstone push, legacy adoption (no duplicate), errors +
  `sync-spoilage` activity. Production verification: `/spoilage/` shell v11,
  app/style hashes match deploy, `/api/expirations` returns thrown/remaining
  values above; offline reload served cached shell.
- **Product fields, stock split, audit highlights, Anomalies, mobile compact/Table mode** (2026-12-19) —
  Product model now `vendor` (from `manufacturer`), numeric `srp` + `cost`,
  `shelf_stock` + `back_stock` (from `lowest_price` + `serving_size`); removed
  `color`, `currency`, `model`, `highest_price`. Main table shows SRP + Cost
  (Status, UPC/EAN, Product, Brand, Category, Size, SRP, Cost, Qty, Last
  scanned). D1 migration `0008_product_fields.sql` applied remote after a
  3.7 MB pre-migration export (`scratch/prod-backup/pre-0008.sql`); production
  counts stayed 1,200 active / 1,220 total units, all 1,200 splits matched
  (shelf 1,220/back 0), 162 SRP values migrated. Desktop opens legacy SQLite
  with a `backups/<stem>-pre-fields.db` backup + in-place migration. Both apps
  warn in the edit window when `shelf_stock + back_stock != quantity_on_hand`
  (recount prompt, live as fields change); SRP/Cost numeric validation and
  whole-number stock validation. Audit catalog highlights newly added rows
  green and unscanned catalog rows amber only while active; Anomalies button
  opens a popup of just new + missing items with per-DB reset (marks persisted
  per DB in `localStorage`). Mobile inventory cards compacted to 3 rows
  (~69–81px vs previous tall cards); added Cards/Table toggle; Table mode is
  read-only horizontally/vertically scrollable with all 10 columns and
  heading-click sort, hiding checkboxes/inline selects/row editor/toolbar
  add-edit controls. Worker deployed
  `redacted-id`; shell cache bumped to
  `spoiled-rotten-shell-v15`. Verified local desktop+mobile+wrangler-dev
  browser flows (zero CSP violations), local D1 migration, production D1
  schema/count query, production asset contents (`pfSrp`, `pfCost`, `pfVendor`,
  `anomaliesBtn`, `mobileTableBtn`, shell v13). Tests: `npm test` 36/36,
  `test_inventory` 111/111, `test_spoilage` 32/32. Docs updated in both repos.
  Latest deployed Worker `redacted-id` (audit fixes).
  D1 production snapshot now 7 DBs / 1,200 active / 1,197 unique UPCs / 16
  active expirations (102 units, 7 thrown; 6 soft-deleted).
- **Multi-select + bulk re-lookup (desktop and web)** (2026-12-18) —
  Desktop scanner: `_selected_codes()` returns every selected Treeview row in
  screen order; `↻ Re-lookup` (`_refresh_selected()`) queues **all** selected
  rows onto the per-database FIFO lookup queue (summary log `Queued N
  product(s) for re-lookup`, skips/reports already-queued rows). Live Mode
  now queues re-lookups on the live worker with `action:"relookup"`,
  `_live_relookup_codes` dedupe, and `relookup` result events instead of
  blocking the Tk thread; `_queue_refresh()` returns bool and supports quiet
  bulk use. `TestBulkRelookup` covers screen-order selection, all-rows
  queued, already-queued summary, empty-selection hint, and live queue FIFO →
  `test_inventory` **106/106** at the time (**111/111 now** after the
  2026-12-19 product-field/migration/stock-warning/audit-hardening tests; clean under
  `-W error::ResourceWarning`).
  Web `/inventory/`: selection checkboxes in each Status cell, tri-state
  select-all-visible header checkbox, Ctrl/Cmd-click toggle, Shift-click range
  (20px touch checkboxes on mobile), toolbar admin-only **↻ Re-lookup
  selected** (`#relookupBtn`, count label, busy state) loops selected rows
  sequentially through `POST /api/inventory/relookup`, updates each row, and
  reports found/no-match/error counts; **Edit product…** requires exactly one
  selection; **Delete** handles single or bulk selected rows. Selection
  persists across re-renders/auto-refresh and clears on DB switch/logout.
  Browser-verified locally and on production (CSP active, zero violations):
  checkboxes + Ctrl/Shift range + select-all, two selected rows produced two
  sequential relookup calls and updated titles (`localhost` + production
  Worker); mobile card layout checkbox/toolbar checked. Asset hashes for
  `/inventory/app.js`, `/inventory/style.css`, `/inventory/`, `/camera-scan.css`,
  `/sw.js` match local. Deployed Worker version:
  `redacted-id` (supersedes
  `redacted-id`). Docs updated (barcode-inventory
  README/HANDOFF, spoilage-tracker README/web README/HANDOFF). Also on
  2026-12-19 UTC: legacy `admin` password rotated via Worker `APP_PASSWORD`
  secret and verified by production login; Boone promoted to admin and Novi
  added as admin (both D1, forced first-login password change; docs updated
  to 5 admin users, commit `75c4f23`).
- **Security hardening + repo audit** (2026-12-18) — Worker responses now add
  `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy` (`camera=(self)`) and a
  `Content-Security-Policy` (`script-src 'self' 'wasm-unsafe-eval'` for the
  vendored ZXing WASM decoder; inline styles allowed; same-origin API;
  images self/data/blob/https; media self/blob/data). Because Workers Static
  Assets serve matching files directly unless `run_worker_first`, static
  responses get the same headers from `web/public/_headers` (the Worker
  `withSecurityHeaders` wrapper covers `/api/` responses and the 404
  fallback); `_headers` itself returns 404. Service worker now bypasses
  `/cdn-cgi/` as well as `/api/` so Cloudflare challenge scripts are never
  cached. Verified locally and on production: `/spoilage/`, `/inventory/`,
  `/spoilage/app.js`, `/sw.js`, `/camera-scan.js` and `/api/health` all carry
  the headers; mobile iPhone browser with CSP active decoded a real EAN-13
  WASM image to `036000291452` (`Whole Milk · Lactaid · Milk · Dairy`),
  opened the delivery dialog, played the single 1760 Hz ding (`osc=1`), and
  reported zero CSP violations; `/sw.js` + `/camera-scan.js` hashes match
  local; unauth `/api/expirations` still 401. Also fixed Python `HTTPError`
  response-body leaks in `barcode-inventory/inventory_db.py` (404 providers +
  `lookup_chain` catch), `cloud_sync.py`, and `spoilage_sync.py` so
  `python3 -W error::ResourceWarning -m unittest` is clean (barcode 101 /
  spoilage 32 tests pass); local empty test database files quarantined (6 real
  databases remain, matching D1 1,130 products); `.dev.vars` set mode 600;
  data repo README corrected (7-day report, Actions minute caveat) and local
  data repo fast-forwarded to the latest sync snapshots. Docs stale lines
  fixed (stray README line, "future daily-email" wording, D1 counts, named
  accounts). Latest deployed Worker version:
  `redacted-id` (supersedes
  `redacted-id`).
- **Camera scan audible ding** (2026-12-18) — camera-based scanning now plays
  a short single-tone Web Audio chime on every accepted UPC (in addition to
  the existing vibration), addressing phones where vibration alone was the
  only feedback. In `web/public/camera-scan.js`: `ensureAudioContext()`
  creates and resumes a shared `AudioContext` synchronously inside
  `CameraScanner.open` from the camera-button tap (and on overlay
  `pointerdown`), so the sound is unlocked on iOS Safari even after the async
  camera-permission prompt; `playBeep()` creates one short sine oscillator
  (1760 Hz for 0.14 s with a soft exponential gain envelope, peak ~0.12) and
  cleans up on `ended`; it is a safe no-op when Web Audio is unavailable.
  `playBeep()` is called once per `acceptCode` (before vibration) in both
  single and continuous modes, so spoilage scans and inventory scans each
  ding; same-code detections while the barcode stays in frame are rejected
  before `acceptCode` and do not repeat beep; the next new UPC beeps again in
  continuous mode. API adds `CameraScanner.playBeep`. Tests:
  `camera.test.mjs` fake-`AudioContext` test verifies exactly one sine
  oscillator at 1760 Hz, context resume/unlock, and no-Web-Audio no-op →
  `npm test` **33/33** at the time (**36/36 now** with session tests). Browser
  verification with real iPhone touch
  emulation + real WASM EAN-13 decode (`036000291452`) + trusted tap on the
  camera button: single oscillator at 1760 Hz, no errors, delivery modal
  opened. Production `/camera-scan.js` hash matches local and contains
  `playBeep`; latest deployed Worker version:
  `redacted-id` (supersedes
  `redacted-id`). Docs (README, web README, HANDOFF)
  updated.
- **Mobile web camera barcode scanner + mobile UI redesign (web only)**
  (2026-12-18) — both `/spoilage/` and `/inventory/` now expose a
  **Scan with camera** button **only on mobile browsers** (Android/iOS UA,
  iPadOS `Macintosh` + touch, `userAgentData.mobile`). Desktop detection
  removes `#cameraScanBtn` from the DOM and none of the `body.is-mobile` CSS
  applies; desktop tables/toolbars/modals/desktop Python apps were not
  changed. Implementation:
  - **`web/public/camera-scan.js`** (shared classic script, UMD-testable):
    `isMobileDevice`, `isIOS`, `normalizeCode`, `formatError`, `canUseCamera`,
    `CameraScanner.open/close/isOpen/setFeedback`. Overlay DOM injected on
    demand: fixed full-screen `<video playsinline autoplay muted>` with
    `facingMode: ideal environment` + ideal 1920×1080 (falls back to
    `{video:true}`), centered rounded viewfinder + animated scan line, corner
    brackets, status/last-scan/count, top X + Done/Cancel, optional **Light**
    (torch via track capabilities/applyConstraints) and **Flip camera**
    (enumerateDevices >1), Escape close, privacy note. `getUserMedia` is
    called synchronously from the click gesture (iOS Safari requirement);
    HTTPS/localhost guard; `NotAllowedError`/`SecurityError` recovery panel
    with iPhone/iPad + Android permission steps, in-app-browser advice and
    **Try again**; busy/missing/overconstrained/unsupported messages; errors
    stop the stream and leave manual entry available. Closing stops all
    tracks, clears `srcObject`, removes overlay, releases scroll lock.
  - **Decoding:** ROI mapped from the viewfinder rect through `object-fit:
    cover` into a ≤1280px offscreen canvas every ~120 ms. Uses native
    `BarcodeDetector` when available with supported formats (Chrome/Edge
    Android), else lazily loads self-hosted **`web/public/vendor/
    barcode-detector.js`** (barcode-detector 3.2.6 IIFE) +
    **`zxing_reader.wasm`** (zxing-wasm 3.1.9 reader, 937 KB, ZXing-C++ WASM)
    with `prepareZXingModule({overrides.locateFile})` pointing at
    `/vendor/zxing_reader.wasm` — covers iOS Safari/Firefox; licenses copied
    to `public/vendor/LICENSE-barcode-detector.txt` and
    `LICENSE-zxing-wasm.txt`. Formats:
    UPC-A/E, EAN-13/8, Code128/39, ITF. `normalizeCode` strips spaces, accepts
    6–24 digit retail values, and converts EAN-13 `0…` values to 12-digit
    UPC-A (reference DB convention); nonnumeric/non-retail ignored. Raw frames
    stay on-device; only barcode goes through existing flows.
  - **App wiring:** `spoilage/app.js` single-scan → closes overlay then
    `handleCode(code)` (delivery/inventory-check modal; permission + in-flight
    lookup checks); `inventory/app.js` continuous mode for normal/Audit
    catalog → `enqueueScan(code)` normal queue/outbox, overlay stays with
    `notice()` feedback mirrored via `CameraScanner.setFeedback`; Audit
    inventory is single-scan then units popup. Same code is not re-accepted
    while it stays in the frame (`acceptedCode` held until absent for 0.9 s;
    1.5 s per-code cooldown), different codes accepted immediately; scan
    counter + vibration where supported. Mobile auto-focus of `#scanInput` is
    skipped via `focusScanInput` so the keyboard does not cover the scan CTA.
  - **Mobile UI redesign** (`web/public/camera-scan.css`, `body.is-mobile`
    only; camera button has `hidden` by default and CSS also hides it on
    desktop): sticky compact header with nav pills/stats/account links;
    scanner card (segmented mode toggle → full-width blue **Scan with camera**
    → manual input+Enter → hint); search + mobile sort row
    (`#mobileSortSelect`/`#mobileSortDirBtn` shared `sortCol`/`sortDesc` state,
    populated from `COLUMNS`); stacked two-column table cards for
    `#entriesTable` (status/expires → product → brand/category → stock/
    location → source/logged → UPC; inventory status/qty → title → brand/size
    → category select → UPC/last scanned — superseded 2026-12-19 by the compact
    3-row cards showing Status/Product/Qty, Brand/Size, Category/SRP/Cost, plus
    mobile Table mode; desktop cell color overrides and
    data-labels) instead of a 940px table; fixed bottom action bar
    (`toolbar-actions` solid backdrop, horizontally scrollable/snap,
    high-contrast enabled/disabled); bottom-sheet modals with single-column
    fields and 16px inputs; audit/DB controls phone-sized; login card; safe
    area insets; `viewport-fit=cover` +
    `mobile-web-app-capable`/`apple-mobile-web-app-*` meta; stats grammar
    (`1 unit`/`1 entry`). Desktop CSS unchanged.
  - **Service worker v13 (formerly v12):** `spoiled-rotten-shell-v15` network-first shell now
    pre-caches `/camera-scan.js`, `/camera-scan.css`,
    `/vendor/barcode-detector.js`, `/vendor/zxing_reader.wasm` so the scanner
    and WASM decoder work offline. No Worker JS/routes or D1 migration
    changed (static assets only + `index.html` links/scripts/meta/buttons).
  - **Verification:** Node `camera.test.mjs` 4 new tests (Android/iPhone/
    iPadOS/Firefox/desktop detection, EAN13→UPC12 normalization, permission/
    busy/missing copy, API surface) → `npm test` **32/32**. Local wrangler +
    D1 browser checks in emulated iPhone/Android (390×844) and Linux desktop
    (1280×900): real EAN-13 PNG decoded via the vendored WASM path to
    `036000291452` and via a mocked native BarcodeDetector; spoilage delivery
    modal and inventory-check modal opened; camera Cancel closes; permission-
    denied panel shows iOS steps + Try again; inventory continuous mode
    incremented Whole Milk qty once while held 2.5 s (status `… qty 1`),
    Done closed overlay; desktop removes button, hidden mobile sort, tables
    remain `<table>` 940px min-width. Production (mobile iPhone UA, logged
    out login page): `body.is-mobile`, `#cameraScanBtn` present/unhidden,
    direct overlay test decoded EAN-13 → `036000291452` using production WASM,
    service worker installed `spoiled-rotten-shell-v15` containing camera +
    vendor assets, offline reload served cached shell/login; production
    desktop UA: button absent on both apps, tables unchanged. Deployed Worker
    version: `redacted-id` (supersedes
    `redacted-id`).
- **Audit catalog mode toggle** (toolbar `Audit catalog` button):
    `state.auditMode` is captured as `audit:true` on each queued scan. Server
    `handleScan` returns `audit:{ignored:true,added:false}` without touching
    qty/timestamps/lookup/queue when the UPC is an active row in that DB;
    otherwise it saves the new placeholder qty 1 + queues lookup and returns
    `audit:{ignored:false,added:true}`. UI shows `Audit: <upc> already in
    <db> — ignored (qty unchanged)` for ignored scans, updates/enqueues new
    ones normally, persists audit mode across DB switch/new DB, and handles
    offline audit via local cache check + outbox with `audit:true`.
  - **Audit inventory mode toggle** (toolbar green `Audit inventory` button,
    mutually exclusive with Audit catalog): scanning an existing product opens
    `#inventoryAuditModal` asking only Units on hand (prefilled, selected).
    Enter/Save commits absolute `quantity_on_hand` through
    `PATCH /api/inventory/products/:upc?db=` with `op_id` (optimistic local
    update + offline outbox fallback); a 5-second timer auto-saves and closes;
    input keydown detects a rapid scanner burst (>=8 digits, 80ms gaps),
    restores the user's figure, saves current value, and opens the next item's
    popup (`commitInventoryAudit("scan", nextCode)` then `enqueueScan`);
    unknown UPCs show add-via-Audit-catalog notice; mode persists across DB
    switches; popup clears on `closeModal`/logout. Verified local browser +
    live production temp-DB round trip; cache bumped to shell v5.
  - **Inline category dropdown in every table row** (change/clear saves
    immediately via `PATCH /api/inventory/products/:upc?db=`; stops row-click
    propagation so render doesn't destroy it; offline queued).
- **Spoilage web app** (`/spoilage/`): scanner bursts → 2-field expiry modal
  (date + stock) → D1; status table, source filter, report, export.
- **Offline / local device backups:** both web apps are PWAs — `/sw.js`
  shell cache (`spoiled-rotten-shell-v15`, network-first online + cached
  offline fallback, camera/vendor assets pre-cached), localStorage state snapshots
  (`spoilage_local_cache_v1`, `spoilage_catalog_v1`,
  `inventory_local_cache_v1`) and outbox queues
  (`spoilage_outbox_v1`, `inventory_outbox_v1`) via shared `/outbox.js`
  replayed with idempotent `op_id` when online. Logging out clears that
  device's cache/outbox.
- **Sync endpoints ready:** `GET /api/sync/changes?since=<rev>` (all tables
  incl. tombstones), `POST /api/sync/inventory` bulk upsert, idempotent ops
  (`op_id` body or `X-Op-Id`); bearer `SYNC_TOKEN` works on API alongside
  cookies. `scripts/push_inventory.py` uploads local DB snapshot.
- **Desktop sync (barcode-inventory):** the barcode-inventory desktop app now
  runs a background local-mode adapter (`cloud_agent.py` in that repo,
  2026-12-18) against these existing endpoints: incremental change-feed
  auto-pull into its local SQLite databases (additive additions, refresh of
  cloud-tracked rows, tombstones only for cloud-tracked rows), additive push
  of local-only databases/categories/products, and a persistent op-id outbox
  replaying local scans/edits/quantity sets/deletes (plus Live Mode and
  manual Sync Data). No Worker or D1 schema change was required. The
  `spoilage-tracker` desktop app (`spoilage_sync.py cloud_sync_now`) now
  talks to D1 through `POST /api/sync/spoilage` for two-way entry parity
  (client_key/base_fields merge, tombstones, periodic pulls) and still uploads
  the GitHub snapshot backup after D1 sync. The daily email runs from the D1
  endpoint with the data-repo snapshot SMTP fallback.

## Deploy / verify

```bash
cd web
npx wrangler login
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0001_init.sql                     # once
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0002_inventory.sql                # once
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0003_inventory_queue.sql          # once
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0004_users_attribution_conflict.sql # once
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0005_field_conflicts_device_labels.sql # once
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0006_stage_one_improvements.sql # once
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0007_thrown_away.sql # once
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0008_product_fields.sql # once
SYNC_TOKEN=... python3 scripts/push_inventory.py --url https://spoiled-rotten.date
npx wrangler deploy
```

Secrets (Worker): `APP_PASSWORD`, `SESSION_SECRET`, `SYNC_TOKEN`, `CRON_SECRET`,
`DAILY_EMAIL_TO`; installed `BREVO_API_KEY` (Brevo v3 API key `xkeysib-…`, NOT
the SMTP-only `xsmtpsib-…` key which returns 401). Vars: `STORE_TZ`,
`REPORT_DAYS` (now `"6"` = 7-day coming week), `RED_FLAG_UNITS` (`"12"`),
`DAILY_EMAIL_FROM`, `DAILY_EMAIL_SUBJECT_PREFIX`. Domain
`spoiled-rotten.date` is authenticated in Brevo (dual DKIM CNAMEs, Brevo
code, DMARC, SPF live in Cloudflare DNS); D1 daily email verified end-to-end.
Don't commit `.dev.vars`, `seed.sql`, `.brevo-api-key`,
`.cloudflare-dns-token`, or any credentials. Worker routes/custom domains:
`spoiled-rotten.date`, `www.spoiled-rotten.date`; `workers_dev = false`.
Current deployed Worker version (code-audit hardening + product fields +
stock split + audit highlights/Anomalies + compact mobile cards/Table mode +
multi-select + bulk re-lookup + security headers + single-tone camera scan ding
+ mobile camera scanner + mobile web redesign + network-first shell v13):
`redacted-id` (supersedes
`redacted-id`; D1 migrations 0005, 0006, 0007, and
0008 applied remote; pre-0008 export backup kept in scratch).
Tests: `cd web && npm test` (Node built-in test runner, 69 tests) plus
`python3 -m unittest test_spoilage` (32) and
`python3 -m unittest test_inventory` (111). Production verification after
deploy: `/api/health` 200 with HSTS/CSP/XCTO/XFO/Permissions headers;
`/api/inventory/queue/drain` GET with token → 405, unauthenticated → 401;
`/api/products/%E0%A4%A` with token → 400 bad encoding; `/api/session`
unauthenticated → `{authenticated:false}`; `/inventory/app.js`,
`/spoilage/app.js`, `/sw.js` SHA-256 match local (`csvCell` guard present).
Earlier browser verification: asset hashes for `/inventory/app.js`, `/inventory/style.css`,
`/inventory/`, `/camera-scan.css`, `/sw.js` match local; production browser
(admin login, CSP listener active) selected 2 rows via checkboxes, saw
`↻ Re-lookup selected (2)`, stubbed fetch confirmed 2 sequential relookup
calls and updated titles, zero CSP violations; static `/spoilage/`,
`/inventory/`, `/spoilage/app.js`, `/sw.js`, `/camera-scan.js` and
`/api/health` all carry HSTS/CSP/XCTO/XFO/Referrer/Permissions-Policy headers;
`_headers` 404s; CSP-active mobile camera WASM decode + single 1760 Hz ding +
delivery modal verified locally with zero CSP violations; unauth API still
401; D1 active products 1,200 (7 DBs: Cheese Kraut 111, Chips 320, Dairy 329,
Default 2, Crackers cookies 269, Dips dinners deserts 100, Register 69),
reference view 1,197 unique UPCs, 16 active expirations (102 units, 7 thrown,
6 soft-deleted); users 5 (legacy admin, zack, boone, ira, novi — all admins).
`client_key` is actively set (desk-… on desktop, legacy adoption preserved
ids 1/2; row 3 uses cloud:3). Post-0008 product fields verified via D1 query
and local/desktop migration test; production assets contain the new field/
anomaly/mobile-table controls and shell cache v13.

## Files that matter

| Path | Purpose |
|---|---|
| `spoilage_db.py` | local reference reader + `SpoilageStore` SQLite (`spoilage.db`) |
| `spoilage_app.py` / `spoilage_cli.py` | desktop Tk GUI / CLI |
| `spoilage_mail.py` / `spoilage_sync.py` | Brevo SMTP email + D1 two-way spoilage sync + GitHub data-repo backup |
| `web/src/index.js` | Worker router + cookie login |
| `web/src/util.js` | dates, quantities, sync revision, auth, op cache |
| `web/src/spoilage.js` | expiry + reference catalog handlers (`queryReport` shared with daily email) |
| `web/src/daily_email.js` | D1 7-day report text/HTML (color-coded + red flags) + Brevo HTTP email; admin recipient list + send-now endpoints |
| `web/scripts/setup_brevo_domain.py` | Brevo domain auth + Cloudflare DNS setup script (credential files git-ignored) |
| `web/src/inventory.js` | inventory databases/categories/state |
| `web/src/inventory_products.js` | scan/edit/delete/relookup + lookup-queue drain/status |
| `web/src/lookup.js` | provider chain + inference/measures |
| `web/src/catalog.js` | generated 60 categories + 66 rules |
| `web/src/sync.js` | change feed + bulk import |
| `web/src/copos_sim.js` | CoPOS simulator API (items/categories/locations/meta/counts/sales/reports/exports/imports, read-only app source) |
| `web/src/copos_bridge.js` | CoPOS bridge API (cloud catalog, field-selective safe item import, counts preserving shelf/back split) |
| `web/src/copos_app_source.js` | read-only derived CoPOS view over cloud inventory catalog for simulator SOURCE=app |
| `web/public/index.html` | landing (includes CoPOS Area card) |
| `web/public/spoilage/`, `web/public/inventory/` | app UIs (nav links include CoPOS area) |
| `web/public/co-pos/` | portal + simulator + bridge pages, shared auth and stdlib codecs (`format.js`, `plan.js`, `xlsx.js`, `zip.js`) |
| `web/public/sw.js` | service-worker shell cache (`spoiled-rotten-shell-v51`, network-first online + cached offline fallback; skips `/api/` + `/cdn-cgi/`; pre-caches camera + vendor decoder/WASM + `/co-pos/` portal/CSS) |
| `web/public/_headers` | static-asset security headers (HSTS, CSP, XCTO, XFO, Referrer/Permissions-Policy) for Workers Assets responses |
| `web/public/camera-scan.js`, `web/public/camera-scan.css` | shared mobile camera scanner overlay + `body.is-mobile` mobile UI redesign |
| `web/public/vendor/` | self-hosted `barcode-detector.js` ponyfill + `zxing_reader.wasm` (+ third-party licenses) |
| `web/migrations/0001_init.sql` ... `0008_product_fields.sql` | D1 schema: init/inventory/queue/users+conflict/per-field metadata+device/stage-one location+entry_mode+report_recipients/thrown_away (`expirations.client_key` from 0001 now used for desktop↔D1 sync) |
| `web/public/outbox.js` | shared offline outbox queue + device-label helper (classic script) |
| `web/tests/` | Node tests (`npm test`, 69 tests): fields conflicts, lookup mapping/parity, offline outbox, stage-one report/recipients, thrown-away remaining, mapEntry sync fields, session cookies, camera mobile detection/normalization/error copy/Web Audio ding, inventory all-databases state, data-quality report/preview rules + handlers |
| `web/scripts/push_inventory.py` | local databases → cloud snapshot |

## Key behaviours / pitfalls

- D1 `reference_products` is a view over `inventory_products`; spoilage labels
  and product lookups depend on active inventory DBs and their sort order.
- Worker API auth accepts session cookie OR Bearer `SYNC_TOKEN`; `/api/session`
  returns authenticated true for bearer too. Mutation ops dedupe by `op_id` in
  `sync_ops`; offline outbox relies on the op id living in the request body.
- Offline queue only queues records the client applies locally first; logging
  out clears cache/outbox so an offline reload cannot bypass login afterwards.
- Inventory lookup queue is persisted in D1 per database (`inventory_lookup_queue`,
  `UNIQUE(db_slug, upc)`). Never clear it on database switch; scans save the
  placeholder before queueing; drain is strict FIFO across jobs and skips
  orphan/deleted rows. Scan `ctx.waitUntil` drains one; UI poll drains up to 2.
  Shared `runScheduledTask(env)` is called by the native `scheduled()` handler
  and by public-but-secret-protected `GET/POST /api/run-cron`
  (`Authorization: Bearer <env.CRON_SECRET>`, timing-safe compare, returns
  `{ok, triggered, task}` after `ctx.waitUntil`). Because Cloudflare cron
  schedules require a one-time `workers.dev` subdomain on this account, the
  private `spoilage-tracker-data` repo runs
  `.github/workflows/lookup-queue-drain.yml` every 5 minutes (plus manual
  dispatch) to POST `/api/run-cron` with its `CRON_SECRET` Actions secret;
  the same secret is set on the Worker (`wrangler secret put CRON_SECRET`).
  Verified local + live (401 wrong/no token; 200 trigger; live drain enriched
  rows) and workflow run `50177316149` succeeded. `[triggers]` stays out of
  `wrangler.toml` until a workers.dev subdomain exists; cron-job.org or any
  1-minute external scheduler can use the same URL/Bearer header.
- Service-worker cache name must be bumped when static app files change, else
  old JS can stick in browsers; bump and reload/refresh caches when testing.
- Scanning in browsers needs page focus (HID keyboard-wedge bursts + Enter),
  and the web app treats modal `<select>` clicks specially so row-click
  re-render doesn't close a category dropdown.
- Daily email now calls the D1 Worker endpoint (`/api/run-daily-email`,
  `src/daily_email.js`, Brevo HTTP API) from the data-repo GitHub Actions
  workflow, with automatic fallback to the old snapshot SMTP path if the D1
  endpoint is unavailable/unconfigured. `BREVO_API_KEY` is installed on the
  Worker and the `spoiled-rotten.date` domain is authenticated in Brevo
  (CNAME DKIMs at `brevo1/2._domainkey`, `brevo-code` + SPF TXT at root,
  DMARC at `_dmarc` via Cloudflare DNS); production dry-run + real send both
  succeeded (real send delivered/opened). Workers cannot use SMTP; use Brevo
  v3 HTTP API with `xkeysib-…` API key (`xsmtpsib-…` SMTP key returns 401).
  `?dry=1` previews; workflow_dispatch `dry_run=true` tests safely. Domain
  auth setup used local credential files `.brevo-api-key` and
  `.cloudflare-dns-token` (never commit; `.gitignore` updated); note Brevo's
  create-domain body is `{"name": …}` and new configs use CNAME DKIM records
  (`dkim1Record`/`dkim2Record`), handled by `setup_brevo_domain.py`.
- Never commit real SMTP/API creds; `spoilage-mail.json`/`spoilage-sync.json`/
  `.dev.vars`/`seed.sql` are ignored. Verify credentials stayed out of diffs.

- **Documentation / feature lists (2026-12-19):** every README in the five
  repos (`barcode-inventory`, `spoilage-tracker`, `spoilage-tracker/web`,
  `spoilage-tracker-data`, `copos-bridge`, `copos-sim`, plus
  `copos-bridge/samples`) now starts with a concise **Features** list;
  READMEs and HANDOFFs were re-audited against the current code (product
  fields, stock split warning, audit highlights/Anomalies, mobile cards/Table
  mode, shell v13, migration 0008, Worker `redacted-id`,
  tests 111/32/36 and CoPOS 29/38). `spoilage-tracker-data` gained
  `HANDOFF.md` (it previously had no handoff document). Superseded by the
  per-user Undo changes feature above: shell v14, migration 0009, Worker
  `redacted-id`, tests 115/35/41.

## Next steps / ideas (current)

- Stage one spoilage improvements completed 2026-12-18: Delivery check-in +
  Inventory check modes, admin D1 report recipient list + Send email button
  (cloud), 7-day coming-week report with red-flag notices for large quantities
  expiring in 3-4 days, red/orange/yellow table color codes and color-coded
  HTML weekly email tables. **Stage 3a (later):** once inventory is current,
  flag slow-movers / high-spoilage items using the entry history.
- Brevo domain auth + D1 daily email are done (2026-12-18): domain verified/
  authenticated, Worker `BREVO_API_KEY` installed, dry-run + real send
  verified delivered/opened. Local `.brevo-api-key`/`.cloudflare-dns-token`
  remain for re-running `setup_brevo_domain.py` if DNS ever needs re-checking.
- Mobile camera barcode scanner + mobile web redesign done (2026-12-18,
  web-only); PWA install manifest/icons, structured per-device changelog,
  per-field recent-editor hints remain nice-to-haves.
- Keep refactoring lookup/category rule parity between Python and JS; run
  `cd web && npm test` and both Python suites when touching rules.
