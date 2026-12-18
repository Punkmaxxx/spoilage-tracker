# Spoilage Tracker

A local-first **expiration-date & incoming-stock log** for products that
already exist in your [barcode-inventory](https://github.com/Punkmaxxx/barcode-inventory)
databases. Built on the scanner app's macOS-inspired Tkinter UI: scan a
UPC/EAN with a standard wireless barcode reader (HID / keyboard-wedge), it
matches the product in your reference databases, then **automatically pops up
a window asking for just two things**:

1. **Expiration date**
2. **Stock / inventory** (units received)

Each delivery gets logged into a spoilage store and shows up in an
**expiration status list** (Expired / Today / Tomorrow / In N days) — a
running log of expiring perishable products. The daily **expiring report**
covers today and the next two days so it can later feed a system that emails
the list every morning for pull-or-sale decisions.

Python GUI DB

## Features

- **Same scanner UX as barcode-inventory** — HID barcode bursts detected by
  keystroke timing anywhere in the window, or type/paste a UPC/EAN into the
  scan box and press Enter.
- **Reference-product matching** — reads the labeled product databases made
  by the scanner app (one SQLite file per aisle/section). Scanning an item
  only logs it if the UPC/EAN matches an existing product; unknown codes are
  ignored (and noted in the Activity Log) — this app never creates new
  products.
- **Automatic 2-field popup** — when the scan matches, a modal "Log
  expiration" window opens with only **Expiration date** and **Stock /
  inventory** (plus the product summary and UPC for confirmation). Both
  fields are validated inline; Save writes the entry.
- **Expiration status list** — every entry with Status, Expires, UPC/EAN,
  Product, Brand, Category, Stock, Source and Logged columns. Rows are
  color-highlighted (expired, today, next two days), sorted by expiration
  date by default, and **sortable by any heading** (click for ascending ▲,
  click again for descending ▼). Live search across product/brand/UPC/
  category/source; **Reference database** dropdown filters by aisle.
- **Edit / delete entries** — double-click a row (or **Edit entry…**) to
  change its expiration date or stock in the same 2-field popup; **Delete**
  asks for confirmation.
- **Expiring report** — **Expiring report…** opens a copyable plain-text
  report for **today + the next 2 days** (today, tomorrow, in 2 days), ready
  to become the body of the future daily email. Also available from the CLI
  as text or JSON (`--report`, `--json`).
- **Export** the current list to CSV or JSON (includes enriched product
  fields + computed `days_until` / `status`).
- **Email reports** — **Send email** sends the daily expiring report
  immediately (plain text + HTML), and the app checks the configured
  `daily_time` every few seconds while open so it sends automatically once
  per day (also available as CLI `--email` / `--daemon`).
- **Automatic cloud backup** — the spoilage database, reference snapshot and
  latest reports upload to a private GitHub data repo automatically when
  changes are pending and a connection is available (retries while the app
  stays open) and once more just before the app exits.
- **Cloud daily email** — the D1-backed Worker endpoint (`/api/run-daily-email`,
  Brevo HTTP API) is the primary daily sender with a GitHub Actions workflow
  in the data repo (no laptop needed); it falls back to the older snapshot
  SMTP sender if the D1 endpoint is unavailable or unconfigured. Brevo domain
  authentication (`spoiled-rotten.date`) is completed in production and the
  Worker `BREVO_API_KEY` secret is installed. Can be triggered manually,
  including dry-run previews.
- **Separate spoilage store** — runtime entries live in `spoilage.db` next
  to the scripts (git-ignored), never touching the scanner app's product
  databases.
- **Offline unit tests** for reference loading, date/quantity validation,
  entry CRUD, status calculation, report window and export fields.

## Web interface + cloud apps (Cloudflare Workers + D1) — live

**Live:** https://spoiled-rotten.date (also https://www.spoiled-rotten.date)

One Cloudflare Worker + D1 backend now serves both apps:

- **`/spoilage/`** — Spoilage Tracker web UI: scanner-burst capture, scan ->
  reference lookup -> expiry popup (date + stock), status table, report, export.
- **`/inventory/`** — Barcode Inventory web UI: labeled databases, scanner ->
  immediate placeholder save + per-database persistent lookup queue ->
  online enrichment + category inference -> quantity, product details editor,
  category presets, inline category dropdown in each table row, **Audit
  catalog toggle** (ignore existing UPCs with no qty/lookup change; add new
  UPCs once), **Audit inventory toggle** (per-item units-on-hand popup,
  prefilled absolute stock, Enter or 5-second auto-save, scan next UPC to save
  and advance), **Sync Data modal** (add local new items to cloud, bring cloud
  new items into local, merge both ways additive-only, or wipe local backup
  and refresh from cloud), database management (new/rename/copy/clear/delete),
  export. Audit buttons sit on their own row below the database selector; Sync
  Data is on the top toolbar row. Switching/creating databases never drops a
  lookup backlog; audit modes stay active across database switches.
  **Multi-user rule:** the whole system (inventory + spoilage + D1) is meant
  for multiple employees at once; web apps auto-refresh cloud state every 30s
  and cloud scans use atomic upserts/additive sync so concurrent writes do not
  collide or overwrite each other. **Named accounts:** login uses
  username (case-insensitive) + password (case-sensitive); three roles —
  Admin (full read/write/manage), Staff (read + inventory scans/count
  amendments + catalog audit + spoilage check-ins/edits, no metadata/delete/
  DB management), Read-only (read/export only; sole write exception is Audit
  catalog mode shelf scans). New accounts use a temporary password and must set
  their own password at first login; Change password is in the header.
  Product/expiration edits use per-field conflict checks: only changed fields
  are sent with their original values (`base_fields`); edits to different
  fields merge cleanly, while same-field edits show a “This item is being
  edited/added elsewhere” prompt listing each conflicting field (your value,
  their value, editor, time) with **Keep existing data** (default; keeps the
  other device's conflicting field values and still saves your other changes)
  or **Force this add/edit**; activity log records employee + device labels
  and who changed what.
- **`/`** — landing page linking both apps. Both share the same login session,
  database, and reference catalogue (the `reference_products` view reads the
  active inventory databases, so inventory additions are immediately available
  to Spoilage Tracker).

See `web/README.md` for the D1 schema, API endpoints, deploy/seed commands and
the sync design.

**Offline + local device backups:** both web apps are offline-capable (service
worker shell cache plus `localStorage` state/catalogue snapshots). Offline
writes queue in an outbox with idempotent `op_id`s and sync automatically when
the connection returns. The inventory web app also persists its per-database
lookup backlog in D1 (`inventory_lookup_queue`) and drains it while the page is
open / when it is reopened, matching the desktop scanner's per-database queue.
Pending lookups are also drained when no page is open: a free GitHub Actions
workflow in the private data repo pings the Worker's protected
`/api/run-cron` endpoint every 5 minutes with `CRON_SECRET` (a native
Cloudflare cron trigger remains optional). The `spoilage-tracker` desktop app
remains a local-first SQLite copy; the sibling `barcode-inventory` desktop app
now has a background local-mode adapter (`cloud_agent.py`) that pulls the
cloud change feed (`/api/sync/changes`) into its local SQLite databases and
replays local scans/edits/quantity changes/deletes through a persistent
op-id outbox (plus additive push and Live Mode). The
daily email workflow now calls the Worker's D1 report endpoint first
(`/api/run-daily-email`) and retains the snapshot SMTP path as a fallback.

## Requirements

- Python **3.10+** (stdlib only: `tkinter`, `sqlite3`, `csv`, `json`, …)
- The scanner app's product databases to use as the reference catalogue
  (e.g. a sibling clone of `barcode-inventory` with its `databases/` folder)
- A display server for the GUI (the CLI runs headless)

## Installation

```bash
git clone https://github.com/Punkmaxxx/barcode-inventory.git
git clone https://github.com/Punkmaxxx/spoilage-tracker.git
cd spoilage-tracker
```

Nothing else to install. Keep the two repos side by side so
`spoilage-tracker` can find `barcode-inventory/databases/` automatically, or
point at the reference folder explicitly:

```bash
python3 spoilage_app.py --reference-dir /path/to/barcode-inventory/databases
# or copy the scanner's product *.db files into ./reference/
# or: export SPOILAGE_REFERENCE_DIR=/path/to/barcode-inventory/databases
```

## Usage

### GUI

```bash
python3 spoilage_app.py
python3 spoilage_app.py --reference-dir ../barcode-inventory/databases
python3 spoilage_app.py --store /path/to/spoilage.db
```

Workflow:

1. **Scan or type a UPC/EAN** and press Enter (a wireless scanner sends the
   digits + Enter automatically).
2. If the code is **not** in any reference database, the Activity Log notes
   it ("not found in reference databases — no expiration logged") and
   nothing is stored.
3. If it **matches**, the **Log expiration** window opens automatically:
   - **Expiration date** — `YYYY-MM-DD` accepted (`MM/DD/YYYY`, `M/D/YY`,
     `Dec 25, 2026`, and bare `MM/DD` for the current year also work).
   - **Stock / inventory** — whole number of units received (0 or more).
   - **Save entry** logs it; **Cancel** / Esc discards. The new row appears
     in the status table immediately.
4. Repeat for the whole delivery. Double-click a row to edit its date/stock;
   select + **Delete** removes it (with confirmation).
5. **Expiring report…** shows the plain-text list for today and the next two
   days with a **Copy text** button.
6. **Export ▾** writes CSV or JSON of the currently filtered list; the
   **Reference database** dropdown limits the table (and export) to one aisle
   ("All databases" shows everything).
7. **Send email** sends the report email immediately; **Sync now** uploads the
   database to the cloud data repo. Both also happen automatically — see
   below.

Default reference location search order: `$SPOILAGE_REFERENCE_DIR` →
`../barcode-inventory/databases` → `./reference`. Default store:
`spoilage.db` next to the scripts (override with `--store` or
`$SPOILAGE_STORE`).

### CLI

Interactive mode (prompts `UPC>`; a scanner sends the code + Enter):

```bash
python3 spoilage_cli.py [--store PATH] [--reference-dir PATH]
```

At the `UPC>` prompt: enter a code and it matches the reference, then asks
`Expiration date (YYYY-MM-DD):` and `Stock / inventory:`. Commands: `list`,
`report [days]`, `stats`, `search <text>`, `delete <id>`, `export
<file.csv|.json>`, `reference`, `help`, `quit`.

Non-interactive reports and utilities (the future daily-email hooks):

```bash
python3 spoilage_cli.py --report                    # today + next 2 days (text)
python3 spoilage_cli.py --report --days 5           # wider window
python3 spoilage_cli.py --report --json             # JSON rows for email tooling
python3 spoilage_cli.py --list                      # full status list
python3 spoilage_cli.py --list --search milk --source Dairy
python3 spoilage_cli.py --stats
python3 spoilage_cli.py --export spoilage.csv       # or .json
```

## Email reports (button + automatic daily)

Create a git-ignored `spoilage-mail.json` next to the scripts from
`spoilage-mail.example.json` (or set environment variables):

```json
{
  "smtp_host": "smtp.gmail.com",
  "smtp_port": 465,
  "security": "ssl",
  "username": "you@gmail.com",
  "password": "your-16-char-app-password",
  "from_addr": "you@gmail.com",
  "to_addrs": ["you@gmail.com"],
  "daily_time": "07:00",
  "subject_prefix": "Spoilage report"
}
```

- **Gmail:** use an **App Password** (Google Account → Security → 2-Step
  Verification → App passwords), not your normal password. Other providers
  work too (`security`: `ssl` on 465, `starttls` on 587, or `none`).
- Env overrides (used by the cloud workflow too): `SPOILAGE_SMTP_HOST`,
  `SPOILAGE_SMTP_PORT`, `SPOILAGE_SMTP_SECURITY`, `SPOILAGE_SMTP_USER`,
  `SPOILAGE_SMTP_PASS`, `SPOILAGE_EMAIL_FROM`, `SPOILAGE_EMAIL_TO` (comma
  separated), `SPOILAGE_DAILY_TIME` (`HH:MM` 24-hour local time).
- **Manual send:** the GUI **Send email** button, `spoilage_cli.py --email`,
  or the interactive `email` command. The email has a plain-text body and an
  HTML version and contains the **today / tomorrow / in 2 days** report
  (subject e.g. `Spoilage report — 2026-12-16 (2 items expiring)`).
- **Automatic daily send:** while the GUI is open, a timer checks roughly
  every 15 seconds; once the configured `daily_time` passes (and today's
  email hasn't gone out yet — tracked in the store's `meta`
  `last_daily_email_date`), it sends the report in the background and logs
  the result. If the app is opened later in the day and the email wasn't sent
  today, it catches up and sends immediately. Set `"daily_auto": false` in
  `spoilage-mail.json` to turn the GUI's automatic daily send off while
  keeping the **Send email** button working — do this when the GitHub Actions
  cloud workflow is your daily sender, so you don't get two emails on days
  the laptop is open.
- **CLI daemon (runs without the GUI):**

```bash
python3 spoilage_cli.py --daemon      # stays running, sends daily at daily_time
python3 spoilage_cli.py --email       # send the report now
```

- `spoilage-mail.json` is git-ignored — credentials never go into the repo.

**Troubleshooting Gmail / SMTP errors**

- **`Connection unexpectedly closed` or `SMTP login rejected`:** you're almost
  certainly using your **normal Gmail password** instead of an **App
  Password**. Gmail requires 2-Step Verification + an App Password for SMTP.
  1. Turn on 2-Step Verification (Google Account → Security → 2-Step
     Verification) if it isn't already on.
  2. Create an App Password: Google Account → Security → **App passwords**
     (`https://myaccount.google.com/apppasswords`); name it e.g.
     "Spoilage Tracker". Google shows a **16-character** code (often shown
     as 4 groups of 4 letters). Paste it **without spaces** into
     `spoilage-mail.json`'s `password` field (and into the data repo's
     `SPOILAGE_SMTP_PASS` secret for the cloud workflow).
  3. Check port/security: `465` + `ssl` or `587` + `starttls`.
  4. If you ever typed your normal password somewhere insecure, change your
     Google account password and create a new App Password.
- Scheduled retries after a failure are throttled to once every 5 minutes
  (manual **Send email** still tries immediately) so the log doesn't fill with
  repeats.

### Using a non-Google SMTP relay

The app works with **any standard SMTP server** — the Gmail settings above are
only one option.

**Do you need to buy a domain?** Not for one report email a day:

- **No domain, no extra accounts:** Gmail SMTP + a 16-character **App
  Password** (steps above) is free and reliable — especially when the
  recipient is also a Gmail inbox. That's the simplest path.
- **No domain, avoiding Google SMTP:** **Brevo** and **Mailjet** free plans
  accept signup with an ordinary email address and let you verify a sender
  address (they email you a confirmation link/code). Sending "from" a free
  Gmail/Outlook address through them can be flagged because SPF/DKIM don't
  align with the From domain, so deliverability is less certain — test it.
- **SMTP2GO requires a domain:** signup rejects Gmail/Yahoo addresses
  ("error code 6 — please use an email at your own domain"). Skip it unless
  you buy a domain.
- **Buying a domain** (roughly $10–15/year at Cloudflare Registrar, Porkbun,
  Namecheap, …) is optional, not required today. It lets you fully
  authenticate SPF/DKIM with any relay and use a permanent sender like
  `spoilage@yourdomain`, and it's reusable later for the cloud web
  interface/API or the Android app. Only worth it if you want guaranteed
  third-party-relay deliverability now or a branded address.

| Provider | Signup email | SMTP host / port / security | Credentials | Free tier (Dec 2026) |
|---|---|---|---|---|
| **Gmail SMTP** (no domain needed) | existing Gmail account | `smtp.gmail.com` · `465` + `ssl` (or `587` + `starttls`) | Gmail address + 16-char **App Password** | free |
| **Brevo** | any email | `smtp-relay.brevo.com` · `587` + `starttls` (or `465` + `ssl`) | Brevo login email + SMTP key (SMTP & API → SMTP tab) | 300 emails/day, no card |
| **Mailjet** | any email | `in-v3.mailjet.com` · `587` + `starttls` (or `465` + `ssl`) | API key (username) + API secret | 6,000/month (200/day); verify sender |
| **SMTP2GO** | own/business domain only | `mail.smtp2go.com` · `587` + `starttls` (or `465` + `ssl`) | SMTP username + password from SMTP Users | 1,000/month (200/day) |

For example, a Brevo `spoilage-mail.json` (also
`spoilage-mail.brevo.example.json`):

```json
{
  "smtp_host": "smtp-relay.brevo.com",
  "smtp_port": 587,
  "security": "starttls",
  "username": "you@example.com",
  "password": "your-brevo-smtp-key",
  "from_addr": "your-verified-sender@example.com",
  "to_addrs": ["punkmaxx@gmail.com"],
  "daily_time": "07:00",
  "subject_prefix": "Spoilage report"
}
```

- `to_addrs` can still be `punkmaxx@gmail.com` — only the **sending relay**
  changes.
- `from_addr` must be a sender address you **verify** in the provider's
  dashboard.
- For the cloud GitHub Actions workflow, put the same values (host/port/
  security/user/pass/from/to) in the data repo secrets — names are unchanged
  (`SPOILAGE_SMTP_HOST`, `SPOILAGE_SMTP_PORT`, `SPOILAGE_SMTP_SECURITY`,
  `SPOILAGE_SMTP_USER`, `SPOILAGE_SMTP_PASS`, `SPOILAGE_EMAIL_FROM`,
  `SPOILAGE_EMAIL_TO`).

## Cloud sync (automatic database backup)

The app uploads the local database to a **private** GitHub data repository
(`Punkmaxxx/spoilage-tracker-data` for this deployment) using the GitHub
Contents API — no git binary needed:

| File | Contents |
|---|---|
| `spoilage.db` | consistent SQLite snapshot (entries + meta) |
| `reference.json` | snapshot of the reference product catalogue |
| `report.json` | today + next 2 days expiring rows (export fields) |
| `report.txt` | same report as plain text (the future email body) |

Create a git-ignored `spoilage-sync.json` next to the scripts from
`spoilage-sync.example.json`:

```json
{
  "enabled": true,
  "provider": "github",
  "repo": "Punkmaxxx/spoilage-tracker-data",
  "branch": "main"
}
```

- **Token lookup:** `SPOILAGE_SYNC_TOKEN` → `GITHUB_TOKEN` → `token` in
  `spoilage-sync.json` → `token_file` → `gh auth token` (if you're logged in
  with the GitHub CLI, nothing else is needed). Env overrides:
  `SPOILAGE_SYNC_ENABLED`, `SPOILAGE_SYNC_REPO`, `SPOILAGE_SYNC_BRANCH`,
  `SPOILAGE_SYNC_TOKEN`, `SPOILAGE_SYNC_TOKEN_FILE`.
- **Automatic when online while the app is open:** every local change bumps
  `dirty` + `revision` in the store's `meta` table. A background tick (15 s)
  uploads when `dirty=1` and sync is configured; if the network/API fails it
  logs once ("will retry automatically when online") and retries on later
  ticks (throttled ~20 s), so a reconnection is picked up without restarting.
  Only if no new edit happened during the upload does it clear `dirty`
  (a scan logged mid-upload stays dirty and gets synced next time).
- **Automatic before exit:** on window close (or `app.shutdown()`), if changes
  are unsynced it attempts a final upload (up to 8 s) before closing.
- **Manual:** the GUI **Sync now** button, `spoilage_cli.py --sync`, or the
  interactive `sync` command. Log lines report the files uploaded, repo and
  timestamp; `meta` records `last_sync_at` / `last_sync_repo`.
- The repo must already exist (create it once; e.g.
  `gh repo create Punkmaxxx/spoilage-tracker-data --private`). If no
  `spoilage-sync.json` exists, cloud sync is simply off and nothing leaves the
  laptop.

## Cloud daily email (D1 report + Brevo HTTP API, GitHub Actions scheduler)

The private data repo `Punkmaxxx/spoilage-tracker-data` runs
`.github/workflows/daily-email.yml` every day at **11:00 UTC (6:00 AM EST)**
and on manual dispatch. It first calls the production Worker's protected
endpoint (source of truth = D1 `expirations` + `reference_products`):

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" \
  https://spoiled-rotten.date/api/run-daily-email
# preview only (no email): add ?dry=1
```

- Worker vars/secrets: `DAILY_EMAIL_FROM` (var, e.g.
  `Spoilage Tracker <spoilage@spoiled-rotten.date>`), `DAILY_EMAIL_TO`
  (secret, recipients), `BREVO_API_KEY` (secret, Brevo v3 API key
  `xkeysib-…`; **not** the `xsmtpsib-…` SMTP key), `CRON_SECRET` (already
  set). `GET/POST` requires `Authorization: Bearer <CRON_SECRET>`; `?dry=1`
  returns subject/text/HTML/count without sending; `?days=N` overrides the
  `REPORT_DAYS` window (default today + 2 days, `America/New_York`).
- The email content (today/tomorrow/in N days headings, bullets, HTML tables,
  subject `<prefix> — <date> (N items expiring)`) mirrors the desktop report.
- The workflow tries D1 first; if the endpoint is unavailable or unconfigured
  (for example if `BREVO_API_KEY` is missing), it falls back to the original
  data-repo snapshot + `spoilage_cli.py --email` SMTP path if those secrets
  exist. Dry-run manual trigger: `gh workflow run daily-email.yml -R
  Punkmaxxx/spoilage-tracker-data -f dry_run=true`; real send:
  `gh workflow run daily-email.yml -R Punkmaxxx/spoilage-tracker-data`.
- **Domain authentication (`spoiled-rotten.date` in Brevo):** completed in
  production 2026-12-18. Run `python3 web/scripts/setup_brevo_domain.py` with
  a Brevo API v3 key saved at git-ignored `.brevo-api-key` (or env
  `BREVO_API_KEY`) and a Cloudflare DNS API token (Zone:Read + DNS:Edit for
  this zone) saved at git-ignored `.cloudflare-dns-token` (or env
  `CLOUDFLARE_DNS_TOKEN`). Brevo's current v3 API takes `{"name": domain}` on
  `POST /v3/senders/domains` (not `domain`) and returns dual **CNAME** DKIM
  records (`dkim1Record` at `brevo1._domainkey` → `b1.spoiled-rotten-date.dkim.brevo.com`,
  `dkim2Record` at `brevo2._domainkey` → `b2.spoiled-rotten-date.dkim.brevo.com`,
  plus the classic TXT `dkim_record` fallback); the script publishes those,
  the `brevo-code:…` TXT at the root, DMARC at `_dmarc`
  (`v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com`) and SPF at the root
  (`v=spf1 include:spf.brevo.com ~all`) via Cloudflare DNS, checks DoH
  visibility by record type, then calls Brevo's authenticate endpoint. It
  never prints credentials. **Production status:** DNS records created and
  visible via DoH; Brevo authenticate succeeded (`verified: true`,
  `authenticated: true`, all `dns_status` true); Worker secret
  `BREVO_API_KEY` installed (dry-run `brevo_key_configured: true`); real send
  workflow `50220864664` returned `sent: true` + `messageId`
  `<202612180356.60015671733@smtp-relay.mailin.fr>` and Brevo's event log
  shows it **delivered and opened** for the configured recipient.

**Fallback/desktop SMTP secrets (existing legacy path, never in chat/code):**

```bash
gh secret set -R Punkmaxxx/spoilage-tracker-data SPOILAGE_SMTP_HOST   --body "smtp.gmail.com"
gh secret set -R Punkmaxxx/spoilage-tracker-data SPOILAGE_SMTP_PORT   --body "465"
gh secret set -R Punkmaxxx/spoilage-tracker-data SPOILAGE_SMTP_SECURITY --body "ssl"
gh secret set -R Punkmaxxx/spoilage-tracker-data SPOILAGE_SMTP_USER   --body "you@gmail.com"
gh secret set -R Punkmaxxx/spoilage-tracker-data SPOILAGE_SMTP_PASS   --body "your-app-password"
gh secret set -R Punkmaxxx/spoilage-tracker-data SPOILAGE_EMAIL_FROM  --body "you@gmail.com"
gh secret set -R Punkmaxxx/spoilage-tracker-data SPOILAGE_EMAIL_TO    --body "you@gmail.com"
```

(Or set them in the repo's Settings → Secrets and variables → Actions.) Until
at least `SPOILAGE_SMTP_HOST` and `SPOILAGE_EMAIL_TO` are set, the workflow
exits cleanly with a "SMTP secrets not configured — skipping" notice instead
of failing.

- **Manual cloud send:** `gh workflow run daily-email.yml -R Punkmaxxx/spoilage-tracker-data`
  and watch it with `gh run list -R Punkmaxxx/spoilage-tracker-data` /
  `gh run view <id> -R Punkmaxxx/spoilage-tracker-data`.
- **Change the schedule:** edit the `cron:` line in
  `.github/workflows/daily-email.yml` (UTC; `0 11 * * *` = 6 AM Eastern
  Standard, 7 AM Eastern Daylight). GitHub Actions cron can start a few
  minutes late.
- **What triggers the cloud copy being fresh:** the D1 path is always
  current (no desktop upload needed). The fallback snapshot is refreshed by
  the desktop app when changes happen / on exit. If the laptop is off and
  the fallback is active, it sends the last uploaded snapshot.
- GitHub Actions includes 2,000 free minutes/month on private repos; this job
  uses only a few seconds per day. Scheduled workflows in *public* repos are
  auto-disabled after 60 days without repo activity — the data repo is
  private, and a manual `workflow_dispatch` re-runs it anytime.

## Free hosting options & the cloud roadmap

> **Implemented:** the web interface now runs on **Cloudflare Workers + D1**
> in `web/`, live at https://spoiled-rotten.date (custom domain
> `spoiled-rotten.date`). The table below explains the trade-offs that led
> there; the daily email still runs via GitHub Actions.

Short version of what is actually free/possible (checked Dec 2026):

| Option | Can run the Python apps? | Scheduled daily email? | Always-on web UI / DB? | Cost |
|---|---|---|---|---|
| **GitHub Actions** (implemented) | Runs report scripts on a schedule (ephemeral worker) | ✅ cron + manual | ❌ no inbound web server / interactive UI | Free (public unlimited; private 2,000 min/mo) |
| **GitHub Pages** | ❌ static files only | ❌ | ⚠️ read-only static dashboard only (can be generated by Actions); no server code or DB writes | Free for public repos |
| **Cloudflare Workers + D1 + Cron Triggers** | Rewrite in JS/TS (or call an API) | ✅ Cron Triggers | ✅ always-on web UI + SQLite-like D1 DB + API; needs port of the logic; email via HTTP API (e.g. Resend/Brevo) | Free tier: 100k req/day, D1 5 GB total/500 MB per DB, cron included |
| **PythonAnywhere (free)** | ✅ one web app + 512 MB persistent disk (SQLite OK) | ❌ scheduled tasks are paid-only for accounts created after Jan 2026 (could be poked daily by GitHub Actions) | ✅ web UI at `username.pythonanywhere.com` | Free web app; scheduled tasks need $10/mo tier |
| **Render / Vercel-style free web services** | ✅ Python web app | ❌/limited; free instances sleep and disks are ephemeral (need external DB) | ⚠️ sleeps when idle | Free tier |

**Recommendation for the eventual always-on system:** keep the desktop apps
as they are now (barcode scanner + spoilage tracker local, sync to cloud),
use **GitHub Actions** now for daily email, and when you want an always-on
cloud database + web interface, move the sync target to **Cloudflare Workers
+ D1 + Cron Triggers** (or a small always-free VM / PythonAnywhere web app
waking itself via HTTP). Both desktop apps already keep product data and
spoilage data in portable SQLite; a web API over the same tables is the
straightforward next step, and the Android app can then talk to that API
instead of touching SQLite. GitHub Pages can show a read-only daily report
dashboard generated by the same Actions workflow, but it cannot host the
editing UI or database. None of the truly free web hosts give a full
"run Python via cron + always-on server + persistent DB" without either a
paid tier or a rewrite; the GitHub Actions + private data repo setup covers
the daily-email requirement at $0 today.

## Reference databases

The reference catalogue is read-only. Every `*.db` file in the reference
folder with a `products` table (the barcode-inventory schema: at least
`upc`, `title`, `brand`, `category`, `size`) is loaded; `order.json` from
the scanner app is honoured for the label order. If the same UPC appears in
several databases, the first database in that order wins. Each matched
product remembers its source database label, which is stored with the entry
(`source_db`) and shown in the **Source** column.

## Expiration status rules

| Days until expiry | Status | Row highlight |
|---|---|---|
| < 0 | `Expired Nd` | red tint |
| 0 | `Today` | amber tint |
| 1 | `Tomorrow` | yellow tint |
| 2 | `In 2 days` | yellow tint |
| 3–7 | `In N days` | alternating rows |
| > 7 | `In N days` | alternating rows |

- **Expiring report / daily email body:** entries whose expiration date is
  **today through today + 2 days** (days 0, 1, 2), grouped under `Today`,
  `Tomorrow`, and `In 2 days`. Already-expired entries are excluded from that
  report but counted in the header stats (`N expired`).
- **For future email integration:** use `daily_report_text(expiring_entries(
  store, catalog))` from `spoilage_db.py`, or run
  `spoilage_cli.py --report [--json]`.

## Data files

- `spoilage.db` (and `-wal`/`-shm`) — this app's store; git-ignored runtime
  data. Never touches the reference databases.
- Schema:

```sql
CREATE TABLE expirations (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    upc             TEXT NOT NULL,
    expiration_date TEXT NOT NULL,              -- ISO YYYY-MM-DD
    quantity        INTEGER NOT NULL DEFAULT 0, -- stock / inventory received
    source_db       TEXT DEFAULT '',            -- reference database label
    recorded_at     TEXT NOT NULL,              -- ISO 8601 UTC
    updated_at      TEXT NOT NULL
);

CREATE TABLE meta (
    key   TEXT PRIMARY KEY,                     -- 'dirty', 'revision',
    value TEXT                                  -- 'last_daily_email_date',
                                                -- 'last_sync_at', ...
);
```

Product title/brand/category/size are looked up live from the reference
databases when displaying, exporting and reporting, so a corrected product
name in barcode-inventory shows up here automatically.

## Project structure

| File | Purpose |
|---|---|
| `spoilage_app.py` | Tkinter GUI: scanner-burst detection, expiration status table, `ExpiryDialog` (the 2-field popup), `ReportDialog`, export, reference filter |
| `spoilage_cli.py` | Terminal CLI: interactive scan/expiry prompting, `--report` / `--list` / `--stats` / `--export`, `--email`, `--daemon`, `--sync` |
| `spoilage_db.py` | Reference catalogue reader (dir or JSON snapshot), spoilage SQLite store + `meta`, date/quantity validation, status rules, daily report text, export rows |
| `spoilage_mail.py` | SMTP config (`spoilage-mail.json`/env), plain+HTML report email, send, daily-schedule helpers |
| `spoilage_sync.py` | Local bundle (db snapshot + reference/report files) and GitHub Contents API upload; config/token resolution |
| `spoilage-mail.example.json` | Template for git-ignored `spoilage-mail.json` |
| `spoilage-sync.example.json` | Template for git-ignored `spoilage-sync.json` |
| `test_spoilage.py` | Offline unit tests (reference, dates, store, report, CLI) |
| `spoilage.db` | Runtime spoilage entries (created on first use, git-ignored) |
| `web/` | Unified Cloudflare Worker + D1 cloud apps (spoilage + inventory), offline PWA assets, sync API — live at https://spoiled-rotten.date; see `web/README.md` |
| `web/public/outbox.js` | Shared offline outbox + device-label helper (classic script) |
| `web/tests/` | Node test suite (`npm test`): per-field conflict logic, lookup mapping/parity, offline outbox |
| `HANDOFF.md` | Handoff notes: cloud architecture, deploy/run, offline/sync, pitfalls, next steps |

## Tests

```bash
python3 -m unittest test_spoilage -v   # 25 offline tests
cd web && npm test                     # 22 Node tests (web/src lookup/fields + offline outbox)
```

## Notes & limits

- This app is for **existing products**: create/identify products with the
  barcode-inventory scanner app first; then scan them here to log expiration
  dates and incoming stock.
- Multiple entries per UPC are allowed (different expiration dates/batches
  from different deliveries) — each scan adds a new batch row.
- Anomaly detection (repeatedly spoiled cases, etc.) is planned for a later
  iteration; the entry log (upc, date, stock, timestamp, source) is the base
  data for it.
- No third-party packages needed; Pillow is not required.

## License

No license file is included in this repository. All rights reserved by the
author unless a license is added.
