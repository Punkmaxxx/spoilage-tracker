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

const ENTRY_SELECT = `
  SELECT e.*, p.title, p.brand, p.category, p.size, p.source AS product_source
  FROM expirations e
  LEFT JOIN reference_products p ON p.upc = e.upc`;

export function mapEntry(row) {
  return {
    id: Number(row.id),
    upc: row.upc,
    title: row.title || "",
    brand: row.brand || "",
    category: row.category || "",
    size: row.size || "",
    source_db: row.source_db || row.product_source || "",
    expiration_date: row.expiration_date,
    quantity: Number(row.quantity || 0),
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
    report_days: Number.parseInt(env.REPORT_DAYS || "2", 10) || 2,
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
  let expDate, qty;
  try {
    expDate = normalizeDateInput(body.expiration_date, today);
    qty = parseQuantity(body.quantity);
  } catch (err) {
    return apiError("bad_input", err.message, 400);
  }
  const now = nowIso();
  const rev = await nextRev(env);
  const actor = actorLabel(auth);
  const result = await env.DB.prepare(
    `INSERT INTO expirations (upc, expiration_date, quantity, source_db,
                              recorded_at, updated_at, client_key, rev, deleted,
                              created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0, ?, ?)`)
    .bind(upc, expDate, qty, product.source || "", now, now, rev, actor, actor).run();
  const id = result.meta?.last_row_id;
  const entry = await getEntry(env, id);
  await logActivity(env, auth, "add-checkin", {
    target: upc, detail: `checked in ${product.title || upc} · qty ${qty} · expires ${expDate}`,
  });
  const resp = { entry };
  await rememberOp(env, opId, resp);
  return json(resp, 201);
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
  } catch (err) {
    return apiError("bad_input", err.message, 400);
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
  await logActivity(env, auth, "edit-checkin", {
    target: entry.upc, detail: `edited entry #${id}${force ? " (forced)" : ""}: ${keys.join(", ")}` +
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
    `${ENTRY_SELECT} WHERE e.deleted = 0 AND e.expiration_date >= ? AND e.expiration_date <= ?
     ORDER BY e.expiration_date ASC, e.upc ASC, e.id ASC`)
    .bind(today, end).all();
  return (res.results || []).map(mapEntry);
}

export async function handleReport(env, url) {
  const today = todayInTZ(env.STORE_TZ);
  const rawDays = url.searchParams.get("days");
  const days = Math.max(0, Math.min(30,
    Number.parseInt(rawDays ?? env.REPORT_DAYS ?? "2", 10) || 0));
  const entries = await queryReport(env, today, days);
  return json({ today, days, count: entries.length, entries });
}
