// Deterministic CSV export of approved items. No AI. box_id is blank unless a person approved that box.
// Auto-accepted, edited, and search-fallback product-match columns travel with approved inventory lines.
export interface ExportItem {
  id: string; room: string; description: string; category: string; brand: string | null; model: string | null;
  serial_number: string | null; condition_observed: string; status: string; box_id?: string;
  product_name?: string; product_model?: string; product_link?: string;
  product_price?: string; product_price_source?: string; product_price_date?: string; product_store?: string;
}
const COLS: (keyof ExportItem)[] = [
  "id", "room", "description", "category", "brand", "model", "serial_number", "condition_observed", "status", "box_id",
  "product_name", "product_model", "product_link", "product_price", "product_price_source", "product_price_date", "product_store",
];
export function toCsv(items: ExportItem[], onlyApproved = true): string {
  const rows = items.filter((i) => !onlyApproved || i.status === "approved");
  const q = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [COLS.join(","), ...rows.map((r) => COLS.map((c) => q(r[c])).join(","))].join("\n") + "\n";
}
