import { EmberClient } from "./ember-client.ts";
import {
  asHttps,
  bestBuyEnabled,
  liveCheckUrl,
  liveProductLookupEnabled,
  lookupBestBuyProducts,
  lookupSerperShopping,
  offerFromCandidate,
  recalledBestBuyOffers,
  rememberBestBuyOffers,
  resolveProductLink,
  isGoogleRedirectUrl,
  resolveStoreCandidate,
  isSameStoreProductPage,
  GOOGLE_SHOPPING_PRICE_LABEL,
  serperEnabled,
  type LiveCheck,
  type LiveOffer,
  type ShoppingCandidate,
} from "./product-lookup.ts";
import { emberPickCandidate, emberSearchPhrase, searchPhraseFromItem, descriptionKeywords } from "./product-ember.ts";

export type ProductMatchStatus = "auto_accepted" | "edited" | "rejected" | "unmatched" | "search_fallback";
export type ProductLinkKind = "product_page" | "search" | "manual";
export type ProductMatchAction = "approve" | "reject" | "edit" | "retry" | "lookup";

export interface ProductMatchItem {
  category: string;
  description: string;
  brand: string | null;
  model: string | null;
  search_phrase?: string | null;
}

export interface MatchHistoryEntry {
  at: string;
  action: "auto_matched" | "unmatched" | "edited" | "rejected" | "lookup_retry" | "manual_url" | "search_fallback";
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
  price_as_of?: string | null;
  store: string | null;
  status: ProductMatchStatus;
  auto_matched: boolean;
  history: MatchHistoryEntry[];
  search_phrase?: string | null;
  pick_reason?: string | null;
  attribution?: string | null;
  source_kind?: "serper" | "bestbuy" | "manual" | null;
  link_resolution?: "direct" | "google_redirect" | null;
  live_check?: LiveCheck | null;
}

export interface MatchLookupOptions {
  excludeUrls?: Iterable<string>;
  now?: () => Date;
  allowLive?: boolean;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  ember?: EmberClient | null;
  searchPhrase?: string;
  candidates?: ShoppingCandidate[];
  pick?: (candidates: ShoppingCandidate[]) => { candidate: ShoppingCandidate; reason: string } | null | Promise<{ candidate: ShoppingCandidate; reason: string } | null>;
  liveCheck?: (url: string) => LiveCheck | Promise<LiveCheck>;
  serperKey?: string;
  bestBuyKey?: string;
  creditLogPath?: string;
  skipFailedCheckRetry?: boolean;
  /** When no Muse Ember client is connected, pick with a plain word-overlap rule (no AI). */
  heuristicPick?: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PRICE_RE = /^\$\d+(?:\.\d{2})?$/;

export function isHttpsUrl(value: string): boolean {
  return Boolean(asHttps(value));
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
  return searchPhraseFromItem(item);
}

export const searchQueryFromItem = searchQueryFor;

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
    auto_matched: "Auto-matched: similar item.",
    unmatched: "No store match yet, add a link.",
    search_fallback: "Price shown on Google Shopping.",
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

export function unmatchedMatch(item: ProductMatchItem, now?: () => Date, phrase?: string): ProductMatch {
  const match: ProductMatch = {
    product_name: "",
    model: item.model,
    link_url: "",
    link_kind: "product_page",
    price: null,
    price_source: null,
    price_date: null,
    price_as_of: null,
    store: null,
    status: "unmatched",
    auto_matched: false,
    history: [],
    search_phrase: phrase ?? item.search_phrase ?? searchQueryFor(item),
    pick_reason: null,
    attribution: null,
    source_kind: null,
    link_resolution: null,
    live_check: null,
  };
  match.history = [historyEntry("unmatched", match, now)];
  return match;
}

/** Default replay path: no fictional catalog and no network. */

export function googleShoppingMatch(
  item: ProductMatchItem,
  candidate: ShoppingCandidate,
  googleUrl: string,
  phrase: string,
  reason: string | null,
  now?: () => Date,
): ProductMatch {
  const match: ProductMatch = {
    product_name: candidate.product_name,
    model: candidate.model,
    link_url: googleUrl,
    link_kind: "search",
    price: candidate.price,
    price_source: GOOGLE_SHOPPING_PRICE_LABEL,
    price_date: null,
    price_as_of: null,
    store: candidate.store,
    status: "search_fallback",
    auto_matched: false,
    history: [],
    search_phrase: phrase,
    pick_reason: reason,
    attribution: GOOGLE_SHOPPING_PRICE_LABEL,
    source_kind: candidate.source_kind,
    link_resolution: "direct",
    live_check: null,
  };
  match.history = [historyEntry("search_fallback", match, now)];
  return match;
}

export function suggestProductMatch(item: ProductMatchItem, options: MatchLookupOptions = {}): ProductMatch {
  return unmatchedMatch(item, options.now, options.searchPhrase);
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
    price_as_of: offer.price_as_of,
    store: offer.store,
    status: "auto_accepted",
    auto_matched: true,
    history: [],
    search_phrase: offer.search_phrase,
    pick_reason: offer.pick_reason,
    attribution: offer.attribution,
    source_kind: offer.source_kind,
    link_resolution: offer.link_resolution,
    live_check: offer.live_check,
  };
  match.history = [historyEntry("auto_matched", match, now)];
  return match;
}

async function collectCandidates(
  phrase: string,
  options: MatchLookupOptions,
): Promise<ShoppingCandidate[]> {
  if (options.candidates) {
    const excluded = new Set(options.excludeUrls ?? []);
    return options.candidates.filter((row) => !excluded.has(row.link_url) && !excluded.has(row.raw_link));
  }
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? (options.allowLive ? fetch : undefined);
  const out: ShoppingCandidate[] = [];
  if (bestBuyEnabled(env) || options.bestBuyKey) {
    const key = (options.bestBuyKey ?? env.BESTBUY_API_KEY ?? "").trim();
    if (key && fetchImpl) {
      const cached = recalledBestBuyOffers(phrase);
      if (cached) {
        out.push(...cached);
      } else {
        const fresh = await lookupBestBuyProducts(phrase, {
          fetchImpl,
          apiKey: key,
          excludeUrls: options.excludeUrls,
          now: options.now,
        });
        rememberBestBuyOffers(phrase, fresh);
        out.push(...fresh);
      }
    }
  }
  if (serperEnabled(env) || options.serperKey) {
    const key = (options.serperKey ?? env.SERPER_API_KEY ?? "").trim();
    if (key && fetchImpl) {
      const rows = await lookupSerperShopping(phrase, {
        fetchImpl,
        apiKey: key,
        excludeUrls: options.excludeUrls,
        now: options.now,
        creditLogPath: options.creditLogPath,
      });
      out.push(...rows);
    }
  }
  const excluded = new Set(options.excludeUrls ?? []);
  return out.filter((row) => !excluded.has(row.link_url) && !excluded.has(row.raw_link)).slice(0, 5);
}

async function pickCandidate(
  item: ProductMatchItem,
  candidates: ShoppingCandidate[],
  options: MatchLookupOptions,
): Promise<{ candidate: ShoppingCandidate; reason: string } | null> {
  if (candidates.length === 0) return null;
  if (options.pick) return options.pick(candidates);
  if (options.ember) return emberPickCandidate(item, candidates, options.ember);
  if (options.heuristicPick) return heuristicPickCandidate(item, candidates);
  return null;
}

const STOP_WORDS = new Set(["with", "and", "the", "for", "next", "against", "shown", "from", "that", "this", "small", "large", "light", "dark"]);

// Title words that mean a toy, accessory, or print rather than the item itself (unless the photo description says so too).
const NOT_THE_ITEM = new Set(["toy", "thumb", "kalimba", "miniature", "mini", "kids", "kid", "children", "dollhouse", "replica", "cover", "case", "bench", "poster", "sticker", "print", "painting", "decal", "ornament", "figurine", "keychain", "stool", "canvas", "sheet", "sheets", "comforter", "bedding", "pillowcase", "pillowcases", "wall", "art", "framed", "bag", "bags", "game", "games", "stand", "desk", "table", "holder", "mount", "rack", "pedal", "pedals"].map((w) => stem(w)));

function words(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function stem(word: string): string {
  return word.length > 4 && word.endsWith("s") ? word.slice(0, -1) : word;
}

/**
 * Plain, non-AI fallback picker used only when Muse Ember is not connected (the public judge demo).
 * The candidate's title must contain the item's category word (for example "lamp"), and the best word overlap
 * with the photo description wins. The reason says plainly that no AI picked it.
 */
export function heuristicPickCandidate(
  item: ProductMatchItem,
  candidates: ShoppingCandidate[],
): { candidate: ShoppingCandidate; reason: string } | null {
  const category = words(item.category).map(stem);
  // Match against the key words of the AI-written description (brand, model, size, material, color, ...).
  const wanted = new Set(descriptionKeywords(item, 20).filter((w) => w.length >= 3).map(stem));
  const identity = new Set(words(`${item.brand ?? ""} ${item.model ?? ""}`).map(stem));
  let best: { candidate: ShoppingCandidate; score: number } | null = null;
  for (const candidate of candidates) {
    if (!candidate.price || candidate.price_value < 0) continue;
    const slug = candidate.link_url.split("?")[0].split("/").slice(3).join(" ");
    const title = new Set(words(`${candidate.product_name} ${slug}`).map(stem));
    if (category.length > 0 && !category.some((w) => title.has(w))) continue;
    if ([...title].some((w) => NOT_THE_ITEM.has(w) && !wanted.has(w))) continue;
    let score = 0;
    for (const w of title) if (wanted.has(w)) score += identity.has(w) ? 3 : 1;
    if (!best || score > best.score) best = { candidate, score };
  }
  if (!best) return null;
  return { candidate: best.candidate, reason: "Closest word match to the photo description (picked by a plain word-match rule, not AI)." };
}


async function retryAfterFailedCheck(
  item: ProductMatchItem,
  phrase: string,
  candidates: ShoppingCandidate[],
  failedUrls: string[],
  options: MatchLookupOptions,
): Promise<ProductMatch | null> {
  if (options.skipFailedCheckRetry) return null;
  const excluded = new Set([...(options.excludeUrls ?? []), ...failedUrls].filter(Boolean));
  const remaining = candidates.filter((row) => !excluded.has(row.link_url) && !excluded.has(row.raw_link));
  if (remaining.length === 0) return null;
  return lookupProductMatch(item, {
    ...options,
    searchPhrase: phrase,
    candidates,
    excludeUrls: excluded,
    skipFailedCheckRetry: true,
  });
}

export async function lookupProductMatch(
  item: ProductMatchItem,
  options: MatchLookupOptions = {},
): Promise<ProductMatch> {
  const env = options.env ?? process.env;
  const allowLive = options.allowLive ?? (options.candidates != null || options.pick != null || liveProductLookupEnabled(env));
  const phrase = (options.searchPhrase ?? item.search_phrase ?? "").trim()
    || (options.ember ? await emberSearchPhrase(item, options.ember) : searchQueryFor(item));
  if (!allowLive && !options.candidates) return unmatchedMatch(item, options.now, phrase);

  const candidates = await collectCandidates(phrase, options);
  const picked = await pickCandidate(item, candidates, options);
  if (!picked) return unmatchedMatch(item, options.now, phrase);

  const { candidate, reason } = picked;
  const https = asHttps(candidate.link_url) ?? asHttps(candidate.raw_link);
  if (!https || candidate.price_value < 0 || !candidate.price) {
    return unmatchedMatch(item, options.now, phrase);
  }

  const resolved = await resolveStoreCandidate({ ...candidate, link_url: https }, {
    fetchImpl: options.fetchImpl ?? (allowLive ? fetch : undefined),
    now: options.now,
    apiKey: options.serperKey ?? env.SERPER_API_KEY,
    creditLogPath: options.creditLogPath,
  });
  const googleLink = (isGoogleRedirectUrl(https) ? https : null) || (isGoogleRedirectUrl(candidate.link_url) ? asHttps(candidate.link_url) : null) || (isGoogleRedirectUrl(candidate.raw_link) ? asHttps(candidate.raw_link) : null);
  const acceptable = isSameStoreProductPage(candidate.store, resolved.url);
  if (!acceptable) {
    const retried = await retryAfterFailedCheck(item, phrase, candidates, [https, candidate.link_url, candidate.raw_link, resolved.url], options);
    if (retried && retried.status === "auto_accepted") return retried;
    if (googleLink && candidate.price && candidate.price_value >= 0) {
      return googleShoppingMatch(item, candidate, googleLink, phrase, reason, options.now);
    }
    const missed = retried && retried.status === "search_fallback" ? retried : unmatchedMatch(item, options.now, phrase);
    missed.pick_reason = missed.pick_reason || reason;
    return missed;
  }

  const check = options.liveCheck
    ? await options.liveCheck(resolved.url)
    : await liveCheckUrl(resolved.url, {
      fetchImpl: options.fetchImpl ?? (allowLive ? fetch : undefined),
      now: options.now,
    });
  if (!check.ok) {
    const retried = await retryAfterFailedCheck(item, phrase, candidates, [https, candidate.link_url, candidate.raw_link, resolved.url], options);
    if (retried && retried.status === "auto_accepted") return retried;
    if (googleLink && candidate.price && candidate.price_value >= 0) {
      const fallback = googleShoppingMatch(item, candidate, googleLink, phrase, reason, options.now);
      fallback.live_check = check;
      return fallback;
    }
    const missed = retried ?? unmatchedMatch(item, options.now, phrase);
    missed.pick_reason = missed.pick_reason || reason;
    missed.live_check = missed.live_check ?? check;
    return missed;
  }

  const offer = offerFromCandidate(candidate, resolved, check, {
    search_phrase: phrase,
    pick_reason: reason,
    now: (options.now ?? (() => new Date()))(),
  });
  return fromLiveOffer(offer, options.now);
}

export function applyProductMatchPatch(
  current: ProductMatch,
  patch: Partial<Pick<ProductMatch, "product_name" | "model" | "link_url" | "link_kind" | "price" | "price_source" | "price_date" | "store">>,
): ProductMatch {
  return { ...current, ...patch };
}

export type ProductMatchPatch = Partial<ProductMatchDecision>;

export function isExportableMatch(match: ProductMatch | null | undefined): match is ProductMatch {
  if (!match) return false;
  return match.status === "auto_accepted" || match.status === "edited";
}

export function productMatchLabel(match: ProductMatch): string {
  if (match.status === "rejected") return "Rejected";
  if (match.status === "edited") return match.link_kind === "manual" ? "Manual URL" : "Edited match";
  if (match.status === "unmatched") return "No store match yet, add a link";
  if (match.status === "search_fallback") return "Price shown on Google Shopping";
  return "Auto-matched: similar item";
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

function applyEdit(
  current: ProductMatch,
  decision: ProductMatchDecision,
  now?: () => Date,
): { ok: true; match: ProductMatch } | { ok: false; error: string } {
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
  const manual = Boolean(decision.link_url && decision.link_url !== current.link_url) || decision.link_kind === "manual";
  const match: ProductMatch = {
    ...current,
    ...patched,
    model: patched.model ?? null,
    link_kind: manual ? "manual" : patched.link_kind,
    price: patched.price ?? null,
    price_source: patched.price_source ?? null,
    price_date: patched.price_date ?? null,
    store: patched.store ?? null,
    status: "edited",
    auto_matched: false,
    source_kind: manual ? "manual" : current.source_kind,
    history: [
      ...current.history,
      historyEntry(manual ? "manual_url" : "edited", { ...patched, store: patched.store ?? null }, now),
    ],
  };
  return { ok: true, match };
}

/** Sync decisions: approve, edit, or reject/retry without a live lookup (falls back to unmatched). */
export function applyProductMatchDecision(
  item: ProductMatchItem,
  current: ProductMatch,
  decision: ProductMatchDecision,
  options: MatchLookupOptions = {},
): { ok: true; match: ProductMatch } | { ok: false; error: string } {
  const now = options.now;
  if (decision.action === "approve") {
    if (!isExportableMatch(current)) {
      return { ok: false, error: "A rejected or unmatched line cannot be approved in place. Look it up again or enter a URL." };
    }
    return { ok: true, match: current };
  }
  if (decision.action === "reject" || decision.action === "retry" || decision.action === "lookup") {
    const history = decision.action === "reject"
      ? [...current.history, historyEntry("rejected", current, now)]
      : current.history;
    const next = unmatchedMatch(item, now);
    next.history = [...history, historyEntry(decision.action === "reject" ? "lookup_retry" : "unmatched", next, now)];
    return { ok: true, match: next };
  }
  return applyEdit(current, decision, now);
}

export async function applyProductMatchDecisionAsync(
  item: ProductMatchItem,
  current: ProductMatch,
  decision: ProductMatchDecision,
  options: MatchLookupOptions = {},
): Promise<{ ok: true; match: ProductMatch } | { ok: false; error: string }> {
  if (decision.action !== "reject" && decision.action !== "retry" && decision.action !== "lookup") {
    return applyProductMatchDecision(item, current, decision, options);
  }
  const now = options.now;
  const history = decision.action === "reject"
    ? [...current.history, historyEntry("rejected", current, now)]
    : current.history;
  const next = await lookupProductMatch(item, {
    ...options,
    excludeUrls: [...(options.excludeUrls ?? []), current.link_url].filter(Boolean),
  });
  const retryAction = next.status === "unmatched" ? "unmatched" : "lookup_retry";
  next.history = [...history, historyEntry(retryAction, next, now)];
  return { ok: true, match: next };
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

export const isSafeHttpUrl = isHttpsUrl;
