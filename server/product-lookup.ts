/**
 * Live store lookup. Serper Shopping is the approved source (owner Go t2158s9830).
 * An optional Best Buy Products adapter runs only when BESTBUY_API_KEY is set.
 * Default replay and CI stay off (PRODUCT_LOOKUP unset). Tests inject fetch.
 * Never log or return API keys. Never scrape store HTML for a price.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export type ShoppingSourceKind = "serper" | "bestbuy";

export interface ShoppingCandidate {
  product_name: string;
  model: string | null;
  link_url: string;
  raw_link: string;
  price: string;
  price_value: number;
  store: string;
  source_kind: ShoppingSourceKind;
  attribution: string;
}

export interface LiveCheck {
  ok: boolean;
  status: number;
  final_url: string;
  redirected_from_google: boolean;
  at: string;
}

export interface LiveOffer {
  product_name: string;
  model: string | null;
  link_url: string;
  link_kind: "product_page";
  price: string;
  price_source: string;
  price_date: string;
  price_as_of: string;
  store: string;
  source_kind: ShoppingSourceKind;
  attribution: string;
  raw_link: string;
  link_resolution: "direct" | "google_redirect";
  live_check: LiveCheck;
  search_phrase: string;
  pick_reason: string;
}

export interface LiveLookupOptions {
  fetchImpl?: typeof fetch;
  userAgent?: string;
  now?: () => Date;
  excludeUrls?: Iterable<string>;
  apiKey?: string;
  creditLogPath?: string;
}

export const SERPER_SHOPPING_URL = "https://google.serper.dev/shopping";
export const SERPER_ATTRIBUTION = "Results via Serper (Google Shopping)";
export const BESTBUY_ATTRIBUTION = "Source: Best Buy";
export const BESTBUY_CACHE_HOURS = 72;
export const DEFAULT_SERPER_CREDIT_LOG = "trace/serper-ledger.jsonl";

const PRICE_RE = /(-?\$?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|-?\$?\d+(?:\.\d{1,2})?)/;

export function formatMoney(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function ymd(date: Date): string {
  // Calendar date in America/Chicago for human-facing "price as of" dates.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

export function parsePrice(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/usd/i, "").trim();
  const match = cleaned.match(PRICE_RE);
  if (!match) return null;
  const amount = Number(match[1].replace(/[$,]/g, ""));
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export function asHttps(url: unknown): string | null {
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function redactSecrets(value: string, secrets: Iterable<string> = []): string {
  let out = value.replace(/([?&]apiKey=)[^&]*/gi, "$1REDACTED");
  out = out.replace(/(X-API-KEY["']?\s*[:=]\s*["']?)[^"'&\s]+/gi, "$1REDACTED");
  for (const secret of secrets) {
    if (secret && secret.length >= 8) out = out.split(secret).join("REDACTED");
  }
  return out;
}

export function isGoogleRedirectUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "google.com" ||
      host.endsWith(".google.com") ||
      host === "googleadservices.com" ||
      host.endsWith(".googleadservices.com") ||
      host === "goo.gl"
    );
  } catch {
    return false;
  }
}

export function extractRedirectTarget(url: string): string | null {
  try {
    const parsed = new URL(url);
    for (const key of ["url", "q", "adurl", "dest", "u"]) {
      const value = parsed.searchParams.get(key);
      const https = value ? asHttps(value) : null;
      if (https && !isGoogleRedirectUrl(https)) return https;
    }
    return null;
  } catch {
    return null;
  }
}

export function liveProductLookupEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.PRODUCT_LOOKUP ?? "").trim().toLowerCase();
  if (flag !== "serper" && flag !== "bestbuy" && flag !== "live") return false;
  return serperEnabled(env) || bestBuyEnabled(env);
}

export function serperEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.PRODUCT_LOOKUP ?? "").trim().toLowerCase();
  if (flag !== "serper" && flag !== "live") return false;
  return Boolean((env.SERPER_API_KEY ?? "").trim());
}

export function bestBuyEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.PRODUCT_LOOKUP ?? "").trim().toLowerCase();
  if (flag !== "bestbuy" && flag !== "live") return false;
  return Boolean((env.BESTBUY_API_KEY ?? "").trim());
}

export function parseSerperShopping(
  payload: unknown,
  options: LiveLookupOptions = {},
): ShoppingCandidate[] {
  const excluded = new Set(options.excludeUrls ?? []);
  if (!payload || typeof payload !== "object") return [];
  const rows = (payload as { shopping?: unknown }).shopping;
  if (!Array.isArray(rows)) return [];
  const out: ShoppingCandidate[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const rec = row as { title?: unknown; source?: unknown; link?: unknown; price?: unknown };
    const name = typeof rec.title === "string" ? rec.title.trim() : "";
    const raw = asHttps(rec.link);
    if (!name || !raw) continue;
    const priceValue = parsePrice(rec.price);
    if (priceValue == null) continue;
    if (excluded.has(raw)) continue;
    const store = typeof rec.source === "string" && rec.source.trim() ? rec.source.trim() : "Unknown store";
    out.push({
      product_name: name,
      model: null,
      link_url: raw,
      raw_link: raw,
      price: formatMoney(priceValue),
      price_value: priceValue,
      store,
      source_kind: "serper",
      attribution: SERPER_ATTRIBUTION,
    });
    if (out.length >= 5) break;
  }
  return out;
}

export function parseBestBuyProducts(
  payload: unknown,
  options: LiveLookupOptions = {},
): ShoppingCandidate[] {
  const excluded = new Set(options.excludeUrls ?? []);
  if (!payload || typeof payload !== "object") return [];
  const rows = (payload as { products?: unknown }).products;
  if (!Array.isArray(rows)) return [];
  const out: ShoppingCandidate[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const rec = row as {
      name?: unknown;
      model?: unknown;
      url?: unknown;
      salePrice?: unknown;
      regularPrice?: unknown;
    };
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    const raw = asHttps(rec.url);
    if (!name || !raw) continue;
    const priceValue = parsePrice(rec.salePrice) ?? parsePrice(rec.regularPrice);
    if (priceValue == null) continue;
    if (excluded.has(raw)) continue;
    out.push({
      product_name: name,
      model: typeof rec.model === "string" && rec.model.trim() ? rec.model.trim() : null,
      link_url: raw,
      raw_link: raw,
      price: formatMoney(priceValue),
      price_value: priceValue,
      store: "Best Buy",
      source_kind: "bestbuy",
      attribution: BESTBUY_ATTRIBUTION,
    });
    if (out.length >= 5) break;
  }
  return out;
}

export function recordSerperCredit(entry: {
  at: string;
  query: string;
  ok: boolean;
  result_count: number;
  status?: number;
  path?: string;
}): void {
  const path = entry.path ?? process.env.SERPER_CREDIT_LOG ?? DEFAULT_SERPER_CREDIT_LOG;
  mkdirSync(dirname(path), { recursive: true });
  const line = JSON.stringify({
    at: entry.at,
    query: entry.query,
    ok: entry.ok,
    result_count: entry.result_count,
    status: entry.status ?? null,
    credits: 1,
  });
  appendFileSync(path, `${line}\n`, { encoding: "utf8", mode: 0o600 });
}

function headersFor(kind: ShoppingSourceKind, options: LiveLookupOptions): Record<string, string> {
  const ua = options.userAgent ?? "PackOut-Ember/0.1 (product lookup; terms-allowed API client)";
  if (kind === "serper") {
    return { Accept: "application/json", "Content-Type": "application/json", "X-API-KEY": options.apiKey ?? "", "User-Agent": ua };
  }
  return { Accept: "application/json", "User-Agent": ua };
}

export async function lookupSerperShopping(
  query: string,
  options: LiveLookupOptions = {},
): Promise<ShoppingCandidate[]> {
  const fetchImpl = options.fetchImpl;
  if (!fetchImpl) throw new Error("Serper lookup needs a fetch implementation");
  const q = query.trim();
  if (!q) return [];
  const key = (options.apiKey ?? "").trim();
  if (!key) return [];
  const now = options.now ?? (() => new Date());
  let status = 0;
  let ok = false;
  let results: ShoppingCandidate[] = [];
  try {
    const response = await fetchImpl(SERPER_SHOPPING_URL, {
      method: "POST",
      headers: headersFor("serper", { ...options, apiKey: key }),
      body: JSON.stringify({ q, gl: "us", hl: "en", num: 5 }),
    });
    status = response.status;
    if (!response.ok) return [];
    const payload = (await response.json()) as unknown;
    results = parseSerperShopping(payload, options);
    ok = true;
    return results;
  } catch (err) {
    const message = redactSecrets(err instanceof Error ? err.message : String(err), [key]);
    throw new Error(`Serper shopping lookup failed: ${message}`);
  } finally {
    try {
      recordSerperCredit({
        at: now().toISOString(),
        query: q,
        ok,
        result_count: results.length,
        status,
        path: options.creditLogPath,
      });
    } catch {
      // Credit logging must never hide a lookup result.
    }
  }
}


export const SERPER_SEARCH_URL = "https://google.serper.dev/search";

export function parseSerperOrganic(payload: unknown, options: LiveLookupOptions = {}): string[] {
  const excluded = new Set(options.excludeUrls ?? []);
  if (!payload || typeof payload !== "object") return [];
  const rows = (payload as { organic?: unknown }).organic;
  if (!Array.isArray(rows)) return [];
  const out: string[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const link = asHttps((row as { link?: unknown }).link);
    if (!link || isGoogleRedirectUrl(link) || excluded.has(link)) continue;
    out.push(link);
    if (out.length >= 5) break;
  }
  return out;
}

export async function lookupSerperSearch(
  query: string,
  options: LiveLookupOptions = {},
): Promise<string[]> {
  const fetchImpl = options.fetchImpl;
  if (!fetchImpl) throw new Error("Serper lookup needs a fetch implementation");
  const q = query.trim();
  const key = (options.apiKey ?? "").trim();
  if (!q || !key) return [];
  const now = options.now ?? (() => new Date());
  let status = 0;
  let ok = false;
  let results: string[] = [];
  try {
    const response = await fetchImpl(SERPER_SEARCH_URL, {
      method: "POST",
      headers: headersFor("serper", { ...options, apiKey: key }),
      body: JSON.stringify({ q, gl: "us", hl: "en", num: 5 }),
    });
    status = response.status;
    if (!response.ok) return [];
    results = parseSerperOrganic(await response.json(), options);
    ok = true;
    return results;
  } catch (err) {
    const message = redactSecrets(err instanceof Error ? err.message : String(err), [key]);
    throw new Error(`Serper search lookup failed: ${message}`);
  } finally {
    try {
      recordSerperCredit({
        at: now().toISOString(),
        query: q,
        ok,
        result_count: results.length,
        status,
        path: options.creditLogPath,
      });
    } catch {
      // Credit logging must never hide a lookup result.
    }
  }
}


export const GOOGLE_SHOPPING_PRICE_LABEL = "Price shown on Google Shopping";

const MULTI_PART_TLDS = new Set(["co.uk", "com.au", "co.nz", "com.br", "co.jp", "com.mx", "co.in", "com.sg", "com.hk"]);

export function hostnameOf(url: string): string | null {
  const href = asHttps(url);
  if (!href) return null;
  try {
    return new URL(href).hostname.toLowerCase().replace(/^\.+|\.+$/g, "");
  } catch {
    return null;
  }
}

/** eTLD+1, e.g. www.walmart.com -> walmart.com, www.markandday.co.uk -> markandday.co.uk */
export function registrableDomain(url: string): string | null {
  const host = hostnameOf(url)?.replace(/^www\./, "");
  if (!host) return null;
  const parts = host.split(".").filter(Boolean);
  if (parts.length >= 3 && MULTI_PART_TLDS.has(parts.slice(-2).join("."))) {
    return parts.slice(-3).join(".");
  }
  if (parts.length >= 2) return parts.slice(-2).join(".");
  return parts[0] ?? null;
}

function brandLabel(domain: string): string {
  const parts = domain.toLowerCase().split(".").filter(Boolean);
  if (parts.length >= 3 && MULTI_PART_TLDS.has(parts.slice(-2).join("."))) {
    return parts.slice(0, -2).join("");
  }
  return parts.slice(0, -1).join("") || parts[0] || "";
}

/** "Walmart - Seller" and "Mark & Day" become walmart and markandday. */
export function merchantSlug(store: string): string {
  const primary = store.split(/\s+[-–—]\s+/)[0]?.trim() ?? store;
  return primary.toLowerCase().replace(/&/g, "and").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "");
}

const MERCHANT_DOMAINS: Record<string, string[]> = {
  walmart: ["walmart.com"],
  wayfair: ["wayfair.com"],
  target: ["target.com"],
  homedepot: ["homedepot.com"],
  lowes: ["lowes.com"],
  ikea: ["ikea.com"],
  etsy: ["etsy.com"],
  ebay: ["ebay.com"],
  overstock: ["overstock.com"],
  article: ["article.com"],
  westelm: ["westelm.com"],
  bestbuy: ["bestbuy.com"],
  amazon: ["amazon.com"],
  mattressfirm: ["mattressfirm.com"],
  worldmarket: ["worldmarket.com"],
};

export function storeDomainMatches(store: string, url: string): boolean {
  const slug = merchantSlug(store);
  const domain = registrableDomain(url);
  if (!slug || !domain) return false;
  if ((MERCHANT_DOMAINS[slug] ?? []).includes(domain)) return true;
  const brand = brandLabel(domain);
  if (!brand) return false;
  if (brand === slug) return true;
  if (slug.length >= 5 && brand.includes(slug)) return true;
  if (brand.length >= 5 && slug.includes(brand)) return true;
  const tokens = (store.split(/\s+[-–—]\s+/)[0] ?? store)
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4);
  return tokens.length > 0 && tokens.every((token) => brand.includes(token));
}

const REVIEW_PATH = /(^|\/)(reviews?|product-reviews)(\/|$)/i;
const SEARCH_PATH = /(^|\/)(search|keyword\.php)(\/|$)/i;
const CATEGORY_PATH = /(^|\/)(market|collections?|categor(?:y|ies)|departments?|browse|stores?)(\/|$)/i;
const WAYFAIR_BROWSE = /\/sb\d+\//i;
const PDP_PATH = /\/(p|pdp|ip|dp|gp\/product|products?|listing|itm|pd|sku|item)(\/|$)/i;

/** Product-detail pages only. Search, category, collection, and review URLs are rejected. */
export function isProductDetailUrl(url: string): boolean {
  const href = asHttps(url);
  if (!href || isGoogleRedirectUrl(href)) return false;
  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    return false;
  }
  const path = parsed.pathname || "/";
  const pathLower = path.toLowerCase();
  const parts = pathLower.split("/").filter(Boolean);
  if (REVIEW_PATH.test(pathLower)) return false;
  if (SEARCH_PATH.test(pathLower)) return false;
  if (WAYFAIR_BROWSE.test(pathLower)) return false;
  if (CATEGORY_PATH.test(pathLower)) return false;
  if (parts[0] === "c" || parts[0] === "shop") return false;
  if (PDP_PATH.test(pathLower)) return true;
  // Filter, browse, and category paths (for example /shop/home/bed-linen-sets/f/colour-white) are not product pages.
  if (parts.some((part) => part === "f" || part === "shop" || part === "category" || part === "categories" || part === "browse")) return false;
  const last = (parts[parts.length - 1] ?? "").replace(/\.(html?|aspx?)$/, "");
  if (/^c-\d+(-|$)/.test(last)) return false; // numbered category pages such as /c-99-keyboards.aspx
  // A bare slug that is plural and short with no id (for example /digital-pianos) is a category page.
  const slugLooksLikeProduct = /\d/.test(last) || last.split("-").filter(Boolean).length >= 4 || !/s$/.test(last);
  if (last.length >= 8 && last.includes("-") && slugLooksLikeProduct && !REVIEW_PATH.test(last) && last !== "keyword.php") return true;
  return false;
}

export function isSameStoreProductPage(store: string, url: string): boolean {
  return Boolean(asHttps(url) && storeDomainMatches(store, url) && isProductDetailUrl(url));
}

/** If Serper Shopping returned a Google Shopping viewer URL, resolve a store page with one Serper web search. */
export async function resolveStoreCandidate(
  candidate: ShoppingCandidate,
  options: LiveLookupOptions = {},
): Promise<{ url: string; redirected_from_google: boolean; resolution: "direct" | "google_redirect" }> {
  const first = await resolveProductLink(candidate.link_url, options);
  if (!isGoogleRedirectUrl(first.url)) return first;
  if (!options.fetchImpl || !options.apiKey) return first;
  const query = [candidate.product_name, candidate.store].filter(Boolean).join(" ");
  const organic = await lookupSerperSearch(query, options);
  const storeUrl = organic.find((link) => isSameStoreProductPage(candidate.store, link));
  if (!storeUrl) return first;
  return { url: storeUrl, redirected_from_google: true, resolution: "google_redirect" };
}

export function bestBuySearchUrl(query: string, apiKey: string): string {
  const terms = query
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 6)
    .map((word) => `search=${encodeURIComponent(word)}`)
    .join("&");
  return `https://api.bestbuy.com/v1/products(${terms})?format=json&pageSize=5&show=sku,name,salePrice,regularPrice,url,image,model,manufacturer&apiKey=${encodeURIComponent(apiKey)}`;
}

export async function lookupBestBuyProducts(
  query: string,
  options: LiveLookupOptions = {},
): Promise<ShoppingCandidate[]> {
  const fetchImpl = options.fetchImpl;
  if (!fetchImpl) throw new Error("Best Buy lookup needs a fetch implementation");
  const q = query.trim();
  const key = (options.apiKey ?? "").trim();
  if (!q || !key) return [];
  const url = bestBuySearchUrl(q, key);
  const response = await fetchImpl(url, { headers: { Accept: "application/json", "User-Agent": options.userAgent ?? "PackOut-Ember/0.1 (Best Buy Products API client)" } });
  if (!response.ok) return [];
  const payload = (await response.json()) as unknown;
  return parseBestBuyProducts(payload, options);
}

const CHECK_UA = "PackOut-Ember/0.1 (one live link check per accepted match)";

export async function resolveProductLink(
  url: string,
  options: LiveLookupOptions = {},
): Promise<{ url: string; redirected_from_google: boolean; resolution: "direct" | "google_redirect" }> {
  const extracted = isGoogleRedirectUrl(url) ? extractRedirectTarget(url) : null;
  let current = extracted ?? url;
  let redirected = Boolean(extracted) || isGoogleRedirectUrl(url);
  const fetchImpl = options.fetchImpl;
  if (!fetchImpl) {
    return { url: current, redirected_from_google: redirected, resolution: redirected ? "google_redirect" : "direct" };
  }
  for (let hop = 0; hop < 5; hop++) {
    if (!isGoogleRedirectUrl(current)) break;
    redirected = true;
    const fromQuery = extractRedirectTarget(current);
    if (fromQuery) {
      current = fromQuery;
      continue;
    }
    try {
      const response = await fetchImpl(current, {
        method: "HEAD",
        redirect: "manual",
        headers: { "User-Agent": options.userAgent ?? CHECK_UA },
      });
      const location = response.headers.get("location");
      const next = location ? asHttps(new URL(location, current).toString()) : null;
      if (!next) break;
      current = next;
    } catch {
      break;
    }
  }
  return { url: current, redirected_from_google: redirected, resolution: redirected ? "google_redirect" : "direct" };
}

export async function liveCheckUrl(
  url: string,
  options: LiveLookupOptions = {},
): Promise<LiveCheck> {
  const clock = options.now ?? (() => new Date());
  const fetchImpl = options.fetchImpl;
  const at = clock().toISOString();
  if (!fetchImpl) {
    return { ok: false, status: 0, final_url: url, redirected_from_google: isGoogleRedirectUrl(url), at };
  }
  const headers = { "User-Agent": options.userAgent ?? CHECK_UA };
  let status = 0;
  let finalUrl = url;
  try {
    let response = await fetchImpl(url, { method: "HEAD", redirect: "follow", headers });
    status = response.status;
    finalUrl = response.url || url;
    if (status === 405 || status === 501 || status === 403) {
      response = await fetchImpl(url, { method: "GET", redirect: "follow", headers });
      status = response.status;
      finalUrl = response.url || url;
    }
  } catch {
    return { ok: false, status, final_url: finalUrl, redirected_from_google: isGoogleRedirectUrl(url) || isGoogleRedirectUrl(finalUrl), at };
  }
  return {
    ok: status >= 200 && status < 400,
    status,
    final_url: finalUrl,
    redirected_from_google: isGoogleRedirectUrl(url) || isGoogleRedirectUrl(finalUrl),
    at,
  };
}

export function offerFromCandidate(
  candidate: ShoppingCandidate,
  resolved: { url: string; redirected_from_google: boolean; resolution: "direct" | "google_redirect" },
  check: LiveCheck,
  meta: { search_phrase: string; pick_reason: string; now?: Date },
): LiveOffer {
  const when = meta.now ?? new Date(check.at);
  return {
    product_name: candidate.product_name,
    model: candidate.model,
    link_url: resolved.url,
    link_kind: "product_page",
    price: candidate.price,
    price_source: candidate.attribution,
    price_date: ymd(when),
    price_as_of: check.at,
    store: candidate.store,
    source_kind: candidate.source_kind,
    attribution: candidate.attribution,
    raw_link: candidate.raw_link,
    link_resolution: resolved.resolution,
    live_check: { ...check, redirected_from_google: check.redirected_from_google || resolved.redirected_from_google },
    search_phrase: meta.search_phrase,
    pick_reason: meta.pick_reason,
  };
}

/** In-memory Best Buy offers expire after 72 hours and are never written to disk. */
const bestBuyMemory = new Map<string, { at: number; offers: ShoppingCandidate[] }>();

export function rememberBestBuyOffers(query: string, offers: ShoppingCandidate[], now = Date.now()): void {
  bestBuyMemory.set(query, { at: now, offers });
}

export function recalledBestBuyOffers(query: string, now = Date.now()): ShoppingCandidate[] | null {
  const hit = bestBuyMemory.get(query);
  if (!hit) return null;
  if (now - hit.at > BESTBUY_CACHE_HOURS * 60 * 60 * 1000) {
    bestBuyMemory.delete(query);
    return null;
  }
  return hit.offers;
}

export function clearBestBuyMemory(): void {
  bestBuyMemory.clear();
}

// Kept for existing tests that still parse the optional UPCitemdb trial payload.
export function parseUpcitemdbSearch(payload: unknown, options: LiveLookupOptions = {}): ShoppingCandidate | null {
  const excluded = new Set(options.excludeUrls ?? []);
  if (!payload || typeof payload !== "object") return null;
  const items = (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) return null;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const record = item as { title?: unknown; model?: unknown; offers?: unknown };
    const title = typeof record.title === "string" ? record.title.trim() : "";
    if (!title) continue;
    const offers = Array.isArray(record.offers) ? record.offers : [];
    for (const offer of offers) {
      if (!offer || typeof offer !== "object") continue;
      const row = offer as { merchant?: unknown; price?: unknown; link?: unknown };
      const link = asHttps(row.link);
      if (!link || excluded.has(link)) continue;
      const priceNum = parsePrice(row.price);
      if (priceNum == null) continue;
      const merchant = typeof row.merchant === "string" && row.merchant.trim() ? row.merchant.trim() : "UPCitemdb offer";
      return {
        product_name: title,
        model: typeof record.model === "string" && record.model.trim() ? record.model.trim() : null,
        link_url: link,
        raw_link: link,
        price: formatMoney(priceNum),
        price_value: priceNum,
        store: merchant,
        source_kind: "serper",
        attribution: "UPCitemdb trial (optional, not the default source)",
      };
    }
  }
  return null;
}

export function liveLookupEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return liveProductLookupEnabled(env);
}

export function countSerperCredits(path = process.env.SERPER_CREDIT_LOG || DEFAULT_SERPER_CREDIT_LOG): number {
  if (!existsSync(path)) return 0;
  let total = 0;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as { credits?: unknown };
      const n = typeof row.credits === "number" && Number.isFinite(row.credits) ? row.credits : 1;
      total += n;
    } catch {
      // skip a broken line
    }
  }
  return total;
}
