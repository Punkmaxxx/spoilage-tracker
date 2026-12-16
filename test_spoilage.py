#!/usr/bin/env python3
"""Offline unit tests for Spoilage Tracker (no network, no GUI needed)."""

import contextlib
import io
import json
import sqlite3
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

import spoilage_db as sd
import spoilage_cli

TODAY = date(2026, 12, 16)


def make_ref_db(path: Path, rows: list[tuple]) -> None:
    """Create a minimal barcode-inventory-style products DB."""
    con = sqlite3.connect(str(path))
    con.execute(
        """CREATE TABLE products (
               upc TEXT PRIMARY KEY, title TEXT, brand TEXT,
               category TEXT, size TEXT, lookup_status TEXT)""")
    con.executemany(
        "INSERT INTO products (upc, title, brand, category, size, lookup_status)"
        " VALUES (?, ?, ?, ?, ?, 'found')", rows)
    con.commit()
    con.close()


class TempDirCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="spoilage-test-")
        self.tmp = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()


class TestReferenceCatalog(TempDirCase):
    def _build(self):
        ref = self.tmp / "databases"
        ref.mkdir()
        make_ref_db(ref / "chips.db", [
            ("012000161155", "Sea Salt Chips", "Kettle", "Chips & Crisps",
             "5 oz"),
            ("000000000001", "BBQ Chips", "Kettle", "Chips & Crisps", "5 oz"),
        ])
        make_ref_db(ref / "dairy.db", [
            ("036000291452", "Whole Milk", "Lactaid", "Milk", "1 gal"),
            # duplicate UPC in a later DB: first database wins
            ("012000161155", "Duplicate Chips", "Other", "", "1 oz"),
        ])
        (ref / "order.json").write_text(json.dumps(["Chips", "Dairy"]))
        (ref / "junk.db").write_text("this is not sqlite")
        return ref

    def test_loads_databases_and_looks_up(self):
        ref = self._build()
        cat = sd.ReferenceCatalog(ref)
        self.assertEqual(cat.labels, ["Chips", "Dairy"])
        self.assertEqual(cat.product_count, 3)
        self.assertEqual(set(cat.by_label), {"Chips", "Dairy"})
        self.assertEqual(len(cat.by_label["Chips"]), 2)
        self.assertEqual(len(cat.by_label["Dairy"]), 1)
        p = cat.lookup("036000291452")
        self.assertEqual(p["title"], "Whole Milk")
        self.assertEqual(p["brand"], "Lactaid")
        self.assertEqual(p["category"], "Milk")
        self.assertEqual(p["size"], "1 gal")
        self.assertEqual(p["source"], "Dairy")
        # duplicate UPC: first database in order (Chips) wins, the Dairy
        # copy is skipped (so Dairy's by_label holds only Whole Milk)
        self.assertEqual(cat.lookup("012000161155")["title"], "Sea Salt Chips")
        self.assertEqual(cat.lookup("012000161155")["source"], "Chips")
        self.assertIsNone(cat.lookup("012000161155").get("Duplicate Chips"))
        self.assertIsNone(cat.lookup("999999999999"))
        # junk.db is skipped, with a recorded warning
        self.assertTrue(any("junk.db" in e for e in cat.errors))

    def test_reload_and_missing_dir(self):
        ref = self._build()
        cat = sd.ReferenceCatalog(ref)
        self.assertIsNone(cat.lookup("070617000793"))
        make_ref_db(ref / "snacks.db", [
            ("070617000793", "Cheese Puffs", "Barbara's",
             "Popcorn, Puffs & Pretzels", "6 oz")])
        cat.reload()
        self.assertIn("Snacks", cat.labels)
        self.assertEqual(cat.lookup("070617000793")["title"], "Cheese Puffs")

        empty = sd.ReferenceCatalog(self.tmp / "does-not-exist")
        self.assertEqual(empty.labels, [])
        self.assertEqual(empty.product_count, 0)
        self.assertIsNone(empty.lookup("036000291452"))


class TestDatesAndQuantities(unittest.TestCase):
    def test_parse_date_input(self):
        p = sd.parse_date_input
        self.assertEqual(p("2026-12-25"), "2026-12-25")
        self.assertEqual(p(" 2026-12-25 "), "2026-12-25")
        self.assertEqual(p("12/25/2026"), "2026-12-25")
        self.assertEqual(p("12-25-2026"), "2026-12-25")
        self.assertEqual(p("12/25/26"), "2026-12-25")
        self.assertEqual(p("Dec 25, 2026"), "2026-12-25")
        # bare MM/DD uses the current year, rolling to next year if long past
        self.assertEqual(p("12/25", today=TODAY), "2026-12-25")
        self.assertEqual(p("01/05", today=TODAY), "2027-01-05")
        for bad in ("", "   ", "abc", "2026-13-01", "13/40/2026",
                    "2026-02-30", "12/40"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    p(bad)

    def test_parse_quantity(self):
        self.assertEqual(sd.parse_quantity("12"), 12)
        self.assertEqual(sd.parse_quantity(" 3 "), 3)
        self.assertEqual(sd.parse_quantity("0"), 0)
        self.assertEqual(sd.parse_quantity(7), 7)
        for bad in ("", "abc", "1.5", "-2", "3 units", "12\n34"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    sd.parse_quantity(bad)

    def test_expiry_status_labels_and_levels(self):
        cases = [
            (TODAY - timedelta(days=3), ("Expired 3d", "expired")),
            (TODAY - timedelta(days=1), ("Expired 1d", "expired")),
            (TODAY, ("Today", "today")),
            (TODAY + timedelta(days=1), ("Tomorrow", "soon")),
            (TODAY + timedelta(days=2), ("In 2 days", "soon")),
            (TODAY + timedelta(days=5), ("In 5 days", "upcoming")),
            (TODAY + timedelta(days=30), ("In 30 days", "ok")),
        ]
        for day, expected in cases:
            with self.subTest(day=day):
                self.assertEqual(
                    sd.expiry_status(day.isoformat(), today=TODAY), expected)
                self.assertEqual(sd.days_until(day.isoformat(), today=TODAY),
                                 (day - TODAY).days)


class TestSpoilageStore(TempDirCase):
    def _store(self):
        return sd.SpoilageStore(self.tmp / "spoilage.db")

    def test_add_get_list_update_delete(self):
        store = self._store()
        a = store.add_entry("036000291452", "2026-12-25", 12, "Dairy",
                            today=TODAY)
        self.assertGreater(a["id"], 0)
        self.assertEqual(a["upc"], "036000291452")
        self.assertEqual(a["expiration_date"], "2026-12-25")
        self.assertEqual(a["quantity"], 12)
        self.assertEqual(a["source_db"], "Dairy")
        self.assertTrue(a["recorded_at"])
        self.assertTrue(a["updated_at"])

        b = store.add_entry("012000161155", "2026-12-20", 4, "Chips",
                            today=TODAY)
        rows = store.list_entries()
        self.assertEqual([r["id"] for r in rows], [b["id"], a["id"]])
        self.assertEqual(store.get_entry(a["id"])["quantity"], 12)
        self.assertIsNone(store.get_entry(9999))

        updated = store.update_entry(a["id"], "2026-12-28", 9, today=TODAY)
        self.assertEqual(updated["expiration_date"], "2026-12-28")
        self.assertEqual(updated["quantity"], 9)
        only_qty = store.update_entry(a["id"], quantity=15, today=TODAY)
        self.assertEqual(only_qty["expiration_date"], "2026-12-28")
        self.assertEqual(only_qty["quantity"], 15)
        only_date = store.update_entry(a["id"], expiration_date="2026-12-29",
                                       today=TODAY)
        self.assertEqual(only_date["expiration_date"], "2026-12-29")
        self.assertEqual(only_date["quantity"], 15)
        self.assertIsNone(store.update_entry(9999, "2026-12-25", 1,
                                             today=TODAY))

        self.assertTrue(store.delete_entry(b["id"]))
        self.assertFalse(store.delete_entry(b["id"]))
        self.assertIsNone(store.get_entry(b["id"]))
        store.close()

    def test_validation_rejects_bad_input(self):
        store = self._store()
        with self.assertRaises(ValueError):
            store.add_entry("abc", "2026-12-25", 1)
        with self.assertRaises(ValueError):
            store.add_entry("", "2026-12-25", 1)
        with self.assertRaises(ValueError):
            store.add_entry("036000291452", "not-a-date", 1)
        with self.assertRaises(ValueError):
            store.add_entry("036000291452", "2026-12-25", "many")
        self.assertEqual(store.list_entries(), [])
        rec = store.add_entry("036000291452", "12/25/2026", "3", today=TODAY)
        self.assertEqual(rec["expiration_date"], "2026-12-25")
        self.assertEqual(rec["quantity"], 3)
        with self.assertRaises(ValueError):
            store.update_entry(rec["id"], "bad", 1, today=TODAY)
        with self.assertRaises(ValueError):
            store.update_entry(rec["id"], quantity=-1, today=TODAY)
        self.assertEqual(store.get_entry(rec["id"])["quantity"], 3)
        store.close()

    def test_stats_and_source_filter(self):
        store = self._store()
        offsets = [(-1, 2, "Dairy"), (0, 3, "Dairy"), (1, 1, "Chips"),
                   (2, 5, "Chips"), (3, 7, "Dairy")]
        for off, qty, src in offsets:
            day = (TODAY + timedelta(days=off)).isoformat()
            store.add_entry("036000291452", day, qty, src, today=TODAY)
        s = store.stats(today=TODAY, days_ahead=2)
        self.assertEqual(s["entries"], 5)
        self.assertEqual(s["units"], 18)
        self.assertEqual(s["expired"], 1)
        self.assertEqual(s["today"], 1)
        self.assertEqual(s["expiring"], 3)  # 0, +1, +2
        self.assertEqual(len(store.list_entries(source_db="Chips")), 2)
        self.assertTrue(all(r["source_db"] == "Dairy"
                            for r in store.list_entries(source_db="Dairy")))
        store.close()


class TestEnrichedViewsAndReport(TempDirCase):
    def setUp(self):
        super().setUp()
        ref = self.tmp / "ref"
        ref.mkdir()
        make_ref_db(ref / "dairy.db", [
            ("036000291452", "Whole Milk", "Lactaid", "Milk", "1 gal")])
        self.catalog = sd.ReferenceCatalog(ref)
        self.store = sd.SpoilageStore(self.tmp / "spoilage.db")
        # entries: overdue, today, tomorrow, +2, +3
        for off, qty in ((-1, 1), (0, 2), (1, 3), (2, 4), (3, 5)):
            self.store.add_entry(
                "036000291452", (TODAY + timedelta(days=off)).isoformat(),
                qty, "Dairy", today=TODAY)

    def tearDown(self):
        self.store.close()
        super().tearDown()

    def test_enrich_and_filter(self):
        entry = self.store.list_entries()[1]  # today (offset 0)
        enriched = sd.enrich_entry(entry, self.catalog, today=TODAY)
        self.assertEqual(enriched["title"], "Whole Milk")
        self.assertEqual(enriched["brand"], "Lactaid")
        self.assertEqual(enriched["category"], "Milk")
        self.assertEqual(enriched["source_db"], "Dairy")
        self.assertEqual(enriched["status"], "Today")
        self.assertEqual(enriched["level"], "today")
        self.assertEqual(enriched["days_until"], 0)
        # product missing from reference -> blank product fields, still listed
        store2 = sd.SpoilageStore(self.tmp / "spoilage2.db")
        rec = store2.add_entry("999999999999", TODAY.isoformat(), 1)
        enriched2 = sd.enrich_entry(rec, self.catalog, today=TODAY)
        self.assertEqual(enriched2["title"], "")
        self.assertEqual(enriched2["status"], "Today")
        store2.close()

        rows = sd.build_entries(self.store, self.catalog, today=TODAY)
        self.assertEqual(len(sd.filter_entries(rows, "lactaid")), 5)
        self.assertEqual(len(sd.filter_entries(rows, "milk")), 5)
        self.assertEqual(len(sd.filter_entries(rows, "dairy")), 5)
        self.assertEqual(len(sd.filter_entries(rows, "0360")), 5)
        self.assertEqual(len(sd.filter_entries(rows, "zzz")), 0)
        self.assertEqual(len(sd.filter_entries(rows, "")), 5)

    def test_expiring_window_and_daily_report(self):
        entries = sd.expiring_entries(self.store, self.catalog, today=TODAY,
                                      days_ahead=2)
        self.assertEqual([e["quantity"] for e in entries], [2, 3, 4])
        self.assertEqual([e["expiration_date"] for e in entries],
                         [TODAY.isoformat(),
                          (TODAY + timedelta(days=1)).isoformat(),
                          (TODAY + timedelta(days=2)).isoformat()])
        text = sd.daily_report_text(entries, today=TODAY, days_ahead=2)
        self.assertIn("Spoilage report — 2026-12-16", text)
        self.assertIn("Today — 2026-12-16  (1 item)", text)
        self.assertIn("Tomorrow — 2026-12-17  (1 item)", text)
        self.assertIn("In 2 days — 2026-12-18  (1 item)", text)
        self.assertIn("• Whole Milk — 2 units — UPC 036000291452 · Lactaid · Dairy",
                      text)
        self.assertIn("• Whole Milk — 3 units", text)
        self.assertIn("• Whole Milk — 4 units", text)
        self.assertNotIn("5 units", text)   # +3 days not in the window
        self.assertNotIn("1 units", text)   # overdue not in the window

    def test_daily_report_empty_days(self):
        empty_store = sd.SpoilageStore(self.tmp / "empty.db")
        entries = sd.expiring_entries(empty_store, self.catalog, today=TODAY)
        self.assertEqual(entries, [])
        text = sd.daily_report_text(entries, today=TODAY, days_ahead=2)
        self.assertIn("Today — 2026-12-16  (0 items)", text)
        self.assertIn("  (none)", text)
        empty_store.close()

    def test_export_rows_fields(self):
        entries = sd.build_entries(self.store, self.catalog, today=TODAY)
        rows = sd.export_rows(entries)
        self.assertEqual(len(rows), 5)
        self.assertEqual(tuple(rows[0].keys()), sd.EXPORT_FIELDS)
        self.assertIn("expiration_date", rows[0])
        self.assertIn("quantity", rows[0])
        self.assertIn("status", rows[0])
        self.assertEqual(rows[1]["title"], "Whole Milk")


class TestCLI(TempDirCase):
    def test_report_json_and_list(self):
        ref = self.tmp / "ref"
        ref.mkdir()
        make_ref_db(ref / "dairy.db", [
            ("036000291452", "Whole Milk", "Lactaid", "Milk", "1 gal")])
        store_path = self.tmp / "cli.db"
        store = sd.SpoilageStore(store_path)
        today = date.today()
        store.add_entry("036000291452", today.isoformat(), 2, "Dairy")
        store.add_entry("036000291452",
                        (today + timedelta(days=5)).isoformat(), 9, "Dairy")
        store.add_entry("999999999999", today.isoformat(), 1)
        store.close()

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = spoilage_cli.main(["--store", str(store_path),
                                    "--reference-dir", str(ref),
                                    "--report", "--json"])
        self.assertEqual(rc, 0)
        data = json.loads(out.getvalue())
        self.assertEqual(len(data), 2)  # today only, within 2-day window
        self.assertEqual({r["title"] for r in data}, {"Whole Milk", ""})
        self.assertTrue(all(r["expiration_date"] == today.isoformat()
                            for r in data))

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = spoilage_cli.main(["--store", str(store_path),
                                    "--reference-dir", str(ref), "--list"])
        self.assertEqual(rc, 0)
        listing = out.getvalue()
        self.assertIn("Whole Milk", listing)
        self.assertIn("Today", listing)
        self.assertIn("In 5 days", listing)

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = spoilage_cli.main(["--store", str(store_path),
                                    "--reference-dir", str(ref),
                                    "--report"])
        self.assertEqual(rc, 0)
        self.assertIn("Spoilage report", out.getvalue())


if __name__ == "__main__":
    unittest.main()
