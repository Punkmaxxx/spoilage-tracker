// Daily expiring report + Brevo HTTP email delivery, sourced from D1.
//
// Protected endpoint: GET/POST /api/run-daily-email
//   Authorization: Bearer <CRON_SECRET>
//   ?dry=1     -> preview JSON (subject/text/html), no email sent
//   ?days=N    -> override REPORT_DAYS window for one call
//
// Env/secrets:
//   BREVO_API_KEY             Brevo v3 API key (xkeysib-...); required to send
//   DAILY_EMAIL_TO            recipient(s), comma/semicolon separated (secret)
//   DAILY_EMAIL_FROM          sender, "Name <addr>" or bare address (var)
//   DAILY_EMAIL_SUBJECT_PREFIX  default "Spoilage report"
//   BREVO_API_BASE            optional override (tests), default https://api.brevo.com
//   STORE_TZ, REPORT_DAYS     existing Worker vars (today date / window)

import { json, apiError, timingSafeEqual, todayInTZ, addDaysIso } from "./util.js";
import { queryReport } from "./spoilage.js";

const DEFAULT_PREFIX = "Spoilage report";
const DEFAULT_FROM = "Spoilage Tracker <spoilage@spoiled-rotten.date>";

function escHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function dayHeading(offset, iso) {
  if (offset === 0) return `Today — ${iso}`;
  if (offset === 1) return `Tomorrow — ${iso}`;
  return `In ${offset} days — ${iso}`;
}

function itemsForDay(entries, iso) {
  return entries
    .filter((e) => e.expiration_date === iso)
    .sort((a, b) => {
      const at = String(a.title || "").toLowerCase();
      const bt = String(b.title || "").toLowerCase();
      if (at < bt) return -1;
      if (at > bt) return 1;
      const au = String(a.upc || "");
      const bu = String(b.upc || "");
      if (au < bu) return -1;
      if (au > bu) return 1;
      return Number(a.id || 0) - Number(b.id || 0);
    });
}

export function buildReportText(entries, today, daysAhead) {
  const lines = [`Spoilage report — ${today}`, ""];
  for (let offset = 0; offset <= daysAhead; offset += 1) {
    const iso = addDaysIso(today, offset);
    const items = itemsForDay(entries, iso);
    const plural = items.length === 1 ? "item" : "items";
    lines.push(`${dayHeading(offset, iso)}  (${items.length} ${plural})`);
    if (!items.length) lines.push("  (none)");
    for (const e of items) {
      const extras = [e.brand, e.source_db].filter(Boolean).map(String);
      let line = `  • ${e.title || "(unknown product)"} — ${e.quantity} units — UPC ${e.upc}`;
      if (extras.length) line += " · " + extras.join(" · ");
      lines.push(line);
    }
    lines.push("");
  }
  return lines.join("\n").replace(/\s+$/, "") + "\n";
}

export function buildReportHtml(entries, today, daysAhead) {
  const parts = [
    "<!DOCTYPE html><html><head><meta charset='utf-8'>",
    "<style>",
    "body{font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;",
    "color:#1d1d1f;background:#f5f5f7;margin:0;padding:24px}",
    ".card{max-width:680px;margin:0 auto;background:#fff;border-radius:12px;",
    "padding:22px 24px;border:1px solid #d2d2d7}",
    "h1{font-size:20px;margin:0 0 4px}",
    ".sub{color:#86868b;font-size:13px;margin:0 0 18px}",
    "h2{font-size:15px;margin:18px 0 6px}",
    "table{width:100%;border-collapse:collapse;font-size:13px}",
    "th{text-align:left;color:#86868b;font-weight:600;padding:6px 8px;",
    "border-bottom:1px solid #e5e5ea}",
    "td{padding:7px 8px;border-bottom:1px solid #f0f0f3;vertical-align:top}",
    ".qty{text-align:right;font-weight:600}",
    ".none{color:#86868b;font-style:italic;padding:6px 8px}",
    "</style></head><body><div class='card'>",
    "<h1>🛒 Spoilage report</h1>",
    `<p class='sub'>${escHtml(today)} — items expiring today, tomorrow and the next `
      + `${daysAhead >= 1 ? daysAhead - 1 : 0} day(s). Remove or put on sale.</p>`,
  ];
  for (let offset = 0; offset <= daysAhead; offset += 1) {
    const iso = addDaysIso(today, offset);
    const items = itemsForDay(entries, iso);
    const plural = items.length === 1 ? "item" : "items";
    parts.push(`<h2>${escHtml(dayHeading(offset, iso))} (${items.length} ${plural})</h2>`);
    if (!items.length) {
      parts.push("<div class='none'>None</div>");
      continue;
    }
    parts.push("<table><tr><th>Product</th><th>UPC</th><th>Brand / Source</th>"
      + "<th class='qty'>Stock</th></tr>");
    for (const e of items) {
      const title = escHtml(e.title || "(unknown product)");
      const upc = escHtml(e.upc || "");
      const extra = [e.brand, e.source_db].filter(Boolean).map(escHtml).join(" · ");
      parts.push(`<tr><td>${title}</td><td>${upc}</td><td>${extra}</td>`
        + `<td class='qty'>${Number(e.quantity || 0)}</td></tr>`);
    }
    parts.push("</table>");
  }
  parts.push("</div></body></html>");
  return parts.join("");
}

export function buildReportSubject(prefix, today, count) {
  const plural = count === 1 ? "item" : "items";
  return `${prefix} — ${today}` + (count ? ` (${count} ${plural} expiring)` : " (none expiring)");
}

function parseSender(raw) {
  const s = String(raw || "").trim() || DEFAULT_FROM;
  const m = /^(.*?)\s*<([^<>]+)>$/.exec(s);
  if (m) {
    const name = m[1].trim().replace(/^["']|["']$/g, "");
    const email = m[2].trim();
    return name ? { name, email } : { email };
  }
  return { email: s };
}

function parseRecipients(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || "").split(/[,;]+/);
  const out = [];
  for (const item of list) {
    const s = String(item || "").trim();
    if (!s) continue;
    const m = /<([^<>]+)>/.exec(s);
    const email = (m ? m[1] : s).trim();
    if (email && /^[^\s@]+@[^\s@]+$/.test(email)) out.push(email);
  }
  return out;
}

export function renderDailyReport(env, entries, today, daysAhead) {
  const prefix = String(env.DAILY_EMAIL_SUBJECT_PREFIX || DEFAULT_PREFIX).trim() || DEFAULT_PREFIX;
  return {
    subject: buildReportSubject(prefix, today, entries.length),
    text: buildReportText(entries, today, daysAhead),
    html: buildReportHtml(entries, today, daysAhead),
    count: entries.length,
  };
}

async function sendWithBrevo(env, message, sender, recipients) {
  const base = String(env.BREVO_API_BASE || "https://api.brevo.com").trim().replace(/\/+$/, "");
  const payload = {
    sender,
    to: recipients.map((email) => ({ email })),
    subject: message.subject,
    htmlContent: message.html,
    textContent: message.text,
  };
  let resp;
  try {
    resp = await fetch(`${base}/v3/smtp/email`, {
      method: "POST",
      headers: {
        "api-key": String(env.BREVO_API_KEY || ""),
        "content-type": "application/json",
        "accept": "application/json",
        "user-agent": "spoilage-tracker-daily-email/1.0",
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    return { ok: false, status: 502, detail: `Brevo request failed: ${err && err.message ? err.message : err}` };
  }
  let body = {};
  try { body = await resp.json(); } catch (_) { /* non-JSON response */ }
  if (!resp.ok) {
    const detail = body && (body.message || body.error) ? String(body.message || body.error) : "";
    return {
      ok: false, status: 502,
      detail: `Brevo send failed (HTTP ${resp.status})${detail ? `: ${detail}` : ""}`,
    };
  }
  return { ok: true, messageId: body.messageId || body.message_id || "", response: body };
}

export async function handleRunDailyEmail(request, env, url) {
  if (!env.CRON_SECRET) {
    return apiError("server_not_configured", "CRON_SECRET is not set on the Worker.", 503);
  }
  const supplied = request.headers.get("Authorization") || "";
  if (!timingSafeEqual(supplied, `Bearer ${env.CRON_SECRET}`)) {
    return apiError("unauthorized", "Unauthorized.", 401);
  }

  const today = todayInTZ(env.STORE_TZ);
  const rawDays = url.searchParams.get("days");
  const defaultDays = Number.parseInt(env.REPORT_DAYS ?? "2", 10);
  const days = Math.max(0, Math.min(30,
    Number.parseInt(rawDays ?? (Number.isFinite(defaultDays) ? defaultDays : 2), 10) || 0));
  const entries = await queryReport(env, today, days);
  const message = renderDailyReport(env, entries, today, days);

  if (url.searchParams.get("dry") === "1") {
    return json({
      ok: true, dry: true, sent: false, today, days, count: entries.length,
      subject: message.subject, text: message.text, html: message.html,
      config: {
        brevo_key_configured: !!env.BREVO_API_KEY,
        from: String(env.DAILY_EMAIL_FROM || DEFAULT_FROM),
        to_count: parseRecipients(env.DAILY_EMAIL_TO).length,
      },
    });
  }

  if (!env.BREVO_API_KEY) {
    return apiError("server_not_configured",
      "BREVO_API_KEY is not set on the Worker; cannot send the D1 daily email yet.", 503);
  }
  const sender = parseSender(env.DAILY_EMAIL_FROM || DEFAULT_FROM);
  const recipients = parseRecipients(env.DAILY_EMAIL_TO);
  if (!recipients.length) {
    return apiError("server_not_configured", "DAILY_EMAIL_TO is not set on the Worker.", 503);
  }
  const sent = await sendWithBrevo(env, message, sender, recipients);
  if (!sent.ok) return apiError("email_failed", sent.detail, sent.status);
  return json({
    ok: true, dry: false, sent: true, today, days, count: entries.length,
    subject: message.subject, messageId: sent.messageId || "",
  });
}
