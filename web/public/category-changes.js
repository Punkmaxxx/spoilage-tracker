// Category parity audit + category change approval modal (manager/admin).
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const state = { session: null, requests: [], audit: null, preview: null, notice: "", err: false, loading: false };
  async function api(path, opts = {}) {
    const init = { credentials: "same-origin", ...opts, headers: { ...(opts.headers || {}) } };
    if (init.body && typeof init.body !== "string") { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(init.body); }
    const res = await fetch(path, init);
    let data = {}; try { data = await res.json(); } catch (_) {}
    if (!res.ok) { const e = new Error(data.message || `Request failed (${res.status})`); e.status = res.status; throw e; }
    return data;
  }
  function role() { const s = state.session || {}; return String((s.user && s.user.role) || s.role || ""); }
  function canUse() { return ["admin", "manager"].includes(role()); }
  function isAdmin() { return role() === "admin"; }
  function setNotice(msg, err = false) { state.notice = msg || ""; state.err = err; }
  function syncHeader() {
    const right = $(".header-right"); if (!right) return;
    let wrap = $("#ccHeaderActions");
    if (!canUse()) { if (wrap) wrap.remove(); return; }
    if (wrap) return;
    wrap = document.createElement("div"); wrap.id = "ccHeaderActions"; wrap.className = "wf-header-actions";
    wrap.innerHTML = `<button class="btn wf-btn" type="button" data-cc-open>Categories</button>`;
    wrap.addEventListener("click", (ev) => { if (ev.target.closest("[data-cc-open]")) { ev.preventDefault(); openModal(); } });
    const logout = $("#logoutBtn", right); if (logout) right.insertBefore(wrap, logout); else right.appendChild(wrap);
  }
  function ensureModal() {
    if ($("#ccModal")) return;
    const m = document.createElement("div"); m.id = "ccModal"; m.className = "modal hidden";
    m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-labelledby", "ccTitle");
    m.innerHTML = `<div class="modal-card wf-card"><div class="wf-head"><div><h2 id="ccTitle">Categories — parity &amp; approval</h2>
      <div id="ccHint" class="hint">Audit category labels, preview a merge/rename, and require admin approval for major catalog changes.</div></div>
      <button class="btn" type="button" data-cc-close>Close</button></div>
      <div id="ccNotice" class="wf-notice"></div><div class="wf-body" id="ccBody"></div></div>`;
    document.body.appendChild(m);
    m.addEventListener("click", async (ev) => {
      if (ev.target === m || ev.target.closest("[data-cc-close]")) { closeModal(); return; }
      if (ev.target.closest("[data-cc-refresh]")) { await load(); render(); return; }
      if (ev.target.closest("[data-cc-preview-btn]")) { await doPreview(); return; }
      if (ev.target.closest("[data-cc-create]")) { await createRequest(); return; }
      const approve = ev.target.closest("[data-cc-approve]")?.getAttribute("data-cc-approve");
      if (approve) { await act(approve, "approve"); return; }
      const reject = ev.target.closest("[data-cc-reject]")?.getAttribute("data-cc-reject");
      if (reject) { await act(reject, "reject"); return; }
    });
  }
  function closeModal() { const m = $("#ccModal"); if (m) m.classList.add("hidden"); }
  async function load() {
    state.loading = true;
    try {
      const data = await api("/api/category-changes");
      state.requests = data.requests || []; state.audit = data.audit || null;
    } catch (err) { setNotice(err.message, true); }
    state.loading = false;
  }
  async function openModal() {
    ensureModal(); $("#ccModal").classList.remove("hidden"); state.preview = null; setNotice("");
    await load(); render();
  }
  async function doPreview() {
    const oldName = $("#ccOld")?.value || "", newName = ($("#ccNew")?.value || "").trim();
    if (!oldName || !newName) { setNotice("Choose a source category and enter a target category.", true); render(); return; }
    try {
      state.loading = true; setNotice(""); render();
      const data = await api("/api/category-changes/preview", { method: "POST", body: { old_name: oldName, new_name: newName } });
      state.preview = data.preview; setNotice("Preview ready — nothing changed yet.");
    } catch (err) { setNotice(err.message, true); state.preview = null; }
    state.loading = false; render();
  }
  async function createRequest() {
    const oldName = $("#ccOld")?.value || "", newName = ($("#ccNew")?.value || "").trim(), note = ($("#ccNote")?.value || "").trim();
    inlineError("");
    try {
      state.loading = true; render();
      const data = await api("/api/category-changes", { method: "POST", body: { old_name: oldName, new_name: newName, note } });
      state.preview = data.request?.preview || state.preview;
      state.pendingForm = false;
      setNotice(`Request #${data.request.id} submitted for admin approval.`);
      await load();
    } catch (err) { setNotice(err.message, true); }
    state.loading = false; render();
  }
  function inlineError(msg) { const el = $("#ccFormErr"); if (el) el.textContent = msg || ""; if (msg) setNotice(msg, true); }
  async function act(id, action) {
    if (action === "approve" && !window.confirm("Approve and apply this category change to ALL active products across aisles?")) return;
    if (action === "reject" && !window.confirm("Reject this category change request?")) return;
    try {
      state.loading = true; setNotice(action === "approve" ? "Applying category change…" : "Rejecting…"); render();
      const data = await api(`/api/category-changes/${Number(id)}/${action}`, { method: "POST" });
      if (action === "approve") {
        setNotice(`Applied: ${data.result.updated} product(s) updated across ${data.result.by_db.length} aisle(s).`);
        if (data.audit) state.audit = data.audit;
      } else setNotice("Request rejected — product categories unchanged.");
      await load();
    } catch (err) { setNotice(err.message, true); }
    state.loading = false; render();
  }
  function previewHtml() {
    const p = state.preview; if (!p) return "";
    return `<div class="wf-item" id="ccPreview"><div class="wf-title">Preview: ${esc(p.old_name)} → ${esc(p.new_name)}</div>
      <div class="wf-meta">${p.product_count} product(s) across ${p.by_db.length} aisle(s) · old registry: ${p.old_registry_exists ? "yes" : "no"} · target registry: ${p.new_registry_exists ? "yes" : "no"}</div>
      ${(p.by_db || []).map((d) => `<span class="wf-pill">${esc(d.label)}: ${d.count}</span> `).join("")}
      ${(p.warnings || []).map((w) => `<div class="wf-meta">⚠ ${esc(w)}</div>`).join("")}
      <div class="wf-meta">${(p.sample || []).map((s) => `${esc(s.db_slug)}/${esc(s.upc)} ${esc(s.title)}`).join(" · ")}${p.product_count > (p.sample || []).length ? " · …" : ""}</div>
      <div class="wf-actions-row" style="margin-top:6px"><button type="button" class="btn primary wf-btn" data-cc-create>Submit for approval</button></div></div>`;
  }
  function render() {
    const modal = $("#ccModal"); if (!modal) return;
    const n = $("#ccNotice"); if (n) { n.textContent = state.loading ? "Working…" : state.notice; n.className = "wf-notice" + (state.err ? " error" : "") + (state.notice ? " show" : ""); }
    const a = state.audit;
    if (!a) { if ($("#ccBody")) $("#ccBody").innerHTML = `<div class="wf-empty">${state.loading ? "Loading category audit…" : "No category audit loaded."}</div>`; return; }
    const cats = a.categories || [];
    const rows = cats.map((c) => `<tr><td>${esc(c.name)} ${c.in_registry ? "" : `<span class="wf-pill blocked">Not in registry</span>`}</td><td>${c.count}</td><td>${(c.dbs || []).map((d) => `${esc(d.label)} (${d.count})`).join(", ")}</td></tr>`).join("");
    const reqs = state.requests.map((r) => `<div class="wf-item"><div class="wf-item-head"><div>
      <div class="wf-title">#${r.id} · ${esc(r.old_name)} → ${esc(r.new_name)} <span class="wf-pill ${r.status === "pending" ? "task_assigned" : r.status === "applied" ? "open" : "blocked"}">${esc(r.status)}</span></div>
      <div class="wf-meta">Requested by ${esc(r.requested_by_name || r.requested_by_username || "—")}${r.note ? ` · ${esc(r.note)}` : ""}${r.preview ? ` · ${r.preview.product_count || 0} product(s)` : ""}${r.result ? ` · updated ${r.result.updated || 0}` : ""}${r.approved_by ? ` · approved by ${esc(r.approved_by)}` : ""}</div>
      </div>${r.status === "pending" && isAdmin() ? `<div class="wf-actions-row"><button type="button" class="btn primary wf-btn" data-cc-approve="${r.id}">Approve &amp; apply</button><button type="button" class="btn wf-btn" data-cc-reject="${r.id}">Reject</button></div>` : ""}</div></div>`).join("");
    $("#ccBody").innerHTML = `
      <div class="wf-toolbar"><button type="button" class="btn wf-btn" data-cc-refresh>Refresh</button>
        <span class="hint wf-grow">${a.pending_requests || 0} pending request(s) · ${a.missing_registry.length} category used but not in registry · ${a.unused_registry.length} unused registry label(s)</span></div>
      <div class="wf-item"><div class="wf-title">Propose category merge / rename</div>
        <div class="pb-grid">
          <label>Source category (old)<select id="ccOld">${cats.map((c) => `<option value="${esc(c.name)}">${esc(c.name)} (${c.count} product${c.count === 1 ? "" : "s"})</option>`).join("")}</select></label>
          <label>Target category (existing or new)<input id="ccNew" placeholder="e.g. Bread or Deserts"></label>
          <label>Note (why)<input id="ccNote" maxlength="1000" placeholder="Align desktop rename with cloud"></label>
        </div>
        <div class="wf-actions-row"><button type="button" class="btn wf-btn" data-cc-preview-btn>Preview change</button></div>
        <div id="ccFormErr" class="hint"></div></div>
      ${previewHtml()}
      ${(a.near_variants || []).length ? `<div class="wf-item"><div class="wf-title">Similar category names (manual review)</div><div class="wf-meta">${a.near_variants.map((v) => `${esc(v.a)} ↔ ${esc(v.b)} (${esc(v.reason)})`).join(" · ")}</div></div>` : ""}
      <div class="pb-table-wrap"><table class="wf-assign-table"><thead><tr><th>Category</th><th>Products</th><th>Aisles</th></tr></thead><tbody>${rows || `<tr><td colspan="3" class="hint">No categories.</td></tr>`}</tbody></table></div>
      <h3>Approval requests</h3><div class="wf-list">${reqs || `<div class="wf-empty">No category change requests yet.</div>`}</div>`;
  }
  async function syncSession() {
    try { const s = await api("/api/session"); state.session = s && s.authenticated && !s.must_change_password ? s : null; } catch (_) { state.session = null; }
    syncHeader();
  }
  function init() {
    ensureModal();
    window.addEventListener("wf-session", (ev) => { state.session = ev.detail && ev.detail.authenticated ? ev.detail : null; syncHeader(); });
    document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && $("#ccModal") && !$("#ccModal").classList.contains("hidden")) closeModal(); });
    syncSession(); setInterval(() => { if (!state.session) syncSession(); else syncHeader(); }, 2500);
  }
  window.StoreCategoryChanges = { open: openModal, refresh: load };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
