#!/usr/bin/env python3
"""Spoilage Tracker (GUI) — expiration-date status list.

Built on the barcode-inventory scanner app's UI: a standard wireless barcode
scanner in HID / keyboard-wedge mode types a UPC/EAN burst ending with Enter,
detected by keystroke timing anywhere in the window.  Type or paste a code in
the entry box and press Enter too.

Unlike the scanner app (which creates new products), this app uses the
scanner app's labeled product databases as a read-only *reference catalogue*.
Scanning/entering a code matches a product already in that reference; when it
matches, a popup automatically asks for just two things:

    • Expiration date   (e.g. 2026-12-25)
    • Stock / inventory (units received)

Each saved entry goes into a separate spoilage SQLite store (spoilage.db) and
appears in the expiration status list (Expired / Today / Tomorrow / In N
days), sortable by any heading, searchable, editable (double-click) and
exportable to CSV/JSON.  "Expiring report…" prints the daily report for
today and the next two days — the future daily-email body.
"""

from __future__ import annotations

import argparse
import csv
import json
import queue
import threading
import time
from datetime import date, datetime
from pathlib import Path
from tkinter import filedialog, messagebox, ttk
import tkinter as tk
import tkinter.font as tkfont

from spoilage_db import (APP_NAME, EXPORT_FIELDS, REPORT_DAYS,
                         ReferenceCatalog, SpoilageStore, build_entries,
                         daily_report_text, expiring_entries, export_rows,
                         filter_entries, is_valid_gtin, normalize_code,
                         parse_date_input, parse_quantity)
from spoilage_mail import (daily_email_due, load_mail_config,
                           send_report_email)
from spoilage_sync import SyncError, load_sync_config, sync_now


# ── macOS-inspired style constants (shared with barcode-inventory) ────

MAC = {
    "bg": "#F5F5F7",            # window background
    "card": "#FFFFFF",          # card/panel background
    "sidebar": "#E8E8ED",       # secondary surface
    "accent": "#007AFF",        # iOS blue
    "accent_hover": "#0066D6",
    "green": "#34C759",
    "red": "#FF3B30",
    "orange": "#FF9500",
    "yellow": "#FFCC00",
    "text": "#1D1D1F",
    "secondary": "#86868B",
    "tertiary": "#C7C7CC",
    "border": "#D2D2D7",
    "separator": "#E5E5EA",
    "font": ("-apple-system", "SF Pro", "Helvetica Neue", "Segoe UI", "sans-serif"),
    "mono": ("SF Mono", "Menlo", "Consolas", "monospace"),
}


# ── Style setup ──────────────────────────────────────────────────────

def setup_mac_style(style: ttk.Style) -> None:
    """Configure ttk styles for a macOS-inspired appearance."""
    style.theme_use("clam")

    style.configure(".", background=MAC["bg"], foreground=MAC["text"],
                    font=MAC["font"] + (12,))
    style.configure("TFrame", background=MAC["bg"])
    style.configure("TLabel", background=MAC["bg"], foreground=MAC["text"],
                    font=MAC["font"] + (12,))

    style.configure("TButton", font=MAC["font"] + (12,), padding=(14, 6),
                    background=MAC["card"], foreground=MAC["text"],
                    borderwidth=0, focusthickness=0)
    style.map("TButton",
              background=[("active", MAC["separator"]), ("pressed", MAC["tertiary"])],
              relief=[("pressed", "sunken")])

    style.configure("Accent.TButton", font=MAC["font"] + (12,), padding=(14, 6),
                    background=MAC["accent"], foreground="white",
                    borderwidth=0, focusthickness=0)
    style.map("Accent.TButton",
              background=[("active", MAC["accent_hover"]), ("pressed", "#0056B3")])

    style.configure("TEntry", font=MAC["font"] + (13,), fieldbackground=MAC["card"],
                    borderwidth=1, relief="solid", padding=(8, 4))
    style.map("TEntry", fieldbackground=[("focus", "#FFFFFF")])

    style.configure("TCombobox", font=MAC["font"] + (12,), fieldbackground=MAC["card"],
                    borderwidth=1, relief="solid", padding=(6, 3),
                    arrowcolor=MAC["secondary"])
    style.map("TCombobox", fieldbackground=[("focus", "#FFFFFF")])

    style.configure("Treeview", font=MAC["font"] + (12,), rowheight=30,
                    background=MAC["card"], fieldbackground=MAC["card"],
                    foreground=MAC["text"], borderwidth=0)
    style.configure("Treeview.Heading", font=MAC["font"] + (12, "bold"),
                    background=MAC["sidebar"], foreground=MAC["text"],
                    borderwidth=0, relief="flat", padding=(8, 6))
    style.map("Treeview",
              background=[("selected", MAC["accent"])],
              foreground=[("selected", "white")])
    style.map("Treeview.Heading",
              background=[("active", MAC["separator"])])

    style.configure("TScrollbar", background=MAC["separator"],
                    troughcolor=MAC["bg"], borderwidth=0, arrowcolor=MAC["secondary"])
    style.map("TScrollbar", background=[("active", MAC["tertiary"])])

    style.configure("TLabelframe", background=MAC["bg"], borderwidth=0)
    style.configure("TLabelframe.Label", font=MAC["font"] + (12, "bold"),
                    background=MAC["bg"], foreground=MAC["text"])
    style.configure("TSeparator", background=MAC["separator"])


_FONT_FAMILY: dict[str, str] = {}


def font_family(kind: str) -> str:
    """First installed family from MAC[kind] ('font' or 'mono')."""
    if kind in _FONT_FAMILY:
        return _FONT_FAMILY[kind]
    candidates = MAC["mono"] if kind == "mono" else MAC["font"]
    fallback = "Courier" if kind == "mono" else "Helvetica"
    try:
        available = set(tkfont.families())
    except Exception:
        return fallback  # no Tk root yet: don't cache
    pick = next((fam for fam in candidates if fam in available), fallback)
    _FONT_FAMILY[kind] = pick
    return pick


def is_rapid_sequence(times, max_gap: float = 0.08) -> bool:
    """True when every keystroke followed the previous within max_gap
    seconds. Scanners type in ~1-20 ms bursts; humans are much slower."""
    if len(times) < 2:
        return False
    return all(b - a <= max_gap for a, b in zip(times, times[1:]))


# ── Table sorting ────────────────────────────────────────────────────

SORT_KEYS = {
    "status": lambda r: (int(r.get("days_until") or 0),
                         r.get("expiration_date") or ""),
    "expires": lambda r: r.get("expiration_date") or "",
    "upc": lambda r: (r.get("upc") or "").lower(),
    "title": lambda r: (r.get("title") or "").lower(),
    "brand": lambda r: (r.get("brand") or "").lower(),
    "category": lambda r: (r.get("category") or "").lower(),
    "stock": lambda r: int(r.get("quantity") or 0),
    "source": lambda r: (r.get("source_db") or "").lower(),
    "logged": lambda r: r.get("recorded_at") or "",
}


def sort_rows(rows, column, descending=False):
    """Return rows sorted by a table column (case-insensitive, stable)."""
    key = SORT_KEYS.get(column)
    if key is None:
        return list(rows)
    try:
        return sorted(rows, key=key, reverse=descending)
    except Exception:
        return list(rows)


def _format_logged(ts: str) -> str:
    """Short local timestamp for the 'Logged' table column."""
    try:
        return (datetime.fromisoformat(ts).astimezone()
                .strftime("%m-%d %H:%M"))
    except Exception:
        return (ts or "")[:16]


# ── Expiration entry dialog (the 2-question popup) ───────────────────

class ExpiryDialog(tk.Toplevel):
    """Modal popup asking only: expiration date + stock / inventory.

    Used for both a new entry (after a scanned/typed UPC matches a product
    in the reference catalogue) and editing an existing entry.

    ``on_save(date_iso, quantity) -> (ok, payload)``; when ok is False,
    payload is an error message shown inline.
    """

    def __init__(self, parent, product: dict, on_save, entry: dict | None = None):
        super().__init__(parent)
        self.product = product
        self.on_save = on_save
        self.entry = entry
        self.result = None
        editing = entry is not None

        title = product.get("title") or "(no title)"
        self.title(("Edit expiration — " if editing else "Log expiration — ")
                   + title[:60])
        self.configure(bg=MAC["card"])
        self.geometry("580x350")
        self.resizable(False, False)
        self.transient(parent)

        fam = font_family("font")
        mono = font_family("mono")
        outer = tk.Frame(self, bg=MAC["card"], padx=22, pady=18)
        outer.pack(fill="both", expand=True)

        tk.Label(outer, text="Edit expiration" if editing else "Log expiration",
                 font=(fam, 17, "bold"), fg=MAC["text"], bg=MAC["card"]).pack(anchor="w")

        bits = [title]
        for key in ("brand", "category", "size", "source"):
            if product.get(key):
                bits.append(str(product[key]))
        tk.Label(outer, text=" · ".join(bits), font=(fam, 11),
                 fg=MAC["secondary"], bg=MAC["card"], justify="left",
                 wraplength=530, anchor="w").pack(anchor="w", pady=(4, 0))
        tk.Label(outer, text=f"UPC/EAN  {product.get('upc', '')}",
                 font=(mono, 11), fg=MAC["text"],
                 bg=MAC["card"]).pack(anchor="w", pady=(3, 0))
        tk.Frame(outer, bg=MAC["separator"], height=1).pack(fill="x", pady=(12, 14))

        form = tk.Frame(outer, bg=MAC["card"])
        form.pack(fill="x")
        form.columnconfigure(1, weight=1)

        tk.Label(form, text="Expiration date", font=(fam, 12),
                 fg=MAC["text"], bg=MAC["card"]).grid(
            row=0, column=0, sticky="w", padx=(0, 12), pady=7)
        self.date_var = tk.StringVar(
            value=entry["expiration_date"] if editing else "")
        self.date_entry = ttk.Entry(form, textvariable=self.date_var, width=22)
        self.date_entry.grid(row=0, column=1, sticky="ew", pady=7)
        tk.Label(form, text="YYYY-MM-DD  (or MM/DD/YYYY)", font=(fam, 10),
                 fg=MAC["secondary"], bg=MAC["card"]).grid(
            row=0, column=2, sticky="w", padx=(10, 0))

        tk.Label(form, text="Stock / inventory", font=(fam, 12),
                 fg=MAC["text"], bg=MAC["card"]).grid(
            row=1, column=0, sticky="w", padx=(0, 12), pady=7)
        self.qty_var = tk.StringVar(
            value=str(entry["quantity"]) if editing else "")
        self.qty_entry = ttk.Entry(form, textvariable=self.qty_var, width=22)
        self.qty_entry.grid(row=1, column=1, sticky="ew", pady=7)
        tk.Label(form, text="units received", font=(fam, 10),
                 fg=MAC["secondary"], bg=MAC["card"]).grid(
            row=1, column=2, sticky="w", padx=(10, 0))

        self.err_var = tk.StringVar(value="")
        tk.Label(outer, textvariable=self.err_var, font=(fam, 11),
                 fg=MAC["red"], bg=MAC["card"], justify="left",
                 wraplength=530, anchor="w").pack(anchor="w", pady=(10, 0))

        btns = tk.Frame(outer, bg=MAC["card"])
        btns.pack(fill="x", side="bottom", pady=(10, 0))
        self._mac_button(btns, "Save entry", self._submit,
                         primary=True).pack(side="right")
        self._mac_button(btns, "Cancel", self.destroy).pack(
            side="right", padx=(0, 8))

        self.bind("<Return>", self._submit)
        self.bind("<KP_Enter>", self._submit)
        self.bind("<Escape>", lambda e: self.destroy())
        self.after(20, self.date_entry.focus_set)

    def _submit(self, event=None):
        try:
            date_iso = parse_date_input(self.date_var.get())
            qty = parse_quantity(self.qty_var.get())
        except ValueError as exc:
            self.err_var.set(str(exc))
            return "break"
        ok, payload = self.on_save(date_iso, qty)
        if not ok:
            self.err_var.set(str(payload))
            return "break"
        self.result = payload
        self.destroy()
        return "break"

    @staticmethod
    def _mac_button(parent, text, command, primary=False):
        """Create a macOS-style button (primary = filled accent button)."""
        if primary:
            btn = tk.Button(parent, text=text, command=command,
                            font=MAC["font"] + (11,),
                            bg=MAC["accent"], fg="white",
                            activebackground=MAC["accent_hover"],
                            activeforeground="white",
                            relief="flat", borderwidth=0,
                            padx=14, pady=4, cursor="hand2")
            btn.bind("<Enter>", lambda e: btn.configure(bg=MAC["accent_hover"]))
            btn.bind("<Leave>", lambda e: btn.configure(bg=MAC["accent"]))
            return btn
        btn = tk.Button(parent, text=text, command=command,
                        font=MAC["font"] + (11,),
                        bg=MAC["card"], fg=MAC["accent"],
                        activebackground=MAC["separator"],
                        activeforeground=MAC["accent"],
                        relief="flat", borderwidth=0,
                        padx=12, pady=4, cursor="hand2")
        btn.bind("<Enter>", lambda e: btn.configure(bg=MAC["separator"]))
        btn.bind("<Leave>", lambda e: btn.configure(bg=MAC["card"]))
        return btn


# ── Daily expiring report popup ──────────────────────────────────────

class ReportDialog(tk.Toplevel):
    """Read-only popup showing today's + next days' expiring items."""

    def __init__(self, parent, text: str, subtitle: str = ""):
        super().__init__(parent)
        self.title("Expiring report")
        self.configure(bg=MAC["card"])
        self.geometry("640x460")
        self.resizable(False, True)
        self.transient(parent)
        fam = font_family("font")
        mono = font_family("mono")

        tk.Label(self, text="Expiring report", font=(fam, 16, "bold"),
                 fg=MAC["text"], bg=MAC["card"]).pack(anchor="w",
                                                     padx=22, pady=(18, 2))
        tk.Label(self, text=subtitle or "Items expiring today and the next two days",
                 font=(fam, 11), fg=MAC["secondary"],
                 bg=MAC["card"]).pack(anchor="w", padx=22)

        body = tk.Frame(self, bg=MAC["card"])
        body.pack(fill="both", expand=True, padx=22, pady=(12, 8))
        scroll = ttk.Scrollbar(body, orient="vertical")
        self.text = tk.Text(body, wrap="word", font=(mono, 11),
                            bg=MAC["bg"], fg=MAC["text"], relief="flat",
                            padx=14, pady=12, height=16,
                            yscrollcommand=scroll.set)
        scroll.configure(command=self.text.yview)
        scroll.pack(side="right", fill="y")
        self.text.pack(side="left", fill="both", expand=True)
        self.text.insert("1.0", text)
        self.text.configure(state="disabled")

        btns = tk.Frame(self, bg=MAC["card"])
        btns.pack(fill="x", padx=22, pady=(4, 18))
        ExpiryDialog._mac_button(btns, "Close", self.destroy,
                                 primary=True).pack(side="right")
        ExpiryDialog._mac_button(btns, "Copy text", self._copy).pack(
            side="right", padx=(0, 8))

    def _copy(self):
        try:
            self.clipboard_clear()
            self.clipboard_append(self.text.get("1.0", "end-1c"))
        except Exception:
            pass


# ── Main application ─────────────────────────────────────────────────

class SpoilageApp:
    """Expiration-date & incoming-stock log for existing products."""

    COLUMNS = [
        ("status", "Status", 96),
        ("expires", "Expires", 92),
        ("upc", "UPC/EAN", 118),
        ("title", "Product", 210),
        ("brand", "Brand", 108),
        ("category", "Category", 132),
        ("stock", "Stock", 56),
        ("source", "Source", 86),
        ("logged", "Logged", 82),
    ]

    def __init__(self, root: tk.Tk, store_path=None, reference_dir=None):
        self.root = root
        self.root.title(f"{APP_NAME} — Expiration log")
        self.root.configure(bg=MAC["bg"])
        self.root.geometry("1140x820")
        self.root.minsize(980, 660)

        self.store = SpoilageStore(store_path)
        self.catalog = ReferenceCatalog(reference_dir)

        self._buf: list[str] = []
        self._times: list[float] = []
        self._last_scan = ("", 0.0)
        self._modal_open = False
        self._sort_col = "expires"
        self._sort_desc = False
        self._email_busy = False
        self._last_email_attempt = 0.0
        self._sync_busy = False
        self._shutting_down = False
        self._last_sync_attempt = 0.0
        self._sync_fail_logged = False
        self._ui_queue: queue.Queue = queue.Queue()
        self._tick_after_id = None

        self._build_ui()
        self.root.bind_all("<Key>", self._on_global_key)
        self._refresh_source_choices()
        self._update_heading_indicators()
        self.refresh_list()

        labels = ", ".join(self.catalog.labels) or "none"
        self._log(f"Reference: {self.catalog.product_count} products in "
                  f"{len(self.catalog.labels)} database(s) [{labels}] — "
                  f"{self.catalog.reference_dir}")
        for err in self.catalog.errors:
            self._log(f"Reference warning: {err}")
        self._log(f"Store: {self.store.path}")
        self._log_config_state()
        self._log("Scan a UPC/EAN to log an expiration date and incoming stock.")
        try:
            self.root.after(100, self._drain_ui)
            self._tick_after_id = self.root.after(3000, self._background_tick)
        except Exception:
            pass

    # ------------------------------------------------------------------
    # UI construction (mirrors the barcode-inventory scanner app)
    # ------------------------------------------------------------------
    def _build_ui(self) -> None:
        root = self.root
        fam = font_family("font")

        # Header
        header = tk.Frame(root, bg=MAC["bg"])
        header.pack(fill="x", padx=24, pady=(16, 0))
        left = tk.Frame(header, bg=MAC["bg"])
        left.pack(side="left", anchor="w")
        tk.Label(left, text=APP_NAME, font=(fam, 22, "bold"),
                 fg=MAC["text"], bg=MAC["bg"]).pack(anchor="w")
        tk.Label(left, text="Expiration-date & incoming-stock log",
                 font=(fam, 11), fg=MAC["secondary"],
                 bg=MAC["bg"]).pack(anchor="w")
        right = tk.Frame(header, bg=MAC["bg"])
        right.pack(side="right", anchor="e")
        self.stats_var = tk.StringVar(value="")
        tk.Label(right, textvariable=self.stats_var, font=(fam, 11),
                 fg=MAC["secondary"], bg=MAC["bg"], justify="right").pack(anchor="e")

        # Toolbar: reference-database filter + actions
        toolbar = tk.Frame(root, bg=MAC["bg"])
        toolbar.pack(fill="x", padx=24, pady=(12, 8))
        tk.Label(toolbar, text="Reference database:", font=(fam, 11),
                 fg=MAC["secondary"], bg=MAC["bg"]).pack(side="left")
        self.source_var = tk.StringVar(value="All databases")
        self.source_combo = ttk.Combobox(toolbar, textvariable=self.source_var,
                                         state="readonly", width=17)
        self.source_combo.pack(side="left", padx=(8, 14))
        self.source_combo.bind("<<ComboboxSelected>>",
                               lambda e: self.refresh_list())
        self._mac_button(toolbar, "Edit entry…", self._edit_selected).pack(
            side="left", padx=(0, 4))
        self._mac_button(toolbar, "Delete", self._delete_selected).pack(
            side="left", padx=(0, 4))
        self._mac_button(toolbar, "Expiring report…", self._show_report).pack(
            side="left", padx=(0, 4))
        self.email_btn = self._mac_button(toolbar, "Send email",
                                          self._send_email_now)
        self.email_btn.pack(side="left", padx=(0, 4))
        self.sync_btn = self._mac_button(toolbar, "Sync now",
                                         self._sync_now)
        self.sync_btn.pack(side="left", padx=(0, 4))
        self._mac_button(toolbar, "↻ Reload",
                         self._reload_reference).pack(side="left", padx=(0, 4))
        self.export_btn = self._mac_button(toolbar, "Export ▾",
                                           self._show_export_menu)
        self.export_btn.pack(side="right")

        tk.Frame(root, bg=MAC["separator"], height=1).pack(
            fill="x", padx=24, pady=(2, 0))

        # Scan row
        scan_row = tk.Frame(root, bg=MAC["bg"])
        scan_row.pack(fill="x", padx=24, pady=(10, 4))
        tk.Label(scan_row, text="Scan or enter UPC/EAN:", font=(fam, 12),
                 fg=MAC["text"], bg=MAC["bg"]).pack(side="left")
        self.scan_entry = ttk.Entry(scan_row, width=26)
        self.scan_entry.pack(side="left", padx=(8, 8))
        self.scan_entry.bind("<Return>", self._manual_add)
        self.scan_entry.bind("<KP_Enter>", self._manual_add)
        self._mac_button(scan_row, "Enter", self._manual_add,
                         primary=True).pack(side="left")
        tk.Label(scan_row, text="Scanner bursts are detected anywhere in the window",
                 font=(fam, 10), fg=MAC["secondary"],
                 bg=MAC["bg"]).pack(side="left", padx=(10, 0))

        # Search row
        search_row = tk.Frame(root, bg=MAC["bg"])
        search_row.pack(fill="x", padx=24, pady=(4, 8))
        tk.Label(search_row, text="Search:", font=(fam, 12),
                 fg=MAC["text"], bg=MAC["bg"]).pack(side="left")
        self.search_var = tk.StringVar()
        self.search_entry = ttk.Entry(search_row, textvariable=self.search_var,
                                      width=42)
        self.search_entry.pack(side="left", padx=(8, 0))
        self.search_var.trace_add("write", lambda *a: self.refresh_list())
        tk.Label(search_row, text="product, brand, UPC, category, source",
                 font=(fam, 10), fg=MAC["secondary"],
                 bg=MAC["bg"]).pack(side="left", padx=(10, 0))

        # Expiration status table
        table_wrap = tk.Frame(root, bg=MAC["card"], highlightthickness=1,
                              highlightbackground=MAC["border"])
        table_wrap.pack(fill="both", expand=True, padx=24, pady=(0, 10))
        columns = [c[0] for c in self.COLUMNS]
        self.tree = ttk.Treeview(table_wrap, columns=columns, show="headings",
                                 selectmode="browse")
        self._col_headings: dict[str, str] = {}
        for col, title, width in self.COLUMNS:
            self._col_headings[col] = title
            self.tree.heading(col, text=title,
                              command=lambda c=col: self._sort_by(c))
            self.tree.column(
                col, width=width, minwidth=width,
                anchor="e" if col == "stock" else "w",
                stretch=(col == "title"))
        vsb = ttk.Scrollbar(table_wrap, orient="vertical",
                            command=self.tree.yview)
        self.tree.configure(yscrollcommand=vsb.set)
        vsb.pack(side="right", fill="y")
        self.tree.pack(side="left", fill="both", expand=True)
        self.tree.bind("<Double-1>", self._edit_selected)
        self.tree.tag_configure("even", background=MAC["card"])
        self.tree.tag_configure("odd", background="#FAFAFA")
        self.tree.tag_configure("expired", background="#FFE3E1",
                                foreground="#A61B1B")
        self.tree.tag_configure("today", background="#FFF1CC",
                                foreground="#7A4E00")
        self.tree.tag_configure("soon", background="#FFF8E1",
                                foreground="#6B5200")

        # Activity log
        log_wrap = tk.Frame(root, bg=MAC["bg"])
        log_wrap.pack(fill="x", padx=24, pady=(0, 14))
        log_head = tk.Frame(log_wrap, bg=MAC["bg"])
        log_head.pack(fill="x")
        tk.Label(log_head, text="Activity Log", font=(fam, 11, "bold"),
                 fg=MAC["text"], bg=MAC["bg"]).pack(side="left")
        tk.Button(log_head, text="Clear", command=self._clear_log,
                  font=(fam, 10), fg=MAC["accent"], bg=MAC["bg"],
                  activebackground=MAC["separator"], activeforeground=MAC["accent"],
                  relief="flat", borderwidth=0, cursor="hand2").pack(side="right")
        self.log_text = tk.Text(log_wrap, height=6, wrap="word",
                                font=(font_family("mono"), 10),
                                bg=MAC["card"], fg=MAC["text"],
                                relief="solid", borderwidth=1,
                                highlightthickness=0, state="disabled",
                                padx=12, pady=8)
        self.log_text.pack(fill="both", expand=True, pady=(4, 0))

    @staticmethod
    def _mac_button(parent, text, command, primary=False):
        """Create a macOS-style button (primary = filled accent button)."""
        if primary:
            btn = tk.Button(parent, text=text, command=command,
                            font=MAC["font"] + (11,),
                            bg=MAC["accent"], fg="white",
                            activebackground=MAC["accent_hover"],
                            activeforeground="white",
                            relief="flat", borderwidth=0,
                            padx=14, pady=4, cursor="hand2")
            btn.bind("<Enter>", lambda e: btn.configure(bg=MAC["accent_hover"]))
            btn.bind("<Leave>", lambda e: btn.configure(bg=MAC["accent"]))
            return btn
        btn = tk.Button(parent, text=text, command=command,
                        font=MAC["font"] + (11,),
                        bg=MAC["card"], fg=MAC["accent"],
                        activebackground=MAC["separator"],
                        activeforeground=MAC["accent"],
                        relief="flat", borderwidth=0,
                        padx=12, pady=4, cursor="hand2")
        btn.bind("<Enter>", lambda e: btn.configure(bg=MAC["separator"]))
        btn.bind("<Leave>", lambda e: btn.configure(bg=MAC["card"]))
        return btn

    # ------------------------------------------------------------------
    # Logging / stats / reference choices / list
    # ------------------------------------------------------------------
    def _log(self, msg: str) -> None:
        line = f"[{datetime.now().strftime('%H:%M:%S')}] {msg}\n"
        self.log_text.configure(state="normal")
        self.log_text.insert("end", line)
        self.log_text.see("end")
        self.log_text.configure(state="disabled")

    def _clear_log(self) -> None:
        self.log_text.configure(state="normal")
        self.log_text.delete("1.0", "end")
        self.log_text.configure(state="disabled")

    def update_stats(self) -> None:
        s = self.store.stats(today=date.today(), days_ahead=REPORT_DAYS)
        self.stats_var.set(
            f"{s['entries']} entries · {s['units']} units · "
            f"{s['expiring']} expiring in next {REPORT_DAYS} days · "
            f"{s['expired']} expired")

    def _refresh_source_choices(self) -> None:
        values = ["All databases"] + list(self.catalog.labels)
        self.source_combo.configure(values=values)
        if self.source_var.get() not in values:
            self.source_var.set("All databases")

    def _reload_reference(self) -> None:
        self.catalog.reload()
        self._refresh_source_choices()
        self.refresh_list(prefer_id=self._selected_id())
        labels = ", ".join(self.catalog.labels) or "none"
        self._log(f"Reference reloaded: {self.catalog.product_count} products "
                  f"from {len(self.catalog.labels)} database(s) [{labels}] — "
                  f"{self.catalog.reference_dir}")
        for err in self.catalog.errors:
            self._log(f"Reference warning: {err}")

    def _filtered_rows(self, sorted_for_display: bool = True) -> list[dict]:
        source = self.source_var.get() if hasattr(self, "source_var") else ""
        source_filter = None if source in ("", "All databases") else source
        rows = build_entries(self.store, self.catalog, today=date.today(),
                             source_db=source_filter)
        query = self.search_var.get() if hasattr(self, "search_var") else ""
        rows = filter_entries(rows, query)
        if sorted_for_display:
            rows = sort_rows(rows, self._sort_col, self._sort_desc)
        return rows

    def refresh_list(self, prefer_id=None) -> None:
        rows = self._filtered_rows()
        for iid in self.tree.get_children():
            self.tree.delete(iid)
        for idx, r in enumerate(rows):
            level = r["level"]
            if level in ("expired", "today", "soon"):
                tags = (level,)
            else:
                tags = ("even" if idx % 2 == 0 else "odd",)
            self.tree.insert(
                "", "end", iid=str(r["id"]), tags=tags,
                values=(r["status"], r["expiration_date"], r["upc"],
                        r["title"] or "(unknown product)", r["brand"],
                        r["category"], r["quantity"], r["source_db"],
                        _format_logged(r["recorded_at"])))
        if prefer_id is not None and self.tree.exists(str(prefer_id)):
            self.tree.selection_set(str(prefer_id))
            self.tree.focus(str(prefer_id))
            self.tree.see(str(prefer_id))
        self.update_stats()

    # ------------------------------------------------------------------
    # Column sorting (click heading: ascending first, again: descending)
    # ------------------------------------------------------------------
    def _sort_by(self, column: str) -> None:
        if self._sort_col == column:
            self._sort_desc = not self._sort_desc
        else:
            self._sort_col = column
            self._sort_desc = False
        self._update_heading_indicators()
        selected = self._selected_id()
        self.refresh_list(prefer_id=selected)

    def _update_heading_indicators(self) -> None:
        for col, base in self._col_headings.items():
            arrow = ""
            if col == self._sort_col:
                arrow = "  ▼" if self._sort_desc else "  ▲"
            self.tree.heading(col, text=base + arrow)

    def _selected_id(self):
        sel = self.tree.selection()
        if not sel:
            return None
        try:
            return int(sel[0])
        except ValueError:
            return None

    # ------------------------------------------------------------------
    # Scanning / typing a code -> match reference -> auto expiry popup
    # ------------------------------------------------------------------
    def _already_handled(self, code: str) -> bool:
        last_code, last_t = self._last_scan
        return code == last_code and (time.monotonic() - last_t) < 0.5

    def _handle_code(self, code: str) -> None:
        self._last_scan = (code, time.monotonic())
        self.process_scan(code)

    def _manual_add(self, event=None):
        code = normalize_code(self.scan_entry.get())
        if not code:
            return "break"
        self.scan_entry.delete(0, "end")
        if not self._already_handled(code):
            self._handle_code(code)
        return "break"

    def _on_global_key(self, event):
        """Detect keyboard-wedge bursts anywhere in the window."""
        if self._modal_open:
            return
        if event.widget is getattr(self, "search_entry", None):
            return
        if event.widget is getattr(self, "source_combo", None):
            return
        if event.keysym in ("Return", "KP_Enter"):
            if len(self._buf) >= 8 and is_rapid_sequence(self._times):
                code = "".join(self._buf)
                self._buf, self._times = [], []
                try:
                    self.scan_entry.delete(0, "end")
                except Exception:
                    pass
                if not self._already_handled(code):
                    self._handle_code(code)
            else:
                self._buf, self._times = [], []
            return
        ch = event.char or ""
        if not ch:
            return
        if ch.isdigit():
            now = time.monotonic()
            if self._times and now - self._times[-1] > 1.0:
                self._buf, self._times = [], []
            self._buf.append(ch)
            self._times.append(now)
            if len(self._buf) > 24:
                self._buf = self._buf[-24:]
                self._times = self._times[-24:]
        elif ch.isalpha():
            self._buf, self._times = [], []

    def process_scan(self, code: str) -> None:
        """Match a scanned/entered code to the reference product catalogue.

        A match immediately opens the expiration popup (date + stock).  A
        code that isn't in any reference database logs a warning and logs
        nothing.
        """
        code = normalize_code(code)
        if not code:
            return
        if not code.isdigit():
            self._log(f"Ignored non-numeric input: {code!r}")
            return
        if not is_valid_gtin(code):
            self._log(f"{code}: warning — GTIN check digit failed "
                      f"(possible mis-scan); matching against reference anyway")

        # Reference DBs may have been updated by the scanner app meanwhile.
        try:
            self.catalog.reload()
            self._refresh_source_choices()
        except Exception as exc:
            self._log(f"Reference reload skipped: {exc}")

        product = self.catalog.lookup(code)
        if not product:
            self._log(f"{code}: not found in reference databases "
                      f"({self.catalog.reference_dir.name}) — no expiration logged")
            try:
                self.root.bell()
            except Exception:
                pass
            return

        self._log(f"{code}  {product.get('title') or '(no title)'}  "
                  f"[{product.get('source', '')}] — enter date + stock")
        self._open_entry_dialog(product)

    # ------------------------------------------------------------------
    # Entry dialog / edit / delete
    # ------------------------------------------------------------------
    def _center_dialog(self, dlg) -> None:
        try:
            dlg.update_idletasks()
            rw, rh = self.root.winfo_width(), self.root.winfo_height()
            rx, ry = self.root.winfo_rootx(), self.root.winfo_rooty()
            w = dlg.winfo_width() or dlg.winfo_reqwidth()
            h = dlg.winfo_height() or dlg.winfo_reqheight()
            x = rx + max(0, (rw - w) // 2)
            y = ry + max(0, (rh - h) // 2)
            dlg.geometry(f"+{x}+{y}")
        except Exception:
            pass

    def _open_entry_dialog(self, product: dict, entry: dict | None = None):
        """Open the 2-field (date + stock) dialog; save into the store."""
        def on_save(date_iso: str, qty: int):
            try:
                if entry is None:
                    rec = self.store.add_entry(
                        product["upc"], date_iso, qty,
                        product.get("source", ""))
                else:
                    rec = self.store.update_entry(entry["id"], date_iso, qty)
                    if rec is None:
                        return False, "This entry no longer exists."
            except ValueError as exc:
                return False, str(exc)
            return True, rec

        self._modal_open = True
        dlg = ExpiryDialog(self.root, product, on_save, entry=entry)
        self._center_dialog(dlg)
        try:
            dlg.grab_set()
        except Exception:
            pass
        dlg.wait_window()
        self._modal_open = False
        self._buf, self._times = [], []
        saved = dlg.result
        if saved:
            if entry is None:
                self._log(
                    f"Logged: {product.get('title') or product['upc']} — "
                    f"expires {saved['expiration_date']} · "
                    f"stock {saved['quantity']} "
                    f"[{saved.get('source_db', '')}]")
            else:
                self._log(
                    f"Updated entry #{entry['id']}: "
                    f"{product.get('upc', saved['upc'])} — "
                    f"expires {saved['expiration_date']} · "
                    f"stock {saved['quantity']}")
            self.refresh_list(prefer_id=saved["id"])
        else:
            self._log("Expiration entry cancelled — nothing logged.")
        try:
            self.scan_entry.focus_set()
            self.root.update_idletasks()
        except Exception:
            pass

    def _edit_selected(self, event=None):
        entry_id = self._selected_id()
        if entry_id is None:
            self._log("Select an expiration entry first (or double-click a row).")
            return "break"
        row = self.store.get_entry(entry_id)
        if not row:
            self._log(f"Entry #{entry_id} no longer exists.")
            self.refresh_list()
            return "break"
        product = self.catalog.lookup(row["upc"])
        if not product:
            product = {"upc": row["upc"], "title": "", "brand": "",
                       "category": "", "size": "",
                       "source": row.get("source_db") or ""}
        self._open_entry_dialog(product, entry=row)
        return "break"

    def _delete_selected(self, event=None):
        entry_id = self._selected_id()
        if entry_id is None:
            self._log("Select an expiration entry to delete.")
            return "break"
        row = self.store.get_entry(entry_id)
        if not row:
            self.refresh_list()
            return "break"
        prod = self.catalog.lookup(row["upc"]) or {}
        title = prod.get("title") or "(unknown product)"
        if not messagebox.askyesno(
                "Delete expiration entry",
                f"Delete this entry?\n\n{title}\n"
                f"Expires {row['expiration_date']} · stock {row['quantity']}\n"
                f"UPC {row['upc']}",
                parent=self.root):
            return "break"
        if self.store.delete_entry(entry_id):
            self._log(f"Deleted entry #{entry_id}: {title} — "
                      f"expires {row['expiration_date']} · stock {row['quantity']}")
        self.refresh_list()
        return "break"

    # ------------------------------------------------------------------
    # Expiring report (today + the next two days, future email body)
    # ------------------------------------------------------------------
    def _show_report(self) -> None:
        today = date.today()
        entries = expiring_entries(self.store, self.catalog, today=today,
                                   days_ahead=REPORT_DAYS)
        text = daily_report_text(entries, today=today, days_ahead=REPORT_DAYS)
        subtitle = (f"{len(entries)} item(s) expiring today, tomorrow and "
                    f"in {REPORT_DAYS} days — {today.isoformat()}")
        dlg = ReportDialog(self.root, text, subtitle)
        self._center_dialog(dlg)

    # ------------------------------------------------------------------
    # Export
    # ------------------------------------------------------------------
    def _show_export_menu(self) -> None:
        menu = tk.Menu(self.root, tearoff=0)
        menu.add_command(label="Export CSV…", command=lambda: self._export("csv"))
        menu.add_command(label="Export JSON…", command=lambda: self._export("json"))
        try:
            x = self.export_btn.winfo_rootx()
            y = (self.export_btn.winfo_rooty()
                 + self.export_btn.winfo_height())
            menu.tk_popup(x, y)
        finally:
            menu.grab_release()

    def _export(self, fmt: str) -> None:
        rows = self._filtered_rows(sorted_for_display=False)
        if not rows:
            self._log("Nothing to export — no expiration entries match.")
            return
        rows = sorted(rows, key=lambda r: (r["expiration_date"], r["id"]))
        default = f"spoilage-{date.today():%Y%m%d}.{fmt}"
        path = filedialog.asksaveasfilename(
            parent=self.root, defaultextension=f".{fmt}",
            initialfile=default, filetypes=[(fmt.upper(), f"*.{fmt}")],
            title=f"Export spoilage entries as {fmt.upper()}")
        if not path:
            return
        out_rows = export_rows(rows)
        try:
            if fmt == "json":
                with open(path, "w", encoding="utf-8") as fh:
                    json.dump(out_rows, fh, indent=2, ensure_ascii=False)
            else:
                with open(path, "w", newline="", encoding="utf-8") as fh:
                    writer = csv.DictWriter(fh, fieldnames=list(EXPORT_FIELDS))
                    writer.writeheader()
                    writer.writerows(out_rows)
        except OSError as exc:
            self._log(f"Export failed: {exc}")
            return
        self._log(f"Exported {len(rows)} entries to {path}")

    # ------------------------------------------------------------------
    # Email reports + cloud sync (button-triggered, scheduled, automatic)
    # ------------------------------------------------------------------
    def _log_config_state(self) -> None:
        try:
            mcfg = load_mail_config()
            if mcfg.configured:
                self._log(f"Daily email: on — {mcfg.daily_time} → "
                          f"{', '.join(mcfg.to_addrs)} "
                          "(button + automatic daily check)")
            else:
                self._log("Daily email: off — create spoilage-mail.json "
                          "(see spoilage-mail.example.json)")
        except Exception as exc:
            self._log(f"Daily email config error: {exc}")
        try:
            scfg = load_sync_config()
            if scfg.configured:
                self._log(f"Cloud sync: on → {scfg.repo} "
                          "(auto-upload when online and before exit)")
            else:
                self._log("Cloud sync: off — create spoilage-sync.json "
                          "(see spoilage-sync.example.json)")
        except Exception as exc:
            self._log(f"Cloud sync config error: {exc}")

    def _ui(self, fn) -> None:
        """Queue a callable to run on the Tk main thread."""
        self._ui_queue.put(fn)

    def _drain_ui(self) -> None:
        if self._shutting_down:
            return
        while True:
            try:
                fn = self._ui_queue.get_nowait()
            except queue.Empty:
                break
            try:
                fn()
            except Exception:
                pass
        try:
            self.root.after(100, self._drain_ui)
        except Exception:
            pass

    def _schedule_background_tick(self) -> None:
        if self._shutting_down:
            return
        try:
            self._tick_after_id = self.root.after(15000,
                                                  self._background_tick)
        except Exception:
            pass

    def _background_tick(self) -> None:
        """Periodic check: scheduled daily email + pending cloud sync."""
        if self._shutting_down:
            return
        self._check_scheduled_email()
        self._maybe_sync_auto()
        self._schedule_background_tick()

    # -- email ---------------------------------------------------------
    def _start_email_worker(self, trigger: str = "manual") -> None:
        try:
            cfg = load_mail_config()
        except Exception as exc:
            self._log(f"Email failed ({trigger}): {exc}")
            return
        problems = cfg.problems()
        if problems:
            self._log("Email not configured: " + "; ".join(problems)
                      + " — create spoilage-mail.json "
                        "(see spoilage-mail.example.json).")
            return
        if self._email_busy:
            if trigger == "manual":
                self._log("Email is already being sent…")
            return
        self._email_busy = True
        self._last_email_attempt = time.monotonic()
        today = date.today()
        entries = expiring_entries(self.store, self.catalog, today=today,
                                   days_ahead=REPORT_DAYS)

        def work():
            try:
                res = send_report_email(cfg, entries, today=today,
                                        days_ahead=REPORT_DAYS)
                self.store.set_meta("last_daily_email_date", today.isoformat())
                msg = (f"Email sent ({trigger}): {res['subject']} → "
                       f"{res['sent_to']}")
                self._ui(lambda: self._log(msg))
            except Exception as exc:
                msg = f"Email failed ({trigger}): {exc}"
                self._ui(lambda: self._log(msg))
            finally:
                self._email_busy = False

        threading.Thread(target=work, daemon=True,
                         name="spoilage-email").start()

    def _send_email_now(self) -> None:
        self._start_email_worker(trigger="manual")

    def _check_scheduled_email(self) -> None:
        if self._email_busy:
            return
        try:
            cfg = load_mail_config()
        except Exception:
            return
        if not cfg.configured or not getattr(cfg, "daily_auto", True):
            return
        now = datetime.now()
        last = self.store.get_meta("last_daily_email_date", "") or ""
        try:
            due = daily_email_due(now, cfg.daily_time, last)
        except ValueError:
            return
        if due:
            # Back off scheduled retries after a failure (manual send is
            # unaffected): don't hammer the server every tick.
            if time.monotonic() - self._last_email_attempt < 300.0:
                return
            self._log(f"Scheduled daily email due ({cfg.daily_time}) — "
                      "sending report…")
            self._start_email_worker(trigger="scheduled")

    # -- cloud sync ------------------------------------------------------
    def _maybe_sync_auto(self) -> None:
        if self._sync_busy or self._shutting_down:
            return
        try:
            cfg = load_sync_config()
        except Exception:
            return
        if not cfg.configured:
            return
        if self.store.get_meta("dirty", "0") != "1":
            return
        now = time.monotonic()
        if now - self._last_sync_attempt < 20.0:
            return
        self._start_sync_worker(trigger="auto", cfg=cfg)

    def _start_sync_worker(self, trigger: str = "manual", cfg=None) -> None:
        cfg = cfg or load_sync_config()
        problems = cfg.problems()
        if problems or not cfg.enabled:
            if trigger == "manual":
                self._log("Cloud sync not configured: "
                          + ("; ".join(problems) if problems else
                             "disabled in spoilage-sync.json"))
            return
        if self._sync_busy:
            if trigger == "manual":
                self._log("Cloud sync is already in progress…")
            return
        self._sync_busy = True
        self._last_sync_attempt = time.monotonic()
        store = self.store
        catalog = self.catalog

        def work():
            try:
                res = sync_now(config=cfg, store=store, catalog=catalog)
                self._sync_fail_logged = False
                msg = (f"Cloud sync ({trigger}): uploaded "
                       f"{len(res['files'])} files to {res['repo']} "
                       f"({res['report_count']} expiring items) "
                       f"at {res['uploaded_at']}")
                self._ui(lambda: self._log(msg))
            except Exception as exc:
                should_log = (not self._sync_fail_logged
                              or trigger == "manual")
                if should_log:
                    self._sync_fail_logged = True
                    msg = f"Cloud sync ({trigger}) unavailable: {exc}"
                    if trigger == "auto":
                        msg += " — will retry automatically when online."
                    self._ui(lambda: self._log(msg))
            finally:
                self._sync_busy = False

        threading.Thread(target=work, daemon=True,
                         name="spoilage-sync").start()

    def _sync_now(self) -> None:
        self._start_sync_worker(trigger="manual")

    def shutdown(self) -> None:
        """Stop timers and attempt a final cloud sync before exiting."""
        if self._shutting_down:
            return
        self._shutting_down = True
        try:
            if self._tick_after_id is not None:
                self.root.after_cancel(self._tick_after_id)
        except Exception:
            pass
        try:
            cfg = load_sync_config()
            if cfg.configured and self.store.get_meta("dirty", "0") == "1":
                self._log("Shutting down — final cloud sync…")
                done = threading.Event()
                result: dict = {}

                def work():
                    try:
                        result["ok"] = sync_now(config=cfg, store=self.store,
                                                catalog=self.catalog)
                    except Exception as exc:
                        result["err"] = str(exc)
                    finally:
                        done.set()

                threading.Thread(target=work, daemon=True,
                                 name="spoilage-sync-exit").start()
                done.wait(timeout=8.0)
        except Exception:
            pass
        try:
            self.store.close()
        except Exception:
            pass


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Spoilage Tracker GUI — expiration-date log for existing "
                    "products from the barcode-inventory databases.")
    parser.add_argument("--store", help="spoilage SQLite file "
                        "(default: spoilage.db next to the scripts)")
    parser.add_argument("--reference-dir", help="folder with the scanner app's "
                        "product databases (default: sibling "
                        "barcode-inventory/databases, else ./reference)")
    args = parser.parse_args()

    root = tk.Tk()
    setup_mac_style(ttk.Style())
    app = SpoilageApp(root, store_path=args.store,
                      reference_dir=args.reference_dir)

    def on_close():
        app.shutdown()
        root.destroy()

    root.protocol("WM_DELETE_WINDOW", on_close)
    root.mainloop()


if __name__ == "__main__":
    main()
