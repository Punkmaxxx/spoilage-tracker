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
    offlineMode: false,
    user: null,
    permissions: null,
    role: "readonly",
  };
  const el = {};
  let noticeTimer = null;
  let pendingConflict = null;
  let activityTimer = null;

  function $(id) { return document.getElementById(id); }

  async function api(path, options = {}) {
    const opts = { credentials: "same-origin", ...options };
    opts.headers = {
      "content-type": "application/json",
      "x-device": SpoiledOutbox.deviceLabel(),
      ...(options.headers || {}),
    };
    if (opts.body && typeof opts.body !== "string") opts.body = JSON.stringify(opts.body);
    let res;
    try {
      res = await fetch(path, opts);
    } catch (_) {
      const netErr = new Error("Offline — using local backup copy.");
      netErr.offline = true;
      throw netErr;
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* non-json */ }
    if (!res.ok) {
      const msg = (data && (data.message || data.error)) || `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      if (data && data.error === "conflict") err.conflict = data;
      if (res.status === 401 && path !== "/api/login") showLoginView();
      if (res.status === 403 && data && data.error === "must_change_password" && path !== "/api/login") {
        showChangePasswordView({ must_change_password: true, user: state.user || {}, permissions: state.permissions });
      }
      throw err;
    }
    return data;
  }

  function defaultPermissions(role) {
    const r = role || "readonly";
    return {
      role: r, canRead: true, canExport: true,
      canManageDatabases: r === "admin", canAddCategory: r === "admin",
      canEditProductMetadata: r === "admin", canDeleteInventory: r === "admin",
      canRelookup: r === "admin", canSyncWrite: r === "admin", canManageUsers: r === "admin",
      canWriteInventory: r === "admin" || r === "staff",
      canAmendInventory: r === "admin" || r === "staff",
      canAuditCatalog: true, canAuditInventory: r === "admin" || r === "staff",
      canWriteSpoilage: r === "admin" || r === "staff", canDeleteSpoilage: r === "admin",
    };
  }

  function roleLabel(role) {
    return role === "admin" ? "Admin (read/write)" : (role === "staff" ? "Staff (stock)" : "Read-only");
  }

  function applyIdentity(data) {
    const u = (data && data.user) || {};
    state.user = u;
    state.role = u.role || (data && data.permissions && data.permissions.role) || "readonly";
    state.permissions = (data && data.permissions) || defaultPermissions(state.role);
    try {
      localStorage.setItem("spoilage_identity_v1", JSON.stringify({ user: state.user, permissions: state.permissions }));
    } catch (_) {}
    if (el.userBadge) el.userBadge.textContent = `${u.display_name || u.username || "User"} · ${roleLabel(state.role)}`;
    applyPermissions();
  }

  function applyPermissions() {
    const p = state.permissions || defaultPermissions(state.role);
    if (el.scanInput) {
      el.scanInput.disabled = !p.canWriteSpoilage;
      el.scanInput.placeholder = p.canWriteSpoilage
        ? "Scan barcode or type digits + Enter"
        : "Read-only account — export/read only";
    }
    if (el.scanBtn) el.scanBtn.disabled = !p.canWriteSpoilage;
    if (el.editBtn) el.editBtn.disabled = !p.canWriteSpoilage || !state.entries.some((e) => e.id === state.selectedId);
    if (el.deleteBtn) el.deleteBtn.disabled = !p.canDeleteSpoilage || !state.entries.some((e) => e.id === state.selectedId);
    if (el.reportBtn) el.reportBtn.disabled = false;
    if (el.refreshBtn) el.refreshBtn.disabled = false;
  }

  async function loadActivity() {
    if (!state.authed || !el.activityList) return;
    try {
      const data = await api("/api/activity?limit=30");
      const entries = data.entries || [];
      el.activityList.textContent = "";
      if (!entries.length) {
        const d = document.createElement("div"); d.className = "hint"; d.textContent = "No activity recorded yet.";
        el.activityList.appendChild(d); return;
      }
      for (const e of entries) {
        const div = document.createElement("div");
        div.className = "activity-entry";
        const when = e.at ? new Date(e.at).toLocaleString() : "";
        const where = e.db_slug ? ` [${e.db_slug}]` : "";
        const target = e.target ? ` ${e.target}` : "";
        const device = e.device ? ` on ${e.device}` : "";
        div.textContent = `${when} · ${e.actor || "unknown"}${device} (${roleLabel(e.actor_role)}) · ${e.action}${where}${target} — ${e.detail || ""}`;
        el.activityList.appendChild(div);
      }
    } catch (_) {}
  }

  function scheduleActivityRefresh() {
    clearTimeout(activityTimer);
    activityTimer = setTimeout(loadActivity, 1000);
  }

  function renderConflictPrompt(data) {
    const c = data.conflict || {};
    const ent = data.entry || {};
    el.conflictMessage.textContent = data.message || "This entry is being edited elsewhere.";
    const bits = [];
    if (ent.title) bits.push(ent.title);
    if (ent.upc) bits.push(`UPC ${ent.upc}`);
    if (ent.id) bits.push(`entry #${ent.id}`);
    if (ent.expiration_date) bits.push(`expires ${ent.expiration_date} · qty ${ent.quantity}`);
    if (c.updated_by) bits.push(`last changed by ${c.updated_by}`);
    if (c.current_rev !== undefined && c.expected_rev !== undefined) bits.push(`rev ${c.expected_rev} → ${c.current_rev}`);
    el.conflictMeta.textContent = bits.join(" · ");
    if (el.conflictFields) {
      el.conflictFields.textContent = "";
      const list = Array.isArray(data.conflicts) ? data.conflicts : [];
      for (const item of list) {
        const row = document.createElement("div");
        row.className = "conflict-field";
        const fmt = (v) => (v === null || v === undefined ? "—" : String(v));
        const who = item.updated_by ? ` · ${item.updated_by}` : "";
        const when = item.updated_at ? ` (${new Date(item.updated_at).toLocaleString()})` : "";
        row.textContent = `${item.label || item.field}: yours “${fmt(item.base_value)}” · theirs “${fmt(item.current_value)}”${who}${when}`;
        el.conflictFields.appendChild(row);
      }
    }
    el.conflictError.textContent = "";
  }

  function resolveConflict(data, handlers) {
    pendingConflict = { data, onForce: handlers.onForce, onKeep: handlers.onKeep };
    state.modal = "conflict";
    renderConflictPrompt(data);
    el.conflictKeepBtn.disabled = false;
    el.conflictForceBtn.disabled = false;
    el.conflictForceBtn.classList.toggle("hidden", state.role === "readonly");
    showModal(el.conflictModal);
  }

  async function chooseConflict(choice) {
    if (!pendingConflict) return;
    const ctx = pendingConflict;
    el.conflictError.textContent = "";
    el.conflictKeepBtn.disabled = true;
    el.conflictForceBtn.disabled = true;
    try {
      if (choice === "force") await ctx.onForce(ctx.data);
      else await ctx.onKeep(ctx.data);
      pendingConflict = null;
      el.conflictModal.classList.add("hidden");
      if (state.modal === "conflict") {
        state.modal = null; state.editing = null; state.product = null;
        document.body.classList.remove("modal-open");
      }
      if (state.authed && el.scanInput && state.permissions && state.permissions.canWriteSpoilage) {
        setTimeout(() => el.scanInput.focus(), 20);
      }
      scheduleActivityRefresh();
    } catch (err) {
      if (err && err.status === 409 && err.conflict) {
        ctx.data = err.conflict;
        renderConflictPrompt(err.conflict);
        el.conflictError.textContent = "Changed again on another device — choose again.";
      } else {
        el.conflictError.textContent = (err && err.message) || "Conflict action failed.";
      }
      el.conflictKeepBtn.disabled = false;
      el.conflictForceBtn.disabled = false;
    }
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

  const CACHE_KEY = "spoilage_local_cache_v1";
  const CATALOG_KEY = "spoilage_catalog_v1";
  const OUTBOX_KEY = "spoilage_outbox_v1";

  function readLocal(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeLocal(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function opId() {
    return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  const outboxStore = SpoiledOutbox.create({ storageKey: OUTBOX_KEY, makeOpId: opId });

  function outbox() {
    return outboxStore.list();
  }

  function saveOutbox(q) {
    outboxStore.save(q);
  }

  function queueOp(method, path, body) {
    return outboxStore.queue(method, path, body);
  }

  function setOffline(flag) {
    state.offlineMode = Boolean(flag);
    if (el.offlineBanner) {
      el.offlineBanner.classList.toggle("hidden", !(flag || !navigator.onLine));
    }
  }

  function cacheState() {
    writeLocal(CACHE_KEY, {
      meta: state.meta,
      entries: state.entries,
      today: state.today,
      ts: Date.now(),
    });
  }

  async function refreshCatalogCache() {
    try {
      const data = await api("/api/reference/catalog");
      if (data && Array.isArray(data.products)) {
        writeLocal(CATALOG_KEY, { products: data.products, ts: Date.now() });
      }
    } catch (_) { /* cache is best effort */ }
  }

  async function flushOutbox() {
    if (!outbox().length) return;
    const res = await outboxStore.flush((path, opts) => api(path, opts));
    if (res.skipped) return;
    if (res.synced) {
      notice(`Synced ${res.synced} offline change${res.synced === 1 ? "" : "s"}.`);
      await loadData({ quiet: true });
      refreshCatalogCache();
    }
    if (!res.remaining.length) setOffline(false);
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
    const p = state.permissions || defaultPermissions(state.role);
    el.editBtn.disabled = !exists || !p.canWriteSpoilage;
    el.deleteBtn.disabled = !exists || !p.canDeleteSpoilage;
    el.editBtn.title = p.canWriteSpoilage ? "" : "Your permission level cannot edit entries";
    el.deleteBtn.title = p.canDeleteSpoilage ? "" : "Admin permission required to delete";
  }

  function render() {
    updateHeader();
    renderTable(filteredRows());
    updateStats();
    updateActionButtons();
    if (state.authed) scheduleActivityRefresh();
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

  async function loadData(opts = {}) {
    try {
      const [meta, list] = await Promise.all([api("/api/meta"), api("/api/expirations")]);
      state.meta = meta;
      state.entries = list.entries || [];
      state.today = list.today || meta.today || "";
      if (!state.entries.some((e) => e.id === state.selectedId)) state.selectedId = null;
      updateSourceOptions();
      render();
      cacheState();
      setOffline(false);
      return true;
    } catch (err) {
      if (err && err.offline) {
        const cached = readLocal(CACHE_KEY, null);
        setOffline(true);
        if (cached) {
          state.meta = cached.meta || state.meta;
          state.entries = cached.entries || [];
          state.today = cached.today || state.today || "";
          if (!state.entries.some((e) => e.id === state.selectedId)) state.selectedId = null;
          updateSourceOptions();
          render();
          if (!opts.quiet) notice("Offline — showing local backup copy.");
          return true;
        }
        throw err;
      }
      throw err;
    }
  }

  // -----------------------------------------------------------------------
  // Login / logout / views
  // -----------------------------------------------------------------------
  function showLoginView() {
    state.authed = false;
    pendingConflict = null;
    closeModal();
    el.appView.classList.add("hidden");
    el.loginView.classList.remove("hidden");
    el.loginForm.classList.remove("hidden");
    el.changePwForm.classList.add("hidden");
    el.loginError.textContent = "";
    el.loginPassword.value = "";
    setTimeout(() => (el.loginUsername.value ? el.loginPassword : el.loginUsername).focus(), 30);
  }

  function showChangePasswordView(data) {
    state.authed = false;
    closeModal();
    el.appView.classList.add("hidden");
    el.loginView.classList.remove("hidden");
    el.loginForm.classList.add("hidden");
    el.changePwForm.classList.remove("hidden");
    el.loginUsername.value = (data && data.user && data.user.username) || el.loginUsername.value || "";
    el.newPassword.value = "";
    el.newPasswordConfirm.value = "";
    el.changePwError.textContent = "";
    el.changePwSub.textContent = (data && data.user && data.user.display_name)
      ? `${data.user.display_name}, set a new password before using the tools.`
      : "Temporary password accepted. Choose your own password to continue.";
    setTimeout(() => el.newPassword.focus(), 30);
  }

  function openPasswordModal() {
    state.modal = "password";
    el.passwordWho.textContent = state.user
      ? `${state.user.display_name || state.user.username} (username: ${state.user.username}; passwords are case-sensitive)`
      : "";
    el.pmNewPassword.value = "";
    el.pmConfirmPassword.value = "";
    el.pmError.textContent = "";
    showModal(el.passwordModal);
    setTimeout(() => el.pmNewPassword.focus(), 30);
  }

  async function savePasswordModal() {
    const np = el.pmNewPassword.value;
    const confirm = el.pmConfirmPassword.value;
    if (np.length < 6) { el.pmError.textContent = "Password must be at least 6 characters."; return; }
    if (np !== confirm) { el.pmError.textContent = "Passwords do not match."; return; }
    el.pmSave.disabled = true;
    el.pmError.textContent = "";
    try {
      const res = await api("/api/change-password", { method: "POST", body: { new_password: np, confirm_password: confirm } });
      applyIdentity(res);
      closeModal();
      notice("Password updated.");
    } catch (err) {
      el.pmError.textContent = err.message || "Could not update password.";
    } finally {
      el.pmSave.disabled = false;
    }
  }

  async function enterApp() {
    state.authed = true;
    el.loginView.classList.add("hidden");
    el.appView.classList.remove("hidden");
    applyPermissions();
    const ok = await loadData().then(() => true).catch(() => false);
    if (ok) {
      refreshCatalogCache();
      flushOutbox();
      loadActivity();
    }
    if (state.permissions && state.permissions.canWriteSpoilage) el.scanInput.focus();
  }

  function enterOfflineFromCache(cached) {
    state.authed = true;
    let ident = null;
    try { ident = JSON.parse(localStorage.getItem("spoilage_identity_v1") || "null"); } catch (_) {}
    if (ident && ident.user) applyIdentity({ user: ident.user, permissions: ident.permissions });
    else applyIdentity({ user: { username: "offline", display_name: "Offline user", role: "readonly" }, permissions: defaultPermissions("readonly") });
    el.loginView.classList.add("hidden");
    el.appView.classList.remove("hidden");
    if (cached) {
      state.meta = cached.meta || state.meta;
      state.entries = cached.entries || [];
      state.today = cached.today || "";
    }
    updateSourceOptions();
    render();
    setOffline(true);
    notice("Offline — using local backup copy.");
  }

  // -----------------------------------------------------------------------
  // Modals
  // -----------------------------------------------------------------------
  function showModal(modalEl) {
    modalEl.classList.remove("hidden");
    document.body.classList.add("modal-open");
  }

  function closeModal() {
    [el.entryModal, el.reportModal, el.passwordModal].forEach((modal) => {
      if (modal) modal.classList.add("hidden");
    });
    state.modal = null;
    state.editing = null;
    state.product = null;
    document.body.classList.remove("modal-open");
  }

  function openEntryModal(product, entry) {
    const perms = state.permissions || defaultPermissions(state.role);
    if (!perms.canWriteSpoilage) {
      notice("Read-only accounts cannot add or edit spoilage entries.", true);
      return;
    }
    state.modal = "entry";
    state.product = product;
    state.editing = entry || null;
    el.entrySaveBtn.disabled = false;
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
    const perms = state.permissions || defaultPermissions(state.role);
    if (!perms.canWriteSpoilage) {
      notice("Read-only accounts cannot edit entries.", true);
      return;
    }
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

  function offlineEntrySave(date, qty) {
    const now = new Date().toISOString();
    if (state.editing) {
      const id = state.editing.id;
      const entry = state.entries.find((x) => x.id === id);
      if (id < 0) {
        const q = outbox();
        const pending = q.find((op) => op.method === "POST" && op.path === "/api/expirations" &&
          op.body && op.body.temp_id === id);
        if (pending) {
          pending.body.expiration_date = date;
          pending.body.quantity = qty;
          saveOutbox(q);
        } else {
          queueOp("PATCH", `/api/expirations/${id}`, { expiration_date: date, quantity: qty });
        }
      } else {
        queueOp("PATCH", `/api/expirations/${id}`, { expiration_date: date, quantity: qty });
      }
      if (entry) {
        entry.expiration_date = date;
        entry.quantity = qty;
        entry.updated_at = now;
      }
      state.selectedId = id;
      closeModal();
      cacheState();
      render();
      notice(`Saved offline — entry #${id} queued for sync.`);
      return;
    }
    const product = state.product;
    const tempId = -(Math.floor(Math.random() * 900000000) + 1000);
    const entry = {
      id: tempId, upc: product.upc,
      title: product.title || "", brand: product.brand || "",
      category: product.category || "", size: product.size || "",
      source_db: product.source || "",
      expiration_date: date, quantity: qty,
      recorded_at: now, updated_at: now,
    };
    queueOp("POST", "/api/expirations", {
      upc: product.upc, expiration_date: date, quantity: qty, temp_id: tempId,
    });
    state.entries.push(entry);
    state.selectedId = tempId;
    closeModal();
    cacheState();
    render();
    notice(`Saved offline — ${product.title || product.upc} queued for sync.`);
  }

  async function onSubmitEntry(ev) {
    ev.preventDefault();
    const perms = state.permissions || defaultPermissions(state.role);
    if (!perms.canWriteSpoilage) {
      el.entryError.textContent = "Read-only accounts cannot save entries.";
      return;
    }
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
    const applySaved = async (entry, message) => {
      state.selectedId = entry ? entry.id : null;
      closeModal();
      await loadData();
      notice(message);
    };
    const noticesSuffix = (data) => {
      const ns = Array.isArray(data && data.notices) ? data.notices : [];
      if (!ns.length) return "";
      return " Also changed elsewhere: " +
        ns.map((n) => `${n.label || n.field}${n.updated_by ? ` by ${n.updated_by}` : ""}`).join(", ") + ".";
    };
    try {
      if (state.editing) {
        const id = state.editing.id;
        const desired = { expiration_date: date, quantity: qty };
        const originals = {
          expiration_date: state.editing.expiration_date,
          quantity: Number(state.editing.quantity),
        };
        const changedKeys = ["expiration_date", "quantity"].filter((k) =>
          k === "quantity"
            ? Number(desired.quantity) !== Number(originals.quantity)
            : String(desired.expiration_date) !== String(originals.expiration_date));
        if (!changedKeys.length) {
          closeModal();
          notice("No changes to save.");
          return;
        }
        const baseFields = {};
        const body = {
          op_id: opId(), base_rev: Number(state.editing.rev || 0),
          base_fields: baseFields,
        };
        for (const k of changedKeys) {
          body[k] = desired[k];
          baseFields[k] = originals[k];
        }
        try {
          const res = await api(`/api/expirations/${id}`, { method: "PATCH", body });
          await applySaved(res.entry, `Updated entry #${id} — expires ${date} · stock ${qty}` + noticesSuffix(res));
        } catch (err) {
          if (err && err.offline) { offlineEntrySave(date, qty); return; }
          if (err && err.status === 409 && err.conflict) {
            const conflict = err.conflict;
            resolveConflict(conflict, {
              onForce: async (cd) => {
                const retry = await api(`/api/expirations/${id}`, { method: "PATCH", body: {
                  ...body, op_id: opId(),
                  base_rev: Number((cd.entry && cd.entry.rev) || cd.conflict.current_rev || 0), force: true,
                }});
                await applySaved(retry.entry, `Updated entry #${id} (forced) — expires ${date} · stock ${qty}` + noticesSuffix(retry));
              },
              onKeep: async (cd) => {
                const conflicts = Array.isArray(cd.conflicts) ? cd.conflicts : [];
                const conflicted = new Set(conflicts.map((c) => c.field));
                const safeKeys = changedKeys.filter((k) => !conflicted.has(k));
                const keptLabels = conflicts.length
                  ? conflicts.map((c) => c.label || c.field).join(", ") : "this entry";
                if (!safeKeys.length) {
                  state.selectedId = cd.entry ? cd.entry.id : id;
                  closeModal();
                  await loadData();
                  notice(`Kept existing ${keptLabels} for entry #${id} (changed by ${cd.conflict.updated_by || "another device"}).`, true);
                  return;
                }
                const safeBody = {
                  op_id: opId(),
                  base_rev: Number((cd.entry && cd.entry.rev) || cd.conflict.current_rev || 0),
                  base_fields: {},
                };
                for (const k of safeKeys) {
                  safeBody[k] = body[k];
                  safeBody.base_fields[k] = baseFields[k];
                }
                const retry = await api(`/api/expirations/${id}`, { method: "PATCH", body: safeBody });
                state.selectedId = retry.entry ? retry.entry.id : id;
                closeModal();
                await loadData();
                notice(`Saved other changes for entry #${id}; kept existing ${keptLabels}.` + noticesSuffix(retry));
              },
            });
            return;
          }
          el.entryError.textContent = err.message || "Could not save the entry.";
          return;
        }
      } else {
        const product = state.product;
        const res = await api("/api/expirations", {
          method: "POST",
          body: { upc: product.upc, expiration_date: date, quantity: qty, op_id: opId() },
        });
        const title = product.title || product.upc;
        await applySaved(res.entry, `Logged: ${title} — expires ${date} · stock ${qty} [${product.source || ""}]`);
      }
    } catch (err) {
      if (err && err.offline) {
        offlineEntrySave(date, qty);
        return;
      }
      el.entryError.textContent = err.message || "Could not save the entry.";
    } finally {
      el.entrySaveBtn.disabled = false;
    }
  }

  async function deleteSelected() {
    const perms = state.permissions || defaultPermissions(state.role);
    if (!perms.canDeleteSpoilage) {
      notice("Admin permission is required to delete expiration entries.", true);
      return;
    }
    if (state.selectedId == null) { notice("Select an expiration entry to delete.", true); return; }
    const e = state.entries.find((x) => x.id === state.selectedId);
    if (!e) { render(); return; }
    const title = e.title || "(unknown product)";
    if (!window.confirm(`Delete this entry?\n\n${title}\nExpires ${e.expiration_date} · stock ${e.quantity}\nUPC ${e.upc}`)) {
      return;
    }
    try {
      await api(`/api/expirations/${e.id}`, { method: "DELETE", body: {
        op_id: opId(), base_rev: Number(e.rev || 0),
      }});
      state.selectedId = null;
      await loadData();
      notice(`Deleted entry #${e.id}: ${title} — expires ${e.expiration_date} · stock ${e.quantity}`);
    } catch (err) {
      if (err && err.offline) {
        if (e.id < 0) {
          let q = outbox();
          const before = q.length;
          q = q.filter((op) => !(op.method === "POST" && op.path === "/api/expirations" && op.body && op.body.temp_id === e.id));
          if (q.length === before) queueOp("DELETE", `/api/expirations/${e.id}`, {});
          saveOutbox(q);
        } else {
          queueOp("DELETE", `/api/expirations/${e.id}`, {});
        }
        state.entries = state.entries.filter((x) => x.id !== e.id);
        state.selectedId = null;
        cacheState();
        render();
        notice(`Deleted entry #${e.id} offline — will sync.`);
        return;
      }
      if (err && err.status === 409 && err.conflict) {
        resolveConflict(err.conflict, {
          onForce: async (cd) => {
            await api(`/api/expirations/${e.id}`, { method: "DELETE", body: {
              op_id: opId(), base_rev: Number(cd.conflict.current_rev || 0), force: true,
            }});
            state.selectedId = null;
            await loadData();
            notice(`Deleted entry #${e.id} (forced): ${title}.`);
          },
          onKeep: async (cd) => {
            await loadData();
            notice(`Delete cancelled — kept existing entry #${e.id} changed by ${cd.conflict.updated_by || "another device"}.`, true);
          },
        });
        return;
      }
      notice(`Delete failed: ${err.message}`, true);
    }
  }

  // -----------------------------------------------------------------------
  // Scanner / manual code entry
  // -----------------------------------------------------------------------
  async function handleCode(raw) {
    const perms = state.permissions || defaultPermissions(state.role);
    if (!perms.canWriteSpoilage) {
      notice("Read-only accounts cannot add spoilage entries.", true);
      return;
    }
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
      } else if (err.offline) {
        const cat = readLocal(CATALOG_KEY, { products: [] });
        const product = (cat.products || []).find((p) => p.upc === upc);
        if (product) {
          openEntryModal(product, null);
          notice(`Offline — ${product.title || upc} [${product.source || ""}] — enter date + stock (local backup)`);
        } else {
          notice(`${upc}: not in local backup catalogue — connect once to refresh it`, true);
        }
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
      if (err && err.offline) {
        const days = state.meta.report_days ?? 2;
        const entries = state.entries.filter((e) => {
          const d = daysUntil(e.expiration_date, state.today);
          return d >= 0 && d <= days;
        });
        state.reportText = buildReportText(entries, state.today, days);
        el.reportSubtitle.textContent =
          `${entries.length} item(s) expiring today, tomorrow and in ${days} days — ${state.today} (local backup)`;
        el.reportText.textContent = state.reportText;
        state.modal = "report";
        showModal(el.reportModal);
        el.reportCopyBtn.focus();
        return;
      }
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
        const res = await api("/api/login", { method: "POST", body: {
          username: el.loginUsername.value.trim(),
          password: el.loginPassword.value,
        }});
        el.loginPassword.value = "";
        if (res.must_change_password) {
          applyIdentity(res);
          showChangePasswordView(res);
          return;
        }
        applyIdentity(res);
        await enterApp();
      } catch (err) {
        el.loginError.textContent = err.message || "Login failed.";
      }
    });

    el.changePwForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      el.changePwError.textContent = "";
      const np = el.newPassword.value;
      const confirm = el.newPasswordConfirm.value;
      if (np.length < 6) { el.changePwError.textContent = "Password must be at least 6 characters."; return; }
      if (np !== confirm) { el.changePwError.textContent = "Passwords do not match."; return; }
      try {
        const res = await api("/api/change-password", { method: "POST", body: {
          new_password: np, confirm_password: confirm,
        }});
        applyIdentity(res);
        el.newPassword.value = "";
        el.newPasswordConfirm.value = "";
        await enterApp();
      } catch (err) {
        el.changePwError.textContent = err.message || "Could not set password.";
      }
    });

    el.logoutBtn.addEventListener("click", async () => {
      try { await api("/api/logout", { method: "POST" }); } catch (_) {}
      localStorage.removeItem(CACHE_KEY);
      localStorage.removeItem(CATALOG_KEY);
      localStorage.removeItem(OUTBOX_KEY);
      localStorage.removeItem("spoilage_identity_v1");
      state.user = null;
      state.permissions = null;
      state.role = "readonly";
      showLoginView();
    });

    el.changePwBtn.addEventListener("click", openPasswordModal);
    el.pmCancel.addEventListener("click", closeModal);
    el.pmSave.addEventListener("click", savePasswordModal);
    el.conflictKeepBtn.addEventListener("click", () => chooseConflict("keep"));
    el.conflictForceBtn.addEventListener("click", () => chooseConflict("force"));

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

    for (const m of [el.entryModal, el.reportModal, el.passwordModal]) {
      m.addEventListener("click", (ev) => { if (ev.target === m) closeModal(); });
    }

    let keyBuf = [];
    let keyTimes = [];
    document.addEventListener("keydown", (ev) => {
      if (state.modal) {
        if (ev.key === "Escape") {
          if (state.modal === "conflict") { /* must choose keep or force */ }
          else closeModal();
        }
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
      "loginView", "loginForm", "loginUsername", "loginPassword", "loginError",
      "changePwForm", "newPassword", "newPasswordConfirm", "changePwError", "changePwSub",
      "appView", "stats", "logoutBtn", "sourceFilter",
      "userBadge", "changePwBtn", "activityPanel", "activityList",
      "passwordModal", "passwordWho", "pmNewPassword", "pmConfirmPassword", "pmError", "pmCancel", "pmSave",
      "conflictModal", "conflictMessage", "conflictMeta", "conflictFields", "conflictError", "conflictKeepBtn", "conflictForceBtn",
      "editBtn", "deleteBtn", "reportBtn", "refreshBtn",
      "exportCsvBtn", "exportJsonBtn", "scanInput", "scanBtn",
      "searchInput", "notice", "entriesTable", "headRow",
      "entriesBody", "emptyState", "entryModal", "entryModalTitle",
      "entryProduct", "entryUpc", "entryForm", "entryDate", "entryQty",
      "entryError", "entryCancelBtn", "entrySaveBtn", "reportModal",
      "reportTitle", "reportSubtitle", "reportText", "reportCopyBtn",
      "reportCloseBtn", "offlineBanner",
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
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    const cached = readLocal(CACHE_KEY, null);
    try {
      const s = await api("/api/session");
      if (s.authenticated) {
        if (s.must_change_password) {
          applyIdentity(s);
          showChangePasswordView(s);
        } else {
          applyIdentity(s);
          await enterApp();
        }
      }
      else if (cached) enterOfflineFromCache(cached);
      else showLoginView();
    } catch (err) {
      if (err && err.offline && cached) {
        enterOfflineFromCache(cached);
      } else {
        setOffline(Boolean(navigator.onLine === false));
        showLoginView();
        el.loginError.textContent = err.message || "Could not reach the server.";
      }
    }
    window.addEventListener("online", () => {
      setOffline(false);
      flushOutbox().then(() => loadData({ quiet: true })).catch(() => {});
    });
    window.addEventListener("offline", () => setOffline(true));
    setInterval(async () => {
      if (!state.authed || state.modal || document.hidden) return;
      try { await loadData({ quiet: true }); } catch (_) { /* keep old data */ }
      loadActivity();
    }, 30000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
