// Automatic store lookup on Review: lines whose AI description is written, with no match yet and no earlier try.
// The server still enforces the daily and per-session caps, so this only limits how many a page load starts.

export const AUTO_LOOKUP_MAX = 6;

interface AutoItem {
  id: string;
  description?: unknown;
  product_match?: { status?: unknown; link_url?: unknown; history?: unknown } | null;
}

export function pickAutoLookupIds(items: AutoItem[], ackedIds: ReadonlySet<string>, max: number = AUTO_LOOKUP_MAX): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (out.length >= max) break;
    if (!ackedIds.has(item.id)) continue;
    if (typeof item.description !== "string" || item.description.trim() === "") continue;
    const match = item.product_match;
    const status = match?.status;
    if (status && status !== "unmatched") continue;
    if (match?.link_url) continue;
    const tries = Array.isArray(match?.history) ? (match!.history as unknown[]).length : 0;
    if (tries > 1) continue; // a lookup already ran and found nothing
    out.push(item.id);
  }
  return out;
}
