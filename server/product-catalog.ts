import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface CatalogProduct {
  id: string;
  category: string;
  keywords: string[];
  product_name: string;
  model: string | null;
  url: string;
  price: string;
  store: string;
  price_source: string;
  price_date: string;
}

export interface ProductCatalog {
  mock: boolean;
  label: string;
  store: string;
  price_source: string;
  price_date: string;
  items: CatalogProduct[];
}

export interface CatalogQuery {
  category?: string | null;
  description?: string | null;
  brand?: string | null;
  model?: string | null;
}

const DEFAULT_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "data",
  "fixtures",
  "product-catalog.json",
);

export function loadProductCatalog(path = DEFAULT_PATH): ProductCatalog {
  const raw = JSON.parse(readFileSync(path, "utf8")) as ProductCatalog;
  if (!Array.isArray(raw.items)) {
    throw new Error("product catalog is missing items");
  }
  return raw;
}

function tokens(value: string | null | undefined): string[] {
  return String(value ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part.length >= 2);
}

export function scoreCatalogProduct(item: CatalogProduct, query: CatalogQuery): number {
  const hay = new Set([
    ...tokens(query.description),
    ...tokens(query.brand),
    ...tokens(query.model),
    ...tokens(query.category),
  ]);
  let score = 0;
  if (query.category && item.category.toLowerCase() === query.category.toLowerCase()) {
    score += 10;
  }
  for (const keyword of item.keywords) {
    const parts = tokens(keyword);
    if (parts.length === 0) continue;
    if (parts.every((part) => hay.has(part))) score += 3;
    else if (parts.some((part) => hay.has(part))) score += 1;
  }
  return score;
}

export function findCatalogMatches(
  query: CatalogQuery,
  options: { catalog?: ProductCatalog; excludeUrls?: Iterable<string> } = {},
): { product: CatalogProduct; score: number }[] {
  const catalog = options.catalog ?? loadProductCatalog();
  const excluded = new Set(options.excludeUrls ?? []);
  return catalog.items
    .filter((item) => !excluded.has(item.url))
    .map((product) => ({ product, score: scoreCatalogProduct(product, query) }))
    .filter((row) => row.score >= 10)
    .sort((a, b) => b.score - a.score || a.product.id.localeCompare(b.product.id));
}

export function bestCatalogMatch(
  query: CatalogQuery,
  options: { catalog?: ProductCatalog; excludeUrls?: Iterable<string> } = {},
): CatalogProduct | null {
  return findCatalogMatches(query, options)[0]?.product ?? null;
}
