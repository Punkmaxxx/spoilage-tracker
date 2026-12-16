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
- **Separate spoilage store** — runtime entries live in `spoilage.db` next
  to the scripts (git-ignored), never touching the scanner app's product
  databases.
- **Offline unit tests** for reference loading, date/quantity validation,
  entry CRUD, status calculation, report window and export fields.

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
```

Product title/brand/category/size are looked up live from the reference
databases when displaying, exporting and reporting, so a corrected product
name in barcode-inventory shows up here automatically.

## Project structure

| File | Purpose |
|---|---|
| `spoilage_app.py` | Tkinter GUI: scanner-burst detection, expiration status table, `ExpiryDialog` (the 2-field popup), `ReportDialog`, export, reference filter |
| `spoilage_cli.py` | Terminal CLI: interactive scan/expiry prompting, `--report` / `--list` / `--stats` / `--export` |
| `spoilage_db.py` | Reference catalogue reader, spoilage SQLite store, date/quantity validation, status rules, daily report text, export rows |
| `test_spoilage.py` | Offline unit tests (reference, dates, store, report, CLI) |
| `spoilage.db` | Runtime spoilage entries (created on first use, git-ignored) |

## Tests

```bash
python3 -m unittest test_spoilage -v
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
