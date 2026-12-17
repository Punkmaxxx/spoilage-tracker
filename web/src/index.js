// Spoilage Tracker — Cloudflare Worker API + auth.

const SESSION_COOKIE = "spoilage_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const MAX_QTY = 10_000_000;
const JSON_CT = "application/json; charset=utf-8";

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": JSON_CT, "cache-control": "no-store", ...headers },
  });
}

function apiError(code, message, status = 400, extra = {}) {
  return json({ error: code, message, ...extra }, status);
}

// ---------------------------------------------------------------------------
// Dates / quantities (store timezone defaults to America/New_York)
// ---------------------------------------------------------------------------

function todayInTZ(tz) {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz || "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const parts = Object.fromEntries(
      fmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  } catch (_) {
    return new Date().toISOString().slice(0, 10);
  }
}

function makeIsoDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function isValidIsoDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
  return !!m && makeIsoDate(Number(m[1]), Number(m[2]), Number(m[3])) === s;
}

function isoToUtcMs(iso) {
  const parts = iso.split("-").map(Number);
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

function daysFromTo(fromIso, toIso) {
  return Math.round((isoToUtcMs(toIso) - isoToUtcMs(fromIso)) / 86400000);
}

function addDaysIso(iso, n) {
  const parts = iso.split("-").map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + Number(n)));
  return d.toISOString().slice(0, 10);
}

function normalizeDateInput(value, todayIso) {
  const s = String(value ?? "").trim();
  if (!s) throw new Error("Enter the expiration date (YYYY-MM-DD).");
  if (isValidIsoDate(s)) return s;
  let m = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/.exec(s);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    const iso = makeIsoDate(year, Number(m[1]), Number(m[2]));
    if (iso) return iso;
  }
  m = /^(\d{1,2})[\/-](\d{1,2})$/.exec(s);
  if (m) {
    const today = todayIso || todayInTZ("America/New_York");
    const year = Number(today.slice(0, 4));
    let iso = makeIsoDate(year, Number(m[1]), Number(m[2]));
    if (iso && daysFromTo(iso, today) > 183) {
      iso = makeIsoDate(year + 1, Number(m[1]), Number(m[2]));
    }
    if (iso) return iso;
  }
  throw new Error("Use YYYY-MM-DD (or MM/DD/YYYY) for the expiration date.");
}

function parseQuantity(value) {
  const s = String(value ?? "").trim();
  if (!/^\d+$/.test(s)) {
    throw new Error("Stock / inventory must be a whole number (0 or more).");
  }
  const q = Number(s);
  if (!Number.isSafeInteger(q) || q > MAX_QTY) {
    throw new Error("Stock / inventory is too large.");
  }
  return q;
}

// ---------------------------------------------------------------------------
// Auth: password login -> signed HttpOnly cookie
// ---------------------------------------------------------------------------

function timingSafeEqual(a, b) {
  const A = new TextEncoder().encode(String(a ?? ""));
  const B = new TextEncoder().encode(String(b ?? ""));
  if (A.length !== B.length) return false;
  let diff = 0;
  for (let i = 0; i < A.length; i++) diff |= A[i] ^ B[i];
  return diff === 0;
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function issueSession(env) {
  if (!env.SESSION_SECRET) throw new Error("SESSION_SECRET secret is not set.");
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = `v1.${exp}`;
  const sig = await hmacHex(env.SESSION_SECRET, payload);
  return `${payload}.${sig}`;
}

async function verifySessionToken(env, token) {
  if (!token || !env.SESSION_SECRET) return false;
  const parts = String(token).split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = await hmacHex(env.SESSION_SECRET, `v1.${parts[1]}`);
  return timingSafeEqual(parts[2], expected);
}

function getCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); }
      catch (_) { return part.slice(idx + 1).trim(); }
    }
  }
  return "";
}

function sessionCookieHeader(request, token, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly${secure}; SameSite=Lax; Max-Age=${maxAge}`;
}

async function isAuthenticated(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  return verifySessionToken(env, token);
}

function bearerToken(request) {
  const h = request.headers.get("Authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : "";
}

// ---------------------------------------------------------------------------
// Entry helpers
// ---------------------------------------------------------------------------

function mapEntry(row) {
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
  };
}

const ENTRY_SELECT = `
  SELECT e.*, p.title, p.brand, p.category, p.size, p.source AS product_source
  FROM expirations e
  LEFT JOIN products p ON p.upc = e.upc`;

async function getEntry(env, id) {
  const row = await env.DB.prepare(`${ENTRY_SELECT} WHERE e.id = ?`)
    .bind(Number(id)).first();
  return row ? mapEntry(row) : null;
}

async function readJson(request) {
  try {
    return await request.json();
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

async function handleLogin(request, env) {
  if (!env.APP_PASSWORD || !env.SESSION_SECRET) {
    return apiError("server_not_configured",
      "Login is not configured yet (APP_PASSWORD / SESSION_SECRET secrets missing).", 503);
  }
  const body = await readJson(request);
  if (!body || typeof body.password !== "string" ||
      !timingSafeEqual(body.password, env.APP_PASSWORD)) {
    return apiError("invalid_password", "Incorrect password.", 401);
  }
  const token = await issueSession(env);
  return json({ ok: true }, 200, {
    "Set-Cookie": sessionCookieHeader(request, token, SESSION_TTL_SECONDS),
  });
}

async function handleMeta(env) {
  const res = await env.DB.prepare(
    "SELECT source, COUNT(*) AS count FROM products GROUP BY source ORDER BY source").all();
  const labels = (res.results || []).map((r) => ({
    label: r.source || "", count: Number(r.count || 0),
  }));
  const productCount = labels.reduce((a, b) => a + b.count, 0);
  return json({
    today: todayInTZ(env.STORE_TZ),
    tz: env.STORE_TZ || "America/New_York",
    labels,
    product_count: productCount,
    report_days: Number.parseInt(env.REPORT_DAYS || "2", 10) || 2,
  });
}

async function handleListEntries(env, url) {
  const source = (url.searchParams.get("source") || "").trim();
  let sql = `${ENTRY_SELECT}`;
  const params = [];
  if (source) {
    sql += " WHERE COALESCE(NULLIF(e.source_db, ''), p.source, '') = ?";
    params.push(source);
  }
  sql += " ORDER BY e.expiration_date ASC, e.id ASC";
  const res = await env.DB.prepare(sql).bind(...params).all();
  const entries = (res.results || []).map(mapEntry);
  return json({ today: todayInTZ(env.STORE_TZ), entries });
}

async function handleCreateEntry(request, env) {
  const body = await readJson(request);
  if (!body) return apiError("bad_request", "Invalid JSON body.", 400);
  const upc = String(body.upc ?? "").trim();
  if (!upc || !/^\d+$/.test(upc)) {
    return apiError("bad_upc", "UPC/EAN must contain digits only.", 400);
  }
  const product = await env.DB.prepare("SELECT * FROM products WHERE upc = ?")
    .bind(upc).first();
  if (!product) {
    return apiError("not_in_reference",
      "UPC/EAN is not in the reference database.", 404);
  }
  const today = todayInTZ(env.STORE_TZ);
  let expDate, qty;
  try {
    expDate = normalizeDateInput(body.expiration_date, today);
    qty = parseQuantity(body.quantity);
  } catch (err) {
    return apiError("bad_input", err.message, 400);
  }
  const now = new Date().toISOString();
  const result = await env.DB.prepare(
    `INSERT INTO expirations (upc, expiration_date, quantity, source_db,
                              recorded_at, updated_at, client_key)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`)
    .bind(upc, expDate, qty, product.source || "", now, now).run();
  const id = result.meta?.last_row_id;
  const entry = await getEntry(env, id);
  return json({ entry }, 201);
}

async function handleUpdateEntry(request, env, id) {
  const existing = await getEntry(env, id);
  if (!existing) return apiError("not_found", "Entry not found.", 404);
  const body = await readJson(request);
  if (!body) return apiError("bad_request", "Invalid JSON body.", 400);
  const updates = {};
  const today = todayInTZ(env.STORE_TZ);
  try {
    if (body.expiration_date !== undefined) {
      updates.expiration_date = normalizeDateInput(body.expiration_date, today);
    }
    if (body.quantity !== undefined) {
      updates.quantity = parseQuantity(body.quantity);
    }
  } catch (err) {
    return apiError("bad_input", err.message, 400);
  }
  const keys = Object.keys(updates);
  if (!keys.length) return apiError("bad_input", "Nothing to update.", 400);
  updates.updated_at = new Date().toISOString();
  const sets = Object.keys(updates).map((k) => `${k} = ?`).join(", ");
  await env.DB.prepare(`UPDATE expirations SET ${sets} WHERE id = ?`)
    .bind(...Object.values(updates), Number(id)).run();
  const entry = await getEntry(env, id);
  return json({ entry });
}

async function handleDeleteEntry(env, id) {
  const existing = await getEntry(env, id);
  if (!existing) return apiError("not_found", "Entry not found.", 404);
  await env.DB.prepare("DELETE FROM expirations WHERE id = ?")
    .bind(Number(id)).run();
  return json({ ok: true, id: Number(id) });
}

async function handleReport(env, url) {
  const today = todayInTZ(env.STORE_TZ);
  const rawDays = url.searchParams.get("days");
  const days = Math.max(0, Math.min(30,
    Number.parseInt(rawDays ?? env.REPORT_DAYS ?? "2", 10) || 0));
  const end = addDaysIso(today, days);
  const res = await env.DB.prepare(
    `${ENTRY_SELECT} WHERE e.expiration_date >= ? AND e.expiration_date <= ?
     ORDER BY e.expiration_date ASC, e.upc ASC, e.id ASC`)
    .bind(today, end).all();
  const entries = (res.results || []).map(mapEntry);
  return json({ today, days, count: entries.length, entries });
}

async function handleSyncReference(request, env) {
  if (!env.SYNC_TOKEN) {
    return apiError("sync_not_configured", "SYNC_TOKEN secret is not configured.", 503);
  }
  const token = bearerToken(request);
  if (!timingSafeEqual(token, env.SYNC_TOKEN)) {
    return apiError("unauthorized", "Invalid sync token.", 401);
  }
  const body = await readJson(request);
  const products = body && Array.isArray(body.products) ? body.products : null;
  if (!products) return apiError("bad_request", "Expected {products: [...]}", 400);
  if (products.length > 5000) {
    return apiError("bad_request", "Too many products in one request.", 400);
  }
  const clean = products.map((p) => ({
    upc: String(p?.upc ?? "").trim(),
    title: String(p?.title ?? ""),
    brand: String(p?.brand ?? ""),
    category: String(p?.category ?? ""),
    size: String(p?.size ?? ""),
    source: String(p?.source ?? ""),
  })).filter((p) => /^\d+$/.test(p.upc));
  for (let i = 0; i < clean.length; i += 100) {
    const chunk = clean.slice(i, i + 100);
    const stmts = chunk.map((p) => env.DB.prepare(
      `INSERT INTO products (upc, title, brand, category, size, source)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(upc) DO UPDATE SET
         title = excluded.title, brand = excluded.brand,
         category = excluded.category, size = excluded.size,
         source = excluded.source`)
      .bind(p.upc, p.title, p.brand, p.category, p.size, p.source));
    await env.DB.batch(stmts);
  }
  return json({ ok: true, upserted: clean.length });
}

async function handleApi(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, "") || "/";

  // --- public routes -------------------------------------------------------
  if (path === "/api/health" && method === "GET") {
    return json({ ok: true, service: "spoilage-tracker", time: new Date().toISOString() });
  }
  if (path === "/api/login" && method === "POST") {
    return handleLogin(request, env);
  }
  if (path === "/api/logout" && method === "POST") {
    return json({ ok: true }, 200, {
      "Set-Cookie": sessionCookieHeader(request, "", 0),
    });
  }
  if (path === "/api/session" && method === "GET") {
    return json({ authenticated: await isAuthenticated(request, env) });
  }

  // --- machine sync route (Bearer SYNC_TOKEN) ------------------------------
  if (path === "/api/sync/reference" && method === "POST") {
    return handleSyncReference(request, env);
  }

  // --- everything below needs the session cookie ----------------------------
  if (!(await isAuthenticated(request, env))) {
    return apiError("unauthorized", "Login required.", 401);
  }

  if (path === "/api/meta" && method === "GET") return handleMeta(env);

  if (path === "/api/expirations" && method === "GET") {
    return handleListEntries(env, url);
  }
  if (path === "/api/expirations" && method === "POST") {
    return handleCreateEntry(request, env);
  }

  if (path.startsWith("/api/products/") && method === "GET") {
    const upc = decodeURIComponent(path.slice("/api/products/".length));
    if (!upc) return apiError("bad_upc", "No UPC given.", 400);
    const product = await env.DB.prepare("SELECT * FROM products WHERE upc = ?")
      .bind(upc).first();
    if (!product) {
      return apiError("not_found", "UPC/EAN is not in the reference database.", 404);
    }
    return json({
      product: {
        upc: product.upc,
        title: product.title || "",
        brand: product.brand || "",
        category: product.category || "",
        size: product.size || "",
        source: product.source || "",
      },
    });
  }

  if (path === "/api/report" && method === "GET") {
    return handleReport(env, url);
  }

  const idMatch = /^\/api\/expirations\/(\d+)$/.exec(path);
  if (idMatch) {
    const id = Number(idMatch[1]);
    if (method === "PATCH") return handleUpdateEntry(request, env, id);
    if (method === "DELETE") return handleDeleteEntry(env, id);
    return apiError("method_not_allowed", "Method not allowed.", 405);
  }

  return apiError("not_found", "API route not found.", 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        console.error("API error:", err && err.stack ? err.stack : err);
        return apiError("server_error", "Internal server error.", 500);
      }
    }
    if (env.ASSETS) {
      try { return await env.ASSETS.fetch(request); }
      catch (_) { /* fall through */ }
    }
    return new Response("Not found", { status: 404 });
  },
};
