// Builds what a customer (14) or adjuster (13) portal may see. Allow-list only: every field is copied by name,
// so draft-only fields (confidence, needs_review, review_reason, draft status) can never leak.
import type { ReviewState, DraftItem, Box } from "./review.ts";
import type { PortalLink, PortalUpload } from "./portal-links.ts";

export interface PortalFixtures { claim: any; job: any; run: { items: DraftItem[] }; pack: { boxes: Box[] }; ops: any }

function cleanName(s: unknown): string { return String(s ?? "").replace(/\s*\(MOCK\)\s*$/i, ""); }

function uploadView(u: PortalUpload, role: "customer" | "adjuster") {
  return {
    id: u.id, kind: u.kind, fileName: u.fileName, sha256: u.sha256, thumb: u.thumb, vendor: u.vendor, date: u.date, amount: u.amount,
    room: u.room, itemId: u.itemId, note: u.note, submittedAt: u.submittedAt,
    ...(role === "customer" ? { status: u.status, reviewNote: u.reviewNote } : {}),
  };
}

export function buildPortalView(link: PortalLink<ReviewState>, fx: PortalFixtures, uploads: PortalUpload[]) {
  const review = link.owner;
  const approved = review.adjusterShareRows(fx.run.items).map((r) => ({ id: r.id, room: r.room, description: r.description, category: r.category, photo: r.photo }));
  const approvedBoxes = fx.pack.boxes.filter((b) => review.boxStatus(b.box_id) === "approved").map((b) => ({ box_id: b.box_id, items: b.items.filter((id) => approved.some((a) => a.id === id)) }));
  const packback = (fx.ops.packback?.boxes ?? []).map((b: any) => ({ box_id: b.box_id, box_label: b.box_label, room: b.room, item_count: b.item_count, stage: b.current_status }));
  const c = fx.claim;
  const header = {
    mock: true,
    project: cleanName(fx.job?.job?.name ?? "Demo job"),
    claim_number: c.claim.claim_number,
    insured_name: cleanName(c.customer.insured_name),
    loss_address: cleanName(c.customer.loss_address),
    expires_at: link.expiresAt,
    ...(link.role === "adjuster" ? { policy_number: c.claim.policy_number, carrier: cleanName(c.claim.carrier) } : {}),
  };
  const rooms: string[] = c.schedule.rooms_in_scope;
  const kpis = {
    rooms: rooms.length,
    boxes: packback.length,
    approved_items: approved.length,
    at_storage: packback.filter((b: any) => b.stage === "at_storage" || b.stage === "in_cleaning" || b.stage === "ready_for_packback").length,
    returned: packback.filter((b: any) => b.stage === "returned_to_room" || b.stage === "closed").length,
  };
  const base = { role: link.role, header, rooms, kpis, items: approved, uploads: uploads.map((u) => uploadView(u, link.role)) };
  if (link.role === "customer") return { ...base, boxes: packback };
  const custody = (fx.ops.custody_events ?? []).map((e: any) => ({ event_id: e.event_id, box_id: e.box_id, event_type: e.event_type, to_location: e.to_location, timestamp: e.timestamp }));
  return { ...base, boxes: approvedBoxes, custody, downloads: [{ id: "inventory.csv", label: "Approved inventory (CSV)" }] };
}

function cell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function portalInventoryCsv(link: PortalLink<ReviewState>, fx: PortalFixtures): string {
  const rows = link.owner.adjusterShareRows(fx.run.items);
  const cols = ["id", "room", "description", "category"] as const;
  return [cols.join(","), ...rows.map((r) => cols.map((k) => cell(r[k])).join(","))].join("\n") + "\n";
}
