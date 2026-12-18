#!/usr/bin/env python3
"""Spoilage Tracker — cloud backup / sync.

Uploads the local spoilage database plus a snapshot of the reference
catalogue to a (private) GitHub repository using the GitHub Contents REST
API — no git install needed:

    spoilage.db      consistent SQLite snapshot (entries + meta)
    reference.json   product catalogue snapshot (labels + products)
    report.json      coming 7-day week expiring rows (export fields incl. thrown_away)
    report.txt       the same report as plain text (email body)

The app then calls :func:`sync_now` automatically when changes are pending
and a connection is available (and just before exit) — see ``spoilage_app.py``.
The GitHub Actions workflow in the data repo uses those files to send the
daily email and can later serve a web report.

Configuration: a git-ignored ``spoilage-sync.json`` next to the scripts
(see ``spoilage-sync.example.json``) and/or environment variables:

    SPOILAGE_SYNC_ENABLED (true/false)
    SPOILAGE_SYNC_REPO    (owner/name, e.g. Punkmaxxx/spoilage-tracker-data)
    SPOILAGE_SYNC_BRANCH  (default main)
    SPOILAGE_SYNC_TOKEN   (GitHub token; else gh auth token is used)

Token lookup order: env SPOILAGE_SYNC_TOKEN -> env GITHUB_TOKEN -> config
token -> token_file -> ``gh auth token`` (GitHub CLI login).
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import sqlite3
import subprocess
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path

from spoilage_db import (BASE_DIR, REPORT_DAYS, ReferenceCatalog,
                         SpoilageStore, daily_report_text, default_store_path,
                         enrich_entry, export_rows)

DEFAULT_SYNC_CONFIG = BASE_DIR / "spoilage-sync.json"
GITHUB_API = "https://api.github.com"
UPLOAD_FILES = ("reference.json", "spoilage.db", "report.json", "report.txt")


def _truthy(value) -> bool:
    if isinstance(value, bool):
        return value
    return str(value or "").strip().lower() in ("1", "true", "yes", "on", "y")


class SyncError(RuntimeError):
    """Raised when a cloud sync cannot be completed."""

    def __init__(self, message: str, code: int | None = None):
        super().__init__(message)
        self.code = code


@dataclass
class SyncConfig:
    enabled: bool = False
    provider: str = "github"
    repo: str = ""                  # "owner/name"
    branch: str = "main"
    token: str = ""                 # optional; prefer env/token_file/gh
    token_file: str = ""

    @property
    def configured(self) -> bool:
        return bool(self.enabled and self.repo and "/" in self.repo)

    def problems(self) -> list[str]:
        out: list[str] = []
        if not self.repo or "/" not in self.repo:
            out.append("missing repo (owner/name) in spoilage-sync.json / "
                       "SPOILAGE_SYNC_REPO")
        if (self.provider or "github").lower() != "github":
            out.append(f"unsupported provider '{self.provider}' "
                       "(only 'github' is supported)")
        return out


def load_sync_config(path=None, env=None) -> SyncConfig:
    """Load sync settings from spoilage-sync.json then env overrides."""
    env = os.environ if env is None else env
    cfg = SyncConfig()
    cfg_path = Path(path) if path else DEFAULT_SYNC_CONFIG
    try:
        data = json.loads(cfg_path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            if "enabled" in data:
                cfg.enabled = _truthy(data.get("enabled"))
            cfg.provider = str(data.get("provider") or cfg.provider).lower()
            cfg.repo = str(data.get("repo") or cfg.repo).strip()
            cfg.branch = str(data.get("branch") or cfg.branch).strip() or "main"
            cfg.token = str(data.get("token") or cfg.token)
            cfg.token_file = str(data.get("token_file") or cfg.token_file)
    except FileNotFoundError:
        pass
    except (OSError, ValueError, TypeError):
        pass

    if env.get("SPOILAGE_SYNC_ENABLED") is not None:
        cfg.enabled = _truthy(env.get("SPOILAGE_SYNC_ENABLED"))
    if env.get("SPOILAGE_SYNC_REPO"):
        cfg.repo = env["SPOILAGE_SYNC_REPO"].strip()
    if env.get("SPOILAGE_SYNC_BRANCH"):
        cfg.branch = env["SPOILAGE_SYNC_BRANCH"].strip() or "main"
    if env.get("SPOILAGE_SYNC_TOKEN"):
        cfg.token = str(env["SPOILAGE_SYNC_TOKEN"]).strip()
    if env.get("SPOILAGE_SYNC_TOKEN_FILE"):
        cfg.token_file = str(env["SPOILAGE_SYNC_TOKEN_FILE"])
    return cfg


def resolve_token(cfg: SyncConfig, env=None, allow_gh: bool = True) -> str:
    """Find a GitHub token: env, config, token file, then ``gh auth token``."""
    env = os.environ if env is None else env
    token = (env.get("SPOILAGE_SYNC_TOKEN") or env.get("GITHUB_TOKEN")
             or cfg.token or "").strip()
    if not token and cfg.token_file:
        try:
            token = Path(cfg.token_file).expanduser().read_text(
                encoding="utf-8").strip()
        except OSError:
            token = ""
    if not token and allow_gh:
        try:
            res = subprocess.run(["gh", "auth", "token"], capture_output=True,
                                 text=True, timeout=6)
            if res.returncode == 0:
                token = res.stdout.strip()
        except Exception:
            pass
    return token


# --------------------------------------------------------------------------
# Local bundle (snapshot to upload)
# --------------------------------------------------------------------------


def snapshot_sqlite(source_path, dest_path) -> None:
    """Consistent SQLite backup (includes WAL content) to dest_path."""
    src = sqlite3.connect(str(source_path))
    try:
        dest = sqlite3.connect(str(dest_path))
        try:
            src.backup(dest)
        finally:
            dest.close()
    finally:
        src.close()


def build_bundle(store_path, catalog: ReferenceCatalog, out_dir,
                 today: date | None = None) -> dict[str, Path]:
    """Write spoilage.db + reference.json + report.json + report.txt."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    today = today or date.today()
    store_path = Path(store_path)

    # report snapshot from the live entries (before copying)
    temp_store = SpoilageStore(store_path)
    try:
        entries = [enrich_entry(r, catalog, today) for r in temp_store.list_entries()]
        entries = [e for e in entries if 0 <= e["days_until"] <= REPORT_DAYS]
        entries.sort(key=lambda e: (e["expiration_date"], e["upc"], e["id"]))
        report_text = daily_report_text(entries, today=today,
                                        days_ahead=REPORT_DAYS)
    finally:
        temp_store.close()

    db_out = out / "spoilage.db"
    snapshot_sqlite(store_path, db_out)
    ref_out = out / "reference.json"
    ref_out.write_text(json.dumps(catalog.to_dict(), ensure_ascii=False,
                                  indent=1), encoding="utf-8")
    rep_json = out / "report.json"
    rep_json.write_text(json.dumps(export_rows(entries), ensure_ascii=False,
                                   indent=2), encoding="utf-8")
    rep_txt = out / "report.txt"
    rep_txt.write_text(report_text, encoding="utf-8")
    return {"spoilage.db": db_out, "reference.json": ref_out,
            "report.json": rep_json, "report.txt": rep_txt}


# --------------------------------------------------------------------------
# GitHub Contents API
# --------------------------------------------------------------------------


def _http_json(url: str, token: str, method: str = "GET",
               payload: dict | None = None, timeout: float = 25) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        url, data=data, method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "SpoilageTracker/1.0",
            "Content-Type": "application/json",
        })
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8")
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", "replace")[:300]
        except Exception:
            pass
        message = f"GitHub API {exc.code}: {detail or exc.reason}"
        raise SyncError(message, code=exc.code) from None
    except Exception as exc:
        raise SyncError(str(exc)) from None


def upload_file(repo: str, branch: str, path: str, content: bytes,
                token: str, message: str, api=None) -> dict:
    """Create or update one file in the repo via the Contents API."""
    api = api or _http_json
    quoted = urllib.parse.quote(path)
    url = f"{GITHUB_API}/repos/{repo}/contents/{quoted}"
    existing_sha = None
    try:
        data = api(f"{url}?ref={urllib.parse.quote(branch)}", token,
                   "GET", None, 25)
        if isinstance(data, dict):
            existing_sha = data.get("sha")
    except SyncError as exc:
        if exc.code != 404:
            raise
    payload = {
        "message": message,
        "content": base64.b64encode(content).decode("ascii"),
        "branch": branch,
    }
    if existing_sha:
        payload["sha"] = existing_sha
    result = api(url, token, "PUT", payload, 30)
    return result if isinstance(result, dict) else {}


def sync_now(config: SyncConfig | None = None, store: SpoilageStore | None = None,
             store_path=None, catalog: ReferenceCatalog | None = None,
             bundle_dir=None, token: str | None = None, uploader=None,
             today: date | None = None, keep_bundle: bool = False,
             allow_gh_token: bool = True) -> dict:
    """Upload the spoilage DB + reference snapshot to the configured repo.

    Returns {'repo', 'branch', 'files', 'uploaded_at', 'report_count'}.
    Raises SyncError on configuration / network / API problems.
    """
    cfg = config or load_sync_config()
    problems = cfg.problems()
    if problems:
        raise SyncError("Cloud sync not configured: " + "; ".join(problems))
    if not cfg.enabled:
        raise SyncError("Cloud sync is disabled (enabled=false).")
    token = token or resolve_token(cfg, allow_gh=allow_gh_token)
    if not token:
        raise SyncError(
            "No GitHub token: set SPOILAGE_SYNC_TOKEN, put a token in "
            "spoilage-sync.json, or log in with `gh auth login`.")
    api = uploader or _http_json

    own_store = store is None
    store_obj = store
    if store_obj is None:
        store_obj = SpoilageStore(store_path or default_store_path())
    created_tmp: Path | None = None
    try:
        store_path = Path(store_obj.path)
        catalog = catalog or ReferenceCatalog()
        rev_before = str(store_obj.get_meta("revision", "0") or "0")

        if bundle_dir:
            tmp_dir = Path(bundle_dir)
        else:
            tmp_dir = Path(tempfile.mkdtemp(prefix="spoilage-sync-"))
            created_tmp = tmp_dir
        bundle = build_bundle(store_path, catalog, tmp_dir, today=today)

        report_count = 0
        try:
            report_count = len(json.loads(
                bundle["report.json"].read_text(encoding="utf-8")))
        except Exception:
            report_count = 0

        # Access check + upload files (reference.json first, DB last).
        stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        uploaded: list[str] = []
        api(f"{GITHUB_API}/repos/{cfg.repo}", token, "GET", None, 20)
        for name in UPLOAD_FILES:
            fpath = bundle.get(name)
            if fpath is None or not fpath.exists():
                continue
            message = f"Spoilage sync {stamp} — {name}"
            upload_file(cfg.repo, cfg.branch, name, fpath.read_bytes(),
                        token, message, api=api)
            uploaded.append(name)

        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        # Clear dirty only if nothing changed locally while uploading.
        if str(store_obj.get_meta("revision", "0") or "0") == rev_before:
            store_obj.set_meta("dirty", "0")
        store_obj.set_meta("last_sync_at", now)
        store_obj.set_meta("last_sync_repo", cfg.repo)
        result = {"repo": cfg.repo, "branch": cfg.branch,
                  "uploaded_at": now, "files": uploaded,
                  "report_count": report_count}
        return result
    finally:
        if own_store and store_obj is not None:
            store_obj.close()
        if created_tmp is not None and not keep_bundle:
            shutil.rmtree(created_tmp, ignore_errors=True)
