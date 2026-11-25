// Deterministic CSV export of approved items. No AI. box_id is blank unless a person approved that box.
export interface ExportItem { id: string; room: string; description: string; category: string; brand: string | null; model: string | null; serial_number: string | null; condition_observed: string; status: string; box_id?: string; }
const COLS: (keyof ExportItem)[] = ["id", "room", "description", "category", "brand", "model", "serial_number", "condition_observed", "status", "box_id"];
export function toCsv(items: ExportItem[], onlyApproved = true): string {
  const rows = items.filter((i) => !onlyApproved || i.status === "approved");
  const q = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [COLS.join(","), ...rows.map((r) => COLS.map((c) => q(r[c])).join(","))].join("\n") + "\n";
}
