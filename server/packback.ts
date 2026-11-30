// Pack-back is its own later phase. Stage names and advance rules match Lovable
// packback.tsx (Professional Packout d510f71c): photo required to advance;
// insured signature required on delivery to the room and on close.
import { bannedSampleName } from "./assignment-intake.ts";
import { isDiscardPhoto } from "./discard-hold.ts";

export const PACKBACK_STAGES = [
  { status: "at_storage", label: "In storage", next: "Send to cleaning", next_status: "in_cleaning" },
  { status: "in_cleaning", label: "Cleaning", next: "Mark ready for pack-back", next_status: "ready_for_packback" },
  { status: "ready_for_packback", label: "Ready for pack-back", next: "Load for return", next_status: "loaded_for_return" },
  { status: "loaded_for_return", label: "On the truck", next: "Deliver + signature", next_status: "returned_to_room" },
  { status: "returned_to_room", label: "Delivered to room", next: "Close / accept", next_status: "closed" },
  { status: "closed", label: "Closed", next: null, next_status: null },
] as const;

export type PackbackStatus = (typeof PACKBACK_STAGES)[number]["status"];

export const PACKBACK_STATUS_LABEL: Record<PackbackStatus, string> = Object.fromEntries(
  PACKBACK_STAGES.map((s) => [s.status, s.label]),
) as Record<PackbackStatus, string>;

const STAGE_INDEX: Record<string, number> = Object.fromEntries(
  PACKBACK_STAGES.map((s, i) => [s.status, i]),
);

export interface PackbackAdvance {
  to_status: PackbackStatus;
  photo: string;
  advanced_at: string;
  advanced_by: string;
}

export interface PackbackSignoff {
  status: "signed" | "pending" | "missing";
  signer: string;
  signed_at: string | null;
  method: string;
}

export interface PackbackBox {
  box_id: string;
  box_label: string;
  paper_label_id: string;
  room: string;
  item_count: number;
  current_status: PackbackStatus;
  advances: PackbackAdvance[];
  delivery_signoff: PackbackSignoff | null;
  close_signoff: PackbackSignoff | null;
}

const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2}:\d{2}$/;

export function signatureRequired(status: PackbackStatus): boolean {
  return status === "returned_to_room" || status === "closed";
}

function signoffOk(s: PackbackSignoff | null): boolean {
  return Boolean(s && s.status === "signed" && s.signed_at && ISO_OFFSET.test(s.signed_at) && s.signer.trim());
}

export function canAdvance(box: PackbackBox, photo?: string): { ok: true } | { ok: false; reason: string } {
  const stage = PACKBACK_STAGES.find((s) => s.status === box.current_status);
  if (!stage || !stage.next_status) return { ok: false, reason: "Box is already Closed" };
  const still = (photo ?? "").trim();
  if (!isDiscardPhoto(still)) return { ok: false, reason: "A photo is required to advance this box" };
  return { ok: true };
}

export function validatePackbackBoxes(
  input: unknown,
  roomsInScope: string[],
  options: { allowRealIds?: boolean } = {},
): { ok: true; boxes: PackbackBox[] } | { ok: false; errors: string[] } {
  if (!Array.isArray(input)) return { ok: false, errors: ["pack-back boxes must be an array"] };
  const errors: string[] = [];
  const out: PackbackBox[] = [];
  const seen = new Set<string>();
  for (const [i, row] of input.entries()) {
    const label = `pack-back box ${i + 1}`;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const r = row as Record<string, unknown>;
    const box_id = typeof r.box_id === "string" ? r.box_id.trim() : "";
    const box_label = typeof r.box_label === "string" ? r.box_label.trim() : "";
    const paper_label_id = typeof r.paper_label_id === "string" ? r.paper_label_id.trim() : "";
    const room = typeof r.room === "string" ? r.room.trim() : "";
    const item_count = r.item_count;
    const current_status = r.current_status;
    if (options.allowRealIds) {
      if (!box_id || box_id.includes("..")) errors.push(`${label} needs a box_id`);
    } else if (!/^MOCK-BOX-/.test(box_id)) {
      errors.push(`${label} needs a MOCK-BOX- box_id`);
    }
    if (seen.has(box_id)) errors.push(`duplicate pack-back box_id: ${box_id}`);
    else if (box_id) seen.add(box_id);
    if (!box_label) errors.push(`${label} needs a box_label`);
    if (options.allowRealIds) {
      if (!paper_label_id || paper_label_id.includes("..")) errors.push(`${label} needs a paper_label_id`);
    } else if (!/^MOCK-LBL-/.test(paper_label_id)) {
      errors.push(`${label} needs a MOCK-LBL- paper_label_id`);
    }
    if (!roomsInScope.includes(room)) errors.push(`${label} room is not in scope: ${room}`);
    if (!Number.isInteger(item_count) || (item_count as number) < 0) errors.push(`${label} item_count must be an integer >= 0`);
    if (typeof current_status !== "string" || !(current_status in STAGE_INDEX)) errors.push(`${label} has an unknown current_status`);
    if (bannedSampleName(`${box_label} ${room}`)) errors.push(`${label} is not a fictional sample (banned name)`);

    const advancesIn = Array.isArray(r.advances) ? r.advances : null;
    if (!advancesIn) errors.push(`${label} needs an advances array`);
    const advances: PackbackAdvance[] = [];
    const needed = typeof current_status === "string" ? STAGE_INDEX[current_status] ?? -1 : -1;
    if (advancesIn) {
      if (needed >= 0 && advancesIn.length !== needed) {
        errors.push(`${label} needs one advance photo per stage reached (expected ${needed}, got ${advancesIn.length})`);
      }
      advancesIn.forEach((a, ai) => {
        if (!a || typeof a !== "object") {
          errors.push(`${label} advance ${ai + 1} must be an object`);
          return;
        }
        const rec = a as Record<string, unknown>;
        const to_status = rec.to_status;
        const expected = PACKBACK_STAGES[ai + 1]?.status;
        if (to_status !== expected) errors.push(`${label} advance ${ai + 1} must be to ${expected}`);
        const photo = typeof rec.photo === "string" ? rec.photo : "";
        if (!isDiscardPhoto(photo)) errors.push(`${label} advance ${ai + 1} needs a photo of the box on the job`);
        const advanced_at = typeof rec.advanced_at === "string" ? rec.advanced_at : "";
        if (!ISO_OFFSET.test(advanced_at)) errors.push(`${label} advance ${ai + 1} needs an ISO timestamp with an offset`);
        const advanced_by = typeof rec.advanced_by === "string" ? rec.advanced_by.trim() : "";
        if (!advanced_by) errors.push(`${label} advance ${ai + 1} needs advanced_by`);
        if (bannedSampleName(advanced_by)) errors.push(`${label} advance ${ai + 1} is not a fictional sample (banned name)`);
        if (expected && isDiscardPhoto(photo) && ISO_OFFSET.test(advanced_at) && advanced_by) {
          advances.push({ to_status: expected, photo, advanced_at, advanced_by });
        }
      });
    }

    const readSign = (raw: unknown, name: "delivery_signoff" | "close_signoff"): PackbackSignoff | null => {
      if (raw == null) return null;
      if (typeof raw !== "object" || Array.isArray(raw)) {
        errors.push(`${label} ${name} must be an object`);
        return null;
      }
      const s = raw as Record<string, unknown>;
      const status = s.status;
      if (status !== "signed" && status !== "pending" && status !== "missing") {
        errors.push(`${label} ${name} status is invalid`);
        return null;
      }
      const signer = typeof s.signer === "string" ? s.signer : "";
      const signed_at = s.signed_at == null ? null : String(s.signed_at);
      const method = typeof s.method === "string" ? s.method : "";
      if (bannedSampleName(signer)) errors.push(`${label} ${name} is not a fictional sample (banned name)`);
      if (status === "signed" && (!signer || !signed_at || !ISO_OFFSET.test(signed_at))) {
        errors.push(`${label} ${name} signed rows need a signer and an ISO timestamp`);
      }
      return { status, signer, signed_at, method: method || "MOCK SignaturePad" };
    };

    const delivery_signoff = readSign(r.delivery_signoff, "delivery_signoff");
    const close_signoff = readSign(r.close_signoff, "close_signoff");
    if ((current_status === "returned_to_room" || current_status === "closed") && !signoffOk(delivery_signoff)) {
      errors.push(`${label} requires the insured's signature on delivery`);
    }
    if (current_status === "closed" && !signoffOk(close_signoff)) {
      errors.push(`${label} requires the insured's signature on close`);
    }

    if (box_id && box_label && paper_label_id && roomsInScope.includes(room) && Number.isInteger(item_count) && typeof current_status === "string" && current_status in STAGE_INDEX) {
      out.push({
        box_id,
        box_label,
        paper_label_id,
        room,
        item_count: item_count as number,
        current_status: current_status as PackbackStatus,
        advances,
        delivery_signoff,
        close_signoff,
      });
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, boxes: out };
}
