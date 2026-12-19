#!/usr/bin/env python3
"""Spoilage Tracker — data layer.

Reads the product databases created by the barcode-inventory scanner app
(read-only reference catalogue) and keeps a separate SQLite store of
expiration-date / incoming-stock entries:

    expirations(id, upc, expiration_date, quantity, source_db,
                recorded_at, updated_at)

Scanning a product in the GUI/CLI matches it against the reference
catalogue.  Delivery check-in asks for an expiration date and the units
received; inventory check records a physical count split by shelf/backstock
location and expiration-date lots.  Entries are listed by expiration date
with a status (Expired / Today / Tomorrow / In N days / ...); the report
covers the coming 7 days (today + next 6) and includes red-flag notices for
large quantities expiring in 3-4 days.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import threading
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

APP_NAME = "Spoilage Tracker"
BASE_DIR = Path(__file__).resolve().parent
DEFAULT_STORE_NAME = "spoilage.db"
DEFAULT_DATABASE_LABEL = "default"
REPORT_DAYS = 6      # whole coming week: today + next 6 days (7-day window)
SOON_DAYS = 2        # entries this close (inclusive of today) are color-coded
RED_FLAG_DAYS = (3, 4)  # days ahead that trigger a sale-planning red flag
RED_FLAG_UNITS = 12     # minimum units expiring in RED_FLAG_DAYS to flag
LOCATIONS = ("shelf", "backstock")
DEFAULT_LOCATION = "backstock"
ENTRY_MODES = ("delivery", "inventory")


def normalize_location(value, default=DEFAULT_LOCATION) -> str:
    """Normalize shelf/backstock location; blank -> default."""
    s = str(value or "").strip().lower()
    if not s:
        return default
    if s in ("shelf", "shelves"):
        return "shelf"
    if s in ("backstock", "back stock", "back-stock", "storage"):
        return "backstock"
    raise ValueError("Location must be 'shelf' or 'backstock'.")


def red_flag_threshold(value=None) -> int:
    """Minimum units for a red flag (env SPOILAGE_RED_FLAG_UNITS / default 12)."""
    if value is not None:
        try:
            return max(1, int(value))
        except (TypeError, ValueError):
            pass
    raw = os.environ.get("SPOILAGE_RED_FLAG_UNITS")
    try:
        return max(1, int(raw)) if raw not in (None, "") else RED_FLAG_UNITS
    except (TypeError, ValueError):
        return RED_FLAG_UNITS

# --------------------------------------------------------------------------
# Reference databases (products created by the barcode-inventory scanner)
# --------------------------------------------------------------------------


def default_reference_dir() -> Path:
    """Where to look for the scanner app's product databases.

    Order: $SPOILAGE_REFERENCE_DIR, then a sibling ``barcode-inventory``
    repo's ``databases/`` folder, then ``./reference`` next to this script.
    """
    env = os.environ.get("SPOILAGE_REFERENCE_DIR")
    if env:
        return Path(env).expanduser()
    for candidate in (BASE_DIR.parent / "barcode-inventory" / "databases",
                      BASE_DIR / "reference"):
        if candidate.is_dir():
            return candidate
    return BASE_DIR.parent / "barcode-inventory" / "databases"


def slugify(label: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (label or "").strip().lower()).strip("-")
    return slug or "database"


def label_from_stem(stem: str) -> str:
    """'cheese-kraut' -> 'Cheese Kraut'."""
    words = [w for w in re.split(r"[-_]+", stem) if w]
    return " ".join(w[:1].upper() + w[1:] for w in words) or stem


class ReferenceCatalog:
    """Read-only index of products from the scanner app's labeled databases.

    Every ``*.db`` file in the reference directory with a ``products`` table
    is read once (and on :meth:`reload`).  ``order.json`` (written by the
    scanner app) is honoured for label ordering when present.
    """

    def __init__(self, reference_dir=None):
        self.reference_dir = (Path(reference_dir).expanduser()
                              if reference_dir else default_reference_dir())
        self.products: dict[str, dict] = {}
        self.labels: list[str] = []
        self.by_label: dict[str, list[str]] = {}
        self.errors: list[str] = []
        self.reload()

    # -- loading ---------------------------------------------------------
    def _db_files(self) -> list[tuple[str, Path]]:
        if not self.reference_dir.is_dir():
            return []
        order: list[str] = []
        try:
            data = json.loads((self.reference_dir / "order.json")
                              .read_text(encoding="utf-8"))
            if isinstance(data, list):
                order = [str(x) for x in data]
        except (OSError, ValueError, TypeError):
            order = []
        pos = {slugify(label): i for i, label in enumerate(order)}
        labelled = [(label_from_stem(p.stem), p)
                    for p in sorted(self.reference_dir.glob("*.db"))]
        labelled.sort(key=lambda item: (pos.get(slugify(item[0]), 10_000),
                                        item[0].lower()))
        return labelled

    def reload(self) -> None:
        products: dict[str, dict] = {}
        labels: list[str] = []
        by_label: dict[str, list[str]] = {}
        errors: list[str] = []

        # A reference "directory" may instead be a JSON catalogue snapshot
        # (written by sync / used by the cloud copy of the app).
        if self.reference_dir.is_file() and self.reference_dir.suffix.lower() == ".json":
            try:
                data = json.loads(self.reference_dir.read_text(encoding="utf-8"))
                raw_products = data.get("products") or {}
                labels = [str(x) for x in (data.get("labels") or [])]
                for key, row in raw_products.items():
                    upc = str(row.get("upc") or key).strip()
                    if not upc:
                        continue
                    products[upc] = {
                        "upc": upc,
                        "title": row.get("title") or "",
                        "brand": row.get("brand") or "",
                        "category": row.get("category") or "",
                        "size": row.get("size") or "",
                        "source": row.get("source") or "",
                    }
                    label = products[upc]["source"]
                    if label and label not in labels:
                        labels.append(label)
                by_label = {label: [upc for upc, p in products.items()
                                    if p.get("source") == label]
                            for label in labels}
            except Exception as exc:
                errors.append(f"{self.reference_dir.name}: {exc}")
            self.products = products
            self.labels = labels
            self.by_label = by_label
            self.errors = errors
            return

        for label, path in self._db_files():
            try:
                uri = f"{path.resolve().as_uri()}?mode=ro"
                con = sqlite3.connect(uri, uri=True)
                con.row_factory = sqlite3.Row
                try:
                    cols = {r[1] for r in
                            con.execute("PRAGMA table_info(products)")}
                    if "upc" not in cols:
                        raise sqlite3.OperationalError("no products table")
                    wanted = ("upc", "title", "brand", "category", "size")
                    sel = ", ".join(c for c in wanted if c in cols)
                    rows = con.execute(
                        f"SELECT {sel} FROM products").fetchall()
                finally:
                    con.close()
            except Exception as exc:  # unreadable / not a scanner DB
                errors.append(f"{path.name}: {exc}")
                continue
            labels.append(label)
            by_label[label] = []
            for r in rows:
                row = dict(r)
                upc = str(row.get("upc") or "").strip()
                if not upc or upc in products:
                    continue
                products[upc] = {
                    "upc": upc,
                    "title": row.get("title") or "",
                    "brand": row.get("brand") or "",
                    "category": row.get("category") or "",
                    "size": row.get("size") or "",
                    "source": label,
                }
                by_label[label].append(upc)
        self.products = products
        self.labels = labels
        self.by_label = by_label
        self.errors = errors

    # -- queries ---------------------------------------------------------
    def lookup(self, code: str) -> dict | None:
        return self.products.get(str(code or "").strip())

    @property
    def product_count(self) -> int:
        return len(self.products)

    def to_dict(self) -> dict:
        """Serializable snapshot (used for the cloud/offline JSON catalogue)."""
        return {
            "version": 1,
            "labels": list(self.labels),
            "products": {upc: dict(p) for upc, p in self.products.items()},
            "by_label": {label: list(upcs)
                         for label, upcs in self.by_label.items()},
        }


def catalog_to_dict(catalog: ReferenceCatalog) -> dict:
    return catalog.to_dict()


def save_catalog_json(catalog: ReferenceCatalog, path) -> None:
    Path(path).write_text(
        json.dumps(catalog.to_dict(), ensure_ascii=False, indent=1),
        encoding="utf-8")


# --------------------------------------------------------------------------
# Codes, dates, quantities
# --------------------------------------------------------------------------


def normalize_code(raw: str) -> str:
    """Trim whitespace/newlines the scanner may append; never strip zeros."""
    return (raw or "").strip()


def is_valid_gtin(code: str) -> bool:
    """GTIN check digit (8-14 digits, incl. UPC-A / EAN-13 / GTIN-14)."""
    if not code or not code.isdigit() or not (8 <= len(code) <= 14):
        return False
    total = sum(int(c) * (3 if i % 2 == 0 else 1)
                for i, c in enumerate(reversed(code[:-1])))
    return (10 - total % 10) % 10 == int(code[-1])


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


_DATE_FORMATS = ("%Y-%m-%d", "%Y/%m/%d", "%m/%d/%Y", "%m-%d-%Y",
                 "%m/%d/%y", "%b %d, %Y", "%B %d, %Y", "%d %b %Y",
                 "%d %B %Y")


def parse_date_input(value, today: date | None = None) -> str:
    """Validate an expiration date and return ISO ``YYYY-MM-DD``.

    Accepts YYYY-MM-DD, MM/DD/YYYY, M/D/YY, 'Dec 25, 2026', etc.  A bare
    ``MM/DD`` (e.g. ``12/25``) uses the current year, rolling to next year
    when that date is already well past (>183 days ago).  Raises
    ``ValueError`` with a short user-facing message.
    """
    today = today or date.today()
    s = str(value or "").strip()
    if not s:
        raise ValueError("Enter the expiration date (YYYY-MM-DD).")
    for fmt in _DATE_FORMATS:
        try:
            return datetime.strptime(s, fmt).date().isoformat()
        except ValueError:
            continue
    m = re.fullmatch(r"(\d{1,2})[/-](\d{1,2})", s)
    if m:
        month, day = int(m.group(1)), int(m.group(2))
        try:
            parsed = date(today.year, month, day)
        except ValueError:
            raise ValueError(f"'{s}' is not a valid date.")
        if (today - parsed).days > 183:
            try:
                parsed = parsed.replace(year=today.year + 1)
            except ValueError:  # Feb 29 on a non-leap year
                raise ValueError(f"'{s}' is not a valid date.")
        return parsed.isoformat()
    raise ValueError("Use YYYY-MM-DD (or MM/DD/YYYY) for the expiration date.")


def parse_quantity(value) -> int:
    """Validate stock/inventory: a whole number >= 0. Raises ValueError."""
    s = str(value if value is not None else "").strip()
    if not s:
        raise ValueError("Enter the stock / inventory quantity.")
    if not re.fullmatch(r"\d+", s):
        raise ValueError("Stock / inventory must be a whole number (0 or more).")
    qty = int(s)
    if qty > 10_000_000:
        raise ValueError("Stock / inventory is too large.")
    return qty


def days_until(expiration_date: str, today: date | None = None) -> int:
    """Days from today until the ISO expiration date (negative = overdue)."""
    today = today or date.today()
    return (date.fromisoformat(expiration_date) - today).days


def expiry_status(expiration_date: str,
                  today: date | None = None) -> tuple[str, str]:
    """Return (label, level) for one expiration date.

    levels: expired | today | tomorrow | two_days | upcoming | ok
    (today/tomorrow/two_days get red/orange/yellow highlighting).
    """
    days = days_until(expiration_date, today)
    if days < 0:
        return (f"Expired {abs(days)}d", "expired")
    if days == 0:
        return ("Today", "today")
    if days == 1:
        return ("Tomorrow", "tomorrow")
    if days == 2:
        return ("In 2 days", "two_days")
    if days <= 7:
        return (f"In {days} days", "upcoming")
    return (f"In {days} days", "ok")


# --------------------------------------------------------------------------
# Spoilage store (expiration-date entries in their own SQLite database)
# --------------------------------------------------------------------------

SCHEMA = """
CREATE TABLE IF NOT EXISTS expirations (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    upc             TEXT NOT NULL,
    expiration_date TEXT NOT NULL,              -- ISO YYYY-MM-DD
    quantity        INTEGER NOT NULL DEFAULT 0, -- stock / inventory received
    source_db       TEXT DEFAULT '',            -- reference database label
    location        TEXT NOT NULL DEFAULT 'backstock', -- shelf | backstock
    entry_mode      TEXT NOT NULL DEFAULT 'delivery',  -- delivery | inventory
    thrown_away     INTEGER NOT NULL DEFAULT 0, -- units thrown away/spoiled
    recorded_at     TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    client_key      TEXT,                       -- stable id for desktop<->D1 sync
    cloud_id        INTEGER,                    -- D1 expirations.id once synced
    cloud_rev       INTEGER NOT NULL DEFAULT 0,
    cloud_synced_at TEXT NOT NULL DEFAULT '',
    cloud_synced_local_at TEXT NOT NULL DEFAULT '',
    cloud_base_json TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_expirations_date ON expirations(expiration_date);
CREATE INDEX IF NOT EXISTS idx_expirations_upc  ON expirations(upc);
CREATE TABLE IF NOT EXISTS sync_deleted (
    client_key  TEXT PRIMARY KEY,
    cloud_id    INTEGER,
    deleted_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT
);
"""

EXPORT_FIELDS = ("upc", "title", "brand", "category", "size",
                 "location", "entry_mode", "thrown_away", "remaining_quantity",
                 "expiration_date", "days_until",
                 "status", "quantity", "source_db",
                 "recorded_at", "updated_at", "id")


def default_store_path() -> Path:
    env = os.environ.get("SPOILAGE_STORE")
    if env:
        return Path(env).expanduser()
    return BASE_DIR / DEFAULT_STORE_NAME


class SpoilageStore:
    """SQLite store for expiration-date / incoming-stock entries."""

    def __init__(self, path=None):
        self.path = str(path) if path else str(default_store_path())
        parent = Path(self.path).parent
        if str(parent) not in ("", "."):
            parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self.conn = sqlite3.connect(self.path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        with self._lock:
            self.conn.executescript(SCHEMA)
            self._migrate_columns_locked()
            self._ensure_client_keys_locked()
            self.conn.commit()

    def _migrate_columns_locked(self) -> None:
        """Add later columns to an existing local database in place."""
        cols = {r["name"] for r in self.conn.execute(
            "PRAGMA table_info(expirations)").fetchall()}
        additions = (
            ("location", "TEXT NOT NULL DEFAULT 'backstock'"),
            ("entry_mode", "TEXT NOT NULL DEFAULT 'delivery'"),
            ("thrown_away", "INTEGER NOT NULL DEFAULT 0"),
            ("client_key", "TEXT"),
            ("cloud_id", "INTEGER"),
            ("cloud_rev", "INTEGER NOT NULL DEFAULT 0"),
            ("cloud_synced_at", "TEXT NOT NULL DEFAULT ''"),
            ("cloud_synced_local_at", "TEXT NOT NULL DEFAULT ''"),
            ("cloud_base_json", "TEXT NOT NULL DEFAULT ''"),
        )
        for name, decl in additions:
            if name not in cols:
                self.conn.execute(
                    f"ALTER TABLE expirations ADD COLUMN {name} {decl}")
        self.conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_expirations_client_key "
            "ON expirations(client_key) WHERE client_key IS NOT NULL AND client_key != ''")
        self.conn.execute(
            """CREATE TABLE IF NOT EXISTS sync_deleted (
                   client_key TEXT PRIMARY KEY,
                   cloud_id INTEGER,
                   deleted_at TEXT NOT NULL)""")

    def _ensure_client_keys_locked(self) -> int:
        """Give every local entry a stable client_key for cloud sync."""
        rows = self.conn.execute(
            "SELECT id FROM expirations WHERE client_key IS NULL OR client_key = ''"
        ).fetchall()
        for row in rows:
            self.conn.execute(
                "UPDATE expirations SET client_key = ? WHERE id = ?",
                (f"desk-{uuid.uuid4().hex}", int(row["id"])))
        return len(rows)

    def ensure_sync_keys(self) -> int:
        with self._lock:
            n = self._ensure_client_keys_locked()
            self.conn.commit()
        return n

    def list_sync_deleted(self) -> list[dict]:
        with self._lock:
            rows = self.conn.execute(
                "SELECT client_key, cloud_id, deleted_at FROM sync_deleted "
                "ORDER BY deleted_at ASC").fetchall()
        return [dict(r) for r in rows]

    def clear_sync_deleted(self, keys: list[str] | None = None) -> None:
        with self._lock:
            if keys is None:
                self.conn.execute("DELETE FROM sync_deleted")
            else:
                for key in keys:
                    self.conn.execute(
                        "DELETE FROM sync_deleted WHERE client_key = ?",
                        (str(key),))
            self.conn.commit()

    def _add_tombstone_locked(self, row) -> None:
        """Remember a locally deleted entry so its cloud row is removed too."""
        key = (row["client_key"] if "client_key" in row.keys() else "") or ""
        cloud_id = None
        if "cloud_id" in row.keys() and row["cloud_id"] is not None:
            try:
                cloud_id = int(row["cloud_id"])
            except (TypeError, ValueError):
                cloud_id = None
        if not key and not cloud_id:
            return
        if not key:
            key = f"cloud:{cloud_id}"
        self.conn.execute(
            """INSERT INTO sync_deleted(client_key, cloud_id, deleted_at)
               VALUES (?, ?, ?)
               ON CONFLICT(client_key) DO UPDATE SET
                   cloud_id = excluded.cloud_id,
                   deleted_at = excluded.deleted_at""",
            (key, cloud_id, now_iso()))

    def apply_cloud_entry(self, cloud: dict,
                          guard: dict | None = None) -> dict:
        """Upsert one D1 entry into the local DB (no GitHub dirty flag).

        ``guard`` maps local id -> (updated_at, cloud_rev) captured before the
        sync HTTP request; if a row changed locally while the request was in
        flight it is skipped so concurrent desktop edits are never clobbered.
        Returns {'id', 'status'} where status is inserted|updated|synced|skipped.
        """
        cloud = cloud or {}
        cloud_id = int(cloud.get("id") or 0)
        fields = {
            "upc": normalize_code(str(cloud.get("upc") or "")),
            "expiration_date": str(cloud.get("expiration_date") or ""),
            "quantity": int(cloud.get("quantity") or 0),
            "source_db": str(cloud.get("source_db") or ""),
            "location": normalize_location(cloud.get("location")),
            "entry_mode": ("inventory" if (cloud.get("entry_mode") or "").lower() == "inventory"
                           else "delivery"),
            "thrown_away": int(cloud.get("thrown_away") or 0),
            "recorded_at": str(cloud.get("recorded_at") or ""),
            "updated_at": str(cloud.get("updated_at") or ""),
        }
        cloud_rev = int(cloud.get("rev") or 0)
        client_key = str(cloud.get("client_key") or "").strip()
        base_json = json.dumps({
            "expiration_date": fields["expiration_date"],
            "quantity": fields["quantity"],
            "location": fields["location"],
            "entry_mode": fields["entry_mode"],
            "thrown_away": fields["thrown_away"],
            "source_db": fields["source_db"],
        }, sort_keys=True)
        now_local = now_iso()
        with self._lock:
            row = None
            if cloud_id > 0:
                row = self.conn.execute(
                    "SELECT * FROM expirations WHERE cloud_id = ?",
                    (cloud_id,)).fetchone()
            if row is None and client_key:
                row = self.conn.execute(
                    "SELECT * FROM expirations WHERE client_key = ?",
                    (client_key,)).fetchone()
            if row is not None:
                local_id = int(row["id"])
                if guard and local_id in guard:
                    old_up, old_rev = guard[local_id]
                    if (str(row["updated_at"] or "") != old_up
                            or int(row["cloud_rev"] or 0) != int(old_rev or 0)):
                        return {"id": local_id, "status": "skipped"}
                changed = any(
                    (normalize_location(row[f] if f != "source_db" else row[f])
                     if f == "location" else
                     (int(row[f] or 0) if f in ("quantity", "thrown_away")
                      else str(row[f] or "")))
                    != (fields[f] if f != "location" else normalize_location(fields[f]))
                    for f in ("upc", "expiration_date", "quantity", "source_db",
                              "location", "entry_mode", "thrown_away")
                )
                new_key = client_key or (row["client_key"] or f"cloud:{cloud_id}")
                self.conn.execute(
                    """UPDATE expirations SET
                           upc = ?, expiration_date = ?, quantity = ?, source_db = ?,
                           location = ?, entry_mode = ?, thrown_away = ?,
                           recorded_at = ?, updated_at = ?,
                           client_key = ?, cloud_id = ?, cloud_rev = ?,
                           cloud_synced_at = ?, cloud_synced_local_at = ?,
                           cloud_base_json = ?
                       WHERE id = ?""",
                    (fields["upc"], fields["expiration_date"], fields["quantity"],
                     fields["source_db"], fields["location"], fields["entry_mode"],
                     fields["thrown_away"], fields["recorded_at"], fields["updated_at"],
                     new_key, cloud_id if cloud_id > 0 else row["cloud_id"],
                     cloud_rev, fields["updated_at"] or now_local, now_local,
                     base_json, local_id))
                self.conn.commit()
                return {"id": local_id, "status": "updated" if changed else "synced"}
            new_key = client_key or f"cloud:{cloud_id}"
            cur = self.conn.execute(
                """INSERT INTO expirations
                   (upc, expiration_date, quantity, source_db, location,
                    entry_mode, thrown_away, recorded_at, updated_at,
                    client_key, cloud_id, cloud_rev, cloud_synced_at,
                    cloud_synced_local_at, cloud_base_json)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (fields["upc"], fields["expiration_date"], fields["quantity"],
                 fields["source_db"], fields["location"], fields["entry_mode"],
                 fields["thrown_away"], fields["recorded_at"] or now_local,
                 fields["updated_at"] or now_local, new_key,
                 cloud_id if cloud_id > 0 else None, cloud_rev,
                 fields["updated_at"] or now_local, now_local, base_json))
            self.conn.commit()
            return {"id": int(cur.lastrowid), "status": "inserted"}

    def remove_cloud_deleted(self, cloud_id=None, client_key=None) -> bool:
        """Delete a local row that was tombstoned on the cloud side."""
        with self._lock:
            row = None
            if cloud_id:
                row = self.conn.execute(
                    "SELECT id FROM expirations WHERE cloud_id = ?",
                    (int(cloud_id),)).fetchone()
            if row is None and client_key:
                row = self.conn.execute(
                    "SELECT id FROM expirations WHERE client_key = ?",
                    (str(client_key),)).fetchone()
            if row is None:
                return False
            self.conn.execute(
                "DELETE FROM expirations WHERE id = ?", (int(row["id"]),))
            self.conn.commit()
            return True

    # -- validation helpers ---------------------------------------------
    @staticmethod
    def _check_upc(upc) -> str:
        s = normalize_code(str(upc if upc is not None else ""))
        if not s:
            raise ValueError("No UPC/EAN given.")
        if not s.isdigit():
            raise ValueError("UPC/EAN must contain digits only.")
        return s

    # -- writes -----------------------------------------------------------
    def add_entry(self, upc: str, expiration_date: str, quantity,
                  source_db: str = "", today: date | None = None,
                  location: str = DEFAULT_LOCATION,
                  entry_mode: str = "delivery") -> dict:
        """Record one delivery/incoming batch: expiration date + units.

        Delivery mode automatically adds this quantity to the product's
        current stock total; ``location`` is shelf/backstock (default
        backstock).
        """
        upc = self._check_upc(upc)
        exp = parse_date_input(expiration_date, today=today)
        qty = parse_quantity(quantity)
        loc = normalize_location(location)
        mode = str(entry_mode or "delivery").strip().lower()
        if mode not in ENTRY_MODES:
            mode = "delivery"
        now = now_iso()
        with self._lock:
            cur = self.conn.execute(
                """INSERT INTO expirations
                   (upc, expiration_date, quantity, source_db, location,
                    entry_mode, client_key, recorded_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (upc, exp, qty, (source_db or "").strip(), loc, mode,
                 f"desk-{uuid.uuid4().hex}", now, now))
            self._mark_dirty_locked()
            self.conn.commit()
            entry_id = cur.lastrowid
        return self.get_entry(entry_id) or {}

    def update_entry(self, entry_id: int, expiration_date=None,
                     quantity=None, today: date | None = None,
                     location=None, thrown_away=None) -> dict | None:
        """Change date, stock, location and/or thrown-away units of an entry.

        ``thrown_away`` is the absolute number of units thrown away (0 clears
        the thrown/strikethrough mark; cannot exceed the entry's units).
        Returns the updated row, or None when the entry does not exist.
        """
        with self._lock:
            row = self.conn.execute(
                "SELECT * FROM expirations WHERE id = ?",
                (int(entry_id),)).fetchone()
            if row is None:
                return None
            updates: dict = {}
            if expiration_date is not None:
                updates["expiration_date"] = parse_date_input(
                    expiration_date, today=today)
            if quantity is not None:
                updates["quantity"] = parse_quantity(quantity)
            if location is not None:
                updates["location"] = normalize_location(location)
            if thrown_away is not None:
                updates["thrown_away"] = parse_quantity(thrown_away)
            next_qty = updates.get("quantity", int(row["quantity"] or 0))
            next_thrown = updates.get(
                "thrown_away", int(row["thrown_away"] or 0))
            if next_thrown > next_qty:
                raise ValueError(
                    "Thrown away units cannot exceed the entry's units "
                    f"({next_qty}).")
            if updates:
                updates["updated_at"] = now_iso()
                sets = ", ".join(f"{col} = ?" for col in updates)
                self.conn.execute(
                    f"UPDATE expirations SET {sets} WHERE id = ?",
                    [*updates.values(), int(entry_id)])
                self._mark_dirty_locked()
                self.conn.commit()
        return self.get_entry(entry_id)

    def replace_count_lots(self, upc: str, location: str,
                           lots: list[dict], source_db: str = "",
                           today: date | None = None) -> list[dict]:
        """Inventory check: replace counted lots for (upc, location).

        Existing entries for this product at this location are removed and
        the counted expiration-date/unit lots are inserted atomically.  A new
        ``backstock`` check also clears legacy rows that had no location.
        Empty ``lots`` means zero stock at this location (clears it).
        """
        upc = self._check_upc(upc)
        loc = normalize_location(location)
        clean: list[tuple[str, int]] = []
        for lot in lots or []:
            exp = parse_date_input(lot.get("expiration_date"), today=today)
            qty = parse_quantity(lot.get("quantity"))
            if qty > 0:
                clean.append((exp, qty))
        clean.sort(key=lambda item: item[0])
        now = now_iso()
        with self._lock:
            rows = self.conn.execute(
                "SELECT * FROM expirations WHERE upc = ? AND "
                "(location = ? OR location = '' OR location IS NULL)"
                if loc == "backstock" else
                "SELECT * FROM expirations WHERE upc = ? AND location = ?",
                (upc, loc)).fetchall()
            for row in rows:
                self._add_tombstone_locked(row)
            if loc == "backstock":
                self.conn.execute(
                    "DELETE FROM expirations WHERE upc = ? AND "
                    "(location = ? OR location = '' OR location IS NULL)",
                    (upc, loc))
            else:
                self.conn.execute(
                    "DELETE FROM expirations WHERE upc = ? AND location = ?",
                    (upc, loc))
            for exp, qty in clean:
                self.conn.execute(
                    """INSERT INTO expirations
                       (upc, expiration_date, quantity, source_db, location,
                        entry_mode, client_key, recorded_at, updated_at)
                       VALUES (?, ?, ?, ?, ?, 'inventory', ?, ?, ?)""",
                    (upc, exp, qty, (source_db or "").strip(), loc,
                     f"desk-{uuid.uuid4().hex}", now, now))
            self._mark_dirty_locked()
            self.conn.commit()
        return [r for r in self.list_entries() if r["upc"] == upc]

    def delete_entry(self, entry_id) -> bool:
        with self._lock:
            row = self.conn.execute(
                "SELECT * FROM expirations WHERE id = ?",
                (int(entry_id),)).fetchone()
            if row is None:
                return False
            self._add_tombstone_locked(row)
            cur = self.conn.execute(
                "DELETE FROM expirations WHERE id = ?", (int(entry_id),))
            if cur.rowcount > 0:
                self._mark_dirty_locked()
            self.conn.commit()
            return cur.rowcount > 0

    # -- reads ------------------------------------------------------------
    def get_entry(self, entry_id) -> dict | None:
        with self._lock:
            row = self.conn.execute(
                "SELECT * FROM expirations WHERE id = ?",
                (int(entry_id),)).fetchone()
        return dict(row) if row else None

    def current_stock(self, upc: str, location: str | None = None) -> int:
        """Total units on hand for a product (optionally one location)."""
        upc = self._check_upc(upc)
        rows = self.list_entries()
        loc = None
        if location:
            loc = normalize_location(location)
        total = 0
        for r in rows:
            if r["upc"] != upc:
                continue
            row_loc = normalize_location(r.get("location"))
            if loc and row_loc != loc:
                continue
            total += max(0, int(r.get("quantity") or 0)
                         - int(r.get("thrown_away") or 0))
        return total

    def stock_by_location(self, upc: str) -> dict:
        """Return {'total': N, 'shelf': N, 'backstock': N} for remaining stock."""
        upc = self._check_upc(upc)
        out = {"total": 0, "shelf": 0, "backstock": 0}
        for r in self.list_entries():
            if r["upc"] != upc:
                continue
            qty = max(0, int(r.get("quantity") or 0)
                      - int(r.get("thrown_away") or 0))
            loc = normalize_location(r.get("location"))
            out[loc] += qty
            out["total"] += qty
        return out

    def list_entries(self, source_db: str | None = None) -> list[dict]:
        """All entries, soonest expiration first; optionally per aisle."""
        with self._lock:
            if source_db:
                rows = self.conn.execute(
                    """SELECT * FROM expirations WHERE source_db = ?
                       ORDER BY expiration_date ASC, id ASC""",
                    (source_db,)).fetchall()
            else:
                rows = self.conn.execute(
                    """SELECT * FROM expirations
                       ORDER BY expiration_date ASC, id ASC""").fetchall()
        return [dict(r) for r in rows]

    def stats(self, today: date | None = None,
              days_ahead: int = SOON_DAYS) -> dict:
        """Totals: entries, units, expiring within days_ahead, expired, today."""
        today = today or date.today()
        rows = self.list_entries()
        units = expiring = expired = due_today = 0
        for r in rows:
            units += max(0, int(r["quantity"] or 0)
                         - int(r.get("thrown_away") or 0))
            d = days_until(r["expiration_date"], today)
            if d < 0:
                expired += 1
            if d == 0:
                due_today += 1
            if 0 <= d <= days_ahead:
                expiring += 1
        return {"entries": len(rows), "units": units, "expiring": expiring,
                "expired": expired, "today": due_today}

    # -- meta (sync state / last daily email, etc.) -----------------------
    def _set_meta_locked(self, key: str, value) -> None:
        self.conn.execute(
            """INSERT INTO meta(key, value) VALUES (?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
            (str(key), str(value)))

    def _mark_dirty_locked(self) -> None:
        """Flag unsynced changes and bump the monotonic revision counter."""
        self._set_meta_locked("dirty", "1")
        row = self.conn.execute(
            "SELECT value FROM meta WHERE key = 'revision'").fetchone()
        try:
            rev = int(row["value"]) if row else 0
        except (TypeError, ValueError):
            rev = 0
        self._set_meta_locked("revision", str(rev + 1))

    def get_meta(self, key: str, default=None):
        with self._lock:
            row = self.conn.execute(
                "SELECT value FROM meta WHERE key = ?", (str(key),)).fetchone()
        return row["value"] if row is not None else default

    def set_meta(self, key: str, value) -> None:
        with self._lock:
            self._set_meta_locked(key, value)
            self.conn.commit()

    def all_meta(self) -> dict:
        with self._lock:
            rows = self.conn.execute("SELECT key, value FROM meta").fetchall()
        return {r["key"]: r["value"] for r in rows}

    def close(self) -> None:
        try:
            self.conn.close()
        except Exception:
            pass


# --------------------------------------------------------------------------
# Enriched views, filtering, report and export
# --------------------------------------------------------------------------


def enrich_entry(row: dict, catalog: ReferenceCatalog | None,
                 today: date | None = None) -> dict:
    """Merge one stored entry with its reference product + derived status."""
    today = today or date.today()
    prod = catalog.lookup(row["upc"]) if catalog else None
    label, level = expiry_status(row["expiration_date"], today)
    quantity = int(row["quantity"] or 0)
    thrown_away = int(row.get("thrown_away") or 0)
    remaining = max(0, quantity - thrown_away)
    return {
        "id": int(row["id"]),
        "upc": row["upc"],
        "title": (prod or {}).get("title") or "",
        "brand": (prod or {}).get("brand") or "",
        "category": (prod or {}).get("category") or "",
        "size": (prod or {}).get("size") or "",
        "source_db": row.get("source_db") or (prod or {}).get("source") or "",
        "location": normalize_location(row.get("location")),
        "entry_mode": row.get("entry_mode") or "delivery",
        "thrown_away": thrown_away,
        "remaining_quantity": remaining,
        "expiration_date": row["expiration_date"],
        "quantity": quantity,
        "days_until": days_until(row["expiration_date"], today),
        "status": label,
        "level": level,
        "recorded_at": row.get("recorded_at") or "",
        "updated_at": row.get("updated_at") or "",
    }


def build_entries(store: SpoilageStore, catalog: ReferenceCatalog | None,
                  today: date | None = None,
                  source_db: str | None = None) -> list[dict]:
    """Enriched entries for display (optionally one source database)."""
    today = today or date.today()
    rows = store.list_entries(source_db=source_db)
    return [enrich_entry(r, catalog, today) for r in rows]


def filter_entries(rows: list[dict], query: str) -> list[dict]:
    """Substring filter across upc / title / brand / category / source."""
    q = (query or "").strip().lower()
    if not q:
        return list(rows)
    keys = ("upc", "title", "brand", "category", "source_db")
    return [r for r in rows
            if any(q in str(r.get(k) or "").lower() for k in keys)]


def expiring_entries(store: SpoilageStore, catalog: ReferenceCatalog | None,
                     today: date | None = None,
                     days_ahead: int = REPORT_DAYS) -> list[dict]:
    """Enriched entries expiring today through today + days_ahead."""
    today = today or date.today()
    out = [enrich_entry(r, catalog, today) for r in store.list_entries()]
    out = [e for e in out
           if 0 <= e["days_until"] <= days_ahead
           and int(e.get("remaining_quantity", e.get("quantity", 0))) > 0]
    out.sort(key=lambda e: (e["expiration_date"], e["upc"], e["id"]))
    return out


def red_flag_items(entries: list[dict], today: date | None = None,
                   threshold: int | None = None,
                   flag_days: tuple[int, ...] = RED_FLAG_DAYS) -> list[dict]:
    """Aggregate large quantities expiring in 3-4 days for sale planning.

    Groups entries by UPC across the flag days; returns items whose total
    units in those days is >= threshold (default 12 or env override).
    """
    today = today or date.today()
    threshold = red_flag_threshold(threshold)
    grouped: dict[str, dict] = {}
    for e in entries:
        if e.get("remaining_quantity") is not None:
            qty = int(e.get("remaining_quantity") or 0)
        else:
            qty = max(0, int(e.get("quantity") or 0)
                      - int(e.get("thrown_away") or 0))
        if qty <= 0:
            continue
        days = e.get("days_until")
        if days is None:
            days = days_until(e.get("expiration_date", ""), today)
        if days not in flag_days:
            continue
        upc = str(e.get("upc") or "")
        if not upc:
            continue
        item = grouped.setdefault(upc, {
            "upc": upc,
            "title": e.get("title") or "",
            "brand": e.get("brand") or "",
            "source_db": e.get("source_db") or "",
            "units": 0,
            "dates": set(),
            "days": set(),
        })
        if not item["title"] and e.get("title"):
            item["title"] = e.get("title")
        if not item["brand"] and e.get("brand"):
            item["brand"] = e.get("brand")
        if not item["source_db"] and e.get("source_db"):
            item["source_db"] = e.get("source_db")
        item["units"] += qty
        if e.get("expiration_date"):
            item["dates"].add(e["expiration_date"])
        item["days"].add(days)
    out = []
    for item in grouped.values():
        if item["units"] < threshold:
            continue
        item["dates"] = sorted(item["dates"])
        item["days"] = sorted(item["days"])
        out.append(item)
    out.sort(key=lambda it: (-int(it["units"]),
                             (it["title"] or "").lower(), it["upc"]))
    return out


def red_flag_lines(flags: list[dict]) -> list[str]:
    """Human-readable red-flag notice lines for text reports."""
    lines = []
    for f in flags:
        title = f.get("title") or "(unknown product)"
        extra = [str(x) for x in (f.get("brand"), f.get("source_db")) if x]
        dates = ", ".join(f.get("dates") or [])
        line = (f"🚩 RED FLAG — plan a sale: {title} — {f['units']} units "
                f"expiring in 3–4 days — UPC {f['upc']}")
        if dates:
            line += f" ({dates})"
        if extra:
            line += " · " + " · ".join(extra)
        lines.append(line)
    return lines


def daily_report_text(entries: list[dict], today: date | None = None,
                      days_ahead: int = REPORT_DAYS,
                      red_flags: list[dict] | None = None,
                      threshold: int | None = None) -> str:
    """Plain-text daily report: 7-day week by default + red-flag notices."""
    today = today or date.today()
    lines = [f"Spoilage report — {today.isoformat()}", ""]
    flags = red_flags if red_flags is not None else red_flag_items(
        entries, today=today, threshold=threshold)
    if flags:
        lines.extend(red_flag_lines(flags))
        lines.append("")
    for offset in range(0, days_ahead + 1):
        day = (today + timedelta(days=offset)).isoformat()
        if offset == 0:
            heading = f"Today — {day}"
        elif offset == 1:
            heading = f"Tomorrow — {day}"
        else:
            heading = f"In {offset} days — {day}"
        items = sorted((e for e in entries if e["expiration_date"] == day),
                       key=lambda e: ((e.get("title") or "").lower(),
                                      e["upc"], e["id"]))
        plural = "item" if len(items) == 1 else "items"
        lines.append(f"{heading}  ({len(items)} {plural})")
        if not items:
            lines.append("  (none)")
        for e in items:
            bits = [e.get("title") or "(unknown product)"]
            extra = [str(x) for x in (e.get("brand"), e.get("source_db")) if x]
            qty = int(e.get("remaining_quantity", e.get("quantity", 0)))
            line = f"  • {bits[0]} — {qty} units — UPC {e['upc']}"
            if int(e.get("thrown_away") or 0) > 0:
                line += f" ({int(e['thrown_away'])} thrown away)"
            if extra:
                line += " · " + " · ".join(extra)
            lines.append(line)
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def csv_safe(value):
    """Neutralize spreadsheet formula prefixes before CSV export."""
    if isinstance(value, str) and value and (
            value[0] in "=+-@\t\r" or value.lstrip()[:1] in "=+-@"):
        return "'" + value
    return value


def export_rows(entries: list[dict]) -> list[dict]:
    """Rows reduced to export fields (CSV column order / JSON objects)."""
    return [{key: e.get(key, "") for key in EXPORT_FIELDS} for e in entries]
