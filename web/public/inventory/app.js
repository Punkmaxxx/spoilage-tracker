(() => {
  "use strict";

  const COLUMNS = [
    { key: "status", label: "Status" },
    { key: "upc", label: "UPC/EAN" },
    { key: "title", label: "Product" },
    { key: "brand", label: "Brand" },
    { key: "category", label: "Category" },
    { key: "size", label: "Size" },
    { key: "stock", label: "Qty", numeric: true },
    { key: "last_scanned", label: "Last scanned" },
  ];
  const EXPORT_FIELDS = [
    "db_slug", "upc", "title", "brand", "manufacturer", "description",
    "category", "gpc_category", "size", "model", "color", "image_url",
    "lowest_price", "highest_price", "currency", "serving_size",
    "allergens", "ingredients", "nutriments", "lookup_status",
    "lookup_sources", "quantity_on_hand", "last_scanned_at",
    "created_at", "updated_at",
  ];
  const FORM_FIELDS = [
    ["title", "pfTitle"], ["brand", "pfBrand"], ["manufacturer", "pfManufacturer"],
    ["gpc_category", "pfGpc"], ["size", "pfSize"], ["model", "pfModel"],
    ["color", "pfColor"], ["image_url", "pfImage"], ["serving_size", "pfServing"],
    ["currency", "pfCurrency"], ["allergens", "pfAllergens"],
    ["description", "pfDescription"], ["ingredients", "pfIngredients"],
    ["nutriments", "pfNutriments"],
  ];

  const state = {
    authed: false,
    databases: [],
    categories: [],
    dbSlug: "",
    products: [],
    stats: { products: 0, identified: 0, units: 0 },
    query: "",
    sortCol: "last_scanned",
    sortDesc: true,
    selectedUpc: null,
    modal: null,
    editing: null,
    scanQueue: [],
    scanning: false,
    lastScan: { code: "", t: 0 },
    serverQueue: { total: 0, pending: [], counts: {} },
    queuedCurrent: false,
    auditMode: false,
    inventoryAuditMode: false,
    offlineMode: false,
  };
  const el = {};
  let noticeTimer = null;
  let queuePollTimer = null;
  let queuePollBusy = false;
  let inventoryAudit = null;
  let auditKeyRun = { lastT: 0, digits: [], startValue: "", scanner: false, scannerDigits: [] };
  let syncBusy = false;

  function $(id) { return document.getElementById(id); }
  function opId() {
    return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  async function api(path, options = {}) {
    const opts = { credentials: "same-origin", ...options };
    opts.headers = { "content-type": "application/json", ...(options.headers || {}) };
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
    }, 9000);
  }

  const CACHE_KEY = "inventory_local_cache_v1";
  const OUTBOX_KEY = "inventory_outbox_v1";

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

  function outbox() {
    return readLocal(OUTBOX_KEY, []);
  }

  function saveOutbox(q) {
    writeLocal(OUTBOX_KEY, q);
  }

  function queueOp(method, path, body) {
    const oid = (body && body.op_id) || opId();
    const op = { op_id: oid, method, path, body: { ...(body || {}), op_id: oid } };
    const q = outbox();
    q.push(op);
    saveOutbox(q);
    return op;
  }

  function setOffline(flag) {
    state.offlineMode = Boolean(flag);
    if (el.offlineBanner) {
      el.offlineBanner.classList.toggle("hidden", !(flag || !navigator.onLine));
    }
  }

  function cacheState(slug) {
    const map = readLocal(CACHE_KEY, {});
    const key = slug || state.dbSlug;
    if (!key) return;
    const data = {
      databases: state.databases,
      categories: state.categories,
      db_slug: state.dbSlug,
      products: state.products,
      stats: state.stats,
      ts: Date.now(),
    };
    map[key] = data;
    if (!writeLocal(CACHE_KEY, map)) {
      const trimmed = {
        ...data,
        products: state.products.map((p) => {
          const q = { ...p };
          q.description = "";
          q.ingredients = "";
          q.nutriments = "";
          return q;
        }),
      };
      map[key] = trimmed;
      writeLocal(CACHE_KEY, map);
    }
  }

  async function flushOutbox() {
    let q = outbox();
    if (!q.length || flushOutbox.busy) return;
    flushOutbox.busy = true;
    let synced = 0;
    let syncedScan = false;
    try {
      while (q.length) {
        const op = q[0];
        try {
          await api(op.path, { method: op.method, body: op.body });
          if (op.path === "/api/inventory/scan" && op.body && op.body.db === state.dbSlug) {
            syncedScan = true;
          }
          q.shift();
          saveOutbox(q);
        } catch (err) {
          if (err.offline || err.status === 401 || !err.status) break;
          if (err.status >= 400 && err.status < 500) {
            q.shift();
            saveOutbox(q);
            continue;
          }
          break;
        }
      }
      if (synced) {
        notice(`Synced ${synced} offline change${synced === 1 ? "" : "s"}.`);
        await loadState(state.dbSlug);
        if (syncedScan) {
          state.queuedCurrent = true;
          scheduleQueuePoll(300);
        }
      }
      if (!q.length) setOffline(false);
    } finally {
      flushOutbox.busy = false;
    }
  }

  function gtinValid(code) {
    const s = String(code || "").trim();
    if (!/^\d{8,14}$/.test(s)) return false;
    const digits = s.split("").map(Number);
    const check = digits.pop();
    let sum = 0;
    for (let i = digits.length - 1, pos = 0; i >= 0; i--, pos++) {
      sum += digits[i] * (pos % 2 === 0 ? 3 : 1);
    }
    return (10 - (sum % 10)) % 10 === check;
  }

  function formatLogged(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts).slice(0, 16);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function recomputeStats() {
    state.stats = {
      products: state.products.length,
      identified: state.products.filter((p) => p.lookup_status === "found").length,
      units: state.products.reduce((a, p) => a + Number(p.quantity_on_hand || 0), 0),
    };
  }

  const SORT_KEYS = {
    status: (p) => p.lookup_status || "",
    upc: (p) => (p.upc || "").toLowerCase(),
    title: (p) => (p.title || "").toLowerCase(),
    brand: (p) => (p.brand || "").toLowerCase(),
    category: (p) => (p.category || "").toLowerCase(),
    size: (p) => (p.size || "").toLowerCase(),
    stock: (p) => Number(p.quantity_on_hand || 0),
    last_scanned: (p) => p.last_scanned_at || "",
  };

  function filteredProducts() {
    const q = state.query.trim().toLowerCase();
    const rows = state.products.filter((p) => {
      if (!q) return true;
      return [p.upc, p.title, p.brand, p.category, p.size, p.gpc_category]
        .some((v) => String(v || "").toLowerCase().includes(q));
    });
    const keyFn = SORT_KEYS[state.sortCol] || SORT_KEYS.last_scanned;
    rows.sort((a, b) => {
      const ka = keyFn(a);
      const kb = keyFn(b);
      let cmp = (typeof ka === "number" && typeof kb === "number")
        ? ka - kb : String(ka).localeCompare(String(kb));
      if (cmp !== 0) return state.sortDesc ? -cmp : cmp;
      return (a.upc || "").localeCompare(b.upc || "");
    });
    return rows;
  }

  // -----------------------------------------------------------------------
  // Rendering
  // -----------------------------------------------------------------------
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

  function updateDbSelect() {
    el.dbSelect.textContent = "";
    for (const d of state.databases) {
      const opt = document.createElement("option");
      opt.value = d.slug;
      opt.textContent = `${d.label} (${d.count})`;
      el.dbSelect.appendChild(opt);
    }
    if (state.databases.some((d) => d.slug === state.dbSlug)) {
      el.dbSelect.value = state.dbSlug;
    }
  }

  function updateStats() {
    const label = (state.databases.find((d) => d.slug === state.dbSlug) || {}).label || "—";
    el.stats.textContent =
      `${label} · ${state.stats.products} products · ` +
      `${state.stats.units} units · ${state.stats.identified} identified`;
  }

  function updateActionButtons() {
    const exists = state.products.some((p) => p.upc === state.selectedUpc);
    el.editBtn.disabled = !exists;
    el.deleteBtn.disabled = !exists;
  }

  function categoryOptionsFor(product) {
    const cats = state.categories.slice();
    if (product.category && !cats.includes(product.category)) cats.push(product.category);
    return cats;
  }

  async function applyInlineCategory(product, selectEl) {
    const newCategory = selectEl.value;
    const oldCategory = product.category || "";
    if (newCategory === oldCategory) return;
    selectEl.disabled = true;
    const path = `/api/inventory/products/${encodeURIComponent(product.upc)}?db=${encodeURIComponent(product.db_slug)}`;
    const body = { category: newCategory, op_id: opId() };
    try {
      const data = await api(path, { method: "PATCH", body });
      replaceProduct(data.product);
      cacheState(state.dbSlug);
      notice(`Category for ${product.title || product.upc}: ${data.product.category || "(none)"}`);
    } catch (err) {
      if (err && err.offline) {
        queueOp("PATCH", path, body);
        const updated = { ...product, category: newCategory, updated_at: new Date().toISOString() };
        replaceProduct(updated);
        cacheState(state.dbSlug);
        notice(`Category saved offline for ${product.title || product.upc}; will sync.`);
        return;
      }
      selectEl.disabled = false;
      selectEl.value = oldCategory;
      notice(`Category update failed: ${err.message}`, true);
    }
  }

  function renderTable(rows) {
    el.entriesBody.textContent = "";
    for (const p of rows) {
      const found = p.lookup_status === "found";
      const tr = document.createElement("tr");
      tr.dataset.upc = p.upc;
      const selected = p.upc === state.selectedUpc;
      tr.className = (found ? "level-ok" : "level-notfound") + (selected ? " selected" : "");
      tr.addEventListener("click", () => {
        if (state.selectedUpc !== p.upc) {
          state.selectedUpc = p.upc;
          render();
        }
      });
      tr.addEventListener("dblclick", (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest("select")) return;
        editProduct(p.upc);
      });

      const statusTd = document.createElement("td");
      statusTd.className = "status-cell " + (found ? "found" : "missing");
      statusTd.textContent = found ? "Found" : "Not found";
      tr.appendChild(statusTd);

      const upcTd = document.createElement("td");
      upcTd.textContent = p.upc;
      tr.appendChild(upcTd);

      const titleTd = document.createElement("td");
      if (!p.title) titleTd.className = "empty-title";
      titleTd.textContent = p.title || "(no title)";
      tr.appendChild(titleTd);

      const brandTd = document.createElement("td");
      brandTd.textContent = p.brand || "";
      tr.appendChild(brandTd);

      const catTd = document.createElement("td");
      catTd.className = "cat-cell";
      const sel = document.createElement("select");
      sel.className = "inline-category";
      sel.title = p.category || "";
      sel.setAttribute("aria-label", `Category for ${p.title || p.upc}`);
      const blankOpt = document.createElement("option");
      blankOpt.value = "";
      blankOpt.textContent = "—";
      sel.appendChild(blankOpt);
      for (const c of categoryOptionsFor(p)) {
        const opt = document.createElement("option");
        opt.value = c;
        opt.textContent = c;
        sel.appendChild(opt);
      }
      sel.value = p.category || "";
      sel.addEventListener("click", (ev) => ev.stopPropagation());
      sel.addEventListener("mousedown", (ev) => ev.stopPropagation());
      sel.addEventListener("dblclick", (ev) => ev.stopPropagation());
      sel.addEventListener("change", (ev) => {
        ev.stopPropagation();
        applyInlineCategory(p, sel);
      });
      catTd.appendChild(sel);
      tr.appendChild(catTd);

      const sizeTd = document.createElement("td");
      sizeTd.textContent = p.size || "";
      tr.appendChild(sizeTd);

      const qtyTd = document.createElement("td");
      qtyTd.className = "stock";
      qtyTd.textContent = String(p.quantity_on_hand ?? 0);
      tr.appendChild(qtyTd);

      const lastTd = document.createElement("td");
      lastTd.textContent = formatLogged(p.last_scanned_at);
      tr.appendChild(lastTd);

      el.entriesBody.appendChild(tr);
    }
    el.emptyState.classList.toggle("hidden", rows.length > 0);
  }

  function render() {
    updateHeader();
    renderTable(filteredProducts());
    updateStats();
    updateActionButtons();
  }

  async function loadState(wantedSlug) {
    const requested = wantedSlug !== undefined ? wantedSlug
      : (state.dbSlug || localStorage.getItem("inv_db_slug") || "");
    const q = requested ? `?db=${encodeURIComponent(requested)}` : "";
    try {
      const data = await api("/api/inventory/state" + q);
      state.databases = data.databases || [];
      state.categories = data.categories || [];
      state.dbSlug = data.db_slug || "";
      state.products = data.products || [];
      state.stats = data.stats || { products: 0, identified: 0, units: 0 };
      if (state.dbSlug) localStorage.setItem("inv_db_slug", state.dbSlug);
      if (!state.products.some((p) => p.upc === state.selectedUpc)) state.selectedUpc = null;
      updateDbSelect();
      render();
      cacheState(state.dbSlug);
      setOffline(false);
      return true;
    } catch (err) {
      if (err && err.offline) {
        setOffline(true);
        const map = readLocal(CACHE_KEY, {});
        let key = "";
        if (requested && map[requested]) key = requested;
        else if (map[state.dbSlug]) key = state.dbSlug;
        else key = Object.keys(map)[0] || "";
        const cached = key ? map[key] : null;
        if (cached) {
          state.databases = cached.databases || state.databases;
          state.categories = cached.categories || state.categories;
          state.dbSlug = cached.db_slug || key;
          state.products = cached.products || [];
          state.stats = cached.stats || { products: 0, identified: 0, units: 0 };
          if (state.dbSlug) localStorage.setItem("inv_db_slug", state.dbSlug);
          if (!state.products.some((p) => p.upc === state.selectedUpc)) state.selectedUpc = null;
          updateDbSelect();
          render();
          notice(`Offline — showing local backup for "${state.dbSlug}".`);
          return true;
        }
        notice("Offline — no local backup for that database yet. Connect once to download it.", true);
        return false;
      }
      throw err;
    }
  }

  // -----------------------------------------------------------------------
  // Modals
  // -----------------------------------------------------------------------
  function showModal(modalEl) {
    modalEl.classList.remove("hidden");
    document.body.classList.add("modal-open");
  }

  function closeModal() {
    if (inventoryAudit) {
      clearTimeout(inventoryAudit.timer);
      inventoryAudit = null;
    }
    resetAuditKeyRun();
    for (const m of [el.productModal, el.newDbModal, el.manageDbModal, el.catModal, el.inventoryAuditModal, el.syncDataModal]) {
      if (m) m.classList.add("hidden");
    }
    state.modal = null;
    state.editing = null;
    document.body.classList.remove("modal-open");
    if (state.authed && state.queuedCurrent) scheduleQueuePoll(150);
    if (state.authed && el.scanInput) setTimeout(() => el.scanInput.focus(), 20);
  }

  function categorySelectValue(category) {
    const options = el.pfCategory;
    options.textContent = "";
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = "(no category)";
    options.appendChild(blank);
    for (const c of state.categories) {
      const opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      options.appendChild(opt);
    }
    if (category && !state.categories.includes(category)) {
      const opt = document.createElement("option");
      opt.value = category;
      opt.textContent = category;
      options.appendChild(opt);
    }
    options.value = category || "";
  }

  function openProductModal(product) {
    state.modal = "product";
    state.editing = product;
    el.productModalTitle.textContent = "Product details";
    el.productModalUpc.textContent = `UPC/EAN  ${product.upc}`;
    el.productModalMeta.textContent =
      `Lookup: ${product.lookup_status || "not_found"}` +
      (product.lookup_sources ? ` (${product.lookup_sources})` : "") +
      ` · DB: ${product.db_slug}`;
    for (const [key, id] of FORM_FIELDS) el[id].value = product[key] || "";
    el.pfQuantity.value = String(product.quantity_on_hand ?? 0);
    el.pfLowest.value = product.lowest_price === null || product.lowest_price === undefined
      ? "" : String(product.lowest_price);
    el.pfHighest.value = product.highest_price === null || product.highest_price === undefined
      ? "" : String(product.highest_price);
    categorySelectValue(product.category || "");
    el.pfError.textContent = "";
    showModal(el.productModal);
    setTimeout(() => el.pfTitle.focus(), 30);
  }

  function editProduct(upc) {
    const product = state.products.find((p) => p.upc === upc);
    if (product) openProductModal(product);
  }

  function editSelected() {
    if (!state.selectedUpc) {
      notice("Select a product first (or double-click a row).", true);
      return;
    }
    editProduct(state.selectedUpc);
  }

  function replaceProduct(updated) {
    if (!updated) return;
    const idx = state.products.findIndex((p) => p.upc === updated.upc);
    if (idx >= 0) state.products[idx] = updated;
    else if (updated.db_slug === state.dbSlug) state.products.unshift(updated);
    recomputeStats();
    render();
  }

  async function submitProductForm(ev) {
    ev.preventDefault();
    const product = state.editing;
    if (!product) return;
    const body = { op_id: opId() };
    for (const [key, id] of FORM_FIELDS) body[key] = el[id].value;
    body.category = el.pfCategory.value;
    const qty = el.pfQuantity.value.trim();
    if (!/^\d+$/.test(qty)) {
      el.pfError.textContent = "Quantity on hand must be a whole number (0 or more).";
      return;
    }
    body.quantity_on_hand = qty;
    for (const [key, inputEl] of [["lowest_price", el.pfLowest], ["highest_price", el.pfHighest]]) {
      const raw = inputEl.value.trim();
      if (raw === "") {
        body[key] = null;
      } else {
        const n = Number(raw);
        if (!Number.isFinite(n)) {
          el.pfError.textContent = `${key.replace(/_/g, " ")} must be a number.`;
          return;
        }
        body[key] = n;
      }
    }
    const path = `/api/inventory/products/${encodeURIComponent(product.upc)}?db=${encodeURIComponent(product.db_slug)}`;
    el.pfSaveBtn.disabled = true;
    try {
      const data = await api(path, { method: "PATCH", body });
      replaceProduct(data.product);
      closeModal();
      cacheState(state.dbSlug);
      notice(`Saved ${data.product.title || data.product.upc} (qty ${data.product.quantity_on_hand}).`);
    } catch (err) {
      if (err && err.offline) {
        queueOp("PATCH", path, body);
        const updated = { ...product };
        for (const [key] of FORM_FIELDS) updated[key] = body[key];
        updated.category = body.category;
        updated.quantity_on_hand = Number(body.quantity_on_hand);
        updated.lowest_price = body.lowest_price;
        updated.highest_price = body.highest_price;
        updated.updated_at = new Date().toISOString();
        replaceProduct(updated);
        closeModal();
        cacheState(state.dbSlug);
        notice("Saved offline — product update queued for sync.");
        return;
      }
      el.pfError.textContent = err.message || "Could not save the product.";
    } finally {
      el.pfSaveBtn.disabled = false;
    }
  }

  async function relookupCurrent() {
    const product = state.editing;
    if (!product) return;
    el.pfError.textContent = "";
    el.pfRelookupBtn.disabled = true;
    try {
      const data = await api("/api/inventory/relookup", {
        method: "POST",
        body: { db: product.db_slug, upc: product.upc, op_id: opId() },
      });
      replaceProduct(data.product);
      const updated = data.product;
      for (const [key, id] of FORM_FIELDS) el[id].value = updated[key] || "";
      el.pfQuantity.value = String(updated.quantity_on_hand ?? 0);
      el.pfLowest.value = updated.lowest_price === null || updated.lowest_price === undefined ? "" : String(updated.lowest_price);
      el.pfHighest.value = updated.highest_price === null || updated.highest_price === undefined ? "" : String(updated.highest_price);
      categorySelectValue(updated.category || "");
      el.productModalMeta.textContent =
        `Lookup: ${updated.lookup_status || "not_found"}` +
        (updated.lookup_sources ? ` (${updated.lookup_sources})` : "") +
        ` · DB: ${updated.db_slug}`;
      el.productModalTitle.textContent = "Product details";
      state.editing = updated;
      if (data.lookup && data.lookup.found) notice(`Re-lookup found via ${data.lookup.source}.`);
      else if (data.lookup && data.lookup.had_error) el.pfError.textContent = "Lookup services unavailable — kept existing data.";
      else el.pfError.textContent = "No online match found — kept existing data.";
    } catch (err) {
      el.pfError.textContent = (err && err.offline) ? "Re-lookup needs a connection." : (err.message || "Re-lookup failed.");
    } finally {
      el.pfRelookupBtn.disabled = false;
    }
  }

  async function deleteSelected() {
    if (!state.selectedUpc) {
      notice("Select a product to delete.", true);
      return;
    }
    const p = state.products.find((x) => x.upc === state.selectedUpc);
    if (!p) return;
    const label = `${p.title || "(no title)"} — UPC ${p.upc} (qty ${p.quantity_on_hand})`;
    if (!window.confirm(`Delete this product from "${state.dbSlug}"?\n\n${label}`)) return;
    const path = `/api/inventory/products/${encodeURIComponent(p.upc)}?db=${encodeURIComponent(state.dbSlug)}`;
    const body = { db: state.dbSlug, op_id: opId() };
    try {
      await api(path, { method: "DELETE", body });
      state.products = state.products.filter((x) => x.upc !== p.upc);
      state.selectedUpc = null;
      recomputeStats();
      render();
      cacheState(state.dbSlug);
      notice(`Deleted ${p.title || p.upc} from ${state.dbSlug}.`);
    } catch (err) {
      if (err && err.offline) {
        queueOp("DELETE", path, body);
        state.products = state.products.filter((x) => x.upc !== p.upc);
        state.selectedUpc = null;
        recomputeStats();
        render();
        cacheState(state.dbSlug);
        notice(`Deleted ${p.title || p.upc} offline — will sync.`);
        return;
      }
      notice(`Delete failed: ${err.message}`, true);
    }
  }

  // -----------------------------------------------------------------------
  // Database management modals
  // -----------------------------------------------------------------------
  function openManageModal() {
    state.modal = "manage";
    el.manageDbError.textContent = "";
    renderManageList();
    showModal(el.manageDbModal);
  }

  function renderManageList() {
    el.manageDbList.textContent = "";
    for (const d of state.databases) {
      const row = document.createElement("div");
      row.className = "db-row";
      const info = document.createElement("div");
      info.className = "db-info";
      const name = document.createElement("strong");
      name.textContent = d.label;
      const meta = document.createElement("span");
      meta.className = "hint";
      meta.textContent = `${d.count} products · ${d.units} units · slug ${d.slug}`;
      info.appendChild(name);
      info.appendChild(meta);
      row.appendChild(info);
      const actions = document.createElement("div");
      actions.className = "db-actions";
      const addBtn = (text, action, disabled) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn";
        b.textContent = text;
        if (disabled) b.disabled = true;
        b.addEventListener("click", () => databaseAction(action, d));
        actions.appendChild(b);
      };
      addBtn("Rename", "rename", d.slug === "default");
      addBtn("Copy", "copy", false);
      addBtn("Clear", "clear", false);
      addBtn("Delete", "delete", d.slug === "default");
      row.appendChild(actions);
      el.manageDbList.appendChild(row);
    }
  }

  async function databaseAction(action, db) {
    el.manageDbError.textContent = "";
    try {
      if (action === "rename") {
        const label = window.prompt("Rename database", db.label);
        if (label === null) return;
        await api(`/api/inventory/databases/${encodeURIComponent(db.slug)}`, {
          method: "PATCH", body: { label, op_id: opId() },
        });
        notice(`Renamed "${db.label}" to "${label.trim()}".`);
      } else if (action === "copy") {
        const label = window.prompt("Copy to new database label", `${db.label} Copy`);
        if (label === null) return;
        const res = await api(`/api/inventory/databases/${encodeURIComponent(db.slug)}/copy`, {
          method: "POST", body: { label, op_id: opId() },
        });
        notice(`Copied "${db.label}" to "${res.database.label}".`);
        await loadState(res.database.slug);
        renderManageList();
        return;
      } else if (action === "clear") {
        if (!window.confirm(`Clear all ${db.count} products from "${db.label}"?\nThe database stays; products are removed.`)) return;
        const res = await api(`/api/inventory/databases/${encodeURIComponent(db.slug)}/clear`, {
          method: "POST", body: { op_id: opId() },
        });
        notice(`Cleared ${res.cleared} products from "${db.label}".`);
      } else if (action === "delete") {
        if (!window.confirm(`Delete database "${db.label}" and its ${db.count} products?`)) return;
        await api(`/api/inventory/databases/${encodeURIComponent(db.slug)}`, {
          method: "DELETE", body: { op_id: opId() },
        });
        notice(`Deleted database "${db.label}".`);
        if (state.dbSlug === db.slug) {
          await loadState("");
          state.selectedUpc = null;
        }
      }
      await loadState(state.dbSlug);
      renderManageList();
    } catch (err) {
      el.manageDbError.textContent = err.message || "Action failed.";
    }
  }

  // -----------------------------------------------------------------------
  // Scan queue / scanner bursts
  // -----------------------------------------------------------------------
  function updateQueueHint() {
    const localCount = state.scanQueue.length + (state.scanning ? 1 : 0);
    if (localCount > 0) {
      el.queueHint.textContent = `${localCount} scan${localCount === 1 ? "" : "s"} queued — saving…`;
      el.queueHint.classList.add("queue-busy");
      return;
    }
    const serverTotal = Number(state.serverQueue.total || 0);
    if (serverTotal > 0) {
      const parts = (state.serverQueue.pending || [])
        .filter((p) => Number(p.count) > 0)
        .map((p) => ({ label: p.label || p.db_slug, count: Number(p.count) }));
      let detail;
      if (parts.length === 1) detail = `${parts[0].label} — ${serverTotal} pending`;
      else detail = `${serverTotal} pending (${parts.map((p) => `${p.label} ${p.count}`).join(" · ")})`;
      el.queueHint.textContent = `Lookup queue: ${detail}`;
      el.queueHint.classList.add("queue-busy");
    } else {
      el.queueHint.textContent = "Scanner bursts work while this page is focused";
      el.queueHint.classList.remove("queue-busy");
    }
  }

  function scheduleQueuePoll(delay = 1200) {
    clearTimeout(queuePollTimer);
    queuePollTimer = setTimeout(() => { pollLookupQueue(); }, delay);
  }

  async function pollLookupQueue() {
    clearTimeout(queuePollTimer);
    if (!state.authed || state.offlineMode || !navigator.onLine || queuePollBusy) return;
    queuePollBusy = true;
    const prev = state.serverQueue;
    try {
      try {
        await api("/api/inventory/queue/drain", { method: "POST", body: { limit: 2 } });
      } catch (err) {
        if (err && err.status === 401) return;
      }
      if (state.offlineMode || !navigator.onLine) return;
      const status = await api("/api/inventory/queue");
      state.serverQueue = {
        total: Number(status.total || 0),
        pending: status.pending || [],
        counts: status.counts || {},
      };
      updateQueueHint();
      const nowCur = state.serverQueue.counts[state.dbSlug] || 0;
      const prevCur = prev && prev.counts ? (prev.counts[state.dbSlug] || 0) : 0;
      const canRefresh = state.dbSlug && !state.modal && !state.scanning && !state.scanQueue.length;
      if (canRefresh && ((state.queuedCurrent && nowCur === 0) || prevCur > nowCur)) {
        if (nowCur === 0) state.queuedCurrent = false;
        try { await loadState(state.dbSlug); } catch (_) { /* keep local */ }
      }
      if (state.serverQueue.total > 0 || state.queuedCurrent) {
        scheduleQueuePoll(1200);
      }
    } catch (err) {
      if (!err || err.status !== 401) scheduleQueuePoll(3000);
    } finally {
      queuePollBusy = false;
    }
  }

  function updateAuditButtons() {
    if (el.auditBtn) {
      el.auditBtn.classList.toggle("audit-active", state.auditMode);
      el.auditBtn.setAttribute("aria-pressed", String(state.auditMode));
      el.auditBtn.textContent = state.auditMode ? "Audit catalog: ON" : "Audit catalog";
    }
    if (el.inventoryAuditBtn) {
      el.inventoryAuditBtn.classList.toggle("audit-inventory-active", state.inventoryAuditMode);
      el.inventoryAuditBtn.setAttribute("aria-pressed", String(state.inventoryAuditMode));
      el.inventoryAuditBtn.textContent = state.inventoryAuditMode ? "Audit inventory: ON" : "Audit inventory";
    }
  }

  function setAuditMode(flag, announce = true) {
    state.auditMode = Boolean(flag);
    if (state.auditMode) state.inventoryAuditMode = false;
    updateAuditButtons();
    if (announce && state.authed) {
      notice(state.auditMode
        ? "Audit catalog mode ON — UPCs already in the current database are ignored (qty unchanged); new UPCs are added once and queued for lookup."
        : "Audit catalog mode OFF — normal scanning (existing quantities increment).");
    }
    if (state.authed && el.scanInput) setTimeout(() => el.scanInput.focus(), 20);
  }

  function setInventoryAuditMode(flag, announce = true) {
    state.inventoryAuditMode = Boolean(flag);
    if (state.inventoryAuditMode) state.auditMode = false;
    updateAuditButtons();
    if (announce && state.authed) {
      notice(state.inventoryAuditMode
        ? "Audit inventory mode ON — scanning an item in the current database opens a units-on-hand popup; Enter saves, or it auto-saves and closes after 5 seconds; scan the next UPC to save and advance."
        : "Audit inventory mode OFF — normal scanning.");
    }
    if (state.authed && el.scanInput) setTimeout(() => el.scanInput.focus(), 20);
  }

  function resetAuditKeyRun() {
    auditKeyRun = { lastT: 0, digits: [], startValue: "", scanner: false, scannerDigits: [] };
  }

  function closeInventoryAuditPopup(focus = true) {
    if (inventoryAudit) {
      clearTimeout(inventoryAudit.timer);
      inventoryAudit = null;
    }
    resetAuditKeyRun();
    if (el.inventoryAuditModal) el.inventoryAuditModal.classList.add("hidden");
    if (state.modal === "inventoryAudit") {
      state.modal = null;
      state.editing = null;
      document.body.classList.remove("modal-open");
    }
    if (focus && state.authed && el.scanInput) setTimeout(() => el.scanInput.focus(), 20);
  }

  function openInventoryAuditPopup(product) {
    if (inventoryAudit) closeInventoryAuditPopup(false);
    const parts = [product.upc];
    for (const key of ["brand", "size", "category"]) {
      if (product[key]) parts.push(product[key]);
    }
    el.inventoryAuditMeta.textContent = `${product.title || "(unknown product)"} · ${parts.join(" · ")}`;
    el.inventoryAuditError.textContent = "";
    el.inventoryAuditQty.value = String(product.quantity_on_hand ?? 0);
    inventoryAudit = { upc: product.upc, dbSlug: state.dbSlug, timer: null };
    resetAuditKeyRun();
    state.modal = "inventoryAudit";
    showModal(el.inventoryAuditModal);
    el.inventoryAuditQty.focus();
    el.inventoryAuditQty.select();
    inventoryAudit.timer = setTimeout(() => { commitInventoryAudit("timeout"); }, 5000);
  }

  async function saveInventoryAuditStock(item, value, reason) {
    const target = state.dbSlug === item.dbSlug
      ? state.products.find((p) => p.upc === item.upc) : null;
    const prevQty = target ? target.quantity_on_hand : null;
    const label = (target && target.title) || item.upc;
    if (target) {
      target.quantity_on_hand = value;
      recomputeStats();
      render();
      cacheState(state.dbSlug);
    }
    const path = `/api/inventory/products/${encodeURIComponent(item.upc)}?db=${encodeURIComponent(item.dbSlug)}`;
    try {
      const data = await api(path, {
        method: "PATCH",
        body: { quantity_on_hand: value, op_id: opId() },
      });
      if (state.dbSlug === item.dbSlug) {
        const idx = state.products.findIndex((p) => p.upc === item.upc);
        if (idx >= 0) state.products[idx] = data.product;
        recomputeStats();
        render();
        cacheState(state.dbSlug);
      }
      const suffix = reason === "timeout" ? " (auto-saved after 5s)"
        : (reason === "scan" ? " (saved before next scan)" : "");
      notice(`Audit inventory: ${label} — stock saved as ${value} units${suffix}.`);
    } catch (err) {
      if (err && err.offline) {
        queueOp("PATCH", path, { quantity_on_hand: value });
        notice(`Offline — audit inventory: ${label} stock ${value} saved locally; will sync.`, true);
      } else {
        if (target && state.dbSlug === item.dbSlug) {
          const cur = state.products.find((p) => p.upc === item.upc);
          if (cur && prevQty !== null) cur.quantity_on_hand = prevQty;
          recomputeStats();
          render();
          cacheState(state.dbSlug);
        }
        notice(`Audit inventory save failed for ${item.upc}: ${err.message}`, true);
      }
    }
  }

  function commitInventoryAudit(reason, nextCode = null) {
    if (!inventoryAudit) return false;
    const item = inventoryAudit;
    const raw = el.inventoryAuditQty.value.trim();
    const value = Number(raw);
    const valid = /^\d+$/.test(raw) && Number.isSafeInteger(value) && value <= 100000000;
    if (!valid) {
      if (reason === "enter" || reason === "save" || reason === "button") {
        el.inventoryAuditError.textContent = "Enter units on hand (0 or more).";
        return false;
      }
      notice(`Audit inventory: ${item.upc} — no valid units entered; stock unchanged.`, true);
      closeInventoryAuditPopup(!nextCode);
      if (nextCode) enqueueScan(nextCode);
      return false;
    }
    closeInventoryAuditPopup(!nextCode);
    saveInventoryAuditStock(item, value, reason);
    if (nextCode) enqueueScan(nextCode);
    return true;
  }

  function enqueueScan(raw) {
    const upc = String(raw || "").trim();
    if (!upc) return;
    if (!/^\d+$/.test(upc)) {
      notice("Ignored non-numeric input: " + JSON.stringify(upc), true);
      return;
    }
    const now = performance.now();
    if (state.lastScan.code === upc && now - state.lastScan.t < 500) return;
    state.lastScan = { code: upc, t: now };
    if (!state.dbSlug) {
      notice("Create or select a database first.", true);
      return;
    }
    if (state.inventoryAuditMode) {
      const dbLabel = ((state.databases.find((d) => d.slug === state.dbSlug) || {}).label) || state.dbSlug;
      const product = state.products.find((p) => p.upc === upc);
      if (!product) {
        notice(`Audit inventory: ${upc} not in ${dbLabel} — add it with Audit catalog mode first.`, true);
        return;
      }
      openInventoryAuditPopup(product);
      return;
    }
    state.scanQueue.push({ upc, db: state.dbSlug, audit: state.auditMode });
    updateQueueHint();
    if (!state.scanning) processQueue();
  }

  async function processQueue() {
    if (state.scanning) return;
    state.scanning = true;
    try {
      while (state.scanQueue.length) {
        const item = state.scanQueue.shift();
        updateQueueHint();
        try {
          const data = await api("/api/inventory/scan", {
            method: "POST",
            body: { db: item.db, upc: item.upc, op_id: opId(), audit: Boolean(item.audit) },
          });
          const product = data.product;
          const auditIgnored = Boolean(data.audit && data.audit.ignored);
          if (auditIgnored) {
            notice(`Audit: ${item.upc} already in ${item.db} — ignored (qty unchanged).`);
          } else {
            if (item.db === state.dbSlug) {
              const idx = state.products.findIndex((p) => p.upc === item.upc);
              if (idx >= 0) state.products[idx] = product;
              else state.products.unshift(product);
              state.selectedUpc = item.upc;
              recomputeStats();
              render();
              cacheState(state.dbSlug);
            }
            let msg = `${item.upc} — ${product.title || "(unknown)"} · qty ${product.quantity_on_hand}`;
            if (data.audit && data.audit.added) msg = "Audit: new UPC added — " + msg;
            if (data.lookup && data.lookup.queued) {
              if (item.db === state.dbSlug) state.queuedCurrent = true;
              msg += " · lookup queued";
              scheduleQueuePoll(250);
            } else if (data.lookup && data.lookup.attempted) {
              msg += data.lookup.found
                ? ` · found via ${data.lookup.source}`
                : (data.lookup.had_error
                  ? " · lookup unavailable — saved as not found"
                  : " · not found online — saved");
            }
            const warnCheck = !gtinValid(item.upc) && item.upc.length >= 8 && item.upc.length <= 14;
            notice((warnCheck ? "⚠ check digit invalid — " : "") + msg,
              Boolean(warnCheck) || Boolean(product.lookup_status !== "found" && data.lookup && data.lookup.attempted));
          }
        } catch (err) {
          if (err && err.offline) {
            const map = readLocal(CACHE_KEY, {});
            const cachedData = map[item.db];
            const now = new Date().toISOString();
            let product = null;
            if (item.db === state.dbSlug) {
              product = state.products.find((p) => p.upc === item.upc) || null;
            } else if (cachedData) {
              product = (cachedData.products || []).find((p) => p.upc === item.upc) || null;
            }
            const audit = Boolean(item.audit);
            if (audit && product) {
              notice(`Offline — audit: ${item.upc} already in ${item.db} — ignored.`);
            } else {
              queueOp("POST", "/api/inventory/scan",
                { db: item.db, upc: item.upc, quantity_delta: 1, ...(audit ? { audit: true } : {}) });
              if (product) {
                if (!audit) {
                  product.quantity_on_hand = Number(product.quantity_on_hand || 0) + 1;
                  product.last_scanned_at = now;
                  product.updated_at = now;
                }
              } else {
                product = {
                  db_slug: item.db, upc: item.upc, title: "", brand: "", manufacturer: "",
                  description: "", category: "", gpc_category: "", size: "", model: "",
                  color: "", image_url: "", currency: "", serving_size: "", allergens: "",
                  ingredients: "", nutriments: "", lowest_price: null, highest_price: null,
                  lookup_status: "not_found", lookup_sources: "", quantity_on_hand: 1,
                  last_scanned_at: now, created_at: now, updated_at: now, rev: 0,
                };
                if (item.db === state.dbSlug) state.products.unshift(product);
                else if (cachedData) {
                  cachedData.products = cachedData.products || [];
                  cachedData.products.unshift(product);
                }
              }
              if (item.db === state.dbSlug) {
                state.selectedUpc = item.upc;
                recomputeStats();
                cacheState(state.dbSlug);
                render();
              } else if (cachedData) {
                map[item.db] = cachedData;
                writeLocal(CACHE_KEY, map);
              }
              notice(audit
                ? `Offline — audit: new UPC ${item.upc} (${item.db}) saved locally; will sync.`
                : `Offline — scanned ${item.upc} (${item.db}) saved locally; will sync.`, true);
            }
          } else {
            notice(`Scan ${item.upc} failed: ${err.message}`, true);
          }
        }
        updateQueueHint();
      }
    } finally {
      state.scanning = false;
      updateQueueHint();
    }
    if (state.dbSlug && navigator.onLine && !state.offlineMode) {
      try { await loadState(state.dbSlug); } catch (_) { /* keep local */ }
    }
  }

  function onScanSubmit() {
    const raw = el.scanInput.value.trim();
    el.scanInput.value = "";
    if (raw) enqueueScan(raw);
  }

  function isRapid(times) {
    if (times.length < 2) return false;
    for (let i = 1; i < times.length; i++) {
      if (times[i] - times[i - 1] > 80) return false;
    }
    return true;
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
    const rows = filteredProducts().slice().sort((a, b) =>
      (a.last_scanned_at || "").localeCompare(b.last_scanned_at || "") || a.upc.localeCompare(b.upc));
    if (!rows.length) {
      notice("Nothing to export — no products match.", true);
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const base = `inventory-${state.dbSlug || "all"}-${stamp}`;
    let content, filename, mime;
    if (fmt === "json") {
      content = JSON.stringify(rows, null, 2);
      filename = base + ".json";
      mime = "application/json";
    } else {
      const lines = [EXPORT_FIELDS.join(",")];
      for (const r of rows) lines.push(EXPORT_FIELDS.map((f) => csvCell(r[f])).join(","));
      content = lines.join("\n") + "\n";
      filename = base + ".csv";
      mime = "text/csv";
    }
    const blob = new Blob([content], { type: mime + ";charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    notice(`Exported ${rows.length} products to ${filename}`);
  }

  // -----------------------------------------------------------------------
  // Views / events / init
  // -----------------------------------------------------------------------
  function showLoginView() {
    state.authed = false;
    setAuditMode(false, false);
    setInventoryAuditMode(false, false);
    clearTimeout(queuePollTimer);
    state.serverQueue = { total: 0, pending: [], counts: {} };
    state.queuedCurrent = false;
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
    await loadState();
    flushOutbox();
    el.scanInput.focus();
    scheduleQueuePoll(80);
  }

  function enterOfflineFromMap(map) {
    state.authed = true;
    el.loginView.classList.add("hidden");
    el.appView.classList.remove("hidden");
    let key = map[state.dbSlug] ? state.dbSlug : (localStorage.getItem("inv_db_slug") || "");
    if (!key || !map[key]) key = Object.keys(map)[0] || "";
    const cached = key ? map[key] : null;
    if (cached) {
      state.databases = cached.databases || [];
      state.categories = cached.categories || [];
      state.dbSlug = cached.db_slug || key;
      state.products = cached.products || [];
      state.stats = cached.stats || { products: 0, identified: 0, units: 0 };
      if (state.dbSlug) localStorage.setItem("inv_db_slug", state.dbSlug);
      state.selectedUpc = state.products.some((p) => p.upc === state.selectedUpc) ? state.selectedUpc : null;
      updateDbSelect();
      render();
    }
    setOffline(true);
    notice("Offline — using local backup copy.");
  }

  // -----------------------------------------------------------------------
  // Sync Data (local copy <-> cloud catalog; additive safe merges)
  // -----------------------------------------------------------------------
  function calcSyncStats(products) {
    let identified = 0;
    let units = 0;
    for (const p of products || []) {
      if (p.lookup_status === "found" || p.title || p.brand) identified += 1;
      units += Number(p.quantity_on_hand || 0);
    }
    return { products: (products || []).length, identified, units };
  }

  function normalizeCloudProduct(p) {
    const out = {
      db_slug: p.db_slug,
      upc: String(p.upc),
      quantity_on_hand: Number(p.quantity_on_hand || 0),
      lowest_price: (p.lowest_price === null || p.lowest_price === undefined || p.lowest_price === "") ? null : Number(p.lowest_price),
      highest_price: (p.highest_price === null || p.highest_price === undefined || p.highest_price === "") ? null : Number(p.highest_price),
      lookup_status: p.lookup_status === "found" ? "found" : "not_found",
      lookup_sources: p.lookup_sources || "",
      last_scanned_at: p.last_scanned_at || "",
      created_at: p.created_at || "",
      updated_at: p.updated_at || "",
      rev: Number(p.rev || 0),
    };
    for (const f of ["title", "brand", "manufacturer", "description", "category",
      "gpc_category", "size", "model", "color", "image_url", "currency",
      "serving_size", "allergens", "ingredients", "nutriments"]) {
      out[f] = p[f] === null || p[f] === undefined ? "" : String(p[f]);
    }
    return out;
  }

  function collectLocalSyncPayload() {
    if (state.dbSlug) cacheState(state.dbSlug);
    const map = readLocal(CACHE_KEY, {});
    const dbMap = new Map();
    const prodMap = new Map();
    const cats = new Set();
    for (const [slug, snap] of Object.entries(map)) {
      if (!snap || typeof snap !== "object") continue;
      for (const d of snap.databases || []) {
        if (d && d.slug) dbMap.set(d.slug, { slug: d.slug, label: d.label || d.slug, sort_order: d.sort_order || 0 });
      }
      for (const c of snap.categories || []) if (c) cats.add(String(c));
      for (const p of snap.products || []) {
        if (!p || !p.upc) continue;
        const db = p.db_slug || snap.db_slug || slug;
        if (!db) continue;
        prodMap.set(`${db}|${p.upc}`, { ...p, db_slug: db, upc: String(p.upc) });
      }
    }
    if (state.dbSlug) {
      for (const d of state.databases || []) {
        if (d && d.slug) dbMap.set(d.slug, { slug: d.slug, label: d.label || d.slug, sort_order: d.sort_order || 0 });
      }
      for (const c of state.categories || []) if (c) cats.add(String(c));
      for (const p of state.products || []) {
        if (!p || !p.upc) continue;
        prodMap.set(`${state.dbSlug}|${p.upc}`, { ...p, db_slug: state.dbSlug, upc: String(p.upc) });
      }
    }
    return {
      databases: [...dbMap.values()],
      categories: [...cats],
      products: [...prodMap.values()],
    };
  }

  async function postLocalAdditions(payload) {
    const products = payload.products || [];
    const chunks = [];
    for (let i = 0; i < products.length; i += 80) chunks.push(products.slice(i, i + 80));
    if (!chunks.length) chunks.push([]);
    const totals = { databases_added: 0, databases_skipped: 0, categories_added: 0, products_added: 0, products_skipped: 0 };
    for (let i = 0; i < chunks.length; i += 1) {
      const res = await api("/api/sync/inventory/add", {
        method: "POST",
        body: {
          databases: i === 0 ? payload.databases : [],
          categories: i === 0 ? payload.categories : [],
          products: chunks[i],
        },
      });
      for (const key of Object.keys(totals)) totals[key] += Number(res[key] || 0);
    }
    return totals;
  }

  async function syncPushLocal() {
    const payload = collectLocalSyncPayload();
    return postLocalAdditions(payload);
  }

  function mergeCloudIntoCache(cloud) {
    const dbs = cloud.databases || [];
    const cats = cloud.categories || [];
    const cloudProducts = cloud.products || [];
    if (state.dbSlug) cacheState(state.dbSlug);
    const map = readLocal(CACHE_KEY, {});
    const bySlug = {};
    for (const cp of cloudProducts) {
      if (!cp || !cp.db_slug || !cp.upc) continue;
      (bySlug[cp.db_slug] = bySlug[cp.db_slug] || []).push(cp);
    }
    let addedProducts = 0;
    let addedDbs = 0;
    let addedCats = 0;
    for (const d of dbs) {
      const slug = d.slug;
      if (!slug) continue;
      let snap = map[slug];
      if (!snap) {
        snap = { databases: [], categories: [], db_slug: slug, products: [], stats: { products: 0, identified: 0, units: 0 }, ts: Date.now() };
        map[slug] = snap;
        addedDbs += 1;
      }
      if (!Array.isArray(snap.products)) snap.products = [];
      const have = new Set(snap.products.map((p) => p.upc));
      for (const cp of bySlug[slug] || []) {
        const prod = normalizeCloudProduct(cp);
        if (!have.has(prod.upc)) {
          snap.products.push(prod);
          have.add(prod.upc);
          addedProducts += 1;
        }
      }
      snap.databases = dbs;
      snap.categories = cats;
      snap.db_slug = slug;
      snap.stats = calcSyncStats(snap.products);
      snap.ts = Date.now();
    }
    writeLocal(CACHE_KEY, map);
    if (state.dbSlug && map[state.dbSlug]) {
      const snap = map[state.dbSlug];
      const have = new Set(state.products.map((p) => p.upc));
      for (const p of snap.products) {
        if (!have.has(p.upc)) {
          state.products.push(p);
          have.add(p.upc);
        }
      }
      const dbBySlug = new Map((state.databases || []).map((d) => [d.slug, d]));
      for (const d of dbs) {
        if (d && d.slug && !dbBySlug.has(d.slug)) {
          state.databases.push(d);
          dbBySlug.set(d.slug, d);
        }
      }
      const catSet = new Set(state.categories || []);
      for (const c of cats) {
        if (c && !catSet.has(c)) {
          state.categories.push(c);
          catSet.add(c);
          addedCats += 1;
        }
      }
      recomputeStats();
      updateDbSelect();
      render();
      cacheState(state.dbSlug);
    }
    return {
      databases_seen: dbs.length,
      databases_added: addedDbs,
      categories_added: addedCats,
      products_added: addedProducts,
      products_skipped: Math.max(0, cloudProducts.length - addedProducts),
    };
  }

  async function syncPullLocal(cloud) {
    const data = cloud || await api("/api/sync/inventory/export");
    return mergeCloudIntoCache(data);
  }

  async function syncWipeRefresh() {
    const cloud = await api("/api/sync/inventory/export");
    const dbs = cloud.databases || [];
    const cats = cloud.categories || [];
    const cloudProducts = cloud.products || [];
    const oldMap = readLocal(CACHE_KEY, {});
    const oldSlugs = new Set(Object.keys(oldMap));
    const bySlug = {};
    for (const cp of cloudProducts) {
      if (!cp || !cp.db_slug || !cp.upc) continue;
      (bySlug[cp.db_slug] = bySlug[cp.db_slug] || []).push(cp);
    }
    const map = {};
    const active = new Set();
    for (const d of dbs) {
      if (!d.slug) continue;
      active.add(d.slug);
      const products = (bySlug[d.slug] || []).map(normalizeCloudProduct);
      map[d.slug] = {
        databases: dbs, categories: cats, db_slug: d.slug,
        products, stats: calcSyncStats(products), ts: Date.now(),
      };
    }
    writeLocal(CACHE_KEY, map);
    saveOutbox([]);
    setOffline(false);
    state.databases = dbs;
    state.categories = cats;
    const wanted = dbs.some((d) => d.slug === state.dbSlug) ? state.dbSlug : ((dbs[0] && dbs[0].slug) || "");
    state.dbSlug = wanted;
    if (wanted) localStorage.setItem("inv_db_slug", wanted);
    let removed = 0;
    for (const slug of oldSlugs) if (!active.has(slug)) removed += 1;
    if (wanted) {
      if (!(await loadState(wanted))) {
        state.products = [];
        updateDbSelect();
        render();
      }
    } else {
      state.products = [];
      recomputeStats();
      updateDbSelect();
      render();
    }
    return {
      databases_replaced: dbs.length,
      products_imported: cloudProducts.length,
      categories_loaded: cats.length,
      local_dbs_removed: removed,
    };
  }

  async function prepareLocalForSync() {
    if (!navigator.onLine) throw new Error("Sync Data needs an internet connection.");
    await flushOutbox();
    if (outbox().length) throw new Error("Some offline changes are still pending; reconnect and try again before syncing.");
    if (state.dbSlug) cacheState(state.dbSlug);
  }

  function summarizeSyncResult(mode, res) {
    if (mode === "push") {
      return `Push complete: ${res.products_added || 0} new product(s) added to cloud, ${res.products_skipped || 0} already present/skipped; ${res.databases_added || 0} new database(s), ${res.categories_added || 0} category(ies) added; ${res.databases_skipped || 0} database(s) already existed.`;
    }
    if (mode === "pull") {
      return `Pull complete: ${res.products_added || 0} cloud product(s) added locally, ${res.products_skipped || 0} already present/skipped; ${res.databases_added || 0} new database(s), ${res.categories_added || 0} category(ies) added.`;
    }
    if (mode === "merge") {
      const p = res.push || {};
      const l = res.pull || {};
      return `Merge complete: pushed ${p.products_added || 0} local new product(s) to cloud (${p.products_skipped || 0} skipped), pulled ${l.products_added || 0} cloud new product(s) locally (${l.products_skipped || 0} skipped); databases added: cloud +${p.databases_added || 0}, local +${l.databases_added || 0}; categories added: cloud +${p.categories_added || 0}, local +${l.categories_added || 0}.`;
    }
    return `Wipe local & refresh complete: ${res.databases_replaced || 0} database(s) and ${res.products_imported || 0} product(s) loaded from cloud; categories: ${res.categories_loaded || 0}; ${res.local_dbs_removed || 0} extra local cached DB(s) removed.`;
  }

  function updateSyncDataInfo() {
    if (!el.syncDataInfo) return;
    const map = readLocal(CACHE_KEY, {});
    const slugs = new Set(Object.keys(map));
    if (state.dbSlug) slugs.add(state.dbSlug);
    let cachedProducts = 0;
    for (const snap of Object.values(map)) cachedProducts += (snap.products || []).length;
    const pending = outbox().length;
    const net = navigator.onLine ? "online" : "offline";
    el.syncDataInfo.textContent = `Cloud: ${net} · local backup: ${slugs.size} database(s), ${cachedProducts} cached product(s) · pending offline ops: ${pending}`;
  }

  function openSyncDataModal() {
    state.modal = "syncData";
    el.syncDataError.textContent = "";
    el.syncDataStatus.textContent = "";
    const mergeRadio = document.querySelector('input[name="syncMode"][value="merge"]');
    if (mergeRadio) mergeRadio.checked = true;
    updateSyncDataInfo();
    showModal(el.syncDataModal);
  }

  async function runSyncData() {
    if (syncBusy) return;
    const picked = document.querySelector('input[name="syncMode"]:checked');
    const mode = picked ? picked.value : "merge";
    if (mode === "wipe" && !window.confirm("Wipe this browser's local backup and unsynced changes, then completely replace the local copy with the cloud catalog? Cloud data is not affected.")) {
      return;
    }
    syncBusy = true;
    el.syncDataRun.disabled = true;
    el.syncDataError.textContent = "";
    el.syncDataStatus.textContent = "Syncing…";
    try {
      let res;
      if (mode === "push") {
        await prepareLocalForSync();
        res = await syncPushLocal();
      } else if (mode === "pull") {
        res = await syncPullLocal();
      } else if (mode === "merge") {
        await prepareLocalForSync();
        const push = await syncPushLocal();
        const pull = await syncPullLocal();
        res = { push, pull };
      } else {
        res = await syncWipeRefresh();
      }
      const summary = summarizeSyncResult(mode, res);
      el.syncDataStatus.textContent = summary;
      updateSyncDataInfo();
      notice("Sync Data — " + summary);
    } catch (err) {
      const msg = (err && err.message) ? err.message : String(err);
      el.syncDataError.textContent = msg;
      el.syncDataStatus.textContent = "";
      notice(`Sync Data failed: ${msg}`, true);
    } finally {
      syncBusy = false;
      el.syncDataRun.disabled = false;
    }
  }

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
      localStorage.removeItem(CACHE_KEY);
      localStorage.removeItem(OUTBOX_KEY);
      showLoginView();
    });

    el.dbSelect.addEventListener("change", async () => {
      state.dbSlug = el.dbSelect.value;
      state.selectedUpc = null;
      localStorage.setItem("inv_db_slug", state.dbSlug);
      try { await loadState(state.dbSlug); el.scanInput.focus(); }
      catch (err) { notice(`Could not load database: ${err.message}`, true); }
    });

    el.newDbBtn.addEventListener("click", () => {
      state.modal = "newDb";
      el.newDbLabel.value = "";
      el.newDbError.textContent = "";
      showModal(el.newDbModal);
      setTimeout(() => el.newDbLabel.focus(), 30);
    });
    el.manageDbBtn.addEventListener("click", openManageModal);
    el.syncDataBtn.addEventListener("click", openSyncDataModal);
    el.syncDataCancel.addEventListener("click", closeModal);
    el.syncDataRun.addEventListener("click", runSyncData);

    el.auditBtn.addEventListener("click", () => setAuditMode(!state.auditMode));
    el.inventoryAuditBtn.addEventListener("click", () => setInventoryAuditMode(!state.inventoryAuditMode));
    el.inventoryAuditSave.addEventListener("click", () => commitInventoryAudit("button"));
    el.inventoryAuditQty.addEventListener("keydown", (ev) => {
      if (!inventoryAudit) return;
      if (ev.key === "Enter") {
        ev.preventDefault();
        ev.stopPropagation();
        if (auditKeyRun.scanner) {
          const next = auditKeyRun.scannerDigits.join("");
          resetAuditKeyRun();
          commitInventoryAudit("scan", next);
        } else {
          commitInventoryAudit("enter");
        }
        return;
      }
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        commitInventoryAudit("escape");
        return;
      }
      if (!/^[0-9]$/.test(ev.key)) {
        resetAuditKeyRun();
        return;
      }
      const now = performance.now();
      if (auditKeyRun.scanner) {
        ev.preventDefault();
        auditKeyRun.scannerDigits.push(ev.key);
        return;
      }
      if (auditKeyRun.lastT && now - auditKeyRun.lastT <= 80) {
        auditKeyRun.digits.push(ev.key);
        if (auditKeyRun.digits.length >= 8) {
          ev.preventDefault();
          el.inventoryAuditQty.value = auditKeyRun.startValue;
          auditKeyRun.scanner = true;
          auditKeyRun.scannerDigits = [...auditKeyRun.digits];
          auditKeyRun.lastT = now;
          return;
        }
        auditKeyRun.lastT = now;
      } else {
        auditKeyRun.startValue = el.inventoryAuditQty.value;
        auditKeyRun.digits = [ev.key];
        auditKeyRun.lastT = now;
      }
    });
    el.inventoryAuditModal.addEventListener("click", (ev) => {
      if (ev.target === el.inventoryAuditModal) commitInventoryAudit("escape");
    });
    el.searchInput.addEventListener("input", () => { state.query = el.searchInput.value; render(); });
    el.scanBtn.addEventListener("click", onScanSubmit);
    el.scanInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); onScanSubmit(); }
    });

    el.editBtn.addEventListener("click", editSelected);
    el.deleteBtn.addEventListener("click", deleteSelected);
    el.refreshBtn.addEventListener("click", async () => {
      try { await loadState(state.dbSlug); notice("Refreshed."); }
      catch (err) { notice(`Refresh failed: ${err.message}`, true); }
    });
    el.exportCsvBtn.addEventListener("click", () => exportData("csv"));
    el.exportJsonBtn.addEventListener("click", () => exportData("json"));

    el.addCatBtn.addEventListener("click", () => {
      state.modal = "cat";
      el.catName.value = "";
      el.catError.textContent = "";
      showModal(el.catModal);
      setTimeout(() => el.catName.focus(), 30);
    });

    el.newDbForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const label = el.newDbLabel.value.trim();
      if (!label) { el.newDbError.textContent = "Enter a database label."; return; }
      el.newDbError.textContent = "";
      try {
        const res = await api("/api/inventory/databases", {
          method: "POST", body: { label, op_id: opId() },
        });
        closeModal();
        await loadState(res.database.slug);
        notice(`Created database "${res.database.label}".`);
        el.scanInput.focus();
      } catch (err) {
        el.newDbError.textContent = (err && err.offline)
          ? "Creating a database needs a connection."
          : (err.message || "Could not create database.");
      }
    });
    el.newDbCancel.addEventListener("click", closeModal);

    el.catForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const name = el.catName.value.trim();
      if (!name) { el.catError.textContent = "Enter a category name."; return; }
      el.catError.textContent = "";
      try {
        const res = await api("/api/inventory/categories", {
          method: "POST", body: { name, op_id: opId() },
        });
        if (!state.categories.some((c) => c.toLowerCase() === res.name.toLowerCase())) {
          state.categories.push(res.name);
          state.categories.sort((a, b) => a.localeCompare(b));
        }
        closeModal();
        notice(`Added category "${res.name}".`);
      } catch (err) {
        el.catError.textContent = (err && err.offline)
          ? "Adding a category needs a connection."
          : (err.message || "Could not add category.");
      }
    });
    el.catCancel.addEventListener("click", closeModal);

    el.productForm.addEventListener("submit", submitProductForm);
    el.pfCancelBtn.addEventListener("click", closeModal);
    el.pfRelookupBtn.addEventListener("click", relookupCurrent);
    el.manageDbClose.addEventListener("click", closeModal);

    for (const m of [el.productModal, el.newDbModal, el.manageDbModal, el.catModal, el.syncDataModal]) {
      if (m) m.addEventListener("click", (ev) => { if (ev.target === m) closeModal(); });
    }

    let keyBuf = [];
    let keyTimes = [];
    document.addEventListener("keydown", (ev) => {
      if (state.modal) {
        if (ev.key === "Escape") {
          if (state.modal === "inventoryAudit") commitInventoryAudit("escape");
          else closeModal();
        }
        return;
      }
      const tgt = ev.target;
      if (tgt === el.scanInput) {
        if (ev.key === "Enter") { ev.preventDefault(); onScanSubmit(); }
        return;
      }
      if (tgt === el.searchInput || tgt === el.dbSelect) return;
      if (tgt && /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName)) return;
      if (ev.key === "Enter") {
        if (keyBuf.length >= 8 && isRapid(keyTimes)) {
          const code = keyBuf.join("");
          keyBuf = [];
          keyTimes = [];
          ev.preventDefault();
          enqueueScan(code);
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
      "appView", "stats", "logoutBtn", "dbSelect", "newDbBtn", "manageDbBtn", "syncDataBtn",
      "auditBtn", "inventoryAuditBtn", "editBtn", "deleteBtn", "addCatBtn", "refreshBtn", "exportCsvBtn", "exportJsonBtn",
      "syncDataModal", "syncDataInfo", "syncDataError", "syncDataStatus", "syncDataRun", "syncDataCancel",
      "scanInput", "scanBtn", "queueHint", "searchInput", "notice",
      "headRow", "entriesBody", "emptyState",
      "productModal", "productModalTitle", "productModalUpc", "productModalMeta",
      "productForm", "pfTitle", "pfBrand", "pfManufacturer", "pfCategory",
      "pfGpc", "pfSize", "pfModel", "pfColor", "pfImage", "pfServing",
      "pfCurrency", "pfQuantity", "pfLowest", "pfHighest", "pfAllergens",
      "pfDescription", "pfIngredients", "pfNutriments", "pfError",
      "pfRelookupBtn", "pfCancelBtn", "pfSaveBtn",
      "newDbModal", "newDbForm", "newDbLabel", "newDbError", "newDbCancel",
      "manageDbModal", "manageDbList", "manageDbError", "manageDbClose",
      "catModal", "catForm", "catName", "catError", "catCancel",
      "inventoryAuditModal", "inventoryAuditMeta", "inventoryAuditQty",
      "inventoryAuditError", "inventoryAuditSave",
      "offlineBanner",
    ];
    for (const id of ids) el[id] = $(id);
    el.manageDbModal = $("manageDbModal");
    el.productModal = $("productModal");
    el.entriesBody = $("entriesBody");
    el.headRow = $("headRow");
  }

  async function init() {
    cacheElements();
    buildHeader();
    bindEvents();
    setAuditMode(false, false);
    setInventoryAuditMode(false, false);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    const map = readLocal(CACHE_KEY, {});
    try {
      const s = await api("/api/session");
      if (s.authenticated) await enterApp();
      else if (Object.keys(map).length) enterOfflineFromMap(map);
      else showLoginView();
    } catch (err) {
      if (err && err.offline && Object.keys(map).length) {
        enterOfflineFromMap(map);
      } else {
        setOffline(Boolean(navigator.onLine === false));
        showLoginView();
        el.loginError.textContent = err.message || "Could not reach the server.";
      }
    }
    window.addEventListener("online", () => {
      setOffline(false);
      flushOutbox().then(() => loadState(state.dbSlug)).catch(() => {});
      scheduleQueuePoll(400);
    });
    window.addEventListener("offline", () => setOffline(true));
    setInterval(async () => {
      if (!state.authed || state.modal || document.hidden || state.scanning || state.scanQueue.length) return;
      try { await loadState(state.dbSlug); } catch (_) { /* keep local */ }
    }, 30000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
