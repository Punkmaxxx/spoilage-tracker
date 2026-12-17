# Spoilage Tracker — web app (Cloudflare Workers + D1)

Live at **https://spoiled-rotten.date** (also `www.spoiled-rotten.date`).

A serverless version of Spoilage Tracker: static single-page UI + Worker API +
Cloudflare D1 (SQLite). It mirrors the desktop app's workflow:

- password login (session cookie; password is the `APP_PASSWORD` Worker secret)
- HID barcode-scanner capture in the browser (digit burst + Enter while the page
  is focused), manual entry box + Enter
- scan → match product in the 533-product reference catalogue → auto **Log
  expiration** modal with only **Expiration date** + **Stock / inventory**
- expiration status table: status, expires, UPC, product, brand, category,
  stock, source, logged; colored rows (expired / today / next 2 days),
  sortable columns, live search, reference-database filter, edit, delete
- **Expiring report** for today + the next 2 days (copyable text)
- CSV / JSON export of the filtered rows
- auto-refresh every 30 s (when the tab is visible and no modal is open)
- responsive layout for tablets/phones

Desktop/API email sending and automatic cloud sync remain in the Python app +
private data repo; the GitHub Actions workflow still sends the daily email from
the synced snapshot. (Continuous two-way sync between the desktop SQLite store
and this D1 database is the next integration step.)

## Layout

| Path | Purpose |
|---|---|
| `src/index.js` | Worker: sessions/auth, `/api/products/:upc`, `/api/expirations` CRUD, `/api/report`, `/api/meta`, `POST /api/sync/reference` (Bearer `SYNC_TOKEN`) |
| `public/index.html` | UI shell: login, toolbar, scan/search rows, table, modals |
| `public/app.js` | UI logic: scanner burst detection, expiry modal, report, export, sort/filter |
| `public/style.css` | macOS-inspired styling, responsive rules |
| `migrations/0001_init.sql` | D1 schema: `products`, `expirations`, `meta` |
| `wrangler.toml` | Worker name, custom-domain routes (`spoiled-rotten.date`, `www...`), D1 binding `DB`, assets binding `ASSETS`, vars `STORE_TZ=America/New_York`, `REPORT_DAYS=2` |

## API summary

```
POST   /api/login              {password} -> HttpOnly session cookie (30d)
POST   /api/logout
GET    /api/session            {authenticated}
GET    /api/health
GET    /api/meta               {today, labels:[{label,count}], product_count, report_days}
GET    /api/products/:upc      reference product for scanning (404 if unknown)
GET    /api/expirations        [{id, upc, title, ..., expiration_date, quantity, source_db, ...}]
POST   /api/expirations        {upc, expiration_date, quantity} -> 201 {entry}
PATCH  /api/expirations/:id    {expiration_date?, quantity?}
DELETE /api/expirations/:id
GET    /api/report?days=2      entries expiring today..today+days
POST   /api/sync/reference     Bearer SYNC_TOKEN; {products:[...]} upserts catalogue
```

All except health/session/login/logout and the sync route require the session
cookie. UPCs must already exist in `products` (seed=true reference); dates are
validated (ISO `YYYY-MM-DD` or US forms); quantities are whole numbers.

## Deploy / update

```bash
cd web
npm install
npx wrangler login                    # one-time browser OAuth
npx wrangler d1 execute spoilage-tracker-db --remote --file migrations/0001_init.sql
npx wrangler d1 execute spoilage-tracker-db --remote --file seed.sql   # local seed file (git-ignored)
npx wrangler secret put APP_PASSWORD   # web login password (prompts hidden)
npx wrangler secret put SESSION_SECRET # random 64-hex; cookies invalidated when changed
npx wrangler secret put SYNC_TOKEN     # bearer token for /api/sync/reference
npx wrangler deploy
```

`seed.sql` is generated locally from `../reference.json` (the barcode-inventory
reference snapshot) plus the local `../spoilage.db` entries; it is git-ignored
along with `.dev.vars`, `node_modules`, `.wrangler`.

Local development:

```bash
cd web
npx wrangler dev   # http://127.0.0.1:8787; uses .dev.vars for local secrets
```

## Notes

- The D1 database id lives in `wrangler.toml` (`spoilage-tracker-db`).
- Pushing catalogue updates (new products from the scanner app) can use
  `POST /api/sync/reference` with `Authorization: Bearer <SYNC_TOKEN>` and
  `{"products":[...]}` (upserts by UPC).
- D1 is the web write target; entries logged on the web do not yet flow back
  into the local `spoilage.db` or the GitHub data repo / daily-email snapshot.
- Rotating `APP_PASSWORD` logs everyone out only when `SESSION_SECRET` changes
  (existing cookies remain valid until expiry otherwise).
