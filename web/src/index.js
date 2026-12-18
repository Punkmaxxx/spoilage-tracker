// Spoiled Rotten — unified Cloudflare Worker router (spoilage + inventory + sync).

import {
  json, apiError, readJson, SESSION_COOKIE, SESSION_TTL_SECONDS,
  issueSession, getCookie, sessionCookieHeader,
  hasSession, isAuthorized, timingSafeEqual, bearerToken,
} from "./util.js";
import * as spoilage from "./spoilage.js";
import * as inv from "./inventory.js";
import * as invprod from "./inventory_products.js";
import * as sync from "./sync.js";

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

async function runScheduledTask(env) {
  // Shared by the native scheduled() trigger and the protected /api/run-cron
  // endpoint used by external schedulers when Cloudflare cron is unavailable.
  return invprod.drainLookupQueue(env, { limit: 3 });
}

async function handleRunCron(request, env, ctx) {
  if (!env.CRON_SECRET) {
    return apiError("server_not_configured",
      "CRON_SECRET is not set on the Worker.", 503);
  }
  const expected = `Bearer ${env.CRON_SECRET}`;
  const supplied = request.headers.get("Authorization") || "";
  if (!timingSafeEqual(supplied, expected)) {
    return apiError("unauthorized", "Unauthorized.", 401);
  }
  const task = runScheduledTask(env);
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(task);
    return json({ ok: true, triggered: true, task: "lookup-queue-drain" });
  }
  const result = await task;
  return json({ ok: true, triggered: true, task: "lookup-queue-drain", result });
}

async function handleApi(request, env, url, ctx) {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, "") || "/";

  // --- public routes -------------------------------------------------------
  if (path === "/api/health" && method === "GET") {
    return json({ ok: true, service: "spoiled-rotten", time: new Date().toISOString() });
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
    const authed = await hasSession(request, env) ||
      (!!env.SYNC_TOKEN && timingSafeEqual(bearerToken(request), env.SYNC_TOKEN));
    return json({ authenticated: authed });
  }
  if (path === "/api/run-cron" && (method === "GET" || method === "POST")) {
    return handleRunCron(request, env, ctx);
  }

  // --- everything below needs a session cookie or the machine SYNC_TOKEN ----
  if (!(await isAuthorized(request, env))) {
    return apiError("unauthorized", "Login required.", 401);
  }

  // --- spoilage -------------------------------------------------------------
  if (path === "/api/meta" && method === "GET") return spoilage.handleMeta(env);
  if (path === "/api/reference/catalog" && method === "GET") return spoilage.handleCatalog(env);
  if (path === "/api/expirations" && method === "GET") {
    return spoilage.handleListEntries(env, url);
  }
  if (path === "/api/expirations" && method === "POST") {
    return spoilage.handleCreateEntry(request, env);
  }
  const expMatch = /^\/api\/expirations\/(\d+)$/.exec(path);
  if (expMatch) {
    const id = Number(expMatch[1]);
    if (method === "PATCH") return spoilage.handleUpdateEntry(request, env, id);
    if (method === "DELETE") return spoilage.handleDeleteEntry(request, env, id);
    return apiError("method_not_allowed", "Method not allowed.", 405);
  }
  if (path.startsWith("/api/products/") && method === "GET") {
    const upc = decodeURIComponent(path.slice("/api/products/".length));
    return spoilage.handleProductLookup(env, upc);
  }
  if (path === "/api/report" && method === "GET") return spoilage.handleReport(env, url);

  // --- inventory -----------------------------------------------------------
  if (path === "/api/inventory/state" && method === "GET") {
    return inv.handleInventoryState(env, url);
  }
  if (path === "/api/inventory/databases" && method === "POST") {
    return inv.handleCreateDatabase(request, env);
  }
  if (path === "/api/inventory/categories" && method === "POST") {
    return inv.handleAddCategory(request, env);
  }
  if (path === "/api/inventory/scan" && method === "POST") {
    const resp = await invprod.handleScan(request, env);
    if (resp.ok && ctx && typeof ctx.waitUntil === "function") {
      // Start draining the per-database lookup queue right after replying.
      ctx.waitUntil(invprod.drainLookupQueue(env, { limit: 1 }));
    }
    return resp;
  }
  if (path === "/api/inventory/relookup" && method === "POST") {
    return invprod.handleRelookup(request, env);
  }
  if (path === "/api/inventory/queue" && method === "GET") {
    return invprod.handleQueueStatus(env);
  }
  if (path === "/api/inventory/queue/drain" && method === "POST") {
    return invprod.handleDrainQueue(request, env, url);
  }
  const dbMatch = /^\/api\/inventory\/databases\/([^/]+)(?:\/(clear|copy))?$/.exec(path);
  if (dbMatch) {
    const slug = decodeURIComponent(dbMatch[1]);
    const action = dbMatch[2] || "";
    if (action === "clear" && method === "POST") return inv.handleClearDatabase(request, env, slug);
    if (action === "copy" && method === "POST") return inv.handleCopyDatabase(request, env, slug);
    if (!action && method === "PATCH") return inv.handleRenameDatabase(request, env, slug);
    if (!action && method === "DELETE") return inv.handleDeleteDatabase(request, env, slug);
    return apiError("method_not_allowed", "Method not allowed.", 405);
  }
  const prodMatch = /^\/api\/inventory\/products\/([^/]+)$/.exec(path);
  if (prodMatch) {
    const upc = decodeURIComponent(prodMatch[1]);
    if (method === "PATCH") return invprod.handleUpdateProduct(request, env, upc, url);
    if (method === "DELETE") return invprod.handleDeleteProduct(request, env, upc, url);
    return apiError("method_not_allowed", "Method not allowed.", 405);
  }

  // --- sync (change feed + bulk inventory import) ---------------------------
  if (path === "/api/sync/changes" && method === "GET") {
    return sync.handleSyncChanges(env, url);
  }
  if (path === "/api/sync/inventory" && method === "POST") {
    return sync.handleSyncInventory(request, env);
  }
  if (path === "/api/sync/inventory/export" && method === "GET") {
    return sync.handleSyncInventoryExport(env);
  }
  if (path === "/api/sync/inventory/add" && method === "POST") {
    return sync.handleSyncInventoryAdd(request, env);
  }

  return apiError("not_found", "API route not found.", 404);
}

export default {
  async scheduled(event, env, ctx) {
    // Keep per-database lookup backlogs draining even when no client is open.
    ctx.waitUntil(runScheduledTask(env));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url, ctx);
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
