# Spoiled Rotten — cloud apps (Cloudflare Worker + D1)

One Cloudflare Worker + D1 backend serving two apps on **https://spoiled-rotten.date**:

| URL | App |
|---|---|
| `/` | landing page linking both apps (shared login session) |
| `/spoilage/` | **Spoilage Tracker** — expiration-date & incoming-stock log; Delivery check-in + Inventory check modes, thrown-away popup with strikethrough rows and remaining stock, color-coded 7-day week report with red flags, admin report recipients + Send email, **Undo changes…** per-user last-10 multi-select query modal, mobile browser gets camera barcode scanner + mobile card/bottom-sheet layout |
| Shared workflow UI | **Inbox / Tasks / Users** header actions on both `/inventory/` and `/spoilage/` (`public/workflow.js` + `workflow.css`): unread badge, assignable tasks with notes and `@mentions`, activity feed, admin user/role/email/per-aisle permission editor; restricted users see only assigned aisles. |
| `/inventory/` | **Barcode Inventory** — labeled aisle databases, scanner (including phone camera on mobile browsers), per-database persistent lookup queue, SRP/Cost/Vendor fields + shelf/back stock split with recount warning, Audit catalog (green new / amber unscanned rows) & Audit inventory modes (own toolbar row), Anomalies popup, **Undo changes…** per-user last-10 multi-select query modal, **All databases** read-only combined view (Database column, combined stats, search/sort/export), **checkbox-only selection**, **multi-select bulk +1/−1 quantity, Move to another aisle database + discontinued changes, delete and re-lookup**, **Manage categories…** rename/delete dialog, product edit modal with **Save changes** (stay open) and **Save & close**, **Data quality…** report modal (duplicate UPCs, missing vendor/cost/category, GS1 validation, keeper fill / move / confirm-remove guided actions, bulk enrichment source+fields+scope preview/apply that never overwrites existing values), Sync Data modal (additive push/pull/merge or local wipe & refresh), 30s multi-user auto-refresh, online lookup, inline category picker on laptop; compact phone cards (plain-text category) + read-only scrollable Table mode |
| `/api/*` | REST API, auth, and sync endpoints |

Both apps share one password session (`APP_PASSWORD` Worker secret), one D1
database, and one reference catalogue: products added in `/inventory/` are
immediately visible to `/spoilage/` through the `reference_products` view.

## Features

- **Shared multi-user cloud backend** — one Cloudflare Worker + D1 at `spoiled-rotten.date` with authenticated admin / manager / staff / read-only roles and per-aisle none/read/write/manage permissions.
- **`/spoilage/`** — delivery and inventory-check modes, thrown-away tracking with strikethrough, status list, 7-day color report with red flags, recipient management and immediate email.
- **`/inventory/`** — labeled aisle databases + read-only **All databases** view, scanner and persistent per-database lookup queue, online enrichment and category inference, checkbox-only multi-select bulk actions (+1/−1 Qty, **Move to:** another aisle database with optional Discontinued change, Delete, Re-lookup selected), a **Manage categories…** rename/delete dialog mirrored with the desktop app, and **Data quality…** reports + enrichment previews (duplicate UPCs, missing vendor/cost/category, GS1 validation, keeper fill, move/remove guided actions, cross-aisle or external lookup source per batch, field/database scope, never overwrites existing values).
- **Multi-user workflow (both apps, shared backend)** — roles admin / manager / staff / readonly plus per-aisle none/read/write/manage assignments (admin all aisles; `users.aisles_restricted=0` preserves legacy role defaults until restricted). Assignable tasks (counts, markdowns, aisle resets, receiving, custom; open/in_progress/blocked/done; low/normal/high/urgent; assignee, aisle, UPC, due date, description) with claim/unclaim, staff status updates on assigned tasks, task notes + `@username` / `@"Display Name"` @mentions, admin user/email/notification editor, shared **Inbox** (unread-default list with Show read toggle; task assignments/updates/comments, mentions, edit conflicts; finished/deleted-task notifications auto-clear) + aisle-filtered **Activity**, explicit **Finished tasks** / **All tasks** filters + one-click Finished/Back-to-active toggle for completed work, **Aisle reset** task type (`planogram_reset` internal key), optional per-user Brevo email via the Worker. Server authority: `src/workflow.js` + per-aisle filters in state/data-quality/activity/history/queue/sync and write routes; shared UI `public/workflow.js` + `public/workflow.css` is loaded on both apps; desktop parity uses `workflow_client.py` + `workflow_ui.py` (**Workflow…** button, named-user sign-in cached in git-ignored `workflow-session.json` mode 0600, no password storage, last-known identity offline fallback).
- **Price batches (web + desktop parity)** — admin/manager **Price batches** workbench stages SRP/Cost changes per aisle product (manager writes only accessible aisles): draft header (title/effective date/note), lines with title/base/new/prev SRP+Cost snapshots, draft add/remove with `base_rev` CAS, admin approve (no date → approved/ready; future date → scheduled), due scheduled batches auto-apply lazily on GET and via `runScheduledTask` cron, manual apply blocked before effective date, apply writes only entered price fields (preserves other product fields/rev bump), rollback restores prev values and skips lines whose product changed since apply (conflict result). No CoPOS reads/writes yet — designed for future bridge translation. Tests in `tests/price-batches.test.mjs`. Web `public/price-batches.js/.css`; desktop shared `price_batches_ui.py` + WorkflowClient methods + **Price batches…** button in WorkflowWindow.
- **Clean CoPOS adapter contract** — field mappings, file templates, synthetic fixture packs, backups/ledger/restore contract live in [`copos-bridge/docs/ADAPTER_CONTRACT.md`](../../copos-bridge/docs/ADAPTER_CONTRACT.md) (GitHub: https://github.com/Punkmaxxx/copos-bridge/blob/main/docs/ADAPTER_CONTRACT.md); desktop bridge owns the backup ledger/Restore GUI+CLI, web `/co-pos/` docs link there.
- **Product fields** — Vendor, SRP, Cost, Shelf stock, Back stock and Discontinued; edit-window recount warning when the stock split does not match quantity on hand; discontinued products stay in the catalog (and sync/export) with a row badge and a details checkbox.
- **Audit catalog** — green highlights for newly added items, amber for unscanned catalog items, and an Anomalies popup; plus Audit inventory and bulk re-lookup/delete/quantity/category actions.
- **Category management** — **Manage categories…** lists categories with usage counts for the current database; Rename (`PATCH /api/inventory/categories`) updates every active product across all databases and replaces the category row (tombstone old + active new) for desktop sync; Delete (`DELETE /api/inventory/categories`) refuses while any product still uses the category and otherwise tombstones the unused row. Desktop apps queue the same operations with `ensure:true` so unused preset defaults sync too; cloud category tombstones are applied to desktop registries on pull.
- **Undo changes…** — both web apps show a query window listing the last 10 edits by the signed-in user and allow selecting multiple entries; they are undone newest-first, stopping at the first conflict with a partial-success report. Undo a scan, quantity/field edit, add, delete, thrown-away mark, or inventory-check lot replacement. Stale same-field conflicts are refused (409) until newer edits are undone; entries are removed from history as they are undone.
- **Sync and offline support** — additive Sync Data, two-way desktop↔D1 sync, 30s auto-refresh, service-worker shell, localStorage caches and op-id outboxes.
- **Mobile support** — mobile camera barcode scanner, compact cards and a read-only scrollable Table mode with heading sorting.
- **Admin tooling** — users/roles, report recipients, activity log, trigger-protected daily email and lookup-queue drain.

## Cloud data model (D1 `spoilage-tracker-db`)

| Table / view | Purpose |
|---|---|
| `inventory_databases` | labeled aisle databases (slug, label, sort_order, rev, deleted) |
| `inventory_products` | full barcode-inventory schema per `(db_slug, upc)`: title, brand, vendor, description, category, gpc_category, size, image_url, srp, cost, shelf_stock, back_stock, discontinued (0/1), allergens, ingredients, nutriments, lookup_status/sources, quantity_on_hand, timestamps, rev, deleted, `field_updates` (per-field last editor/time/rev JSON) |
| `inventory_categories` | 60 preset categories plus custom additions |
| `inventory_lookup_queue` | per-database pending online lookups (`db_slug`, `upc`, `state`, `attempts`, timestamps); `UNIQUE(db_slug, upc)` |
| `expirations` | spoilage entries (soft delete with `deleted` + `rev`, `field_updates` per-field editor metadata, `location` shelf/backstock, `entry_mode` delivery/inventory, `thrown_away` units thrown away, `client_key` stable desktop↔D1 sync id; remaining = quantity - thrown_away) |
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

`products` from the first Worker version is kept but unused.

## API summary

Public: `GET /api/health`, `POST /api/login`, `POST /api/logout`, `GET /api/session`; `GET/POST /api/run-cron` requires `Authorization: Bearer <CRON_SECRET>` (external scheduler trigger, drains the lookup queue via the same helper as `scheduled()`); `GET/POST /api/run-daily-email` also requires `Authorization: Bearer <CRON_SECRET>` (D1 coming-week expiring report, `?dry=1` preview, `?days=N` overrides `REPORT_DAYS`; uses D1 saved recipients when non-empty else `DAILY_EMAIL_TO`).

Everything else accepts the browser session cookie **or** `Authorization: Bearer <SYNC_TOKEN>`.

**Spoilage**
```
GET    /api/meta
GET    /api/reference/catalog     all reference products (for offline cache)
GET    /api/products/:upc         reference match for a barcode scan
GET    /api/expirations          list entries (?source=)
POST   /api/expirations          create delivery entry (location backstock default; entry_mode delivery; optional thrown_away)
POST   /api/expirations/check    inventory check: atomically replace lots for upc+location {lots:[{expiration_date,quantity}], location}
PATCH  /api/expirations/:id      date / quantity / location / thrown_away (per-field conflicts)
DELETE /api/expirations/:id      soft delete (tombstone)
GET    /api/report?days=6        coming-week report + red_flags (default days=6 → 7 days; excludes fully thrown, remaining quantities)
GET    /api/report/recipients    admin: stored running list + env fallback/effective
PUT    /api/report/recipients    admin: replace recipient list {emails:[…] or text}
POST   /api/report/send-email    admin: send coming-week report now via Brevo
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
POST   /api/inventory/products/:upc/move   move a product to another aisle database {from_db,to_db,base_rev,discontinued?,op_id}; undoable move-db history
POST   /api/inventory/undo              {db, id} selectively undo one of your last-10 inventory edits (409 when newer edits conflict; web UI applies multiple selected ids newest-first)
POST   /api/sync/inventory/add          additive-only Sync Data push (missing DBs/categories/products; never overwrites)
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

**Data quality & enrichment (2026-12-20):** `/inventory/` adds the **Data quality…** button/modal (`#dqModal`, `#dqPreviewModal`) backed by `src/data_quality.js` and the pure functions shared with `barcode-inventory/data_quality.py`. Reports: duplicate UPCs across aisle databases, missing vendor/cost/category (filterable, selectable), and GS1 check-digit/length validation (reported only; never blocks scans/imports). Guided duplicate actions: **Keeper** radio per group + **Fill blank fields from keeper…** preview, **Move** to another aisle database (destinations that already contain the same UPC are disabled), **Remove…** with explicit `window.confirm` + Undo history/cloud tombstone (never auto-delete), and **Open** to jump to the product modal. Bulk enrichment preview chooses source per batch (`cross-aisle` from other aisle DBs or `external` online lookup chain), fields (vendor/cost/category/SRP/title/brand/size/description), and database scope, shows proposals only for empty fields, then applies selected rows through the normal optimistic PATCH path with empty-only baselines; fields filled by another employee in the meantime return 409 and are kept, never overwritten. All apply/write guided actions require admin/manager metadata/delete permissions (`canEditProductMetadata`/`canDeleteInventory`); report viewing works for authenticated users; button is disabled in read-only All databases view. Shell cache at that deploy `spoiled-rotten-shell-v22` (now `spoiled-rotten-shell-v41`).

**Multi-user workflow (2026-12-20):** roles are admin, manager, staff, readonly. Admin has all aisles and can edit users/roles/emails/notifications/per-aisle access. Any user with `aisles_restricted=1` sees and writes only assigned aisles (`read/view`, `write/stock+metadata per role`, `manage`); admin and unrestricted users keep historical role defaults. Server enforces: `/api/inventory/state` & data-quality/enrich preview filter to accessible aisles and return 403 for hidden `?db=`; inventory scans/edits/deletes/moves/restores/relookups/undo and queue drain check the aisle; `/api/activity` & `/api/history` filter; sync data/export require admin; manager gets metadata edits/deletes/relookups/task management; staff gets stock edits/scans/assigned task updates/notes; readonly sees read/report only. Conflict 409s on inventory product/scan/delete/move and spoilage entry edit/delete call `notifyEditConflict`, adding `conflict` items to both actors’ Inbox. Inbox rows tied to done/deleted tasks are excluded and auto-marked read when a task is finished/deleted; `POST /api/workflow/inbox/read` is wired in the index router and supports `{ids:[…]}`/`{all:true}`. Task notes parse `@username` / `@"Display Name"` mentions and create mention/task-comment notifications; optional Brevo email sends only when `BREVO_API_KEY` is configured and the user has an email + `notify_email=1`. Web UI `public/workflow.js` injects **Inbox (unread badge) / Tasks / Users (admin)** into the shared header on both apps, offers phone-responsive tabs, task filters (including **Finished tasks**/**All tasks**) + one-click Finished/Back-to-active button, new/edit/claim/unclaim/status/delete, task detail notes with mention chips, activity feed, and admin user editor with role/email/notification/restriction + per-aisle access matrix. Inventory app computes effective per-aisle permissions from `window.StoreWorkflow.getSession()` and disables/block UI write/delete/move/relookup controls on read-only aisles. Shared desktop `workflow_client.py` + `workflow_ui.py` (both apps) add **Workflow…**, named-user sign-in cached in git-ignored `workflow-session.json` (0600; no password), cached last-known identity offline fallback, task/note/inbox/activity/users UI, and local role/aisle gating. Tests: web 76/76, barcode-inventory 149/149, spoilage 39/39. Shell cache `spoiled-rotten-shell-v41`.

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
- **Audit catalog highlights + Anomalies:** while Audit catalog is active,
  rows for products newly added by that audit are green (`audit-new-row`) and
  existing products not yet scanned are amber (`audit-missing-row`); scanned
  existing products stay normal, and both modes hide highlights. Marks are
  stored per database in `localStorage` (`inventory_audit_marks_v1`), live only
  in Audit catalog, and clear on logout or via the Anomalies popup's
  **Reset audit marks** button. The toolbar **Anomalies** button opens
  `#anomaliesModal`, listing only new and missing items with their UPC, title,
  brand and qty, and an empty-state hint when there are none.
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
  1,220, back 0, SRP migrated 162), Worker deployed `b897ad6d-2cb1-4157-8ee6-988a7a0e6e8a`
  (latest after undo feature: `fabe08e1-4b75-473a-8a89-02bcd4a842af`; previous
  audit deploy was `8927721f-0daf-4654-b836-31b7fc74f584`).
  Undo feature re-verified: local API round-trips for inventory select/undo/
  conflicts/permissions + spoilage add/edit/throw/delete/inventory-check undo;
  browser UI dialogs for both apps; desktop dialogs under Xvfb; migration 0009
  applied to local + production D1 (backup before apply), 0 history rows and
  1,200 active products / 16 active expirations retained.
  Tests at that time: `npm test` **54/54**, `test_inventory` **115/115**, `test_spoilage` **35/35** (now **55/55**, **121/121**, **35/35**).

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

**Audit catalog mode:** the inventory toolbar has an **Audit catalog** toggle
(`state.auditMode`; button shows `Audit catalog: ON`, `aria-pressed="true"`).
Each queued scan captures the mode at scan time (`audit:true` in the POST
body). Server-side, `handleScan` checks for an active existing row first: if
present it returns `audit:{ignored:true, added:false}` with the unchanged
product — no quantity increment, no timestamp bump, no lookup and no queue
write; if missing (or previously deleted) it takes the normal new-UPC path
(placeholder qty 1 + queue lookup) and returns `audit:{ignored:false,
added:true}`. Audit mode persists across database switches/new databases and
offline outbox replay (offline audit checks locally cached rows, ignores
existing ones, or queues the new scan with `audit:true`).

**Audit inventory mode:** toolbar green toggle **Audit inventory** (`state.inventoryAuditMode`, `Audit inventory: ON`, `aria-pressed`), mutually exclusive with Audit catalog. Scanning a UPC present in the current DB opens `#inventoryAuditModal` showing the product metadata and only **Units on hand**, prefilled with current stock and selected. The value is saved as the new absolute `quantity_on_hand` via the existing `PATCH /api/inventory/products/:upc?db=` endpoint (with `op_id`; offline uses the outbox) when Enter/Save is pressed, or automatically after 5 seconds (timer clears on close; blank/invalid timeout closes without changing stock). Next-item scanning while the popup is focused is detected inside the input's keydown handler using the same rapid-burst rule (restore the user's prefilled figure when >=8 rapid digits are seen, collect the UPC, save the current value, then open the next popup). Unknown UPCs are skipped with a notice to add them via Audit catalog. Mode persists across DB switches; service-worker shell cache is `spoiled-rotten-shell-v19` (network-first, cached offline fallback). **External scheduler (implemented):** the Worker exposes protected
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

**Report recipients + Send email (admin only):** `/api/report/recipients`
GET returns `{recipients: stored, fallback: env DAILY_EMAIL_TO, effective,
source}`; PUT/POST `{emails:[…]}` (or comma/semicolon/newline text) lowercases,
dedupes, validates addresses (max 50), replaces the D1 list atomically via
`env.DB.batch`, and logs `update-report-recipients`. `POST
/api/report/send-email` sends the coming-week report now to the effective list
(D1 list when non-empty, otherwise `DAILY_EMAIL_TO`) and logs
`send-report-email`. Routes require `canManageRecipients` /
`canSendReportEmail` (admin); the `/spoilage/` toolbar exposes **Report
recipients…** (modal listing saved/effective addresses, save/error) and **Send
email** (disabled for non-admins). Changing the list to empty falls back to
`DAILY_EMAIL_TO`.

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
endpoint first (daily schedule + manual dispatch with `dry_run` input); if it
is unavailable/unconfigured it falls back to the old snapshot + SMTP path.
Local isolated-D1 + mock-Brevo test: `DAILY_EMAIL_D1_BREVO_OK` (401 no/wrong
token; dry reply count 3, escaping, deleted/+3 excluded, today/tomorrow/+2
headings; POST payload sender/to/subject/textContent/htmlContent; missing key
503). Production workflow dry-run run `50220815293` (after installing
`BREVO_API_KEY`) returned HTTP 200 with `brevo_key_configured: true`, count 2,
subject `"Spoilage report — 2026-12-17 (2 items expiring)"`, and real send run
`50220864664` returned `sent: true` with `messageId`
`<202612180356.60015671733@smtp-relay.mailin.fr>`; Brevo's event log shows it
delivered and opened for the configured recipient.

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
  - `staff` — read/export + normal inventory scans, Audit catalog/Inventory,
    spoilage check-ins, edits, and inventory checks (no deletes, metadata
    edits, DB/category management, relookup, Sync Data push, report recipients
    or Send email).
  - `readonly` — read/export only; sole write exception is inventory
    `audit:true` (Audit catalog shelf checks); no spoilage/quantity/metadata/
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

The CoPOS tools have their own area on the domain, sharing the same login cookie, roles and CSP as `/spoilage/` and `/inventory/`. **CoPOS data lives in a dedicated Cloudflare D1 database** `copos-tracker-db` (Worker binding `COPOS_DB`, ID `52a96d31-d9df-4a65-be2d-f93a523d2019`), completely separate from the inventory+spoilage database (`spoilage-tracker-db`, binding `DB`). Inventory catalog/bridge operations still use `DB`; simulator `copos_*` tables use `COPOS_DB`:

| URL | What it is |
|---|---|
| `/co-pos/` | Static portal linking both apps (pre-cached with the shell as part of v15). Linked from the home landing page and the Spoilage/Inventory nav bars. |
| `/co-pos/sim/` | Blue-screen clean-room **CoPOS simulator** as a web app (`public/co-pos/sim/index.html`, `app.js`, `style.css`). |
| `/co-pos/bridge/` | **CoPOS Bridge** web app (`public/co-pos/bridge/index.html`, `app.js`, `style.css`): cloud inventory → CoPOS files and CoPOS files → cloud inventory. |

The static shells and their JS modules are served by Workers Assets; every `/api/copos/*` route is behind the normal session auth (`GET /api/session`, `/api/login`, role permissions). Read-only accounts can browse/preview/export; writes require `canWriteInventory`; deleting items/categories/locations and store constants require admin (`canManageDatabases` / `canDeleteInventory`). Browser JS and Node tests share the codec code in `public/co-pos/lib/`:

| File | Purpose |
|---|---|
| `public/co-pos/lib/format.js` | CoPOS column specs/preambles, cell/date/number/GTIN cleanup, TSV writer, text parsers (categories, pricing, counts, locations, sale files, movement reports, TLOG layouts/transactions), `detectTextKind`, category auto-mapping, catalog normalization/dedupe, `buildCoposExport` (ITMCAT/ITEMS###/IPTMP###/manifest). |
| `public/co-pos/lib/plan.js` | `ITEM_TEMPLATE` row parsing, normalized CoPOS items, field/heading selection (`FIELD_SPECS`/`resolveFieldSelection`), selected-database scope filter (`dbSlugs`/`filterCatalogByDbs`), `buildImportPlan` (matched/new/conflicts/duplicates, staged category references), `compareCounts` scope, `tlogSummary` (netted returns). |
| `public/co-pos/lib/xlsx.js`, `zip.js` | Stdlib browser/Node ZIP reader + CoPOS 4.1 Item Database `.xlsx` reader (shared strings, streaming sheet parse, Excel serial dates, dirty flags, apostrophe handling, extra headers) and store-only ZIP writer for downloads. |
| `public/co-pos/auth.js` | Shared login/session UI for `/co-pos` pages (same `/api/session` cookie; role labels; must-change-password flow; logout). |

### Web simulator (`/co-pos/sim/`)

- **Screens:** `1 Register` (sale/return, sale-price windows, member discount, 7% default tax, cash/card, persistent sales headers/lines, receipt preview; switching Sale/Return clears the cart; returns refund regular SRP even for inactive items), `3 Reports` (recap/dept/top/valuation with date range; recap separates sales from returns, dept/top net returns), `4.1 Items`, `4.2 Categories`, `4.6 Locations`, `6.1.2 Periodic Counts`, `8.1 Price &amp; Sale Editor`, `8.2 Margin Calculator`, `9.1 Store Constants`, `9.8 Status/Valuation`, `10.6 Import/Export`, `11 Help`. Prompt (`Job =>:` / `Option =>:`) accepts option numbers; `Esc` closes dialogs or goes back one menu level.
- **SOURCE bar:** `CoPOS database` (dedicated cloud D1 `COPOS_DB` / `copos_*` tables, writable by role) or `App database (READ-ONLY)` (live derived CoPOS view over the cloud Barcode Inventory catalog via `src/copos_app_source.js`: category/brand codes derived, dept 1, SRP/cost/QOH from `inventory_products`; deduped by canonical GTIN, no writes). Read-only accounts get disabled write controls and read-only editor dialogs.
- **Tables:** Items is server-side paged (100 rows) with server-side search and clickable headings (▲/▼, numeric-aware, blanks last; sort/search apply to the whole database, not just the rendered page). Categories/Locations sort client-side the same way. Double-click or Edit opens the full CoPOS item editor; item/category/location deletes confirm first; deletes refuse items with sales history and categories/locations still in use.
- **Imports (10.6):** export buttons download `ITEMS001.TXT`, `ITMCAT.TXT`, `IPTMP001.TXT` or `INYYYYMM.TXT` (CoPOS mode only). File upload auto-detects and parses in the browser: CoPOS 4.1 Item Database `.xlsx`/`.xlsm` (full snapshot, blanks applied, auto-created categories, dirty `Y1/Y2/Y3`, `UNFI`, blank QOH/shelf tags preserved), `ITEMS###.TXT` template (non-empty cells update only), `ITMCAT.TXT`, `IPTMP###.TXT` pricing, `INYYYYMM.TXT` counts. Large files/chunks are posted to `POST /api/copos/sim/import/{rows,categories,counts}` (≤400 rows per batch) and log progress. `.xls` is refused (save as .xlsx).
- **Web limits:** no TLOG/sale-file/movement/location import, no merge-items screen, no backup download; one store tax rate for all taxable classes; app source has no locations/cost/sales. CoPOS simulator data is cloud D1-backed (no local SQLite file).
- **API routes:** `GET /api/copos/sim/{state,items,categories,locations,counts,report,export}`, `GET|POST /api/copos/sim/items`, `POST /api/copos/sim/items` (save/rename), `GET|DELETE /api/copos/sim/items/:code`, `POST /api/copos/sim/categories`, `DELETE /api/copos/sim/categories/:code`, `POST /api/copos/sim/locations`, `DELETE /api/copos/sim/locations/:code`, `POST /api/copos/sim/{meta,count,sale}`, `POST /api/copos/sim/import/{rows,categories,counts}`. `source=app` is accepted on read/export/report routes.

### Web bridge (`/co-pos/bridge/`)

- **Export → CoPOS:** pick any subset of cloud inventory databases (`GET /api/copos/bridge/catalog`, same D1 catalog as `/inventory/`); duplicates across DBs merge (stock &gt; 0, priced, titled, DB order). Editable category mapping table (code ≤8, description ≤30, dept, food, random weight, margin; deterministic auto codes, overrides saved in this browser's `localStorage` `copos_bridge_mapping_v1`); file prefix and pricing toggle. `Generate CoPOS files` builds ITMCAT/ITEMS###/IPTMP###/manifest in memory with a summary, warning/note list, per-file downloads and ZIP (`public/co-pos/lib/zip.js`). Inputs changed after generation invalidate the old result.
- **Import ← CoPOS:** browser-parsed `.xlsx` (CoPOS 4.1 export), `ITEMS###.TXT`, `IPTMP###.TXT` (converted to price rows), `ITMCAT.TXT` (staged as a category-code → description reference for item previews/apply), counts (`INYYYYMM.TXT`), location reference, and sale-file/movement/TLOG summary parsers. Export and Import share a **Databases to update** scope picker: only checked inventory databases are matched/updated (item API body `db_slugs`; counts compare/apply also scoped; empty/unknown scopes return 400; target choices are restricted to selected databases and an existing target outside scope is refused; new target labels remain explicit). A single-database selection never updates another aisle database. Items import shows field checkboxes (Title, Brand, Vendor, Category, Size, Price, Cost, Qty) with `All fields` / `Vendors only` / `Costs only` / `Prices only`, safety options (overwrite differing fields, overwrite quantities — only when Qty selected, do not create new items), and target database (selected existing DB or new label). `Preview import plan` runs `buildImportPlan` locally against the filtered catalog and lists matched/new/conflicts/duplicate CoPOS rows with fill/conflict details **before** any write; vendor/cost follow the same fill-empty/conflict/overwrite rules as price and can be amended in isolation; staged ITMCAT descriptions resolve category codes. `Apply import` posts batches (≤400) to `POST /api/copos/bridge/import`, which re-plans against fresh D1 state with `db_slugs`/`categories_by_code` and applies only selected fields through the safe field-update metadata (`changedUpdateFields` / `mergeFieldMeta`, per-row safety, no silent overwrite unless overwrite enabled). Counts compare (`compareCounts` picks the best stocked row per canonical GTIN, matching the apply path) then apply in batches to `POST /api/copos/bridge/import/counts` with the same `db_slugs` scope: matched rows set counted quantity preserving shelf/back split (back = min(old back, counted), shelf = remainder); unknown codes and new items are skipped/listed. TLOG parses into transaction/line records and summarises via `tlogSummary` (netted returns, top items, unmatched codes); sale/movement files show parsed summaries. Stats include target slug/label, `db_slugs`, and created-DB flag; all writes are attributed in the activity log.
- **Web bridge limits:** TLOG/sale/movement files are parsed for reporting summaries only (no staged sales DB writes in the browser); category writes back to inventory and live CoPOS terminal sync are not implemented; counts apply only to existing matched rows; creating a brand-new target database requires admin permission (enforced server-side). The desktop `copos-bridge` remains the local SQLite/CoPOS-file path (with matching scope, XLSX, counts GUI and ZIP features).
- **API routes:** `GET /api/copos/bridge/catalog`, `POST /api/copos/bridge/import`, `POST /api/copos/bridge/import/counts` (`db_slugs` and `categories_by_code` accepted in import bodies).

`migrations/0010_copos.sql` creates the simulator tables **in the dedicated `copos-tracker-db` database**: `copos_items` (73 template columns mirroring `copos-sim` minus `old_code`, with `rev`, timestamps, indices), `copos_categories`, `copos_locations`, `copos_counts`, `copos_sales_headers`, `copos_sales_lines`, and `copos_meta` (`store_name`, `tax_rate=7.0`, `member_discount_rate=10.0`, `next_category_int`, `rev`). Apply it to `copos-tracker-db` via `npx wrangler d1 execute copos-tracker-db --remote --file=migrations/0010_copos.sql`; `migrations/0012_drop_copos_from_main.sql` removes legacy `copos_*` tables from the main DB. Production `copos-tracker-db` was populated from the pre-split shared tables (18,511 items / 148 categories / 17 departments copied; full backup in hidden scratch `prod-backup/pre-split-20261220.sql`) before the switch. Import a terminal export via `10.6` (or batched `POST /api/copos/sim/import/rows`); the local 18,511-row `databasedec2026.xlsx` is git-ignored and not committed.

**Deployed 2026-12-20 (Web inventory table: fixed compact column widths — Size no longer stretches — latest):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; no migration). `/inventory/` table now uses `table-layout: fixed` with explicit compact widths: Status 84px, UPC/EAN 118, Brand 100, Category 138, **Size 92** (was auto and took ~20–25% width), SRP 52, Cost 52, Vendor 76, Qty 44, Last scanned 104, Database 90; Product gets all remaining width. `tbody td max-width:300px` removed so Product uses the flexible width; inline category select min-width 0/max-width 100% fits 138px Category column. At 1280 and 1440 production widths measured exactly (Size 92, SRP/Cost 52, Vendor 76, Product 367/527), `wrapScroll == wrapClient` (no horizontal overflow), all columns visible through Last scanned. Mobile compact cards unaffected (nth-child layout already aligned: hidden 2/9/11/12, stock cell 10). Tests web 82/82; desktop inventory 149/149, spoilage 39/39, bridge 49/49, sim 42/42.

**Deployed 2026-12-20 (Web inventory table: SRP/Cost/Vendor columns + wider compact desktop table — superseded by entry above):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; no migration). Web `/inventory/` table now includes a **Vendor** column (sortable `SORT_KEYS.vendor`, searchable already) in column order Status, UPC/EAN, Product, Brand, Category, Size, **SRP, Cost, Vendor**, Qty, Last scanned, Database; SRP/Cost/Vendor cells render from product fields. Desktop table width expanded: `.app max-width 1600px` (was 1200), table min-width 1120px, compact cell padding (thead 9px 8px, tbody 8px 8px) and compact right-side columns (SRP/Cost 58px targets, Vendor 88px header / 90px cell ellipsis); full table fits at 1440px with no horizontal scroll (1280px has minor scroll). Mobile compact card nth-child mapping updated for the new position (stock now cell 10; vendor cell 9 hidden with UPC/last/database in cards; mobile table mode uses classes). Search placeholder mentions vendor. Production browser verified headers include SRP, Cost, Vendor; vendor cell 90px shows UNFI; 12 header cols; mobile is-mobile cards hide [2,9,11,12] and show stock/SRP/cost correctly; Worker 8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8 shell v40. Tests web 82/82; desktop inventory 149/149, spoilage 39/39, bridge 49/49, sim 42/42.

**Deployed 2026-12-20 (CoPOS Bridge new-item safety defaults + confirmation — superseded by entry above):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; no migration). Web CoPOS Bridge Import ← CoPOS: **Do not create new items** checkbox is now **checked by default**; unchecking it means `apply_new:true` and clicking **Apply import** shows an extra `window.confirm` dialog first: **"Are you sure you want to write X new items?"** where X = new CoPOS codes × target databases (multi-write multiplies by checked DB count) plus a breakdown and hint to tick Do not create new items; Cancel logs "Import cancelled — new items confirmation declined" and applies nothing. Desktop CoPOS Bridge: **Create new items** now defaults **off** (update-only); when turned on, `_apply_clicked` shows `messagebox.askyesno("Confirm new items", "Are you sure you want to write N new items? ...")` before applying; declining cancels without writing. Fixed `public/sw.js` again: restored `const CACHE_NAME = "spoiled-rotten-shell-v41";` and verified `node --check public/sw.js` + production header. Production curl check confirmed `<input id="optNoNew" ... checked>` and app.js confirmation string. Tests: web **82/82**, desktop copos-bridge **49/49** (+default-off/confirm-cancel test), inventory **149/149**, spoilage **39/39**, sim **42/42**.

**Deployed 2026-12-20 (CoPOS Bridge target dropdown follows scope + Write selected databases — superseded by entry above):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; no migration). Web CoPOS Bridge Import ← CoPOS: **Target dropdown now lists only databases checked in section 2** (+ `Write selected databases (N) — update all checked DBs` when >1 checked, + New database label…); deselecting all leaves only New. Selecting **Write selected databases** enables multi-write: `buildImportPlan` (`multi_target`) returns one matched entry per selected database containing the UPC and new entries targeting every checked DB; server `handleBridgeImportItems` accepts `write_mode:"selected"` with `db_slugs`, updates matched rows in each selected DB, creates new items in each selected DB (unless Do not create new items), and logs target list; single-target mode remains target-only with filtered dropdown. Top section renamed **2. Databases to update / scope**; counts still use checked scope. Production read-only browser check: 18 checked → 20 target options; Deselect all → only New; check Water+Bread → target options `Write selected databases (2)`, Water, Bread, New; selecting multi hides new-label field. Tests web **82/82** (+multi_target plan test), desktop inventory **149/149**, spoilage **39/39**, bridge **48/48**, sim **42/42**.

**Deployed 2026-12-20 (CoPOS Bridge Deselect all databases button + shell fix — superseded by entry above):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; no migration). Web CoPOS Bridge Import ← CoPOS **2. Counts & export scope** adds a **Deselect all databases** button beside Select all; it clears `state.selectedDbs`, re-renders both pickers and the target dropdown (all DBs remain available in single Target database), invalidates export and clears the plan, with a notice clarifying item imports still use the target below. Also fixed `public/sw.js`: restored the `const CACHE_NAME = "spoiled-rotten-shell-v41";` declaration (an earlier version-string replacement had mangled line 2; `node --check public/sw.js` now passes). Production read-only browser check: 18 checked before, clicking button left 0 checked and showed notice; updated index/button served. Tests unchanged: web **82/82**, desktop **149/149** / **39/39**, bridge **48/48**, cosine **42/42**.

**Deployed 2026-12-20 (CoPOS Bridge item-import single target + desktop source selector — superseded by entry above):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; no migration). Web CoPOS Bridge Import ← CoPOS: bottom **Import target database** is now the authoritative single destination for items imports; `renderTargetSelect` lists **all** cloud databases (+ New database label…), not just the top checkbox scope. Item preview/apply sends `target_slug`/`target_only:true` and `db_slugs:[target]` (or null for new); `buildImportPlan` filters matching products to the target only and server `handleBridgeImportItems` always plans with the target only, so matched updates and new items write only to that database even if multiple top checkboxes are selected. Top section renamed **2. Counts & export scope** and hint explains those checkboxes remain for counts compare/apply and export; counts path unchanged. Desktop CoPOS Bridge: `default_barcode_dir()` now prefers the barcode-inventory `databases/` folder over `copos-sim.db` when aisle DBs exist; Import ← CoPOS tab adds a **Database / source** bar (entry + Folder… + DB file… + Barcode DBs + Reload), so users can switch from simulator to aisle databases and see all 18 scopes; target list all databases. Production read-only browser check: 18 db checkboxes, target dropdown 19 options (18 DBs + new) and updated scope hint; desktop Xvfb smoke loaded 18 scope vars and target values from folder. Tests: web **82/82** (+target-only isolation/new-target test), desktop copos-bridge **48/48**, inventory **149/149**, spoilage **39/39**, copos-sim **42/42**.

**Deployed 2026-12-20 (UI fixes: price-batch auto-detect + category audit layout — superseded by entry above):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; no migration). Price batches: `PATCH /api/price-batches/:id` add_lines now accepts blank/`auto`/`__auto__` db_slug to auto-detect an active UPC in an editable aisle (manager restricted to writable aisles); explicit wrong aisle returns `No active product UPC in aisle X — found in Y. Choose that aisle, or use Auto-detect aisle`; web Add price line defaults to **Auto-detect aisle (by UPC)**, preserves failed UPC/SRP/Cost/note inputs for correction, and shows inline success/error; desktop price UI combo gets Auto-detect option. Category audit modal: dedicated responsive `public/category-changes.css` (wide max 1080px card, stacked sections, CSS-grid form, wrapping aisle chips/table with min-width 0, mobile breakpoints), prevents clipped Aisles column/three-field squeeze, similar-name warnings reduced to normalized punctuation/case matches or 1-letter spelling variants (removes false `Bakery & Bread`/`Meat` substring noise), form field values preserved across re-renders, stale Working… notice removed. Production read-only browser checks: price batch #1 detail defaults aisle to `Auto-detect aisle (by UPC)`; category modal layout metrics/browser verified and no pending noise (request #1 applied); UPC 812813025510 confirmed in cloud `dairy` as Fruity Punch (cost 2.97; no SRP) so auto-detect resolves it. Tests: web **82/82** (+1 auto-detect/wrong-aisle suite), inventory **149/149**, spoilage **39/39**, copos-bridge **48/48**, copos-sim **42/42**.

**Deployed 2026-12-20 (category parity + approval layer — superseded by UI-fix entry above):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; migration `0015_category_changes.sql` applied after 20 MB pre-0015 export; `d1_migrations` 15 rows). Adds `src/category_changes.js` routes `GET /api/category-changes/audit`, `POST /api/category-changes/preview`, `GET/POST /api/category-changes`, admin `POST /:id/approve|reject` and shared web `public/category-changes.js` header **Categories** modal (audit + preview + submit + admin Approve & apply/Reject) on both apps; approve moves all active products old→new across aisles, repairs `inventory_categories`, logs activity; no production category changes applied yet. Diagnosed desktop/cloud mismatch: Bakery & Bread 110 cloud vs 2 local, Bread 23 cloud vs 131 local (108 differing products); pending request **#1** `Bakery & Bread → Bread` (109 cloud products) was approved by Zack and applied across 12 aisles (old registry label soft-deleted); desktop **Categories…** parity window added after with audit/preview/submit/approve/reject; production audit 62 categories/0 orphan/10 unused; browser modal verified header/modal/request/Approve button read-only. Tests: web **82/82** (+3 category-change tests), inventory **149/149**, spoilage **39/39**, copos-bridge **48/48**, copos-sim **42/42**. Desktop parity delivered: shared `category_changes_ui.py` + WorkflowClient methods + WorkflowWindow **Categories…** button; desktop smoke covered manager submit and admin approve/reject.

**Deployed 2026-12-20 (price batches layer — superseded by entry above):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; migration `0014_price_batches.sql` applied after 20 MB pre-0014 export; `d1_migrations` has 14 rows). Adds `src/price_batches.js` + routes (`GET/POST /api/price-batches`, `GET/PATCH /:id`, admin `POST /:id/approve|apply|rollback`), D1 tables `price_batches`/`price_batch_lines`, lazy + cron auto-apply (`applyDuePriceBatches` in `runScheduledTask`) and rollback conflict protection; web shared `public/price-batches.js/.css` loaded on `/inventory/` and `/spoilage/` (header **Price batches** for admin/manager, list/status filter, new draft, header/line editing, add/remove lines, approve/apply/rollback); desktop shared `price_batches_ui.py` + WorkflowClient methods + **Price batches…** button in WorkflowWindow. Live read-only checks: `/sw.js` shell v28, `/price-batches.js` 200 with `data-pb-open`/modal/new form markers; unauth `/api/price-batches` 401, admin GET 200 with 0 batches/can_approve true; production browser header button/modal/empty-state/new-draft form verified; desktop production Xvfb PriceBatchesWindow Connected/0 batches read-only. No CoPOS reads/writes; lines designed for future bridge translation. Tests: web **82/82** (+3 price-batch tests cover manager aisle access, draft edits/CAS, approval schedule, apply field preservation, rollback conflicts, auto-due and missing products), barcode-inventory **149/149**, spoilage **39/39**, copos-bridge **48/48**, copos-sim **42/42**.

**Deployed 2026-12-20 (Inbox mark-read route + finished-task clearing — superseded by entry above):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; no migration). Fixed user-reported Inbox issues:
- Wired missing `POST /api/workflow/inbox/read` route in `src/index.js` (handler existed but index router returned "API route not found"); Mark read / Mark all read now return 200 `{ok:true, unread_count}` in production.
- `GET /api/workflow/inbox` (and POST read unread count) now excludes notifications whose linked task is `done` or soft-deleted, and unread counts use the same live-task filter, so finishing a task clears its actionable Inbox entries and badge; task PATCH to `done` and task DELETE also mark the task's notifications read. Stale production rows for the finished test task were cleaned (2 marked read; Zack unread 0).
- Web Inbox loads `unread_only=1` by default with a **Show read / Show unread only** toolbar toggle; after Mark read, items disappear from the default Inbox and remain available under Show read. Desktop Inbox has a **Show read** checkbox and uses `client.inbox(unread_only=...)`; client already targeted the fixed route.
- Tests: web **73/73** (finished task clears assignee/mention inbox in workflow suite), barcode-inventory **149/149**, spoilage **39/39**, copos-bridge **48/48**, copos-sim **42/42**. Production read-only checks: `/sw.js` shell v26; `/workflow.js` contains data-wf-toggle-read/Show unread only/clear copy; POST `/api/workflow/inbox/read` 200; Inbox toolbar rendered Show read and toggled to Show unread only; no production mutations except clearing stale read state for finished-task notifications.

**Deployed 2026-12-20 (finished-task visibility + Aisle reset label — superseded by entry above):** Worker version `8a5108a0-e34f-463b-ab4e-eaae9bdc8bf8` (shell cache `spoiled-rotten-shell-v41`; no migration/backend change). Tasks tab now makes completed work easy to find: status filter options are **Active tasks (not finished)**, **Open**, **In progress**, **Blocked**, **Finished tasks**, **All tasks**, plus a one-click **Finished tasks** / **Back to active tasks** toolbar button; UI status label for `done` is `Finished`, status-update notices point to Finished tasks, and the finished card/detail still shows `completed by` / completion time. Task type `planogram_reset` (internal key kept for compatibility) now displays as **Aisle reset** in web/desktop task forms, cards, filters and docs. Desktop parity in `workflow_ui.py` (**Finished tasks** toggle + filter, same labels; **Aisle reset** label). Live read-only check: `/sw.js` shell v25, `/workflow.js` contains Finished tasks/show-finished/active labels + `planogram_reset: "Aisle reset"`; browser Tasks → New task showed type options Counts, Markdowns, Aisle reset, Receiving, Custom; production admin UI Tasks tab showed filter+button, clicking Finished tasks selected `status=done` and rendered the store's real completed task with completed-by metadata; no production mutations. Tests: web **73/73** (incl. `status=done` finished-list assertion), barcode-inventory **149/149**, spoilage **39/39**, copos-bridge **48/48**, copos-sim **42/42**.

**Deployed 2026-12-20 (multi-user workflow layer — superseded by entry above):** Worker version `c6899e4c-f6cf-4cb8-a575-04574f1b5d1d` (shell cache `spoiled-rotten-shell-v41`; migration `0013_workflow.sql` applied to production `spoilage-tracker-db` after pre-migration export; all 13 migration rows recorded in `d1_migrations`). Adds roles/manager + per-aisle permissions, tasks, @mention notes, shared Inbox/activity/conflicts, optional Brevo email, workflow APIs (`src/workflow.js`, `src/util.js`, `src/users.js`, per-aisle guards in `src/inventory.js`, `src/inventory_products.js`, `src/data_quality.js`, `src/spoilage.js`, `src/index.js`), shared web UI (`public/workflow.js`, `public/workflow.css`, header buttons on both apps), and desktop `workflow_client.py` + `workflow_ui.py` (**Workflow…**, sign-in session cache mode 0600, offline last-known identity, tasks/notes/inbox/activity/admin Users editor, barcode-inventory aisle filtering/locks, spoilage role write/delete gating). Live read-only checks: `/api/health` 200; `/inventory/`, `/spoilage/`, `/workflow.js`, `/workflow.css`, `/sw.js` 200 with `workflow.js`, `workflow.css`, `wfHeaderActions`, `wfModal`, `StoreWorkflow`, `spoiled-rotten-shell-v41`; unauth `/api/workflow/inbox`/`tasks` 401. Authenticated production `hermes-llm`: session role admin, all 18 aisles, `canUseWorkflow`, directory 6 users, empty tasks/inbox with 100 activity entries, GET `/api/workflow/users` 6 users/18 DBs; browser header Inbox/Tasks/Users, Tasks empty-state/copy, Users modal/editor opened read-only (no production mutations). Tests: **web 73/73**, **barcode-inventory 149/149**, **spoilage 39/39**, **copos-bridge 48/48**, **copos-sim 42/42**. Local verification covered role/aisle filtering & 403s, tasks/CAS conflicts/claim/unclaim/notes/@mentions/inbox/conflict notifications/Brevo request, browser admin+restricted staff workflows, desktop Xvfb WorkflowWindow/TaskEditor/UserEditor and WorkflowClient against the local Worker.

**Deployed 2026-12-20 (data quality reports + enrichment preview + CoPOS contract/backups quick wins — superseded by entry above):** Worker version `bc79f728-fd1c-460e-ab51-c56688b4357e` (shell cache `spoiled-rotten-shell-v22`; supersedes `28c346f4-b82c-4194-9f33-4fdfc20d71b1`). Adds `GET /api/inventory/data-quality`, `POST /api/inventory/enrich/preview`, and the `/inventory/` Data quality… modal/preview UI (`src/data_quality.js` + `public/inventory/app.js/index.html/style.css`): duplicate UPC groups with keeper/fill/move/confirm-remove guided actions, missing vendor/cost/category report, GS1 validation, bulk enrichment choosing cross-aisle or external lookup source per batch with fields/database scope and empty-only preview/apply (existing values kept; 50-UPC external lookup cap). Desktop `barcode-inventory/data_quality_ui.py` mirrors this; `copos-bridge` adds `docs/ADAPTER_CONTRACT.md`, `docs/templates/`, `fixtures/pack-basic|pack-edge`, `backups.py` ledger/pre-write snapshots/restore/prune + CLI `backups` + GUI **Backups…**; docs in `copos-sim`/`spoilage-tracker` link the contract. Live checks: `/api/health` 200 + security headers; `/inventory/`, `/inventory/app.js`, `/inventory/style.css`, `/sw.js` 200 with markers (`Data quality…`, `dqModal`, `dqPreviewModal`, `dq-tab`, `GS1 validation`, `data-quality`, `inventory/enrich/preview`, `spoiled-rotten-shell-v22`); unauth data-quality/preview 401. Authenticated production check with `hermes-llm`: report 4,188 products in 17 active-product databases, 81 duplicate groups (162 rows), missing vendor 866 / cost 720 / category 842, 3 invalid GS1; read-only cross-aisle preview returned 1 proposal; browser opened the read-only report. Tests: **web 69/69**, **inventory 143/143**, **spoilage 36/36**, **copos-bridge 48/48**, **copos-sim 42/42**.

**Deployed 2026-12-20 (multi-select undo, All databases view, move-to-database, lookup sync — superseded by entry above):** Worker version `28c346f4-b82c-4194-9f33-4fdfc20d71b1` (shell cache `spoiled-rotten-shell-v21`; supersedes `542407d7-391b-4e90-928c-2a81cb94b03b`, `cf9ffcf4-a870-448b-98e1-2b55a3efebc9`). Web `/inventory/` and desktop `barcode-inventory` gained the read-only **All databases** view (server `GET /api/inventory/state?db=__all__`, Database column, combined stats/search/sort/export; all edits/scanning/undo/sync disabled), multi-select Undo changes… (last 10; toggle multiple entries, newest-first sequential undo with partial conflict report), **Move to:** another aisle database (`POST /api/inventory/products/:upc/move`, undoable `move-db` history), checkbox-only selection on laptop/phone (bubble highlights only; phone cards show plain-text category), and desktop lookup propagation to `POST /api/sync/inventory/lookup` clearing cloud/local lookup queues. Live checks: `/api/health` 200 + HSTS/CSP; `/inventory/`, `/inventory/app.js`, `/inventory/style.css`, `/camera-scan.css`, `/spoilage/app.js`, `/sw.js` 200 with markers (`All databases (view only)`, `ALL_DB_SLUG`, `database-col`, `undoSelectedIds`, `Undo selected changes`, `Move to another aisle database`, `List your last 10 edits`, `spoiled-rotten-shell-v21`); unauthenticated `/api/inventory/state` and `/api/history` 401. Authenticated production check: `/api/inventory/state?db=__all__` returned 4,188 products across 18 databases and the UI rendered the read-only view; `/api/history` limit 10. Tests: **web 62/62**, **inventory 135/135**, **spoilage 36/36**, **copos-bridge 42/42**, **copos-sim 42/42**.

**Deployed 2026-12-20 (CoPOS D1 split + bridge parity/scope — superseded by entries above):** Worker version `60977ef0-738c-4045-a4c3-3cb780b1aec1` adds the dedicated `COPOS_DB` binding (`copos-tracker-db`, ID `52a96d31-d9df-4a65-be2d-f93a523d2019`, 18,511 items copied before switch); migration `0012_drop_copos_from_main.sql` dropped legacy `copos_*` tables from `spoilage-tracker-db`; `src/copos_sim.js` uses `env.COPOS_DB` for every simulator query while `env.DB` remains inventory/spoilage. Web bridge adds shared Export/Import database scope (`db_slugs`), staged ITMCAT category reference (`categories_by_code`), browser sale/movement/TLOG summary parsers, selected-scope target choices and scoped count apply; desktop parity adds shared database scope, XLSX/XLSM import, counts Compare/Apply GUI, Save ZIP, mapping reset and editable target. Live checks: `/`, `/co-pos/`, `/co-pos/sim/`, `/co-pos/bridge/`, `/co-pos/lib/format.js`, `/co-pos/bridge/app.js` 200 with new markers (`importDbPicker`, `parseTlogText`, `tlogSummary`, `db_slugs`, `categories_by_code`); unauth `/api/copos/sim/state` and `/api/copos/bridge/catalog` 401; `spoilage-tracker-db` has no `copos_*` tables; `copos-tracker-db` has 18,511 items. Local wrangler + disposable D1 API verified single-database scope only updates dairy (default untouched), empty/unknown scopes 400, sequential price → vendor/cost keeps all values, scoped counts update only dairy, category reference resolves "Snack Zone". Tests: web **60/60**, `copos-bridge` **42 + 1 integration**, `copos-sim` **42**, spoilage **35/35**, inventory **124/124**.
**Deployed 2026-12-20 (CoPOS vendor/cost field imports; superseded by 60977ef0):** Worker version `3b384025-dce2-45b6-90c5-e33518e2fb25` (supersedes `c8922f61-c1fc-4129-a0d1-e90e0ca4c65e`; shell cache remains `spoiled-rotten-shell-v19`). Web bridge adds Vendor and Cost field checkboxes with `Vendors only` / `Costs only` presets; `FIELD_SPECS` maps `Vendor Code`/`Vendor`/`Vendor Name` → `vendor` and `Unit Cost`/`Cost` → `cost`; matched rows fill empty or conflict and `overwrite` amends selected fields only, new items carry only selected fields, and `Do not create new items` restricts to existing products. Server applies vendor/cost through `changedUpdateFields`/`mergeFieldMeta` for existing rows and inserts/revives target rows with vendor/cost. Live checks: `/co-pos/bridge/` 200 with 8 field checkboxes + vendor/cost preset buttons and hints; `/co-pos/lib/plan.js` 200 with `Vendor (Vendor Code)` / `Cost (Unit Cost)`; `/co-pos/bridge/app.js` 200 with `fieldsVendorsBtn`/`fieldsCostsBtn`; unauthenticated `/api/copos/bridge/import` 401. Local D1 API verified vendor-only fill/overwrite, cost-only overwrite, vendor/cost new target row, unknown code skipped with `apply_new:false`, and untouched price/vendor/cost fields. Tests at that stage: `npm test` 57/57 (now 60/60).
**Deployed 2026-12-20 (Move to: category UI):** latest Worker version `c8922f61-c1fc-4129-a0d1-e90e0ca4c65e` (shell cache `spoiled-rotten-shell-v19`; supersedes `9973760b-a583-49fa-8e9c-af8df3bca6d3`). Renames the selected-products category action to the requested **Move to:** wording on desktop and web (web button `#bulkCatBtn` shows `Move to:` / `Move to: (N)`; modal heading “Move to category”, label “Destination category for selected products”, apply button “Move selected”; optional discontinued status stays clearly optional; web notices read `Moved N of M selected product(s) to "…"`). No backend or D1 changes. Live checks: `/api/health` 200 with security headers, `/inventory/` 200 with `Move to:` / `Move to category` / `Move selected`, `/inventory/app.js` 200 with `Move to:` notices, `/sw.js` shell v19, unauth `/api/inventory/state` 401. Desktop Xvfb verified button text + Move selected dialog action; local browser verified selecting all 4 rows, opening the Move to modal, moving them to `Chips & Crisps` with selection preserved and notice. Tests: web **55/55**, `test_inventory` **124/124**, `test_spoilage` **35/35**.

**Deployed 2026-12-20 (Save & close parity):** Worker version `9973760b-a583-49fa-8e9c-af8df3bca6d3` (shell cache `spoiled-rotten-shell-v18`; supersedes `6ed9b6ae-98f0-4895-ad72-fda797a4502e`). Web `/inventory/` item edit modal now has **Save changes** (saves and stays open, updating `state.editing`/rev meta for the next save) and primary **Save & close** (saves and closes; form submit/Enter also saves & closes); offline and 409 conflict resolution honor stay-versus-close. Desktop `barcode-inventory` DetailPopover got the matching primary **Save & close** beside **Save changes**. Live checks: `/api/health` 200 with security headers, `/inventory/` 200 containing `pfSaveCloseBtn`/`Save &amp; close`, `/inventory/app.js` 200 containing `pfSaveCloseBtn`/`updateProductModalMeta`/`submitProductForm`, `/sw.js` shell v18, unauth `/api/inventory/state` 401. Local browser verified Save changes stays open with updated row/rev then Save & close saves+closes; desktop Xvfb verified buttons, save-and-stay, save-and-close, invalid-stays-open, no-changes-close. Tests: web **55/55**, `test_inventory` **124/124**, `test_spoilage` **35/35**.

**Deployed 2026-12-20 (bulk actions + category management):** Worker version `6ed9b6ae-98f0-4895-ad72-fda797a4502e` (adds keyset-paginated category-rename product fetch; supersedes `cb997a8b-381a-4049-b4a8-06a4913b7352`, which superseded `dcd3e0a3-5b04-4321-b99a-fc2db4e12b6e`; shell cache `spoiled-rotten-shell-v17`). Adds `PATCH`/`DELETE /api/inventory/categories` (rename/delete with cross-database product updates, tombstones, `ensure` flag for desktop preset operations) and `/inventory/` UI for **+1 Qty**, **−1 Qty**, **Bulk category…** (category + optional discontinued status), and **Manage categories…**; desktop `barcode-inventory` gained the matching multi-select actions, bulk category dialog, category management dialog and cloud category ops. No D1 migration required (existing `inventory_categories`/`inventory_products` tables). Live checks: `/api/health` 200 with HSTS/CSP etc., `/inventory/` and `/inventory/app.js` 200 with `bulkCatModal`, `manageCatModal`, `qtyPlusBtn`, `bulkCatBtn`, `manageCatBtn`, `adjustSelectedQty`, `openBulkCatModal`, `openManageCatModal`; `/sw.js` shows `spoiled-rotten-shell-v17`; unauth `/api/inventory/state` and `PATCH /api/inventory/categories` return 401. Local wrangler-dev API verified create/rename/delete/refusal/permissions/replay/ensure and cross-db rename; browser verified bulk +1, bulk category + discontinued, keep-category option, and Manage categories rename/delete/in-use refusal; desktop Xvfb verified bulk qty/category, manage-categories dialog, cross-DB rename/delete and row fit. Tests: web **55/55**, `test_inventory` **124/124**, `test_spoilage` **35/35**.

**Deployed 2026-12-19:** Worker version `dcd3e0a3-5b04-4321-b99a-fc2db4e12b6e` (field-feedback release: mobile camera overlay inline-video/stacking fix, inventory Discontinued flag, desktop multi-select delete support mirrored here; shell cache `spoiled-rotten-shell-v16`; supersedes `bba063ca-a702-451d-b467-c177fbb0997f`). Migration `0011_discontinued.sql` applied to production D1 after backup export (`scratch/prod-backup/pre-0011.sql`); production active products retained (3,784 active; 3,874 units; 0 flagged initially) with `discontinued` default 0. Live checks: `/api/health` 200, `/`, `/inventory/`, `/inventory/app.js`, `/camera-scan.js`, `/camera-scan.css`, `/sw.js` 200 with new markers (`webkit-playsinline`, `disablePictureInPicture`, `z-index: 0`, `pfDiscontinued`, `discontinued-badge`, shell v16), security headers intact, unauthenticated `/api/inventory/state` 401. Local wrangler-dev API verified flag edit/conflict/invalid/scan-preserve/undo/history/restore/sync-add/export/copy & cleanup; mobile 390×844 emulation verified video `z-index:0`, controls clickable above it, and camera scan; desktop Xvfb GUI verified multi-select delete + discontinued quick/detail controls. Tests: web `npm test` **55/55**, `test_inventory` **121/121**, `test_spoilage` **35/35**.

**Deployed 2026-12-19 (CoPOS audit second pass):** Worker version `bba063ca-a702-451d-b467-c177fbb0997f` (CoPOS audit hardening second pass; supersedes `024f6861-1d7e-451c-98f1-5fd9fa6d6af8` and `effb0d5a-2296-4160-bdc4-cdb6eab6ca94`). Migration `0010_copos.sql` was applied to production D1 (`spoilage-tracker-db`): all seven `copos_*` tables exist with `copos_meta` defaults (`tax_rate=7.0`, `member_discount_rate=10.0`, empty item/category/location/count/sales tables waiting for the first import). Live checks passed for `/`, `/co-pos/`, `/co-pos/sim/`, `/co-pos/bridge/`, all new JS/CSS/lib assets (200; updated `format.js`, simulator and bridge `app.js` served and verified to contain the audit changes), the home CoPOS card and Spoilage/Inventory nav links, shell cache `spoiled-rotten-shell-v15`, security headers/CSP, and unauthenticated `/api/copos/*` returning 401. Authenticated simulator/bridge flows were verified end-to-end against a local disposable D1 (login, simulator screens, register sale at sale price + regular-SRP return, netted reports, inventory counts, partial item edits, admin-only location delete, TXT/ITMCAT/XLSX imports, source switch, bridge export/ZIP, category auto-mapping import, price-only overwrite, new target DB creation, duplicate counts preview/apply, 200-row batched imports, and bridge layout at 1280px).

## Sync Data and multi-user operation

**Layout:** top toolbar row = Database selector, `+ New database`,
`Manage databases…`, **Sync Data**; a second `.toolbar.audit-row` below it
holds the audit mode buttons (`Audit catalog`, `Audit inventory`).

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
  continuous mode for normal scanning and Audit catalog: each detection goes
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
- **Service worker:** shell cache `spoiled-rotten-shell-v41` pre-caches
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
  `/spoilage/`, `/inventory/` and the `/co-pos/` portal, CSS/JS + workflow.js/workflow.css; shell cache `spoiled-rotten-shell-v41`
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
  additive push/pull/merge, backed-up wipe-refresh, a **Live Mode** toggle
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
| `src/workflow.js` | multi-user workflow API: user/role/aisle admin, tasks + CAS/claim/unclaim, notes/@mentions, shared inbox/activity, conflict notifications, optional Brevo email, per-aisle access checks |
| `src/price_batches.js` | price batch API/handlers: manager/admin drafts, admin approve/apply/rollback, scheduled/lazy auto-apply, prev-value rollback with conflict detection |
| `public/price-batches.js`, `public/price-batches.css` | shared web price-batch modal (header button, list/filter, draft header/line add/remove, approve/apply/rollback UI) |
| `public/workflow.js`, `public/workflow.css` | shared web workflow UI (header Inbox/Tasks/Users, unread badge, task/notes/mention modal, admin user/aisle editor; phone-responsive) |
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
| `public/spoilage/`, `public/inventory/` | each app's HTML / CSS / JS (spoilage: mode toggle, stock summary, inventory-check modal, throw-away modal, recipients modal, colored/struck table/report/flags; inventory: Sync Data modal, audit row; offline cache/outbox) |
| `src/copos_sim.js` | CoPOS simulator API on D1 (`copos_*` tables): state, items CRUD/sort/search, categories/locations CRUD, meta, counts, sale/return, reports, exports, chunked imports; read-only app source support |
| `src/copos_bridge.js` | CoPOS bridge API: cloud inventory catalog (`GET /api/copos/bridge/catalog`), field-selective safe item import (batch re-plan, field metadata, new-target creation permission), counts apply preserving shelf/back split |
| `src/copos_app_source.js` | Read-only derived CoPOS view over cloud `inventory_products` / `inventory_databases` for simulator SOURCE=app |
| `public/co-pos/` | Portal (`index.html`, `style.css`, `auth.js`), simulator (`sim/`), bridge (`bridge/`), shared stdlib browser codecs (`lib/format.js`, `plan.js`, `xlsx.js`, `zip.js`) |
| `public/sw.js` | service worker shell cache (`spoiled-rotten-shell-v41`, network-first + offline fallback; skips `/api/` and `/cdn-cgi/`; includes `/outbox.js`, `/workflow.js`, `/workflow.css`, `/camera-scan.js`, `/camera-scan.css`, `/vendor/barcode-detector.js`, `/vendor/zxing_reader.wasm`, `/co-pos/`, `/co-pos/style.css`; simulator/bridge pages require network login) |
| `public/_headers` | static-asset hardening headers (HSTS, CSP, XCTO, XFO, Referrer/Permissions-Policy) for Workers Assets responses; never served itself |
| `public/outbox.js` | shared offline outbox queue + device-label helper (classic script loaded before each app.js) |
| `public/camera-scan.js`, `public/camera-scan.css` | shared mobile-only camera scanner overlay (getUserMedia, viewfinder, native BarcodeDetector + ZXing WASM fallback, permission recovery) + `body.is-mobile` layout redesign |
| `public/vendor/` | self-hosted `barcode-detector.js` ponyfill + `zxing_reader.wasm` + third-party licenses |
| `tests/` | Node test suite (`npm test`, 57 tests): `fields.test.mjs`, `lookup.test.mjs`, `outbox.test.mjs`, `report.test.mjs`, `camera.test.mjs`, `session.test.mjs`, `history.test.mjs`, `copos.test.mjs` (+ `tests/fixtures/copos-itemdb.xlsx` synthetic CoPOS 4.1 workbook) |
| `migrations/0001_init.sql` ... `0015_category_changes.sql` | D1 schema: init/inventory/queue/users+conflict/per-field metadata+device/stage-one location+entry_mode+report_recipients/thrown_away/undo `edit_history`/CoPOS simulator tables/product discontinued flag/0013 multi-user workflow (users email+aisle restriction+notify, `user_aisles`, `workflow_tasks`, `workflow_notes`, `workflow_notifications`)/0014 price batches (`price_batches`, `price_batch_lines` with approval/schedule/apply/rollback snapshots)/0015 category change approval (`category_change_requests`) |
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
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0015_category_changes.sql    # category change approval (applied 2026-12-20; d1_migrations now lists 0001-0015)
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
secrets live only in Cloudflare Worker secrets. D1 was seeded from local
`barcode-inventory/databases` and has since grown via the live apps: as of
2026-12-18 16:00 UTC it holds 6 databases / 1,130 active products (Cheese
Kraut 111, Chips 320, Crackers cookies 269, Dips dinners deserts 100, Dairy
328, Default 2); the reference view exposes 1,128 unique UPCs (2 UPCs appear
in more than one database) and 5 users (all admin: legacy `admin`, `zack`,
`boone`, `ira`, `novi`).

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
npm test        # Node built-in test runner: web/tests/*.test.mjs (57 tests)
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
record/prune, last-10 listing, app/scope validation, snapshot parsing).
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
Python desktop suites live in the sibling repos (`python3 -m unittest
test_spoilage` → 36 tests incl. cloud sync push/pull/conflict/tombstone/guard; web 69 tests incl. inventory all-databases + data-quality previews; barcode-inventory 143
and undo history + restore payload/pending; `barcode-inventory`
`python3 -m unittest test_inventory` → 115 tests incl. undo history and
cloud restore outbox).
