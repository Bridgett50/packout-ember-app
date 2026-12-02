// Discard Authorization hold: a discard / non-packout item stays out of packout
// inventory until authorized. Bridgett requires both insured and carrier sign-off
// plus a photo. Labels match Lovable consent-gates (project d510f71c).
import { bannedSampleName } from "./assignment-intake.ts";

export const AUTHORIZATION_TYPES = [
  "work",
  "direct_pay",
  "packout",
  "discard",
  "sensitive_ack",
  "offsite_storage",
  "cleaning_location_ack",
  "final_signoff",
] as const;

export type AuthorizationType = (typeof AUTHORIZATION_TYPES)[number];

export const AUTHORIZATION_LABEL: Record<AuthorizationType, string> = {
  work: "Work Authorization",
  direct_pay: "Direct Pay Authorization",
  packout: "Packout Authorization",
  discard: "Discard Authorization",
  sensitive_ack: "Sensitive Item Handling Acknowledgment",
  offsite_storage: "Offsite Storage Authorization",
  cleaning_location_ack: "Cleaning Location Decision Acknowledgment",
  final_signoff: "Final Review / Completion Signoff",
};

export const AUTHORIZATION_DESCRIPTION: Record<AuthorizationType, string> = {
  work: "Required before packout begins.",
  direct_pay: "Required on insurance claims. Direct pay from carrier to restorer. Waived only on a non-insurance job, with a logged decision.",
  packout: "Client authorizes contents removal from the loss site.",
  discard: "Required before any discard/non-packout item is disposed.",
  sensitive_ack: "Acknowledges sensitive-item handling procedures.",
  offsite_storage: "Required before boxes/items are moved offsite.",
  cleaning_location_ack: "Client aware of onsite vs offsite cleaning decision.",
  final_signoff: "Final review and project completion signoff.",
};

export const DISCARD_INVENTORY_WARNING =
  "Discard / non-packout items stay out of packout inventory until authorized.";

export type SignoffStatus = "missing" | "pending" | "signed";

export interface MockSignoff {
  status: SignoffStatus;
  signer: string;
  signed_at: string | null;
  method: string;
  role?: string;
}

export interface DiscardHold {
  authorization_type: "discard";
  label: string;
  description: string;
  warning: string;
  item: { id: string; room: string; description: string; photo: string };
  insured_signoff: MockSignoff;
  carrier_signoff: MockSignoff;
  photo: string;
}

const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2}:\d{2}$/;


/** Licensed stills or a stored device photo on the job. Missing or traversal paths are refused. */
export function isDiscardPhoto(photo: string): boolean {
  if (!photo || typeof photo !== "string") return false;
  if (photo.includes("..") || photo.includes("\\") || photo.includes("\0")) return false;
  if (photo.startsWith("photos/") && photo.length > "photos/".length) return true;
  if (/^\/api\/job\/photos\/[A-Za-z0-9_-]+$/.test(photo)) return true;
  return false;
}

export function discardHoldCleared(hold: DiscardHold): boolean {
  return (
    hold.insured_signoff.status === "signed" &&
    hold.carrier_signoff.status === "signed" &&
    Boolean(hold.insured_signoff.signed_at) &&
    Boolean(hold.carrier_signoff.signed_at) &&
    Boolean(hold.photo) &&
    Boolean(hold.item.photo)
  );
}

export function validateDiscardHold(input: unknown): { ok: true; hold: DiscardHold; cleared: boolean } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["discard hold must be an object"] };
  }
  const r = input as Record<string, unknown>;
  if (r.authorization_type !== "discard") errors.push("authorization_type must be discard");
  const item = r.item && typeof r.item === "object" && !Array.isArray(r.item) ? (r.item as Record<string, unknown>) : null;
  if (!item) errors.push("discard item is required");
  const photo = typeof r.photo === "string" ? r.photo : "";
  if (!isDiscardPhoto(photo)) errors.push("discard hold needs a photo of the item on the job");
  const itemPhoto = typeof item?.photo === "string" ? item.photo : "";
  if (item && !isDiscardPhoto(itemPhoto)) errors.push("discard item needs a photo of the item on the job");
  const itemId = typeof item?.id === "string" ? item.id : "";
  const room = typeof item?.room === "string" ? item.room : "";
  const description = typeof item?.description === "string" ? item.description : "";
  if (!itemId) errors.push("discard item id is required");
  if (!room || !description) errors.push("discard item needs a room and description");
  const blob = `${itemId} ${room} ${description} ${r.label ?? ""}`;
  if (bannedSampleName(blob)) errors.push("discard hold is not a fictional sample (banned name)");

  const insured = parseSignoff(r.insured_signoff ?? r.customer_signoff, "insured_signoff", errors);
  const carrier = parseSignoff(r.carrier_signoff, "carrier_signoff", errors);
  if (errors.length || !item || !insured || !carrier) return { ok: false, errors };
  const hold: DiscardHold = {
    authorization_type: "discard",
    label: AUTHORIZATION_LABEL.discard,
    description: AUTHORIZATION_DESCRIPTION.discard,
    warning: DISCARD_INVENTORY_WARNING,
    item: { id: itemId, room, description, photo: itemPhoto },
    insured_signoff: insured,
    carrier_signoff: carrier,
    photo,
  };
  return { ok: true, hold, cleared: discardHoldCleared(hold) };
}

function parseSignoff(value: unknown, name: string, errors: string[]): MockSignoff | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${name} is required`);
    return null;
  }
  const s = value as Record<string, unknown>;
  const status = s.status;
  if (status !== "missing" && status !== "pending" && status !== "signed") {
    errors.push(`${name} status is invalid`);
    return null;
  }
  const signer = typeof s.signer === "string" ? s.signer.trim() : "";
  if (status === "signed" && !signer) errors.push(`${name} needs a signer`);
  if (bannedSampleName(signer)) errors.push(`${name} is not a fictional sample (banned name)`);
  const signed_at = typeof s.signed_at === "string" ? s.signed_at : null;
  if (status === "signed" && (!signed_at || !ISO_OFFSET.test(signed_at))) {
    errors.push(`${name} signed_at must be an ISO datetime with offset`);
  }
  const method = typeof s.method === "string" && s.method.trim() ? s.method.trim() : "MOCK SignaturePad";
  return {
    status,
    signer,
    signed_at: signed_at && ISO_OFFSET.test(signed_at) ? signed_at : null,
    method,
    role: typeof s.role === "string" ? s.role : undefined,
  };
}
