// Suggested product matches for an adjuster: a name, model, terms-safe search or manual link,
// and an optional price with its source and date. Never auto-final. No network, no paid APIs, no scraping.
export type ProductMatchStatus = "suggested" | "approved" | "rejected";
export type ProductLinkKind = "search" | "manual";

export interface ProductMatch {
  product_name: string;
  model: string | null;
  link_url: string;
  link_kind: ProductLinkKind;
  price: string | null;
  price_source: string | null;
  price_date: string | null;
  status: ProductMatchStatus;
  edited: boolean;
}

export interface ProductMatchItem {
  description?: string | null;
  category?: string | null;
  brand?: string | null;
  model?: string | null;
}

export interface ProductMatchPatch {
  product_name?: string;
  model?: string | null;
  link_url?: string;
  link_kind?: ProductLinkKind;
  price?: string | null;
  price_source?: string | null;
  price_date?: string | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_QUERY = 200;

export function cleanDescription(text: string | null | undefined): string {
  return String(text ?? "").replace(/^MOCK draft:\s*/i, "").trim();
}

export function suggestProductName(item: ProductMatchItem): string {
  const brand = String(item.brand ?? "").trim();
  const model = String(item.model ?? "").trim();
  const category = String(item.category ?? "").trim();
  if (brand && model) return `${brand} ${model}`;
  if (brand && category) return `${brand} ${category}`;
  if (brand) return brand;
  const desc = cleanDescription(item.description);
  if (desc) return desc;
  return category || "Item";
}

export function searchQueryFromItem(item: ProductMatchItem): string {
  const parts = [item.brand, item.model, item.category, cleanDescription(item.description)]
    .map((v) => String(v ?? "").trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const p of parts) {
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(p);
  }
  const query = unique.join(" ").replace(/\s+/g, " ").trim();
  return query.length > MAX_QUERY ? query.slice(0, MAX_QUERY).trim() : query;
}

/** Terms-safe Google Shopping search link. This is a link the adjuster opens, not a scraped result. */
export function buildSearchLink(query: string): string {
  const q = query.trim() || "item";
  return `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(q)}`;
}

export function isSafeHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (!u.hostname) return false;
    return true;
  } catch {
    return false;
  }
}

export function suggestProductMatch(item: ProductMatchItem): ProductMatch {
  const product_name = suggestProductName(item);
  const model = String(item.model ?? "").trim() || null;
  const query = searchQueryFromItem(item) || product_name;
  return {
    product_name,
    model,
    link_url: buildSearchLink(query),
    link_kind: "search",
    price: null,
    price_source: null,
    price_date: null,
    status: "suggested",
    edited: false,
  };
}

function blankToNull(v: string | null | undefined): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s : null;
}

export function applyProductMatchPatch(current: ProductMatch, patch: ProductMatchPatch = {}): ProductMatch {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as ProductMatchPatch;
  const next: ProductMatch = {
    ...current,
    product_name: defined.product_name != null ? String(defined.product_name).trim() : current.product_name,
    model: defined.model !== undefined ? blankToNull(defined.model) : current.model,
    link_kind: defined.link_kind === "manual" || defined.link_kind === "search" ? defined.link_kind : current.link_kind,
    link_url: defined.link_url != null ? String(defined.link_url).trim() : current.link_url,
    price: defined.price !== undefined ? blankToNull(defined.price) : current.price,
    price_source: defined.price_source !== undefined ? blankToNull(defined.price_source) : current.price_source,
    price_date: defined.price_date !== undefined ? blankToNull(defined.price_date) : current.price_date,
    edited: current.edited || Object.keys(defined).length > 0,
  };
  if (next.link_kind === "search" && defined.link_url == null && defined.link_kind === "search") {
    // Keep a generated search link in sync when the reviewer goes back to search and does not paste a URL.
    next.link_url = buildSearchLink(next.product_name);
  }
  return next;
}

export function validateProductMatch(match: ProductMatch, forApprove = false): string | null {
  if (forApprove && !String(match.product_name ?? "").trim()) return "A product name is required before approving a match.";
  if (forApprove && !isSafeHttpUrl(match.link_url)) return "The product link must be an http or https URL.";
  if (match.link_url && !isSafeHttpUrl(match.link_url)) return "The product link must be an http or https URL.";
  if (match.price && !match.price_source) return "A price must include its source.";
  if (match.price && !match.price_date) return "A price must include its date.";
  if (match.price_date && !DATE_RE.test(match.price_date)) return "Price date must be YYYY-MM-DD.";
  return null;
}

/** Approved matches only. Unapproved suggestions never appear on the adjuster share or in the spreadsheet export. */
export function approvedProductExport(match: ProductMatch | null | undefined): {
  product_name: string;
  product_model: string;
  product_link: string;
  product_price: string;
  product_price_source: string;
  product_price_date: string;
} {
  if (!match || match.status !== "approved") {
    return {
      product_name: "",
      product_model: "",
      product_link: "",
      product_price: "",
      product_price_source: "",
      product_price_date: "",
    };
  }
  return {
    product_name: match.product_name,
    product_model: match.model ?? "",
    product_link: match.link_url,
    product_price: match.price ?? "",
    product_price_source: match.price_source ?? "",
    product_price_date: match.price_date ?? "",
  };
}
