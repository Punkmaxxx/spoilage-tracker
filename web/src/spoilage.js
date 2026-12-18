// Spoilage Tracker handlers (expirations + reference lookups); shares D1 with inventory.

import {
  json, apiError, readJson, nowIso, todayInTZ, normalizeDateInput, parseQuantity,
  addDaysIso, nextRev, opIdFrom, findCachedOp, rememberOp,
} from "./util.js";
import { logActivity, actorLabel } from "./users.js";
import {
  changedUpdateFields, detectFieldConflicts, mergeFieldMeta, otherFieldNotices,
  parseFieldMeta,
} from "./fields.js";

export const DEFAULT_REPORT_DAYS = 6; // today + next 6 = 7-day coming week
export const RED_FLAG_DAYS = [3, 4];
export const DEFAULT_RED_FLAG_UNITS = 12;
export const LOCATIONS = ["shelf", "backstock"];

export function normalizeLocation(value, fallback = "backstock") {
  const s = String(value ?? "").trim().toLowerCase();
  if (!s) return fallback;
  if (s === "shelf" || s === "shelves") return "shelf";
  if (s === "backstock" || s === "back stock" || s === "back-stock" || s === "storage") return "backstock";
  throw new Error("Location must be 'shelf' or 'backstock'.");
}

export function redFlagThreshold(env) {
  const n = Number.parseInt(env && env.RED_FLAG_UNITS != null ? env.RED_FLAG_UNITS : "", 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_RED_FLAG_UNITS;
}

function daysFromToday(today, iso) {
  const a = Date.parse(`${today}T00:00:00Z`);
  const b = Date.parse(`${String(iso || "").slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86400000);
}

export function redFlagItems(entries, today, threshold = DEFAULT_RED_FLAG_UNITS) {
  const min = Number(threshold) > 0 ? Number(threshold) : DEFAULT_RED_FLAG_UNITS;
  const grouped = new Map();
  for (const e of entries || []) {
    const qty = e.remaining_quantity != null
      ? Math.max(0, Number(e.remaining_quantity) || 0)
      : Math.max(0, Number(e.quantity || 0) - Number(e.thrown_away || 0));
    if (qty <= 0) continue;
    const offset = e.days_until != null && Number.isFinite(Number(e.days_until))
      ? Number(e.days_until) : daysFromToday(today, e.expiration_date);
    if (!RED_FLAG_DAYS.includes(offset)) continue;
    const upc = String(e.upc || "");
    if (!upc) continue;
    let item = grouped.get(upc);
    if (!item) {
      item = {
        upc, title: e.title || "", brand: e.brand || "", source_db: e.source_db || "",
        units: 0, dates: new Set(), days: new Set(),
      };
      grouped.set(upc, item);
    }
    if (!item.title && e.title) item.title = e.title;
    if (!item.brand && e.brand) item.brand = e.brand;
    if (!item.source_db && e.source_db) item.source_db = e.source_db;
    item.units += qty;
    if (e.expiration_date) item.dates.add(e.expiration_date);
    item.days.add(offset);
  }
  const out = [];
  for (const item of grouped.values()) {
    if (item.units < min) continue;
    out.push({
      ...item,
      dates: [...item.dates].sort(),
      days: [...item.days].sort((a, b) => a - b),
    });
  }
  out.sort((a, b) => b.units - a.units
    || String(a.title || "").toLowerCase().localeCompare(String(b.title || "").toLowerCase())
    || a.upc.localeCompare(b.upc));
  return out;
}

export function redFlagLines(flags) {
  return (flags || []).map((f) => {
    const title = f.title || "(unknown product)";
    const extra = [f.brand, f.source_db].filter(Boolean).map(String);
    const dates = (f.dates || []).join(", ");
    let line = `🚩 RED FLAG — plan a sale: ${title} — ${f.units} units expiring in 3–4 days — UPC ${f.upc}`;
    if (dates) line += ` (${dates})`;
    if (extra.length) line += " · " + extra.join(" · ");
    return line;
  });
}

const ENTRY_SELECT = `
  SELECT e.*, p.title, p.brand, p.category, p.size, p.source AS product_source
  FROM expirations e
  LEFT JOIN reference_products p ON p.upc = e.upc`;

export function mapEntry(row) {
  const quantity = Number(row.quantity || 0);
  const thrownAway = Number(row.thrown_away || 0);
  return {
    id: Number(row.id),
    upc: row.upc,
    title: row.title || "",
    brand: row.brand || "",
    category: row.category || "",
    size: row.size || "",
    source_db: row.source_db || row.product_source || "",
    location: normalizeLocation(row.location || "backstock"),
    entry_mode: row.entry_mode || "delivery",
    thrown_away: thrownAway,
    remaining_quantity: Math.max(0, quantity - thrownAway),
    expiration_date: row.expiration_date,
    quantity,
    recorded_at: row.recorded_at || "",
    updated_at: row.updated_at || "",
    rev: Number(row.rev || 0),
    created_by: row.created_by || "",
    updated_by: row.updated_by || "",
    field_updates: parseFieldMeta(row.field_updates),
  };
}

async function getEntry(env, id) {
  const row = await env.DB.prepare(`${ENTRY_SELECT} WHERE e.id = ? AND e.deleted = 0`)
    .bind(Number(id)).first();
  return row ? mapEntry(row) : null;
}

export async function handleMeta(env) {
  const res = await env.DB.prepare(
    `SELECT source, COUNT(*) AS count, MIN(sort_order) AS ord
     FROM reference_products
     GROUP BY source
     ORDER BY ord, source`).all();
  const labels = (res.results || []).map((r) => ({
    label: r.source || "", count: Number(r.count || 0),
  }));
  return json({
    today: todayInTZ(env.STORE_TZ),
    tz: env.STORE_TZ || "America/New_York",
    labels,
    product_count: labels.reduce((a, b) => a + b.count, 0),
    report_days: (() => {
      const n = Number.parseInt(env.REPORT_DAYS ?? "", 10);
      return Number.isFinite(n) ? n : DEFAULT_REPORT_DAYS;
    })(),
    red_flag_units: redFlagThreshold(env),
    red_flag_days: RED_FLAG_DAYS,
  });
}

export async function handleListEntries(env, url) {
  const source = (url.searchParams.get("source") || "").trim();
  let sql = `${ENTRY_SELECT} WHERE e.deleted = 0`;
  const params = [];
  if (source) {
    sql += " AND COALESCE(NULLIF(e.source_db, ''), p.source, '') = ?";
    params.push(source);
  }
  sql += " ORDER BY e.expiration_date ASC, e.id ASC";
  const res = await env.DB.prepare(sql).bind(...params).all();
  return json({
    today: todayInTZ(env.STORE_TZ),
    entries: (res.results || []).map(mapEntry),
  });
}

export async function handleCatalog(env) {
  const res = await env.DB.prepare(
    "SELECT upc, title, brand, category, size, source FROM reference_products ORDER BY source, title COLLATE NOCASE, upc"
  ).all();
  return json({ products: res.results || [] });
}

export async function handleProductLookup(env, upc) {
  if (!upc) return apiError("bad_upc", "No UPC given.", 400);
  const row = await env.DB.prepare(
    "SELECT upc, title, brand, category, size, source FROM reference_products WHERE upc = ?"
  ).bind(upc).first();
  if (!row) return apiError("not_found", "UPC/EAN is not in the reference database.", 404);
  return json({ product: row });
}

export async function handleCreateEntry(request, env, auth = null) {
  const body = await readJson(request);
  if (!body) return apiError("bad_request", "Invalid JSON body.", 400);
  const opId = opIdFrom(request, body);
  const cached = await findCachedOp(env, opId);
  if (cached) return json(cached, 200);

  const upc = String(body.upc ?? "").trim();
  if (!upc || !/^\d+$/.test(upc)) {
    return apiError("bad_upc", "UPC/EAN must contain digits only.", 400);
  }
  const product = await env.DB.prepare(
    "SELECT upc, title, brand, category, size, source FROM reference_products WHERE upc = ?"
  ).bind(upc).first();
  if (!product) {
    return apiError("not_in_reference", "UPC/EAN is not in the reference database.", 404);
  }
  const today = todayInTZ(env.STORE_TZ);
  let expDate, qty, location, thrownAway;
  try {
    expDate = normalizeDateInput(body.expiration_date, today);
    qty = parseQuantity(body.quantity);
    location = normalizeLocation(body.location);
    thrownAway = body.thrown_away !== undefined && body.thrown_away !== null
      ? parseQuantity(body.thrown_away) : 0;
    if (thrownAway > qty) throw new Error(`Thrown away units cannot exceed the entry's units (${qty}).`);
  } catch (err) {
    return apiError("bad_input", err.message, 400);
  }
  const now = nowIso();
  const rev = await nextRev(env);
  const actor = actorLabel(auth);
  const result = await env.DB.prepare(
    `INSERT INTO expirations (upc, expiration_date, quantity, source_db, location,
                              entry_mode, thrown_away, recorded_at, updated_at, client_key,
                              rev, deleted, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, 'delivery', ?, ?, ?, NULL, ?, 0, ?, ?)`)
    .bind(upc, expDate, qty, product.source || "", location, thrownAway,
      now, now, rev, actor, actor).run();
  const id = result.meta?.last_row_id;
  const entry = await getEntry(env, id);
  await logActivity(env, auth, "add-checkin", {
    target: upc, detail: `checked in ${product.title || upc} · qty ${qty} · expires ${expDate} · ${location}`
      + (thrownAway > 0 ? ` · ${thrownAway} thrown away` : ""),
  });
  const resp = { entry };
  await rememberOp(env, opId, resp);
  return json(resp, 201);
}

export async function handleInventoryCheck(request, env, auth = null) {
  const body = await readJson(request);
  if (!body) return apiError("bad_request", "Invalid JSON body.", 400);
  const opId = opIdFrom(request, body);
  const cached = await findCachedOp(env, opId);
  if (cached) return json(cached, 200);

  const upc = String(body.upc ?? "").trim();
  if (!upc || !/^\d+$/.test(upc)) {
    return apiError("bad_upc", "UPC/EAN must contain digits only.", 400);
  }
  const product = await env.DB.prepare(
    "SELECT upc, title, brand, category, size, source FROM reference_products WHERE upc = ?"
  ).bind(upc).first();
  if (!product) {
    return apiError("not_in_reference", "UPC/EAN is not in the reference database.", 404);
  }
  const today = todayInTZ(env.STORE_TZ);
  let location;
  try {
    location = normalizeLocation(body.location);
  } catch (err) {
    return apiError("bad_input", err.message, 400);
  }
  if (!Array.isArray(body.lots)) {
    return apiError("bad_input", "Expected a lots array of expiration date + unit count.", 400);
  }
  if (body.lots.length > 200) {
    return apiError("bad_input", "Too many lots in one inventory check (max 200).", 400);
  }
  const lots = [];
  try {
    for (const lot of body.lots) {
      if (!lot || typeof lot !== "object") throw new Error("Each lot must be an object.");
      const expDate = normalizeDateInput(lot.expiration_date, today);
      const qty = parseQuantity(lot.quantity);
      if (qty > 0) lots.push({ expiration_date: expDate, quantity: qty });
    }
  } catch (err) {
    return apiError("bad_input", err.message, 400);
  }
  lots.sort((a, b) => a.expiration_date.localeCompare(b.expiration_date));

  const now = nowIso();
  const rev = await nextRev(env);
  const actor = actorLabel(auth);
  const stmts = [
    env.DB.prepare(
      `UPDATE expirations SET deleted = 1, rev = ?, updated_at = ?, updated_by = ?
       WHERE upc = ? AND deleted = 0
         AND (location = ? OR (location = '' AND ? = 'backstock'))`
    ).bind(rev, now, actor, upc, location, location),
  ];
  for (const lot of lots) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO expirations (upc, expiration_date, quantity, source_db, location,
                                entry_mode, thrown_away, recorded_at, updated_at, client_key, rev,
                                deleted, created_by, updated_by, field_updates)
        VALUES (?, ?, ?, ?, ?, 'inventory', 0, ?, ?, NULL, ?, 0, ?, ?, '{}')`
        ).bind(upc, lot.expiration_date, lot.quantity, product.source || "", location,
        now, now, rev, actor, actor),
    );
  }
  await env.DB.batch(stmts);

  const res = await env.DB.prepare(
    `${ENTRY_SELECT} WHERE e.upc = ? AND e.deleted = 0
     ORDER BY e.expiration_date ASC, e.id ASC`
  ).bind(upc).all();
  const entries = (res.results || []).map(mapEntry);
  const units = lots.reduce((sum, lot) => sum + lot.quantity, 0);
  await logActivity(env, auth, "inventory-check", {
    target: upc,
    detail: `inventory check (${location}): ${product.title || upc} · stock ${units} unit(s) across ${lots.length} lot(s)`,
  });
  const resp = {
    ok: true, upc, location, units, lots: lots.length,
    product_source: product.source || "", entries,
  };
  await rememberOp(env, opId, resp);
  return json(resp);
}

export async function handleUpdateEntry(request, env, id, auth = null) {
  const existing = await getEntry(env, id);
  if (!existing) return apiError("not_found", "Entry not found.", 404);
  const body = await readJson(request);
  if (!body) return apiError("bad_request", "Invalid JSON body.", 400);
  const opId = opIdFrom(request, body);
  const cached = await findCachedOp(env, opId);
  if (cached) return json(cached, 200);
  const force = body.force === true;
  const hasBaseRev = body.base_rev !== undefined && body.base_rev !== null && body.base_rev !== "";
  let baseRev = 0;
  if (hasBaseRev) {
    baseRev = Number(body.base_rev);
    if (!Number.isInteger(baseRev) || baseRev < 0) return apiError("bad_input", "Invalid base revision.", 400);
  }
  const baseFields = body.base_fields && typeof body.base_fields === "object" && !Array.isArray(body.base_fields)
    ? body.base_fields : null;

  const updates = {};
  const today = todayInTZ(env.STORE_TZ);
  try {
    if (body.expiration_date !== undefined) {
      updates.expiration_date = normalizeDateInput(body.expiration_date, today);
    }
    if (body.quantity !== undefined) updates.quantity = parseQuantity(body.quantity);
    if (body.location !== undefined) updates.location = normalizeLocation(body.location);
    if (body.thrown_away !== undefined) updates.thrown_away = parseQuantity(body.thrown_away);
  } catch (err) {
    return apiError("bad_input", err.message, 400);
  }
  const nextQty = updates.quantity !== undefined ? updates.quantity : Number(existing.quantity || 0);
  const nextThrown = updates.thrown_away !== undefined
    ? updates.thrown_away : Number(existing.thrown_away || 0);
  if (nextThrown > nextQty) {
    return apiError("bad_input",
      `Thrown away units cannot exceed the entry's units (${nextQty}).`, 400);
  }
  const keys = Object.keys(updates);
  if (!keys.length) return apiError("bad_input", "Nothing to update.", 400);

  const actor = actorLabel(auth);
  const now = nowIso();
  const currentRev = Number(existing.rev || 0);
  if (!force) {
    if (baseFields) {
      const conflicts = detectFieldConflicts({
        updates, baseFields, existing,
        meta: parseFieldMeta(existing.field_updates),
        fallbackActor: existing.updated_by || "",
        fallbackAt: existing.updated_at || "",
      });
      if (conflicts.length) {
        const labels = conflicts.map((c) =>
          `${c.label} (yours ${JSON.stringify(c.base_value)}, now ${JSON.stringify(c.current_value)}` +
          `${c.updated_by ? ` by ${c.updated_by}` : ""})`).join("; ");
        const first = conflicts[0];
        return json({
          error: "conflict",
          message: `Entry #${id}: ${conflicts.length} field(s) changed on another device — ${labels}.`,
          entry: existing,
          conflicts,
          conflict: { id: Number(id), expected_rev: hasBaseRev ? baseRev : currentRev, current_rev: currentRev,
                      updated_by: first.updated_by || existing.updated_by || "",
                      updated_at: first.updated_at || existing.updated_at || "" },
        }, 409);
      }
    } else if (hasBaseRev && currentRev !== baseRev) {
      const who = existing.updated_by ? ` by ${existing.updated_by}` : "";
      return json({
        error: "conflict",
        message: `Entry #${id} was edited${who} on another device.`,
        entry: existing,
        conflict: { id: Number(id), expected_rev: baseRev, current_rev: currentRev,
                    updated_by: existing.updated_by || "", updated_at: existing.updated_at || "" },
      }, 409);
    }
  }

  const rev = await nextRev(env);
  const changedFields = changedUpdateFields(existing, updates);
  updates.updated_at = now;
  updates.updated_by = actor;
  updates.rev = rev;
  updates.field_updates = mergeFieldMeta(existing.field_updates, changedFields, actor, now, rev);
  const sets = Object.keys(updates).map((k) => `${k} = ?`).join(", ");
  await env.DB.prepare(`UPDATE expirations SET ${sets} WHERE id = ? AND deleted = 0`)
    .bind(...Object.values(updates), Number(id)).run();
  const entry = await getEntry(env, id);
  const notices = (!force && hasBaseRev)
    ? otherFieldNotices(existing.field_updates, baseRev, keys) : [];
  const onlyThrown = keys.length === 1 && keys[0] === "thrown_away";
  const action = onlyThrown ? "throw-away" : "edit-checkin";
  const editDetail = onlyThrown
    ? (updates.thrown_away > 0
      ? `marked entry #${id} thrown away: ${updates.thrown_away} unit(s)`
      : `cleared thrown-away mark for entry #${id}`)
    : `edited entry #${id}${force ? " (forced)" : ""}: ${keys.join(", ")}`;
  await logActivity(env, auth, action, {
    target: entry.upc, detail: editDetail +
      (notices.length ? ` · also changed elsewhere: ${notices.map((n) => `${n.label}${n.updated_by ? ` by ${n.updated_by}` : ""}`).join(", ")}` : ""),
  });
  const resp = { entry };
  if (notices.length) resp.notices = notices;
  await rememberOp(env, opId, resp);
  return json(resp);
}

export async function handleDeleteEntry(request, env, id, auth = null) {
  const existing = await getEntry(env, id);
  if (!existing) return apiError("not_found", "Entry not found.", 404);
  const body = await readJson(request) || {};
  const opId = opIdFrom(request, body);
  const cached = await findCachedOp(env, opId);
  if (cached) return json(cached, 200);
  const force = body.force === true;
  const hasBaseRev = body.base_rev !== undefined && body.base_rev !== null && body.base_rev !== "";
  if (hasBaseRev && !force) {
    const baseRev = Number(body.base_rev);
    if (!Number.isInteger(baseRev) || baseRev < 0) return apiError("bad_input", "Invalid base revision.", 400);
    const currentRev = Number(existing.rev || 0);
    if (currentRev !== baseRev) {
      const who = existing.updated_by ? ` by ${existing.updated_by}` : "";
      return json({
        error: "conflict",
        message: `Entry #${id} was edited${who} on another device.`,
        entry: existing,
        conflict: { id: Number(id), expected_rev: baseRev, current_rev: currentRev,
                    updated_by: existing.updated_by || "", updated_at: existing.updated_at || "" },
      }, 409);
    }
  }

  const rev = await nextRev(env);
  const now = nowIso();
  await env.DB.prepare(
    "UPDATE expirations SET deleted = 1, rev = ?, updated_at = ?, updated_by = ? WHERE id = ?"
  ).bind(rev, now, actorLabel(auth), Number(id)).run();
  await logActivity(env, auth, "delete-checkin", {
    target: existing.upc, detail: `deleted entry #${id}${force ? " (forced)" : ""}`,
  });
  const resp = { ok: true, id: Number(id) };
  await rememberOp(env, opId, resp);
  return json(resp);
}

export async function queryReport(env, today, days) {
  const end = addDaysIso(today, days);
  const res = await env.DB.prepare(
    `${ENTRY_SELECT}
     WHERE e.deleted = 0 AND e.expiration_date >= ? AND e.expiration_date <= ?
       AND (e.quantity - COALESCE(e.thrown_away, 0)) > 0
     ORDER BY e.expiration_date ASC, e.upc ASC, e.id ASC`)
    .bind(today, end).all();
  return (res.results || []).map(mapEntry);
}

export async function handleReport(env, url) {
  const today = todayInTZ(env.STORE_TZ);
  const rawDays = url.searchParams.get("days");
  const defaultDays = Number.parseInt(env.REPORT_DAYS ?? "", 10);
  const fallback = Number.isFinite(defaultDays) ? defaultDays : DEFAULT_REPORT_DAYS;
  const parsed = rawDays == null ? fallback : Number.parseInt(rawDays, 10);
  const days = Math.max(0, Math.min(30, Number.isFinite(parsed) ? parsed : fallback));
  const entries = await queryReport(env, today, days);
  const threshold = redFlagThreshold(env);
  const redFlags = redFlagItems(entries, today, threshold);
  return json({
    today, days, count: entries.length, entries,
    red_flags: redFlags, red_flag_units: threshold, red_flag_days: RED_FLAG_DAYS,
  });
}
