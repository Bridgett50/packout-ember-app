/**
 * Optional live lookup client. Default replay, CI, and this $0 session leave
 * it off. Tests inject a fake fetch. Never scrape store HTML.
 */
export interface LiveOffer {
  product_name: string;
  model: string | null;
  link_url: string;
  link_kind: "product_page";
  price: string;
  price_source: string;
  price_date: string;
  store: string;
}

export interface LiveLookupOptions {
  fetchImpl?: typeof fetch;
  userAgent?: string;
  now?: () => Date;
  excludeUrls?: Iterable<string>;
}

function formatMoney(value: number): string {
  return `$${value.toFixed(2)}`;
}

function ymd(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function asHttps(url: unknown): string | null {
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function parseUpcitemdbSearch(payload: unknown, options: LiveLookupOptions = {}): LiveOffer | null {
  const excluded = new Set(options.excludeUrls ?? []);
  const clock = options.now ?? (() => new Date());
  if (!payload || typeof payload !== "object") return null;
  const items = (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) return null;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const record = item as {
      title?: unknown;
      brand?: unknown;
      model?: unknown;
      offers?: unknown;
    };
    const title = typeof record.title === "string" ? record.title.trim() : "";
    if (!title) continue;
    const offers = Array.isArray(record.offers) ? record.offers : [];
    for (const offer of offers) {
      if (!offer || typeof offer !== "object") continue;
      const row = offer as {
        merchant?: unknown;
        price?: unknown;
        link?: unknown;
        updated_t?: unknown;
      };
      const link = asHttps(row.link);
      if (!link || excluded.has(link)) continue;
      const priceNum = typeof row.price === "number" ? row.price : Number(row.price);
      if (!Number.isFinite(priceNum) || priceNum < 0) continue;
      const merchant = typeof row.merchant === "string" && row.merchant.trim() ? row.merchant.trim() : "UPCitemdb offer";
      const updated =
        typeof row.updated_t === "number" && Number.isFinite(row.updated_t)
          ? new Date(row.updated_t * 1000)
          : clock();
      return {
        product_name: title,
        model: typeof record.model === "string" && record.model.trim() ? record.model.trim() : null,
        link_url: link,
        link_kind: "product_page",
        price: formatMoney(priceNum),
        price_source: `UPCitemdb trial (${merchant})`,
        price_date: ymd(updated),
        store: merchant,
      };
    }
  }
  return null;
}

export async function lookupUpcitemdbSearch(
  query: string,
  options: LiveLookupOptions = {},
): Promise<LiveOffer | null> {
  const fetchImpl = options.fetchImpl;
  if (!fetchImpl) {
    throw new Error("live UPCitemdb lookup needs an injected fetch and is off by default");
  }
  const q = query.trim();
  if (!q) return null;
  const url = `https://api.upcitemdb.com/prod/trial/search?s=${encodeURIComponent(q)}`;
  const response = await fetchImpl(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": options.userAgent ?? "PackOut-Ember/0.1 (demo research client; no default live use)",
    },
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as unknown;
  return parseUpcitemdbSearch(payload, options);
}

export function liveLookupEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PRODUCT_LOOKUP === "upcitemdb";
}
