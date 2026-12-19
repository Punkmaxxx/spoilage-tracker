// Inventory product handlers: scan, edit, delete, re-lookup.

import {
  json, apiError, readJson, nowIso, nextRev, ensureSyncRev, opIdFrom,
  findCachedOp, rememberOp,
} from "./util.js";
import { lookupProduct } from "./lookup.js";
import { mapProduct, loadCategories } from "./inventory.js";
import {
  changedUpdateFields, detectFieldConflicts, mergeFieldMeta, otherFieldNotices,
  parseFieldMeta,
} from "./fields.js";
import { logActivity, actorLabel } from "./users.js";

const TEXT_FIELDS = [
  "title", "brand", "vendor", "description", "category", "gpc_category",
  "size", "image_url", "allergens", "ingredients", "nutriments",
];
const PRICE_FIELDS = ["srp", "cost"];
const QTY_FIELDS = ["shelf_stock", "back_stock", "quantity_on_hand"];
const STOCK_EDITABLE_FIELDS = new Set(["quantity_on_hand", "shelf_stock", "back_stock"]);
const EDITABLE_FIELDS = [
  ...TEXT_FIELDS, ...PRICE_FIELDS, ...QTY_FIELDS,
];

function infoUpdateSets(info, source, now, rev, existingRow = null, actor = "Online lookup") {
  const sets = [];
  const params = [];
  const updates = {};
  for (const f of TEXT_FIELDS) {
    const v = info ? info[f] : "";
    if (v) { sets.push(`${f} = ?`); params.push(String(v)); updates[f] = String(v); }
  }
  for (const f of PRICE_FIELDS) {
    const v = info ? info[f] : null;
    if (v !== null && v !== undefined && Number.isFinite(Number(v))) {
      sets.push(`${f} = ?`); params.push(Number(v)); updates[f] = Number(v);
    }
  }
  if (existingRow) {
    const changed = changedUpdateFields(existingRow, updates);
    if (changed.length) {
      sets.push("field_updates = ?");
      params.push(mergeFieldMeta(existingRow.field_updates, changed, actor, now, rev));
    }
  }
  sets.push("lookup_status = ?"); params.push("found");
  sets.push("lookup_sources = ?"); params.push(source || "");
  sets.push("updated_at = ?"); params.push(now);
  sets.push("rev = ?"); params.push(rev);
  return { sets, params };
}

async function getDatabase(env, slug) {
  return env.DB.prepare(
    "SELECT * FROM inventory_databases WHERE slug = ? AND deleted = 0"
  ).bind(String(slug || "")).first();
}

async function getProductRow(env, dbSlug, upc) {
  return env.DB.prepare(
    "SELECT * FROM inventory_products WHERE db_slug = ? AND upc = ? AND deleted = 0"
  ).bind(dbSlug, upc).first();
}

function scanConflict(message, row, dbSlug, upc, baseRev) {
  return json({
    error: "conflict",
    message,
    product: mapProduct(row),
    conflict: {
      db_slug: dbSlug, upc, expected_rev: baseRev,
      current_rev: Number(row.rev || 0),
      updated_by: row.updated_by || "",
      updated_at: row.updated_at || "",
    },
  }, 409);
}

export async function handleScan(request, env, auth = null) {
  const body = await readJson(request);
  if (!body) return apiError("bad_request", "Invalid JSON body.", 400);
  const role = auth ? auth.role : "admin";
  const auditMode = body.audit === true;
  const force = body.force === true;
  if (role === "readonly" && (!auditMode || force)) {
    return apiError("forbidden", "Read-only users can only read/export (audit catalog mode is the sole write exception).", 403);
  }
  const opId = opIdFrom(request, body);
  const cached = await findCachedOp(env, opId);
  if (cached) return json(cached, 200);

  const dbSlug = String(body.db || "").trim();
  const upc = String(body.upc || "").trim();
  const db = await getDatabase(env, dbSlug);
  if (!db) return apiError("not_found", "Database not found.", 404);
  if (!/^\d{4,24}$/.test(upc)) {
    return apiError("bad_upc", "UPC/EAN must be 4-24 digits.", 400);
  }
  let delta = 1;
  if (body.quantity_delta !== undefined) {
    delta = Number(body.quantity_delta);
    if (!Number.isInteger(delta) || delta < 1 || delta > 100000) {
      return apiError("bad_input", "Invalid quantity delta.", 400);
    }
  }
  const hasBaseRev = body.base_rev !== undefined && body.base_rev !== null && body.base_rev !== "";
  let baseRev = 0;
  if (hasBaseRev) {
    baseRev = Number(body.base_rev);
    if (!Number.isInteger(baseRev) || baseRev < 0) {
      return apiError("bad_input", "Invalid base revision.", 400);
    }
  }
  const existing = await env.DB.prepare(
    "SELECT * FROM inventory_products WHERE db_slug = ? AND upc = ?"
  ).bind(dbSlug, upc).first();

  // Optimistic concurrency: clients send the rev they last saw (0 for a UPC
  // they don't know yet). If another employee added/edited the row in the
  // meantime, return 409 with the current product so the client can prompt:
  // "edited/added elsewhere" -> force this add/edit or keep existing data.
  if (hasBaseRev && !force && existing && Number(existing.deleted || 0) === 0) {
    const currentRev = Number(existing.rev || 0);
    if (currentRev !== baseRev) {
      const who = existing.updated_by ? ` by ${existing.updated_by}` : "";
      return scanConflict(
        `${upc} was already added/edited${who} on another device.`, existing,
        dbSlug, upc, baseRev);
    }
  }
  if (auditMode && !force && existing && Number(existing.deleted || 0) === 0) {
    // Audit catalog mode: existing active UPCs are ignored completely (no
    // quantity change, no timestamp bump, no lookup).
    const resp = {
      product: mapProduct(existing),
      lookup: { queued: false, attempted: false, found: existing.lookup_status === "found", source: "", had_error: false },
      audit: { ignored: true, added: false },
    };
    await rememberOp(env, opId, resp);
    return json(resp);
  }

  const actor = actorLabel(auth);
  const now = nowIso();
  const rev = await nextRev(env);
  const cols = ["db_slug", "upc", ...TEXT_FIELDS, ...PRICE_FIELDS, ...QTY_FIELDS,
    "lookup_status", "lookup_sources",
    "last_scanned_at", "created_at", "updated_at",
    "created_by", "updated_by", "rev", "deleted"];
  const placeholders = cols.map(() => "?").join(", ");
  const values = [
    dbSlug, upc, ...Array(TEXT_FIELDS.length).fill(""),
    null, null, delta, 0, delta,
    "not_found", "",
    now, now, now, actor, actor, rev, 0,
  ];
  const auditConditional = auditMode && !force;
  if (auditConditional) {
    // Add only when absent or previously deleted; an active row appearing
    // concurrently leaves it untouched and reports audit-ignored.
    const up = await env.DB.prepare(
      `INSERT INTO inventory_products (${cols.join(", ")}) VALUES (${placeholders})
       ON CONFLICT(db_slug, upc) DO UPDATE SET
         quantity_on_hand = excluded.quantity_on_hand,
         shelf_stock = excluded.shelf_stock,
         back_stock = excluded.back_stock,
         last_scanned_at = excluded.last_scanned_at,
         updated_at = excluded.updated_at,
         created_by = CASE WHEN inventory_products.deleted = 1 THEN excluded.created_by ELSE inventory_products.created_by END,
         updated_by = excluded.updated_by,
         rev = MAX(inventory_products.rev + 1, excluded.rev),
         deleted = 0
       WHERE inventory_products.deleted = 1`
    ).bind(...values).run();
    if (!Number(up.meta?.changes || 0)) {
      const rowNow = await env.DB.prepare(
        "SELECT * FROM inventory_products WHERE db_slug = ? AND upc = ?"
      ).bind(dbSlug, upc).first();
      const resp = {
        product: mapProduct(rowNow),
        lookup: { queued: false, attempted: false, found: rowNow && rowNow.lookup_status === "found", source: "", had_error: false },
        audit: { ignored: true, added: false },
      };
      await rememberOp(env, opId, resp);
      return json(resp);
    }
  } else {
    await env.DB.prepare(
      `INSERT INTO inventory_products (${cols.join(", ")}) VALUES (${placeholders})
       ON CONFLICT(db_slug, upc) DO UPDATE SET
         quantity_on_hand = CASE WHEN inventory_products.deleted = 1 THEN excluded.quantity_on_hand ELSE inventory_products.quantity_on_hand + excluded.quantity_on_hand END,
         shelf_stock = CASE WHEN inventory_products.deleted = 1 THEN excluded.shelf_stock ELSE inventory_products.shelf_stock + excluded.shelf_stock END,
         back_stock = CASE WHEN inventory_products.deleted = 1 THEN excluded.back_stock ELSE inventory_products.back_stock END,
         last_scanned_at = excluded.last_scanned_at,
         updated_at = excluded.updated_at,
         created_by = CASE WHEN inventory_products.deleted = 1 THEN excluded.created_by ELSE inventory_products.created_by END,
         updated_by = excluded.updated_by,
         rev = MAX(inventory_products.rev + 1, excluded.rev),
         deleted = 0`
    ).bind(...values).run();
  }

  const finalRow = await env.DB.prepare(
    "SELECT * FROM inventory_products WHERE db_slug = ? AND upc = ?"
  ).bind(dbSlug, upc).first();
  if (finalRow && Number(finalRow.rev || 0) > rev) {
    await ensureSyncRev(env, finalRow.rev);
  }
  const needLookup = !finalRow || finalRow.lookup_status !== "found";
  const lookup = { queued: false, attempted: false, found: false, source: "", had_error: false };
  if (needLookup) {
    const qres = await env.DB.prepare(
      `INSERT OR IGNORE INTO inventory_lookup_queue
         (db_slug, upc, state, queued_at) VALUES (?, ?, 'queued', ?)`
    ).bind(dbSlug, upc, now).run();
    lookup.queued = true;
    if (Number(qres.meta?.changes || 0) > 0) lookup.enqueued = true;
  }
  await logActivity(env, auth, auditMode && !force ? "audit-scan" : (force ? "scan-forced" : "scan"), {
    db_slug: dbSlug, target: upc,
    detail: `scanned ${upc} (qty ${finalRow ? finalRow.quantity_on_hand : delta})`,
  });
  const resp = { product: mapProduct(finalRow), lookup };
  if (auditMode) resp.audit = { ignored: false, added: true, forced: force };
  await rememberOp(env, opId, resp);
  return json(resp);
}

export async function handleUpdateProduct(request, env, upc, url, auth = null) {
  const body = await readJson(request);
  if (!body) return apiError("bad_request", "Invalid JSON body.", 400);
  const role = auth ? auth.role : "admin";
  if (role === "readonly") {
    return apiError("forbidden", "Read-only users cannot edit.", 403);
  }
  const suppliedEditable = EDITABLE_FIELDS.filter((key) => key in body);
  if (role === "staff" && suppliedEditable.some((key) => !STOCK_EDITABLE_FIELDS.has(key))) {
    return apiError("forbidden", "Staff can amend inventory quantities only (quantity on hand, shelf stock, back stock), not product metadata.", 403);
  }
  const dbSlug = url.searchParams.get("db") || body.db || "";
  let existing = await getProductRow(env, dbSlug, upc);
  if (!existing) return apiError("not_found", "Product not found.", 404);
  const opId = opIdFrom(request, body);
  const cached = await findCachedOp(env, opId);
  if (cached) return json(cached, 200);

  const force = body.force === true;
  const hasBaseRev = body.base_rev !== undefined && body.base_rev !== null && body.base_rev !== "";
  let baseRev = 0;
  if (hasBaseRev) {
    baseRev = Number(body.base_rev);
    if (!Number.isInteger(baseRev) || baseRev < 0) {
      return apiError("bad_input", "Invalid base revision.", 400);
    }
  }
  const baseFields = body.base_fields && typeof body.base_fields === "object" && !Array.isArray(body.base_fields)
    ? body.base_fields : null;

  const cats = await loadCategories(env);
  const updates = {};
  for (const key of EDITABLE_FIELDS) {
    if (!(key in body)) continue;
    if (PRICE_FIELDS.includes(key)) {
      const raw = body[key];
      if (raw === null || raw === undefined || String(raw).trim() === "") {
        updates[key] = null;
      } else {
        const n = Number(raw);
        const label = key === "srp" ? "SRP" : "Cost";
        if (!Number.isFinite(n)) {
          return apiError("bad_input", `${label} must be a number.`, 400);
        }
        if (n < 0) return apiError("bad_input", `${label} cannot be negative.`, 400);
        updates[key] = n;
      }
    } else if (QTY_FIELDS.includes(key)) {
      const qraw = String(body[key] ?? "").trim();
      const label = key === "quantity_on_hand" ? "Quantity on hand"
        : (key === "shelf_stock" ? "Shelf stock" : "Back stock");
      if (qraw === "" && key !== "quantity_on_hand") {
        updates[key] = 0;
        continue;
      }
      if (!/^\d+$/.test(qraw)) {
        return apiError("bad_input", `${label} must be a whole number (0 or more).`, 400);
      }
      const q = Number(qraw);
      if (!Number.isSafeInteger(q) || q > 100000000) {
        return apiError("bad_input", `${label} is too large.`, 400);
      }
      updates[key] = q;
    } else {
      let sv = body[key] === null || body[key] === undefined ? "" : String(body[key]);
      if (key === "category") {
        if (sv.trim()) {
          const match = cats.find((c) => c.toLowerCase() === sv.trim().toLowerCase());
          if (!match) return apiError("bad_input", "Choose a category from the preset list.", 400);
          sv = match;
        } else {
          sv = "";
        }
      }
      updates[key] = sv;
    }
  }
  if (!Object.keys(updates).length) return apiError("bad_input", "Nothing to update.", 400);

  const actor = actorLabel(auth);
  let finalRow = null;
  let applied = false;
  // Optimistic compare-and-swap retry: if another request writes this row
  // between our read and UPDATE, re-read and re-evaluate conflicts so
  // same-field edits get a prompt and different-field edits merge cleanly.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt > 0) {
      existing = await getProductRow(env, dbSlug, upc);
      if (!existing) return apiError("not_found", "Product not found.", 404);
    }
    const now = nowIso();
    const meta = parseFieldMeta(existing.field_updates);
    const currentRev = Number(existing.rev || 0);
    if (!force) {
      if (baseFields) {
        // Per-field concurrency: only fields the client edited whose current
        // stored value differs from the client's baseline conflict; unrelated
        // field edits elsewhere merge cleanly.
        const conflicts = detectFieldConflicts({
          updates, baseFields, existing, meta,
          fallbackActor: existing.updated_by || "",
          fallbackAt: existing.updated_at || "",
        });
        if (conflicts.length) {
          const labels = conflicts.map((c) =>
            `${c.label} (yours ${JSON.stringify(c.base_value)}, now ${JSON.stringify(c.current_value)}` +
            `${c.updated_by ? ` by ${c.updated_by}` : ""})`).join("; ");
          const first = conflicts[0];
          const who = first.updated_by || existing.updated_by || "";
          return json({
            error: "conflict",
            message: `${upc}: ${conflicts.length} field(s) changed on another device — ${labels}.`,
            product: mapProduct(existing),
            conflicts,
            conflict: {
              db_slug: dbSlug, upc,
              expected_rev: hasBaseRev ? baseRev : currentRev,
              current_rev: currentRev,
              updated_by: who,
              updated_at: first.updated_at || existing.updated_at || "",
            },
          }, 409);
        }
      } else if (hasBaseRev && currentRev !== baseRev) {
        // Legacy whole-row revision check (older clients that omit base_fields).
        const who = existing.updated_by ? ` by ${existing.updated_by}` : "";
        return json({
          error: "conflict",
          message: `${upc} was edited${who} on another device.`,
          product: mapProduct(existing),
          conflict: {
            db_slug: dbSlug, upc, expected_rev: baseRev, current_rev: currentRev,
            updated_by: existing.updated_by || "", updated_at: existing.updated_at || "",
          },
        }, 409);
      }
    }

    const rev = await nextRev(env);
    const changedFields = changedUpdateFields(existing, updates);
    const write = {
      ...updates,
      updated_at: now,
      updated_by: actor,
      rev,
      field_updates: mergeFieldMeta(existing.field_updates, changedFields, actor, now, rev),
    };
    const sets = Object.keys(write).map((k) => `${k} = ?`).join(", ");
    const res = await env.DB.prepare(
      `UPDATE inventory_products SET ${sets} WHERE db_slug = ? AND upc = ? AND deleted = 0 AND rev = ?`
    ).bind(...Object.values(write), dbSlug, upc, currentRev).run();
    if (Number(res.meta?.changes || 0) > 0) {
      finalRow = await env.DB.prepare(
        "SELECT * FROM inventory_products WHERE db_slug = ? AND upc = ?"
      ).bind(dbSlug, upc).first();
      applied = true;
      break;
    }
  }
  if (!applied || !finalRow) {
    const latest = await getProductRow(env, dbSlug, upc);
    if (!latest) return apiError("not_found", "Product not found.", 404);
    return json({
      error: "conflict",
      message: `${upc} changed on another device while saving — reload and try again.`,
      product: mapProduct(latest),
      conflict: {
        db_slug: dbSlug, upc, expected_rev: baseRev,
        current_rev: Number(latest.rev || 0),
        updated_by: latest.updated_by || "", updated_at: latest.updated_at || "",
      },
    }, 409);
  }
  const action = suppliedEditable.length === 1 && suppliedEditable[0] === "quantity_on_hand"
    ? "amend-quantity" : "edit-product";
  const notices = (!force && hasBaseRev)
    ? otherFieldNotices(existing.field_updates, baseRev, suppliedEditable) : [];
  const noticeText = notices.length
    ? ` · also changed elsewhere: ${notices.map((n) => `${n.label}${n.updated_by ? ` by ${n.updated_by}` : ""}`).join(", ")}`
    : "";
  await logActivity(env, auth, action, {
    db_slug: dbSlug, target: upc,
    detail: `${action === "amend-quantity" ? "quantity → " + updates.quantity_on_hand : "edited fields: " + suppliedEditable.join(", ")}${force ? " (forced)" : ""}${noticeText}`,
  });
  const resp = { product: mapProduct(finalRow) };
  if (notices.length) resp.notices = notices;
  await rememberOp(env, opId, resp);
  return json(resp);
}

export async function handleDeleteProduct(request, env, upc, url, auth = null) {
  const body = (await readJson(request)) || {};
  const dbSlug = url.searchParams.get("db") || body.db || "";
  const existing = await getProductRow(env, dbSlug, upc);
  if (!existing) return apiError("not_found", "Product not found.", 404);
  const opId = opIdFrom(request, body);
  const cached = await findCachedOp(env, opId);
  if (cached) return json(cached, 200);
  const force = body.force === true;
  const hasBaseRev = body.base_rev !== undefined && body.base_rev !== null && body.base_rev !== "";
  if (hasBaseRev && !force) {
    const baseRev = Number(body.base_rev);
    if (!Number.isInteger(baseRev) || baseRev < 0) {
      return apiError("bad_input", "Invalid base revision.", 400);
    }
    const currentRev = Number(existing.rev || 0);
    if (currentRev !== baseRev) {
      const who = existing.updated_by ? ` by ${existing.updated_by}` : "";
      return json({
        error: "conflict",
        message: `${upc} was edited${who} on another device.`,
        product: mapProduct(existing),
        conflict: {
          db_slug: dbSlug, upc, expected_rev: baseRev, current_rev: currentRev,
          updated_by: existing.updated_by || "", updated_at: existing.updated_at || "",
        },
      }, 409);
    }
  }
  let rev = await nextRev(env);
  let delRes = await env.DB.prepare(
    "UPDATE inventory_products SET deleted = 1, rev = ?, updated_at = ?, updated_by = ? WHERE db_slug = ? AND upc = ? AND deleted = 0 AND rev = ?"
  ).bind(rev, nowIso(), actorLabel(auth), dbSlug, upc, Number(existing.rev || 0)).run();
  if (Number(delRes.meta?.changes || 0) === 0 && force) {
    delRes = await env.DB.prepare(
      "UPDATE inventory_products SET deleted = 1, rev = ?, updated_at = ?, updated_by = ? WHERE db_slug = ? AND upc = ? AND deleted = 0"
    ).bind(rev, nowIso(), actorLabel(auth), dbSlug, upc).run();
  }
  if (Number(delRes.meta?.changes || 0) === 0) {
    const latest = await getProductRow(env, dbSlug, upc);
    if (!latest) return apiError("not_found", "Product not found.", 404);
    return json({
      error: "conflict",
      message: `${upc} changed on another device while deleting — reload and try again.`,
      product: mapProduct(latest),
      conflict: {
        db_slug: dbSlug, upc, expected_rev: Number(body.base_rev || 0),
        current_rev: Number(latest.rev || 0), updated_by: latest.updated_by || "",
        updated_at: latest.updated_at || "",
      },
    }, 409);
  }
  await env.DB.prepare(
    "DELETE FROM inventory_lookup_queue WHERE db_slug = ? AND upc = ?"
  ).bind(dbSlug, upc).run();
  await logActivity(env, auth, "delete-product", {
    db_slug: dbSlug, target: upc, detail: `deleted product ${existing.title || upc}${force ? " (forced)" : ""}`,
  });
  const resp = { ok: true, db_slug: dbSlug, upc };
  await rememberOp(env, opId, resp);
  return json(resp);
}

export async function handleRelookup(request, env, auth = null) {
  const body = await readJson(request);
  if (!body) return apiError("bad_request", "Invalid JSON body.", 400);
  const opId = opIdFrom(request, body);
  const cached = await findCachedOp(env, opId);
  if (cached) return json(cached, 200);
  const dbSlug = String(body.db || "").trim();
  const upc = String(body.upc || "").trim();
  const existing = await getProductRow(env, dbSlug, upc);
  if (!existing) return apiError("not_found", "Product not found.", 404);
  const cats = await loadCategories(env);
  const result = await lookupProduct(upc, cats);
  if (result.found) {
    const rev = await nextRev(env);
    const u = infoUpdateSets(result.info, result.source, nowIso(), rev, existing, actorLabel(auth));
    await env.DB.prepare(
      `UPDATE inventory_products SET ${u.sets.join(", ")} WHERE db_slug = ? AND upc = ?`
    ).bind(...u.params, dbSlug, upc).run();
  }
  const finalRow = await env.DB.prepare(
    "SELECT * FROM inventory_products WHERE db_slug = ? AND upc = ?"
  ).bind(dbSlug, upc).first();
  const resp = {
    product: mapProduct(finalRow),
    lookup: { attempted: true, found: !!result.found, source: result.source || "", had_error: !!result.had_error },
  };
  await rememberOp(env, opId, resp);
  return json(resp);
}


// ---------------------------------------------------------------------------
// Per-database persistent lookup queue (async scan enrichment)
// ---------------------------------------------------------------------------

export async function handleQueueStatus(env) {
  const res = await env.DB.prepare(
    `SELECT q.db_slug AS db_slug,
            COALESCE(d.label, q.db_slug) AS label,
            COUNT(*) AS count,
            COALESCE(MAX(d.sort_order), 999999) AS sort_order
       FROM inventory_lookup_queue q
       LEFT JOIN inventory_databases d ON d.slug = q.db_slug
      GROUP BY q.db_slug
      ORDER BY sort_order, q.db_slug`
  ).all();
  const pending = (res.results || []).map((r) => ({
    db_slug: r.db_slug,
    label: r.label || r.db_slug,
    count: Number(r.count || 0),
  }));
  const counts = {};
  for (const p of pending) counts[p.db_slug] = p.count;
  return json({
    total: pending.reduce((a, p) => a + p.count, 0),
    pending,
    counts,
  });
}

export async function handleDrainQueue(request, env, url) {
  let limit = Number(url.searchParams.get("limit") || 1);
  if (request.method === "POST") {
    const body = (await readJson(request)) || {};
    if (body.limit !== undefined) limit = Number(body.limit);
  }
  limit = Math.max(1, Math.min(Number.isFinite(limit) ? limit : 1, 3));
  const result = await drainLookupQueue(env, { limit });
  return json({ ok: true, ...result });
}

export async function drainLookupQueue(env, opts = {}) {
  const limit = Math.max(1, Math.min(Number(opts.limit || 1), 4));
  const summary = { processed: 0, found: 0, notFound: 0, requeued: 0 };

  // Recover jobs left "running" by a crashed/timed-out worker invocation.
  try {
    const cutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    await env.DB.prepare(
      "UPDATE inventory_lookup_queue SET state = 'queued', started_at = '' WHERE state = 'running' AND started_at <> '' AND started_at < ?"
    ).bind(cutoff).run();

    // Drop orphan jobs whose product or database no longer exists.
    await env.DB.prepare(
      `DELETE FROM inventory_lookup_queue
        WHERE NOT EXISTS (
          SELECT 1 FROM inventory_products p
          JOIN inventory_databases d ON d.slug = p.db_slug
          WHERE p.db_slug = inventory_lookup_queue.db_slug
            AND p.upc = inventory_lookup_queue.upc
            AND p.deleted = 0 AND d.deleted = 0
        )`
    ).run();

    for (let i = 0; i < limit; i++) {
      // Strict global FIFO: only the oldest queued job is eligible if no
      // earlier job is still queued or running (matches desktop worker).
      const job = await env.DB.prepare(
        `SELECT j.* FROM inventory_lookup_queue j
          WHERE j.state = 'queued'
            AND NOT EXISTS (SELECT 1 FROM inventory_lookup_queue b WHERE b.id < j.id)
          ORDER BY j.id LIMIT 1`
      ).first();
      if (!job) break;

      const claim = await env.DB.prepare(
        "UPDATE inventory_lookup_queue SET state = 'running', started_at = ?, attempts = attempts + 1 WHERE id = ? AND state = 'queued'"
      ).bind(nowIso(), job.id).run();
      if (!Number(claim.meta?.changes || 0)) {
        // Another invocation claimed it; stop and let that one finish.
        break;
      }

      const row = await env.DB.prepare(
        `SELECT p.* FROM inventory_products p
         JOIN inventory_databases d ON d.slug = p.db_slug
         WHERE p.db_slug = ? AND p.upc = ? AND p.deleted = 0 AND d.deleted = 0`
      ).bind(job.db_slug, job.upc).first();
      if (!row) {
        await env.DB.prepare("DELETE FROM inventory_lookup_queue WHERE id = ?")
          .bind(job.id).run();
        continue;
      }

      summary.processed += 1;
      let result;
      try {
        const cats = await loadCategories(env);
        result = await lookupProduct(job.upc, cats);
      } catch (err) {
        result = { found: false, source: "", had_error: true };
      }

      if (result.found) {
        const rev = await nextRev(env);
        const u = infoUpdateSets(result.info, result.source, nowIso(), rev, row, "Online lookup");
        await env.DB.prepare(
          `UPDATE inventory_products SET ${u.sets.join(", ")} WHERE db_slug = ? AND upc = ?`
        ).bind(...u.params, job.db_slug, job.upc).run();
        await env.DB.prepare("DELETE FROM inventory_lookup_queue WHERE id = ?")
          .bind(job.id).run();
        summary.found += 1;
      } else if (result.had_error && Number(job.attempts || 0) + 1 < 3) {
        // Network trouble: keep the placeholder + pending marker and let a
        // later waitUntil/cron/poll retry (max 3 attempts total; the claim
        // above already incremented attempts by one).
        await env.DB.prepare(
          "UPDATE inventory_lookup_queue SET state = 'queued', started_at = '', last_error = ? WHERE id = ?"
        ).bind("network error during lookup", job.id).run();
        summary.requeued += 1;
        break;
      } else {
        // Clean not-found (or third failed attempt): placeholder stays unknown.
        await env.DB.prepare("DELETE FROM inventory_lookup_queue WHERE id = ?")
          .bind(job.id).run();
        summary.notFound += 1;
      }
    }
  } catch (err) {
    console.error("drainLookupQueue:", err && err.stack ? err.stack : err);
  }
  return summary;
}
