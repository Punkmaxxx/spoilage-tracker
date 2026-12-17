// Product lookup chain (server side) plus category inference + measure helpers.

import { DEFAULT_CATEGORIES, CATEGORY_RULES } from "./catalog.js";

const USER_AGENT = "SpoiledRottenWeb/1.0 (barcode-inventory scanner web)";

// ---------------------------------------------------------------------------
// GTIN check digit (warning only; codes are still recorded)
// ---------------------------------------------------------------------------

export function gtinValid(code) {
  const s = String(code || "").trim();
  if (!/^\d{8,14}$/.test(s)) return false;
  let sum = 0;
  const digits = s.split("").map(Number);
  const check = digits.pop();
  for (let i = digits.length - 1, pos = 0; i >= 0; i--, pos++) {
    sum += digits[i] * (pos % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10 === check;
}

export function gtin14(code) {
  const s = String(code || "").replace(/\D/g, "");
  return s.length >= 14 ? s.slice(0, 14) : s.padStart(14, "0");
}

// ---------------------------------------------------------------------------
// Measure conversion / brand normalization
// ---------------------------------------------------------------------------

function gramsToImperial(g) {
  const oz = g / 28.349523125;
  if (oz >= 16) {
    const lb = oz / 16;
    const snapped = Math.round(lb * 4) / 4;
    if (snapped > 0 && Math.abs(snapped - lb) / lb <= 0.015) return `${snapped} lb`;
    return `${Math.round(lb * 10) / 10} lb`;
  }
  const snapped = Math.round(oz * 2) / 2;
  if (snapped > 0 && Math.abs(snapped - oz) / oz <= 0.015) return `${snapped} oz`;
  return `${Math.round(oz * 10) / 10} oz`;
}

function mlToImperial(ml) {
  const fl = ml / 29.5735295625;
  if (fl >= 128) {
    const gal = fl / 128;
    return `${Math.round(gal * 100) / 100} gal`;
  }
  return `${Math.round(fl * 10) / 10} fl oz`;
}

export function toEnglishMeasures(text, bareGrams = false) {
  let s = String(text || "").trim();
  if (!s) return s;
  s = s.replace(/\bONZ\b/gi, "oz");
  const hasEnglish = /\b\d+(?:\.\d+)?\s*(?:oz|fl oz|lbs?|gal)\b/i.test(s);
  if (hasEnglish) {
    s = s.replace(/\s*\([^)]*\b\d+(?:\.\d+)?\s*(?:g|kg|ml|cl|dl|l)\b[^)]*\)/gi, "");
    const parts = s.split(/\s*[\/|]\s*/);
    s = parts.filter((seg) =>
      !/^\s*\(?\s*\d+(?:\.\d+)?\s*(?:g|kg|ml|cl|dl|l)\b/i.test(seg)).join(" / ");
    s = s.replace(/\b\d+(?:\.\d+)?\s*(?:g|kg|ml|cl|dl|l)\b\.?/gi, "");
    s = s.replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").trim();
  }
  const conv = (v, unit) => {
    const val = parseFloat(v);
    const u = unit.toLowerCase();
    if (u === "kg") return gramsToImperial(val * 1000);
    if (u === "g" || u === "gram" || u === "grams") return gramsToImperial(val);
    if (u === "l" || u === "liter" || u === "litre" || u === "liters" || u === "litres") {
      return mlToImperial(val * 1000);
    }
    if (u === "cl") return mlToImperial(val * 10);
    if (u === "dl") return mlToImperial(val * 100);
    return mlToImperial(val);
  };
  s = s.replace(/(\d+(?:\.\d+)?)\s*(kg|grams?|g)\b\.?/gi,
    (m, v, u) => conv(v, u === "kg" ? "kg" : "g"));
  s = s.replace(/(\d+(?:\.\d+)?)\s*(litres?|liters?|l|ml|dl|cl)\b\.?/gi,
    (m, v, u) => conv(v, u));
  s = s.replace(/\s{2,}/g, " ").trim();
  if (bareGrams && /^(\d+(?:\.\d+)?)$/.test(s)) {
    const v = parseFloat(s);
    if (v >= 5 && v <= 5000) return gramsToImperial(v);
  }
  return s;
}

const BRAND_CONNECTORS = new Set(["of", "and", "the", "for", "with", "in", "on", "at",
  "to", "a", "an", "by", "from"]);
const BRAND_ACRONYMS = new Set(["usa", "uk", "eu", "us", "uae", "nyc", "bbq", "llc", "ltd",
  "inc", "plc", "gmbh", "sa", "nv", "ag", "bv", "ab", "oy", "co", "cpg", "tv"]);

function capBrandLetters(core) {
  const letters = core.replace(/'/g, "");
  if (!/^[A-Za-z]+$/.test(letters)) return core;
  const low = letters.toLowerCase();
  if (letters === letters.toUpperCase()) {
    if (BRAND_ACRONYMS.has(low)) return core;
    if (letters.length >= 2 && letters.length <= 4 && !/[aeiou]/.test(low)) return core;
  }
  const isCaps = letters === letters.toUpperCase();
  const isLow = letters === letters.toLowerCase();
  const camel = /^[A-Z]{2,}[a-z]{1,2}$/.test(letters);
  if (!(isCaps || isLow || camel)) return core;
  let first = true;
  let out = "";
  for (const ch of core) {
    if (/[A-Za-z]/.test(ch)) {
      out += first ? ch.toUpperCase() : ch.toLowerCase();
      first = false;
    } else {
      out += ch;
    }
  }
  return out;
}

function titleBrandWord(word) {
  const m = /^([^A-Za-z0-9]*)(.*?)([^A-Za-z0-9]*)$/.exec(word);
  if (!m || !m[2]) return word;
  const parts = m[2].split(/([-\/])/);
  const core = parts.map((p) => (p === "-" || p === "/") ? p : capBrandLetters(p)).join("");
  return m[1] + core + m[3];
}

export function normalizeBrand(value) {
  let s = String(value || "").replace(/\u00a0/g, " ")
    .replace(/[\u2018\u2019]/g, "'");
  s = s.replace(/\s+/g, " ").trim();
  if (!s) return "";
  s = s.replace(/([A-Za-z0-9])\s+[sS]\b(?=\s|$|[,.(-/&])/g, "$1's");
  s = s.replace(/\s+'/g, "'");
  const words = s.split(" ");
  const out = [];
  words.forEach((w, i) => {
    if (["-", "/", "&", "|"].includes(w)) out.push(w);
    else if (i > 0 && BRAND_CONNECTORS.has(w.toLowerCase())) out.push(w.toLowerCase());
    else out.push(titleBrandWord(w));
  });
  return out.join(" ");
}

// ---------------------------------------------------------------------------
// Category inference (ported rulebook)
// ---------------------------------------------------------------------------

const COMPILED_RULES = CATEGORY_RULES.map(([pattern, category], idx) => ({
  rx: new RegExp(pattern, "i"), category, idx,
}));

function poolMap(pool) {
  const map = new Map();
  for (const c of pool) map.set(String(c).toLowerCase(), c);
  return map;
}

function keywordHit(text, poolKeys) {
  let t = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!t) return null;
  for (const rule of COMPILED_RULES) {
    const cat = poolKeys.get(rule.category.toLowerCase());
    if (cat && rule.rx.test(t)) return { category: cat, idx: rule.idx };
  }
  return null;
}

export function resolvePresetCategory(raw, pool) {
  const keys = poolMap(pool || DEFAULT_CATEGORIES);
  const t = String(raw || "").replace(/_/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  if (!t) return "";
  if (keys.has(t)) return keys.get(t);
  for (const seg of t.split(">")) {
    const k = seg.trim();
    if (keys.has(k)) return keys.get(k);
  }
  return "";
}

export function inferCategory(rawCategory, title, brand, description, categories) {
  const pool = Array.isArray(categories) && categories.length ? categories : DEFAULT_CATEGORIES;
  const poolKeys = poolMap(pool);
  const raw = String(rawCategory || "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
  if (raw) {
    const keys = [raw.toLowerCase(), ...raw.split(">").map((s) => s.trim().toLowerCase())];
    for (const key of keys) if (poolKeys.has(key)) return poolKeys.get(key);
    const resolved = resolvePresetCategory(raw, pool);
    if (resolved) return resolved;
  }
  const candidates = [];
  [title, raw, brand].forEach((text, priority) => {
    const hit = keywordHit(text, poolKeys);
    if (hit) candidates.push({ idx: hit.idx, priority, category: hit.category });
  });
  if (candidates.length) {
    candidates.sort((a, b) => a.idx - b.idx || a.priority - b.priority);
    return candidates[0].category;
  }
  const descHit = keywordHit(description, poolKeys);
  return descHit ? descHit.category : "";
}

// ---------------------------------------------------------------------------
// Online lookup providers
// ---------------------------------------------------------------------------

async function fetchJson(url, timeoutMs = 4500) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, "Accept": "application/json" },
      signal: ctl.signal,
    });
    if (!res.ok) {
      if (res.status === 404) return null;
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function offProvider(source, host) {
  return async (code) => {
    const fields = [
      "product_name", "product_name_en", "brands", "quantity", "serving_size",
      "serving_quantity", "categories", "categories_tags", "generic_name",
      "image_url", "allergens", "ingredients_text", "nutriments", "code",
    ].join(",");
    const url = `https://${host}/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`;
    const data = await fetchJson(url);
    const p = data && data.product;
    if (!p || (data.status !== 1 && !p.product_name && !p.product_name_en)) return null;
    const title = p.product_name_en || p.product_name || "";
    if (!title) return null;
    const brands = String(p.brands || "").split(",").map((s) => s.trim()).filter(Boolean);
    let rawCat = p.categories || "";
    if (!rawCat && Array.isArray(p.categories_tags)) {
      rawCat = p.categories_tags.map((t) => String(t)
        .replace(/^[a-z]{2}:/i, "").replace(/[-_]+/g, " ")).join(" > ");
    }
    let nutrim = "";
    if (p.nutriments && typeof p.nutriments === "object" && Object.keys(p.nutriments).length) {
      nutrim = JSON.stringify(p.nutriments);
    }
    let serving = p.serving_size || (p.serving_quantity ? `${p.serving_quantity} g` : "");
    return {
      source,
      info: {
        title,
        brand: normalizeBrand(brands[0] || ""),
        manufacturer: "",
        description: p.generic_name || "",
        _raw_category: rawCat,
        size: p.quantity ? toEnglishMeasures(String(p.quantity), true) : "",
        serving_size: serving ? toEnglishMeasures(String(serving)) : "",
        allergens: p.allergens || "",
        ingredients: p.ingredients_text || "",
        image_url: p.image_url || "",
        nutriments: nutrim,
        lowest_price: null,
        highest_price: null,
        currency: "",
      },
    };
  };
}

async function upcItemDbProvider(code) {
  const data = await fetchJson(
    `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(code)}`);
  const item = data && Array.isArray(data.items) ? data.items[0] : null;
  if (!item || !item.title) return null;
  const offers = Array.isArray(item.offers) ? item.offers : [];
  const prices = offers.map((o) => Number(o.price)).filter((n) => Number.isFinite(n) && n > 0);
  let lowest = null;
  let highest = null;
  if (prices.length) {
    lowest = Math.min(...prices);
    highest = Math.max(...prices);
  } else if (Number.isFinite(Number(item.lowest_recorded_price))) {
    lowest = Number(item.lowest_recorded_price);
    highest = Number(item.highest_recorded_price) || lowest;
  }
  const images = Array.isArray(item.images) ? item.images : [];
  const rawCat = Array.isArray(item.category_path)
    ? item.category_path.join(" > ") : (item.category || "");
  const sizeMatch = String(item.title || "").match(/(\d+(?:\.\d+)?\s*(?:fl oz|oz|lb|lbs|g|kg|ml|l|ct|count|pack|pk)\b[^,]*)/i);
  return {
    source: "upcitemdb",
    info: {
      title: item.title || "",
      brand: normalizeBrand(item.brand || ""),
      manufacturer: item.manufacturer || "",
      description: item.description || "",
      _raw_category: rawCat,
      size: sizeMatch ? toEnglishMeasures(sizeMatch[1], true) : "",
      serving_size: "",
      allergens: "",
      ingredients: "",
      image_url: images[0] || "",
      nutriments: "",
      lowest_price: lowest,
      highest_price: highest,
      currency: offers[0] && offers[0].currency ? offers[0].currency : "",
    },
  };
}

async function openLibraryProvider(code) {
  if (!(code.length === 13 && (code.startsWith("978") || code.startsWith("979")))) return null;
  const data = await fetchJson(`https://openlibrary.org/isbn/${code}.json`);
  if (!data || !data.title || data.error) return null;
  const publishers = Array.isArray(data.publishers) ? data.publishers : [];
  const covers = Array.isArray(data.covers) ? data.covers : [];
  const coverId = covers.length && Number.isInteger(covers[0]) ? covers[0] : 0;
  const pages = data.number_of_pages;
  return {
    source: "openlibrary",
    info: {
      title: data.title,
      brand: normalizeBrand(publishers[0] || ""),
      manufacturer: "",
      description: "",
      _raw_category: "Books",
      size: pages ? `${pages} pages` : "",
      serving_size: "",
      allergens: "",
      ingredients: "",
      image_url: coverId > 0 ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg` : "",
      nutriments: "",
      lowest_price: null,
      highest_price: null,
      currency: "",
    },
  };
}

const PROVIDERS = [
  ["openfoodfacts", offProvider("openfoodfacts", "world.openfoodfacts.org")],
  ["openbeautyfacts", offProvider("openbeautyfacts", "world.openbeautyfacts.org")],
  ["openpetfoodfacts", offProvider("openpetfoodfacts", "world.openpetfoodfacts.org")],
  ["openproductsfacts", offProvider("openproductsfacts", "world.openproductsfacts.org")],
  ["upcitemdb", upcItemDbProvider],
  ["openlibrary", openLibraryProvider],
];

export async function lookupProduct(code, categories) {
  let hadError = false;
  let streak = 0;
  for (const [source, provider] of PROVIDERS) {
    try {
      const res = await provider(code);
      streak = 0;
      if (res && res.info && res.info.title) {
        const info = { ...res.info };
        if (info.size) info.size = toEnglishMeasures(String(info.size), true);
        if (info.serving_size) info.serving_size = toEnglishMeasures(String(info.serving_size));
        info.category = inferCategory(
          info._raw_category || "", info.title || "", info.brand || "",
          info.description || "", categories);
        delete info._raw_category;
        return { found: true, source: res.source, info, had_error: hadError };
      }
    } catch (err) {
      hadError = true;
      streak += 1;
      if (streak >= 2) break;
    }
  }
  return { found: false, info: {}, source: "", had_error: hadError };
}
