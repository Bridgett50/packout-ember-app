// Carrier Review vs insured views for the export preview.
// Carrier Review hides internal notes (Lovable reports.tsx). Paid or Sponsored
// links never appear in the adjuster packet.
import { bannedSampleName } from "./assignment-intake.ts";

export type ExportAudience = "carrier" | "insured";

export interface ExportPreviewLine {
  id: string;
  room: string;
  description: string;
  internal_note: string | null;
  product_link: string | null;
  product_store: string | null;
  product_price: string | null;
  paid_or_sponsored: boolean;
}

export interface ExportLineView {
  id: string;
  room: string;
  description: string;
  internal_note: string | null;
  product_link: string | null;
  product_store: string | null;
  product_price: string | null;
}

export const CARRIER_REVIEW_LABEL = "Carrier Review (hides internal notes)";
export const INSURED_VIEW_LABEL = "Insured view";
export const ADJUSTER_PACKET_PAID_LINKS_NOTE =
  "Paid or Sponsored links are never included in the adjuster packet.";

function isPaid(line: ExportPreviewLine): boolean {
  return line.paid_or_sponsored === true;
}

export function projectExportView(lines: ExportPreviewLine[], audience: ExportAudience): {
  label: string;
  audience: ExportAudience;
  hidden_internal_notes: number;
  hidden_paid_links: number;
  paid_links_note: string;
  lines: ExportLineView[];
} {
  const hidden_internal_notes = lines.filter((l) => Boolean(l.internal_note && l.internal_note.trim())).length;
  const hidden_paid_links = audience === "carrier" ? lines.filter(isPaid).length : 0;
  return {
    label: audience === "carrier" ? CARRIER_REVIEW_LABEL : INSURED_VIEW_LABEL,
    audience,
    hidden_internal_notes,
    hidden_paid_links,
    paid_links_note: ADJUSTER_PACKET_PAID_LINKS_NOTE,
    lines: lines.map((l) => ({
      id: l.id,
      room: l.room,
      description: l.description,
      internal_note: null,
      product_link: audience === "carrier" && isPaid(l) ? null : l.product_link,
      product_store: audience === "carrier" && isPaid(l) ? null : l.product_store,
      product_price: audience === "carrier" && isPaid(l) ? null : l.product_price,
    })),
  };
}

export function validateExportPreview(
  input: unknown,
  roomsInScope: string[],
): { ok: true; lines: ExportPreviewLine[] } | { ok: false; errors: string[] } {
  if (!Array.isArray(input)) return { ok: false, errors: ["export preview must be an array"] };
  const errors: string[] = [];
  const out: ExportPreviewLine[] = [];
  const seen = new Set<string>();
  for (const [i, row] of input.entries()) {
    const label = `export preview ${i + 1}`;
    if (!row || typeof row !== "object") {
      errors.push(`${label} must be an object`);
      continue;
    }
    const r = row as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.trim() : "";
    const room = typeof r.room === "string" ? r.room.trim() : "";
    const description = typeof r.description === "string" ? r.description.trim() : "";
    if (!id) errors.push(`${label} needs an id`);
    if (seen.has(id)) errors.push(`duplicate export preview id: ${id}`);
    else if (id) seen.add(id);
    if (!roomsInScope.includes(room)) errors.push(`${label} room is not in scope: ${room}`);
    if (!description) errors.push(`${label} needs a description`);
    if (bannedSampleName(`${description} ${r.internal_note ?? ""}`)) errors.push(`${label} is not a fictional sample (banned name)`);
    const paid_or_sponsored = r.paid_or_sponsored === true;
    out.push({
      id,
      room,
      description,
      internal_note: typeof r.internal_note === "string" && r.internal_note.trim() ? r.internal_note : null,
      product_link: typeof r.product_link === "string" && r.product_link.trim() ? r.product_link : null,
      product_store: typeof r.product_store === "string" && r.product_store.trim() ? r.product_store : null,
      product_price: typeof r.product_price === "string" && r.product_price.trim() ? r.product_price : null,
      paid_or_sponsored,
    });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, lines: out };
}

/** Live preview lines come from already-approved export rows, never from a fixed fixture list. */
export function previewLinesFromApproved(
  rows: Array<{
    id: string;
    room?: string;
    description?: string;
    internal_note?: string | null;
    product_link?: string | null;
    product_store?: string | null;
    product_price?: string | null;
    paid_or_sponsored?: boolean;
  }>,
): ExportPreviewLine[] {
  return rows.map((r) => ({
    id: r.id,
    room: String(r.room ?? ""),
    description: String(r.description ?? ""),
    internal_note: r.internal_note && r.internal_note.trim() ? r.internal_note : null,
    product_link: r.product_link && String(r.product_link).trim() ? String(r.product_link) : null,
    product_store: r.product_store && String(r.product_store).trim() ? String(r.product_store) : null,
    product_price: r.product_price && String(r.product_price).trim() ? String(r.product_price) : null,
    paid_or_sponsored: r.paid_or_sponsored === true,
  }));
}

export function approvedExportViews(rows: Parameters<typeof previewLinesFromApproved>[0]) {
  const lines = previewLinesFromApproved(rows);
  return {
    carrier: projectExportView(lines, "carrier"),
    insured: projectExportView(lines, "insured"),
  };
}
