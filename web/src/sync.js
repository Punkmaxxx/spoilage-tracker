// Sync endpoints: change feed + bulk inventory import (backup restore / seeding).

import { json, apiError, readJson, nowIso, slugify, nextRev, getSyncRev } from "./util.js";

export async function handleSyncChanges(env, url) {
  const since = Math.max(0, Number.parseInt(url.searchParams.get("since") || "0", 10) || 0);
  const [dbs, cats, prods, exps] = await Promise.all([
    env.DB.prepare("SELECT * FROM inventory_databases WHERE rev > ? ORDER BY rev ASC").bind(since).all(),
    env.DB.prepare("SELECT * FROM inventory_categories WHERE rev > ? ORDER BY rev ASC").bind(since).all(),
    env.DB.prepare("SELECT * FROM inventory_products WHERE rev > ? ORDER BY rev ASC").bind(since).all(),
    env.DB.prepare("SELECT * FROM expirations WHERE rev > ? ORDER BY rev ASC").bind(since).all(),
  ]);
  const rev = await getSyncRev(env);
  return json({
    since,
    rev,
    inventory_databases: dbs.results || [],
    inventory_categories: cats.results || [],
    inventory_products: prods.results || [],
    expirations: exps.results || [],
  });
}

const PRODUCT_COLS = [
  "db_slug", "upc", "title", "brand", "manufacturer", "description", "category",
  "gpc_category", "size", "model", "color", "image_url", "lowest_price",
  "highest_price", "currency", "serving_size", "allergens", "ingredients",
  "nutriments", "lookup_status", "lookup_sources", "quantity_on_hand",
  "last_scanned_at", "created_at", "updated_at", "rev", "deleted",
];

async function runBatch(env, stmts, size = 80) {
  for (let i = 0; i < stmts.length; i += size) {
    await env.DB.batch(stmts.slice(i, i + size));
  }
}

export async function handleSyncInventory(request, env) {
  const body = await readJson(request);
  if (!body) return apiError("bad_request", "Invalid JSON body.", 400);
  const databases = Array.isArray(body.databases) ? body.databases : [];
  const categories = Array.isArray(body.categories) ? body.categories : [];
  const products = Array.isArray(body.products) ? body.products : [];
  const now = nowIso();
  const out = { ok: true, databases: 0, categories: 0, products: 0, skipped: 0 };

  // Databases
  for (const d of databases) {
    const label = String(d?.label || d?.slug || "").replace(/\s+/g, " ").trim();
    if (!label) continue;
    const slug = String(d.slug || slugify(label)).trim();
    const sortOrder = Number.isFinite(Number(d.sort_order)) ? Number(d.sort_order) : 0;
    const rev = await nextRev(env);
    const stmt = env.DB.prepare(
      `INSERT INTO inventory_databases
         (slug, label, sort_order, created_at, updated_at, rev, deleted)
       VALUES (?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(slug) DO UPDATE SET
         label = excluded.label, sort_order = excluded.sort_order,
         updated_at = excluded.updated_at, rev = excluded.rev, deleted = 0`
    ).bind(slug, label, sortOrder, d.created_at || now, d.updated_at || now, rev);
    await stmt.run();
    out.databases += 1;
  }

  // Categories
  if (categories.length) {
    const rev = await nextRev(env);
    const stmts = [];
    for (const raw of categories) {
      const name = String(raw || "").replace(/\s+/g, " ").trim();
      if (!name) continue;
      stmts.push(env.DB.prepare(
        "INSERT OR IGNORE INTO inventory_categories (name, created_at, rev, deleted) VALUES (?, ?, ?, 0)"
      ).bind(name, now, rev));
    }
    await runBatch(env, stmts);
    out.categories = stmts.length;
  }

  // Products (chunks share one revision number per chunk; change feed returns all rows)
  const clean = [];
  for (const p of products) {
    const dbSlug = String(p?.db_slug || "").trim();
    const upc = String(p?.upc || "").trim();
    if (!dbSlug || !/^\d+$/.test(upc)) { out.skipped += 1; continue; }
    clean.push({ ...p, db_slug: dbSlug, upc });
  }
  const placeholders = PRODUCT_COLS.map(() => "?").join(", ");
  const updateCols = PRODUCT_COLS.slice(2).map((c) => `${c} = excluded.${c}`).join(", ");
  const sql = `INSERT INTO inventory_products (${PRODUCT_COLS.join(", ")})
    VALUES (${placeholders})
    ON CONFLICT(db_slug, upc) DO UPDATE SET ${updateCols}`;
  const text = (v) => (v === null || v === undefined ? "" : String(v));
  const numOrNull = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const rows = clean.map((p) => {
    const nowStamp = now;
    return [
      p.db_slug, p.upc,
      text(p.title), text(p.brand), text(p.manufacturer), text(p.description),
      text(p.category), text(p.gpc_category), text(p.size), text(p.model),
      text(p.color), text(p.image_url), numOrNull(p.lowest_price),
      numOrNull(p.highest_price), text(p.currency), text(p.serving_size),
      text(p.allergens), text(p.ingredients), text(p.nutriments),
      text(p.lookup_status || "not_found"), text(p.lookup_sources),
      Math.max(0, Math.trunc(Number(p.quantity_on_hand) || 0)),
      text(p.last_scanned_at), text(p.created_at) || nowStamp,
      text(p.updated_at) || nowStamp, 0, p.deleted ? 1 : 0,
    ];
  });

  for (let i = 0; i < rows.length; i += 80) {
    const chunk = rows.slice(i, i + 80);
    const rev = await nextRev(env);
    const stmts = chunk.map((r) => {
      const vals = [...r];
      vals[vals.length - 2] = rev; // rev column
      return env.DB.prepare(sql).bind(...vals);
    });
    await env.DB.batch(stmts);
    out.products += chunk.length;
  }

  return json(out);
}
