(() => {
  "use strict";

  const COLUMNS = [
    { key: "status", label: "Status" },
    { key: "expires", label: "Expires" },
    { key: "upc", label: "UPC/EAN" },
    { key: "title", label: "Product" },
    { key: "brand", label: "Brand" },
    { key: "category", label: "Category" },
    { key: "stock", label: "Stock", numeric: true },
    { key: "source", label: "Source" },
    { key: "logged", label: "Logged" },
  ];
  const EXPORT_FIELDS = ["upc", "title", "brand", "category", "size",
    "expiration_date", "days_until", "status", "quantity", "source_db",
    "recorded_at", "updated_at", "id"];

  const state = {
    authed: false,
    meta: { today: "", tz: "", labels: [], product_count: 0, report_days: 2 },
    entries: [],
    today: "",
    source: "",
    query: "",
    sortCol: "expires",
    sortDesc: false,
    selectedId: null,
    modal: null,
    editing: null,
    product: null,
    lookingUp: false,
    lastScan: { code: "", t: 0 },
    reportText: "",
  };
  const el = {};
  let noticeTimer = null;

  function $(id) { return document.getElementById(id); }

  async function api(path, options = {}) {
    const opts = { credentials: "same-origin", ...options };
    opts.headers = { "content-type": "application/json", ...(options.headers || {}) };
    if (opts.body && typeof opts.body !== "string") opts.body = JSON.stringify(opts.body);
    let res;
    try {
      res = await fetch(path, opts);
    } catch (_) {
      throw new Error("Network error — check your connection.");
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* non-json */ }
    if (!res.ok) {
      const msg = (data && (data.message || data.error)) || `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      if (res.status === 401 && path !== "/api/login") showLoginView();
      throw err;
    }
    return data;
  }

  function notice(message, isError = false) {
    el.notice.textContent = message || "";
    el.notice.className = "notice" + (isError ? " error" : "");
    clearTimeout(noticeTimer);
    if (message) noticeTimer = setTimeout(() => {
      el.notice.textContent = "";
      el.notice.className = "notice";
    }, 8000);
  }

  function daysUntil(exp, today) {
    if (!exp || !today) return 0;
    const a = today.split("-").map(Number);
    const b = exp.split("-").map(Number);
    const ms = Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2]);
    return Math.round(ms / 86400000);
  }

  function addDays(iso, n) {
    const p = iso.split("-").map(Number);
    const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + Number(n)));
    return d.toISOString().slice(0, 10);
  }

  function statusInfo(days, reportDays) {
    if (days < 0) return { label: `Expired ${Math.abs(days)}d`, level: "expired" };
    if (days === 0) return { label: "Today", level: "today" };
    if (days === 1) return { label: "Tomorrow", level: "soon" };
    if (days <= reportDays) return { label: `In ${days} days`, level: "soon" };
    if (days <= 7) return { label: `In ${days} days`, level: "upcoming" };
    return { label: `In ${days} days`, level: "ok" };
  }

  function formatLogged(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts).slice(0, 16);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function computeEntry(e) {
    const days = daysUntil(e.expiration_date, state.today);
    const info = statusInfo(days, state.meta.report_days);
    return { ...e, _days: days, _status: info.label, _level: info.level };
  }

  function matchesQuery(e, q) {
    if (!q) return true;
    const hay = [e.upc, e.title, e.brand, e.category, e.source_db]
      .map((x) => String(x || "").toLowerCase());
    return hay.some((x) => x.includes(q));
  }

  const SORT_KEYS = {
    status: (e) => e._days,
    expires: (e) => e.expiration_date || "",
    upc: (e) => (e.upc || "").toLowerCase(),
    title: (e) => (e.title || "").toLowerCase(),
    brand: (e) => (e.brand || "").toLowerCase(),
    category: (e) => (e.category || "").toLowerCase(),
    stock: (e) => Number(e.quantity || 0),
    source: (e) => (e.source_db || "").toLowerCase(),
    logged: (e) => e.recorded_at || "",
  };

  function filteredRows() {
    const q = state.query.trim().toLowerCase();
    const rows = state.entries
      .map(computeEntry)
      .filter((e) => !state.source || e.source_db === state.source)
      .filter((e) => matchesQuery(e, q));
    const keyFn = SORT_KEYS[state.sortCol] || SORT_KEYS.expires;
    rows.sort((a, b) => {
      const ka = keyFn(a);
      const kb = keyFn(b);
      let cmp;
      if (typeof ka === "number" && typeof kb === "number") cmp = ka - kb;
      else cmp = String(ka).localeCompare(String(kb));
      if (cmp !== 0) return state.sortDesc ? -cmp : cmp;
      return a.id - b.id;
    });
    return rows;
  }

  function buildHeader() {
    el.headRow.textContent = "";
    for (const col of COLUMNS) {
      const th = document.createElement("th");
      th.dataset.col = col.key;
      if (col.numeric) th.classList.add("stock");
      th.addEventListener("click", () => {
        if (state.sortCol === col.key) state.sortDesc = !state.sortDesc;
        else { state.sortCol = col.key; state.sortDesc = false; }
        render();
      });
      el.headRow.appendChild(th);
    }
  }

  function updateHeader() {
    for (const th of el.headRow.children) {
      const col = COLUMNS.find((c) => c.key === th.dataset.col);
      th.textContent = col ? col.label : th.dataset.col;
      if (th.dataset.col === state.sortCol) {
        th.classList.add("sorted");
        const arrow = document.createElement("span");
        arrow.className = "arrow";
        arrow.textContent = state.sortDesc ? "▼" : "▲";
        th.appendChild(arrow);
      } else {
        th.classList.remove("sorted");
      }
    }
  }

  function updateStats() {
    let units = 0, expiring = 0, expired = 0;
    for (const e of state.entries) {
      const d = daysUntil(e.expiration_date, state.today);
      units += Number(e.quantity || 0);
      if (d < 0) expired += 1;
      if (d >= 0 && d <= state.meta.report_days) expiring += 1;
    }
    el.stats.textContent =
      `${state.entries.length} entries · ${units} units · ` +
      `${expiring} expiring in next ${state.meta.report_days} days · ${expired} expired`;
  }

  function selectEntry(id) {
    state.selectedId = id;
    render();
  }

  function renderTable(rows) {
    el.entriesBody.textContent = "";
    for (const e of rows) {
      const tr = document.createElement("tr");
      tr.dataset.id = String(e.id);
      tr.className = `level-${e._level}` + (e.id === state.selectedId ? " selected" : "");
      const cells = [
        { text: e._status, className: "status-cell" },
        { text: e.expiration_date },
        { text: e.upc },
        { text: e.title || "(unknown product)", className: e.title ? "" : "empty-title" },
        { text: e.brand || "" },
        { text: e.category || "" },
        { text: String(e.quantity ?? 0), className: "stock" },
        { text: e.source_db || "" },
        { text: formatLogged(e.recorded_at) },
      ];
      for (const c of cells) {
        const td = document.createElement("td");
        if (c.className) td.className = c.className;
        td.textContent = c.text;
        tr.appendChild(td);
      }
      tr.addEventListener("click", () => selectEntry(e.id));
      tr.addEventListener("dblclick", () => editEntry(e.id));
      el.entriesBody.appendChild(tr);
    }
    el.emptyState.classList.toggle("hidden", rows.length > 0);
  }

  function updateActionButtons() {
    const exists = state.entries.some((e) => e.id === state.selectedId);
    el.editBtn.disabled = !exists;
    el.deleteBtn.disabled = !exists;
  }

  function render() {
    updateHeader();
    renderTable(filteredRows());
    updateStats();
    updateActionButtons();
  }

  function updateSourceOptions() {
    const opts = [{ value: "", label: "All databases" }];
    for (const l of state.meta.labels || []) {
      opts.push({ value: l.label, label: `${l.label} (${l.count})` });
    }
    el.sourceFilter.textContent = "";
    for (const o of opts) {
      const opt = document.createElement("option");
      opt.value = o.value;
      opt.textContent = o.label;
      el.sourceFilter.appendChild(opt);
    }
    if (!opts.some((o) => o.value === state.source)) state.source = "";
    el.sourceFilter.value = state.source;
  }

  async function loadData() {
    const [meta, list] = await Promise.all([api("/api/meta"), api("/api/expirations")]);
    state.meta = meta;
    state.entries = list.entries || [];
    state.today = list.today || meta.today || "";
    if (!state.entries.some((e) => e.id === state.selectedId)) state.selectedId = null;
    updateSourceOptions();
    render();
  }

  // -----------------------------------------------------------------------
  // Login / logout / views
  // -----------------------------------------------------------------------
  function showLoginView() {
    state.authed = false;
    closeModal();
    el.appView.classList.add("hidden");
    el.loginView.classList.remove("hidden");
    el.loginError.textContent = "";
    el.loginPassword.value = "";
    setTimeout(() => el.loginPassword.focus(), 30);
  }

  async function enterApp() {
    state.authed = true;
    el.loginView.classList.add("hidden");
    el.appView.classList.remove("hidden");
    await loadData();
    el.scanInput.focus();
  }

  // -----------------------------------------------------------------------
  // Modals
  // -----------------------------------------------------------------------
  function showModal(modalEl) {
    modalEl.classList.remove("hidden");
    document.body.classList.add("modal-open");
  }

  function closeModal() {
    [el.entryModal, el.reportModal].forEach((modal) => {
      if (modal) modal.classList.add("hidden");
    });
    state.modal = null;
    state.editing = null;
    state.product = null;
    document.body.classList.remove("modal-open");
  }

  function openEntryModal(product, entry) {
    state.modal = "entry";
    state.product = product;
    state.editing = entry || null;
    el.entryModalTitle.textContent = entry ? "Edit expiration" : "Log expiration";
    const bits = [product.title || "(no title)"];
    for (const k of ["brand", "category", "size", "source"]) {
      if (product[k]) bits.push(String(product[k]));
    }
    el.entryProduct.textContent = bits.join(" · ");
    el.entryUpc.textContent = `UPC/EAN  ${product.upc || ""}`;
    el.entryDate.value = entry ? entry.expiration_date : "";
    el.entryQty.value = entry ? String(entry.quantity) : "";
    el.entryError.textContent = "";
    showModal(el.entryModal);
    setTimeout(() => el.entryDate.focus(), 30);
  }

  function editEntry(id) {
    const e = state.entries.find((x) => x.id === id);
    if (!e) return;
    const product = {
      upc: e.upc, title: e.title, brand: e.brand,
      category: e.category, size: e.size, source: e.source_db,
    };
    openEntryModal(product, e);
  }

  function editSelected() {
    if (state.selectedId == null) { notice("Select an expiration entry first (or double-click a row).", true); return; }
    editEntry(state.selectedId);
  }

  async function onSubmitEntry(ev) {
    ev.preventDefault();
    const date = el.entryDate.value;
    const qtyStr = el.entryQty.value.trim();
    if (!date) { el.entryError.textContent = "Enter the expiration date."; return; }
    if (!/^\d+$/.test(qtyStr)) {
      el.entryError.textContent = "Stock / inventory must be a whole number (0 or more).";
      return;
    }
    const qty = Number(qtyStr);
    if (!Number.isSafeInteger(qty)) { el.entryError.textContent = "Stock / inventory is too large."; return; }
    el.entrySaveBtn.disabled = true;
    try {
      let res;
      let message;
      if (state.editing) {
        const id = state.editing.id;
        res = await api(`/api/expirations/${id}`, {
          method: "PATCH",
          body: { expiration_date: date, quantity: qty },
        });
        message = `Updated entry #${id} — expires ${date} · stock ${qty}`;
      } else {
        const product = state.product;
        res = await api("/api/expirations", {
          method: "POST",
          body: { upc: product.upc, expiration_date: date, quantity: qty },
        });
        const title = product.title || product.upc;
        message = `Logged: ${title} — expires ${date} · stock ${qty} [${product.source || ""}]`;
      }
      state.selectedId = res.entry ? res.entry.id : null;
      closeModal();
      await loadData();
      notice(message);
    } catch (err) {
      el.entryError.textContent = err.message || "Could not save the entry.";
    } finally {
      el.entrySaveBtn.disabled = false;
    }
  }

  async function deleteSelected() {
    if (state.selectedId == null) { notice("Select an expiration entry to delete.", true); return; }
    const e = state.entries.find((x) => x.id === state.selectedId);
    if (!e) { render(); return; }
    const title = e.title || "(unknown product)";
    if (!window.confirm(`Delete this entry?\n\n${title}\nExpires ${e.expiration_date} · stock ${e.quantity}\nUPC ${e.upc}`)) {
      return;
    }
    try {
      await api(`/api/expirations/${e.id}`, { method: "DELETE" });
      state.selectedId = null;
      await loadData();
      notice(`Deleted entry #${e.id}: ${title} — expires ${e.expiration_date} · stock ${e.quantity}`);
    } catch (err) {
      notice(`Delete failed: ${err.message}`, true);
    }
  }

  // -----------------------------------------------------------------------
  // Scanner / manual code entry
  // -----------------------------------------------------------------------
  async function handleCode(raw) {
    const upc = String(raw || "").trim();
    if (!upc) return;
    if (!/^\d+$/.test(upc)) {
      notice("Ignored non-numeric input: " + JSON.stringify(upc), true);
      return;
    }
    const now = performance.now();
    if (state.lastScan.code === upc && now - state.lastScan.t < 500) return;
    state.lastScan = { code: upc, t: now };
    if (state.lookingUp) return;
    state.lookingUp = true;
    try {
      const data = await api(`/api/products/${encodeURIComponent(upc)}`);
      openEntryModal(data.product, null);
      notice(`${upc}  ${data.product.title || "(no title)"}  [${data.product.source || ""}] — enter date + stock`);
    } catch (err) {
      if (err.status === 404) {
        notice(`${upc}: not found in reference databases — no expiration logged`, true);
        try { if (navigator.vibrate) navigator.vibrate(80); } catch (_) {}
      } else {
        notice(`Lookup failed: ${err.message}`, true);
      }
    } finally {
      state.lookingUp = false;
    }
  }

  function onScanSubmit() {
    const raw = el.scanInput.value.trim();
    el.scanInput.value = "";
    if (raw) handleCode(raw);
  }

  function isRapid(times) {
    if (times.length < 2) return false;
    for (let i = 1; i < times.length; i++) {
      if (times[i] - times[i - 1] > 80) return false;
    }
    return true;
  }

  // -----------------------------------------------------------------------
  // Expiring report
  // -----------------------------------------------------------------------
  function buildReportText(entries, today, daysAhead) {
    const lines = [`Spoilage report — ${today}`, ""];
    for (let offset = 0; offset <= daysAhead; offset++) {
      const day = addDays(today, offset);
      let heading;
      if (offset === 0) heading = `Today — ${day}`;
      else if (offset === 1) heading = `Tomorrow — ${day}`;
      else heading = `In ${offset} days — ${day}`;
      const items = entries
        .filter((e) => e.expiration_date === day)
        .sort((a, b) => (a.title || "").localeCompare(b.title || "") ||
          a.upc.localeCompare(b.upc) || a.id - b.id);
      lines.push(`${heading}  (${items.length} ${items.length === 1 ? "item" : "items"})`);
      if (!items.length) lines.push("  (none)");
      for (const e of items) {
        let line = `  • ${e.title || "(unknown product)"} — ${e.quantity} units — UPC ${e.upc}`;
        const extra = [e.brand, e.source_db].filter(Boolean);
        if (extra.length) line += " · " + extra.join(" · ");
        lines.push(line);
      }
      lines.push("");
    }
    return lines.join("\n").trimEnd() + "\n";
  }

  async function openReport() {
    try {
      const days = state.meta.report_days ?? 2;
      const data = await api(`/api/report?days=${encodeURIComponent(days)}`);
      state.reportText = buildReportText(data.entries || [], data.today, data.days ?? days);
      el.reportSubtitle.textContent =
        `${data.count ?? (data.entries || []).length} item(s) expiring today, ` +
        `tomorrow and in ${data.days} days — ${data.today}`;
      el.reportText.textContent = state.reportText;
      state.modal = "report";
      showModal(el.reportModal);
      el.reportCopyBtn.focus();
    } catch (err) {
      notice(`Report failed: ${err.message}`, true);
    }
  }

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(state.reportText);
      el.reportCopyBtn.textContent = "Copied!";
      setTimeout(() => { el.reportCopyBtn.textContent = "Copy text"; }, 1600);
    } catch (_) {
      notice("Copy failed — select the text manually.", true);
    }
  }

  // -----------------------------------------------------------------------
  // Export
  // -----------------------------------------------------------------------
  function csvCell(value) {
    let s = String(value ?? "");
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportData(fmt) {
    const rows = filteredRows().slice().sort((a, b) =>
      (a.expiration_date || "").localeCompare(b.expiration_date || "") || a.id - b.id);
    if (!rows.length) {
      notice("Nothing to export — no expiration entries match.", true);
      return;
    }
    const out = rows.map((e) => ({
      upc: e.upc,
      title: e.title || "",
      brand: e.brand || "",
      category: e.category || "",
      size: e.size || "",
      expiration_date: e.expiration_date,
      days_until: e._days,
      status: e._status,
      quantity: Number(e.quantity || 0),
      source_db: e.source_db || "",
      recorded_at: e.recorded_at || "",
      updated_at: e.updated_at || "",
      id: e.id,
    }));
    const stamp = (state.today || new Date().toISOString().slice(0, 10)).replace(/-/g, "");
    let content, filename, mime;
    if (fmt === "json") {
      content = JSON.stringify(out, null, 2);
      filename = `spoilage-${stamp}.json`;
      mime = "application/json";
    } else {
      const cols = EXPORT_FIELDS;
      const lines = [cols.join(",")];
      for (const r of out) lines.push(cols.map((c) => csvCell(r[c])).join(","));
      content = lines.join("\n") + "\n";
      filename = `spoilage-${stamp}.csv`;
      mime = "text/csv";
    }
    const blob = new Blob([content], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    notice(`Exported ${out.length} entries to ${filename}`);
  }

  // -----------------------------------------------------------------------
  // Event wiring / init
  // -----------------------------------------------------------------------
  function bindEvents() {
    el.loginForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      el.loginError.textContent = "";
      try {
        await api("/api/login", { method: "POST", body: { password: el.loginPassword.value } });
        await enterApp();
      } catch (err) {
        el.loginError.textContent = err.message || "Login failed.";
      }
    });

    el.logoutBtn.addEventListener("click", async () => {
      try { await api("/api/logout", { method: "POST" }); } catch (_) {}
      showLoginView();
    });

    el.sourceFilter.addEventListener("change", () => {
      state.source = el.sourceFilter.value;
      render();
    });
    el.searchInput.addEventListener("input", () => {
      state.query = el.searchInput.value;
      render();
    });
    el.scanBtn.addEventListener("click", onScanSubmit);
    el.scanInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); onScanSubmit(); }
    });

    el.editBtn.addEventListener("click", editSelected);
    el.deleteBtn.addEventListener("click", deleteSelected);
    el.reportBtn.addEventListener("click", openReport);
    el.refreshBtn.addEventListener("click", async () => {
      try { await loadData(); notice("Refreshed."); }
      catch (err) { notice(`Refresh failed: ${err.message}`, true); }
    });
    el.exportCsvBtn.addEventListener("click", () => exportData("csv"));
    el.exportJsonBtn.addEventListener("click", () => exportData("json"));

    el.entryForm.addEventListener("submit", onSubmitEntry);
    el.entryCancelBtn.addEventListener("click", closeModal);
    el.reportCloseBtn.addEventListener("click", closeModal);
    el.reportCopyBtn.addEventListener("click", copyReport);

    for (const m of [el.entryModal, el.reportModal]) {
      m.addEventListener("click", (ev) => { if (ev.target === m) closeModal(); });
    }

    let keyBuf = [];
    let keyTimes = [];
    document.addEventListener("keydown", (ev) => {
      if (state.modal) {
        if (ev.key === "Escape") closeModal();
        return;
      }
      const tgt = ev.target;
      if (tgt === el.scanInput) {
        if (ev.key === "Enter") { ev.preventDefault(); onScanSubmit(); }
        return;
      }
      if (tgt === el.searchInput || tgt === el.sourceFilter) return;
      if (ev.key === "Enter") {
        if (keyBuf.length >= 8 && isRapid(keyTimes)) {
          const code = keyBuf.join("");
          keyBuf = [];
          keyTimes = [];
          ev.preventDefault();
          handleCode(code);
        } else {
          keyBuf = [];
          keyTimes = [];
        }
        return;
      }
      if (/^[0-9]$/.test(ev.key)) {
        const now = performance.now();
        if (keyTimes.length && now - keyTimes[keyTimes.length - 1] > 1000) {
          keyBuf = [];
          keyTimes = [];
        }
        keyBuf.push(ev.key);
        keyTimes.push(now);
        if (keyBuf.length > 24) {
          keyBuf = keyBuf.slice(-24);
          keyTimes = keyTimes.slice(-24);
        }
      } else if (ev.key.length === 1 && /[a-zA-Z]/.test(ev.key)) {
        keyBuf = [];
        keyTimes = [];
      }
    });
  }

  function cacheElements() {
    const ids = [
      "loginView", "loginForm", "loginPassword", "loginError",
      "appView", "stats", "logoutBtn", "sourceFilter",
      "editBtn", "deleteBtn", "reportBtn", "refreshBtn",
      "exportCsvBtn", "exportJsonBtn", "scanInput", "scanBtn",
      "searchInput", "notice", "entriesTable", "headRow",
      "entriesBody", "emptyState", "entryModal", "entryModalTitle",
      "entryProduct", "entryUpc", "entryForm", "entryDate", "entryQty",
      "entryError", "entryCancelBtn", "entrySaveBtn", "reportModal",
      "reportTitle", "reportSubtitle", "reportText", "reportCopyBtn",
      "reportCloseBtn",
    ];
    for (const id of ids) el[id] = $(id);
    el.headRow = $("headRow");
    el.entriesBody = $("entriesBody");
    el.entryModal = $("entryModal");
    el.reportModal = $("reportModal");
  }

  async function init() {
    cacheElements();
    buildHeader();
    bindEvents();
    try {
      const s = await api("/api/session");
      if (s.authenticated) await enterApp();
      else showLoginView();
    } catch (err) {
      showLoginView();
      el.loginError.textContent = err.message || "Could not reach the server.";
    }
    setInterval(async () => {
      if (!state.authed || state.modal || document.hidden) return;
      try { await loadData(); } catch (_) { /* keep old data */ }
    }, 30000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
