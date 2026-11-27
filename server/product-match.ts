import { bestCatalogMatch, type CatalogProduct, type ProductCatalog } from "./product-catalog.ts";
import {
  liveLookupEnabled,
  lookupUpcitemdbSearch,
  type LiveOffer,
} from "./product-lookup.ts";

export type ProductMatchStatus = "auto_accepted" | "edited" | "rejected" | "search_fallback";
export type ProductLinkKind = "product_page" | "search" | "manual";
export type ProductMatchAction = "approve" | "reject" | "edit" | "retry";

export interface ProductMatchItem {
  category: string;
  description: string;
  brand: string | null;
  model: string | null;
}

export interface MatchHistoryEntry {
  at: string;
  action: "auto_matched" | "search_fallback" | "edited" | "rejected" | "lookup_retry" | "manual_url";
  label: string;
  product_name?: string;
  link_url?: string;
  link_kind?: ProductLinkKind;
  price?: string | null;
  store?: string | null;
}

export interface ProductMatch {
  product_name: string;
  model: string | null;
  link_url: string;
  link_kind: ProductLinkKind;
  price: string | null;
  price_source: string | null;
  price_date: string | null;
  store: string | null;
  status: ProductMatchStatus;
  auto_matched: boolean;
  history: MatchHistoryEntry[];
}

export interface MatchLookupOptions {
  catalog?: ProductCatalog;
  excludeUrls?: Iterable<string>;
  now?: () => Date;
  allowLive?: boolean;
  fetchImpl?: typeof fetch;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PRICE_RE = /^\$\d+(?:\.\d{2})?$/;

export function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

export function isIsoDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isPrice(value: string): boolean {
  return PRICE_RE.test(value);
}

export function searchQueryFor(item: ProductMatchItem): string {
  return [item.brand, item.model, item.category, item.description]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildSearchLink(itemOrQuery: ProductMatchItem | string): string {
  const query = (typeof itemOrQuery === "string" ? itemOrQuery : searchQueryFor(itemOrQuery)) || "household item";
  return `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(query)}`;
}

function isoNow(now?: () => Date): string {
  return (now ?? (() => new Date()))().toISOString();
}

function historyEntry(
  action: MatchHistoryEntry["action"],
  match: Pick<ProductMatch, "product_name" | "link_url" | "link_kind" | "price" | "store">,
  now?: () => Date,
): MatchHistoryEntry {
  const labels: Record<MatchHistoryEntry["action"], string> = {
    auto_matched: "Auto-matched from the demo catalog.",
    search_fallback: "No product page found. Fell back to a shopping search link.",
    edited: "Reviewer edited the match.",
    rejected: "Reviewer rejected the match.",
    lookup_retry: "Looked up a replacement after a rejection.",
    manual_url: "Reviewer entered a product URL.",
  };
  return {
    at: isoNow(now),
    action,
    label: labels[action],
    product_name: match.product_name,
    link_url: match.link_url,
    link_kind: match.link_kind,
    price: match.price,
    store: match.store,
  };
}

function fromCatalog(product: CatalogProduct, now?: () => Date): ProductMatch {
  const match: ProductMatch = {
    product_name: product.product_name,
    model: product.model,
    link_url: product.url,
    link_kind: "product_page",
    price: product.price,
    price_source: product.price_source,
    price_date: product.price_date,
    store: product.store,
    status: "auto_accepted",
    auto_matched: true,
    history: [],
  };
  match.history = [historyEntry("auto_matched", match, now)];
  return match;
}

function fromLiveOffer(offer: LiveOffer, now?: () => Date): ProductMatch {
  const match: ProductMatch = {
    product_name: offer.product_name,
    model: offer.model,
    link_url: offer.link_url,
    link_kind: "product_page",
    price: offer.price,
    price_source: offer.price_source,
    price_date: offer.price_date,
    store: offer.store,
    status: "auto_accepted",
    auto_matched: true,
    history: [],
  };
  match.history = [historyEntry("auto_matched", match, now)];
  return match;
}

export function searchFallbackMatch(item: ProductMatchItem, now?: () => Date): ProductMatch {
  const match: ProductMatch = {
    product_name: item.description || item.category,
    model: item.model,
    link_url: buildSearchLink(item),
    link_kind: "search",
    price: null,
    price_source: null,
    price_date: null,
    store: "Google Shopping search (not a product page)",
    status: "search_fallback",
    auto_matched: true,
    history: [],
  };
  match.history = [historyEntry("search_fallback", match, now)];
  return match;
}

export async function lookupProductMatch(
  item: ProductMatchItem,
  options: MatchLookupOptions = {},
): Promise<ProductMatch> {
  const catalogHit = bestCatalogMatch(item, {
    catalog: options.catalog,
    excludeUrls: options.excludeUrls,
  });
  if (catalogHit) return fromCatalog(catalogHit, options.now);
  if (options.allowLive || (options.allowLive !== false && liveLookupEnabled())) {
    const query = searchQueryFor(item);
    if (query && options.fetchImpl) {
      const offer = await lookupUpcitemdbSearch(query, {
        fetchImpl: options.fetchImpl,
        excludeUrls: options.excludeUrls,
        now: options.now,
      });
      if (offer) return fromLiveOffer(offer, options.now);
    }
  }
  return searchFallbackMatch(item, options.now);
}

/** Auto-accept the first catalog or search-fallback match. Owner Go t2152u. */
export function suggestProductMatch(item: ProductMatchItem, options: MatchLookupOptions = {}): ProductMatch {
  const catalogHit = bestCatalogMatch(item, {
    catalog: options.catalog,
    excludeUrls: options.excludeUrls,
  });
  if (catalogHit) return fromCatalog(catalogHit, options.now);
  return searchFallbackMatch(item, options.now);
}


export const searchQueryFromItem = searchQueryFor;
export const isSafeHttpUrl = isHttpsUrl;

export function applyProductMatchPatch(
  current: ProductMatch,
  patch: Partial<Pick<ProductMatch, "product_name" | "model" | "link_url" | "link_kind" | "price" | "price_source" | "price_date" | "store">>,
): ProductMatch {
  return { ...current, ...patch };
}

export type ProductMatchPatch = Partial<ProductMatchDecision>;

export function isExportableMatch(match: ProductMatch | null | undefined): match is ProductMatch {
  if (!match) return false;
  return match.status === "auto_accepted" || match.status === "edited" || match.status === "search_fallback";
}

export function productMatchLabel(match: ProductMatch): string {
  if (match.status === "rejected") return "Rejected";
  if (match.status === "edited") return match.link_kind === "manual" ? "Manual URL" : "Edited match";
  if (match.status === "search_fallback") return "Search link — no product page";
  return "Auto-matched";
}

export function validateProductMatch(input: {
  product_name?: unknown;
  model?: unknown;
  link_url?: unknown;
  link_kind?: unknown;
  price?: unknown;
  price_source?: unknown;
  price_date?: unknown;
  store?: unknown;
}): string | null {
  const name = typeof input.product_name === "string" ? input.product_name.trim() : "";
  if (!name) return "Product name is required.";
  const url = typeof input.link_url === "string" ? input.link_url.trim() : "";
  if (!isHttpsUrl(url)) return "Product link must be an https URL.";
  const kind = input.link_kind;
  if (kind !== undefined && kind !== "product_page" && kind !== "search" && kind !== "manual") {
    return "Product link kind is invalid.";
  }
  const model = input.model;
  if (model != null && typeof model !== "string") return "Product model must be text.";
  const store = input.store;
  if (store != null && typeof store !== "string") return "Store name must be text.";
  const price = input.price;
  const source = input.price_source;
  const date = input.price_date;
  const hasPrice = price != null && String(price).trim() !== "";
  if (!hasPrice) {
    if ((source != null && String(source).trim() !== "") || (date != null && String(date).trim() !== "")) {
      return "A price source and date need a price.";
    }
    return null;
  }
  if (typeof price !== "string" || !isPrice(price)) return "Price must look like $12.00.";
  if (typeof source !== "string" || !source.trim()) return "A priced match needs a source.";
  if (typeof date !== "string" || !isIsoDate(date)) return "A priced match needs a YYYY-MM-DD date.";
  return null;
}

export interface ProductMatchDecision {
  action: ProductMatchAction;
  product_name?: string;
  model?: string | null;
  link_url?: string;
  link_kind?: ProductLinkKind;
  price?: string | null;
  price_source?: string | null;
  price_date?: string | null;
  store?: string | null;
}

export function applyProductMatchDecision(
  item: ProductMatchItem,
  current: ProductMatch,
  decision: ProductMatchDecision,
  options: MatchLookupOptions = {},
): { ok: true; match: ProductMatch } | { ok: false; error: string } {
  const now = options.now;
  if (decision.action === "approve") {
    // Already auto-accepted or edited matches stay exportable. Approve is a no-op keep.
    if (!isExportableMatch(current)) {
      return { ok: false, error: "A rejected match cannot be approved in place. Look it up again or enter a URL." };
    }
    return { ok: true, match: current };
  }

  if (decision.action === "reject") {
    const rejected: ProductMatch = {
      ...current,
      status: "rejected",
      auto_matched: false,
      history: [...current.history, historyEntry("rejected", current, now)],
    };
    const next = suggestProductMatch(item, {
      ...options,
      excludeUrls: [...(options.excludeUrls ?? []), current.link_url],
    });
    next.history = [
      ...rejected.history,
      historyEntry(next.status === "search_fallback" ? "search_fallback" : "lookup_retry", next, now),
    ];
    return { ok: true, match: next };
  }

  if (decision.action === "retry") {
    const next = suggestProductMatch(item, {
      ...options,
      excludeUrls: [...(options.excludeUrls ?? []), current.link_url],
    });
    next.history = [
      ...current.history,
      historyEntry(next.status === "search_fallback" ? "search_fallback" : "lookup_retry", next, now),
    ];
    return { ok: true, match: next };
  }

  const patched = {
    product_name: decision.product_name ?? current.product_name,
    model: decision.model !== undefined ? decision.model : current.model,
    link_url: decision.link_url ?? current.link_url,
    link_kind: decision.link_kind ?? (decision.link_url && decision.link_url !== current.link_url ? "manual" : current.link_kind),
    price: decision.price !== undefined ? decision.price : current.price,
    price_source: decision.price_source !== undefined ? decision.price_source : current.price_source,
    price_date: decision.price_date !== undefined ? decision.price_date : current.price_date,
    store: decision.store !== undefined ? decision.store : current.store,
  };
  const error = validateProductMatch(patched);
  if (error) return { ok: false, error };
  const manual = Boolean(decision.link_url && decision.link_url !== current.link_url);
  const match: ProductMatch = {
    ...patched,
    model: patched.model ?? null,
    link_kind: manual ? "manual" : patched.link_kind,
    price: patched.price ?? null,
    price_source: patched.price_source ?? null,
    price_date: patched.price_date ?? null,
    store: patched.store ?? null,
    status: "edited",
    auto_matched: false,
    history: [
      ...current.history,
      historyEntry(manual ? "manual_url" : "edited", { ...patched, store: patched.store ?? null }, now),
    ],
  };
  return { ok: true, match };
}

export function approvedProductExport(match: ProductMatch | null | undefined): {
  product_name: string;
  product_model: string;
  product_link: string;
  product_price: string;
  product_price_source: string;
  product_price_date: string;
  product_store: string;
} {
  if (!isExportableMatch(match)) {
    return {
      product_name: "",
      product_model: "",
      product_link: "",
      product_price: "",
      product_price_source: "",
      product_price_date: "",
      product_store: "",
    };
  }
  return {
    product_name: match.product_name,
    product_model: match.model ?? "",
    product_link: match.link_url,
    product_price: match.price ?? "",
    product_price_source: match.price_source ?? "",
    product_price_date: match.price_date ?? "",
    product_store: match.store ?? "",
  };
}
