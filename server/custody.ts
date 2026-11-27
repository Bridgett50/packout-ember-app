// Chain of custody events, using Lovable Module 10 event types and field names.
import { bannedSampleName } from "./assignment-intake.ts";

export const CUSTODY_EVENT_TYPES = [
  "created",
  "photographed",
  "inventoried",
  "packed",
  "sealed",
  "loaded",
  "delivered_to_storage",
  "moved_in_storage",
  "sent_to_cleaning",
  "returned_from_cleaning",
  "staged_for_packback",
  "loaded_for_return",
  "returned_to_room",
  "reassembled",
  "discarded",
  "exception",
] as const;

export type CustodyEventType = (typeof CUSTODY_EVENT_TYPES)[number];

export interface CustodyEvent {
  event_id: string;
  box_id: string;
  event_type: CustodyEventType;
  from_location: string | null;
  to_location: string;
  performed_by: string;
  timestamp: string;
  photo_proof: string | null;
  notes: string;
}

const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;

export function validateCustodyEvents(
  input: unknown,
  boxIds: string[],
): { ok: true; events: CustodyEvent[] } | { ok: false; errors: string[] } {
  if (!Array.isArray(input)) return { ok: false, errors: ["custody events must be an array"] };
  const errors: string[] = [];
  const out: CustodyEvent[] = [];
  const seen = new Set<string>();
  for (const [i, row] of input.entries()) {
    const label = `custody event ${i + 1}`;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const r = row as Record<string, unknown>;
    const event_id = typeof r.event_id === "string" ? r.event_id.trim() : "";
    const box_id = typeof r.box_id === "string" ? r.box_id.trim() : "";
    const event_type = r.event_type;
    const from_location = r.from_location == null ? null : String(r.from_location);
    const to_location = typeof r.to_location === "string" ? r.to_location.trim() : "";
    const performed_by = typeof r.performed_by === "string" ? r.performed_by.trim() : "";
    const timestamp = typeof r.timestamp === "string" ? r.timestamp : "";
    const photo_proof = r.photo_proof == null || r.photo_proof === "" ? null : String(r.photo_proof);
    const notes = typeof r.notes === "string" ? r.notes : "";
    if (!/^MOCK-CUST-/.test(event_id)) errors.push(`${label} needs a MOCK-CUST- event_id`);
    if (seen.has(event_id)) errors.push(`duplicate event_id: ${event_id}`);
    else if (event_id) seen.add(event_id);
    if (!box_id) errors.push(`${label} is missing a box_id`);
    if (boxIds.length && box_id && !boxIds.includes(box_id)) errors.push(`${label} box_id is not in the pack-back set: ${box_id}`);
    if (!CUSTODY_EVENT_TYPES.includes(event_type as CustodyEventType)) {
      errors.push(`${label} has an unknown event_type`);
    }
    if (!to_location) errors.push(`${label} needs a to_location`);
    if (!performed_by) errors.push(`${label} needs performed_by`);
    if (!ISO_OFFSET.test(timestamp)) errors.push(`${label} timestamp must be an ISO timestamp with an offset`);
    if (photo_proof && !photo_proof.startsWith("photos/")) errors.push(`${label} photo_proof must be a licensed photos/ path`);
    if (bannedSampleName(`${performed_by} ${to_location} ${notes} ${from_location ?? ""}`)) {
      errors.push(`${label} is not a fictional sample (banned name)`);
    }
    if (!errors.some((e) => e.startsWith(label) || e.includes(event_id))) {
      out.push({
        event_id,
        box_id,
        event_type: event_type as CustodyEventType,
        from_location,
        to_location,
        performed_by,
        timestamp,
        photo_proof,
        notes,
      });
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, events: out };
}
