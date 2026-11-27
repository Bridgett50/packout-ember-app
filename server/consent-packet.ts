// Lovable consent packet: Work, Packout, Discard, Offsite Storage, and Final
// Review / Completion Signoff, plus a recorded MOCK send-to-carrier.
// Direct Pay stays optional. This is a MOCK e-sign, not a legal signature.
import { bannedSampleName } from "./assignment-intake.ts";
import {
  AUTHORIZATION_DESCRIPTION,
  AUTHORIZATION_LABEL,
  type AuthorizationType,
  type MockSignoff,
} from "./discard-hold.ts";

export const CONSENT_PACKET_TYPES: AuthorizationType[] = [
  "work",
  "packout",
  "discard",
  "offsite_storage",
  "final_signoff",
];

export interface SendToCarrierRecord {
  sent: boolean;
  sent_at: string | null;
  sent_to: string;
  subject: string;
  method: string;
  confirmation_id: string;
  live_mailbox: false;
  notes: string;
}

export interface ConsentEntry {
  authorization_type: AuthorizationType;
  label: string;
  description: string;
  insured_signoff: MockSignoff;
}

export interface ConsentPacket {
  entries: ConsentEntry[];
  send_to_carrier: SendToCarrierRecord;
  carrier_rules: {
    profile: string;
    note: string;
    auto_applied: false;
  };
}

const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;

function signed(s: MockSignoff): boolean {
  return s.status === "signed" && Boolean(s.signer.trim()) && Boolean(s.signed_at) && ISO_OFFSET.test(s.signed_at!);
}

export function consentPacketComplete(packet: ConsentPacket): boolean {
  const byType = new Map(packet.entries.map((e) => [e.authorization_type, e]));
  return (
    CONSENT_PACKET_TYPES.every((t) => {
      const e = byType.get(t);
      return e ? signed(e.insured_signoff) : false;
    }) &&
    packet.send_to_carrier.sent === true &&
    packet.send_to_carrier.live_mailbox === false &&
    Boolean(packet.send_to_carrier.sent_at) &&
    packet.carrier_rules.auto_applied === false
  );
}

export function validateConsentPacket(
  input: unknown,
): { ok: true; packet: ConsentPacket; complete: boolean } | { ok: false; errors: string[] } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["consent packet must be an object"] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  if (!Array.isArray(raw.entries)) errors.push("consent packet needs an entries array");
  const entries: ConsentEntry[] = [];
  const seen = new Set<string>();
  for (const [i, row] of (Array.isArray(raw.entries) ? raw.entries : []).entries()) {
    const label = `consent ${i + 1}`;
    if (!row || typeof row !== "object") {
      errors.push(`${label} must be an object`);
      continue;
    }
    const r = row as Record<string, unknown>;
    const authorization_type = r.authorization_type as AuthorizationType;
    if (!CONSENT_PACKET_TYPES.includes(authorization_type)) {
      errors.push(`${label} type must be one of the required packet types`);
      continue;
    }
    if (seen.has(authorization_type)) errors.push(`duplicate consent type: ${authorization_type}`);
    else seen.add(authorization_type);
    const expectedLabel = AUTHORIZATION_LABEL[authorization_type];
    const expectedDesc = AUTHORIZATION_DESCRIPTION[authorization_type];
    if (r.label !== expectedLabel) errors.push(`${label} must use the Lovable label ${expectedLabel}`);
    if (r.description !== expectedDesc) errors.push(`${label} must use the Lovable description`);
    const so = r.insured_signoff as Record<string, unknown> | undefined;
    if (!so || typeof so !== "object") {
      errors.push(`${label} needs an insured_signoff`);
      continue;
    }
    const status = so.status;
    if (status !== "signed" && status !== "pending" && status !== "missing") errors.push(`${label} signoff status is invalid`);
    const signer = typeof so.signer === "string" ? so.signer : "";
    const signed_at = so.signed_at == null ? null : String(so.signed_at);
    const method = typeof so.method === "string" ? so.method : "";
    if (bannedSampleName(signer)) errors.push(`${label} is not a fictional sample (banned name)`);
    if (status === "signed" && (!signer || !signed_at || !ISO_OFFSET.test(signed_at))) {
      errors.push(`${label} signed rows need a signer and an ISO timestamp`);
    }
    entries.push({
      authorization_type,
      label: expectedLabel,
      description: expectedDesc,
      insured_signoff: { status: status as MockSignoff["status"], signer, signed_at, method: method || "MOCK SignaturePad" },
    });
  }
  for (const t of CONSENT_PACKET_TYPES) {
    if (!seen.has(t)) errors.push(`missing required consent: ${AUTHORIZATION_LABEL[t]}`);
  }

  const sendRaw = raw.send_to_carrier as Record<string, unknown> | undefined;
  if (!sendRaw || typeof sendRaw !== "object") {
    errors.push("consent packet needs a send_to_carrier record");
    return { ok: false, errors };
  }
  const sent_at = sendRaw.sent_at == null ? null : String(sendRaw.sent_at);
  if (sendRaw.live_mailbox !== false) errors.push("send-to-carrier must record that there is no live mailbox");
  if (sendRaw.sent === true && (!sent_at || !ISO_OFFSET.test(sent_at))) {
    errors.push("a sent send-to-carrier record needs an ISO timestamp");
  }
  const sent_to = typeof sendRaw.sent_to === "string" ? sendRaw.sent_to : "";
  const subject = typeof sendRaw.subject === "string" ? sendRaw.subject : "";
  const confirmation_id = typeof sendRaw.confirmation_id === "string" ? sendRaw.confirmation_id : "";
  if (!/^MOCK-SEND-/.test(confirmation_id)) errors.push("send-to-carrier needs a MOCK-SEND- confirmation_id");
  if (bannedSampleName(`${sent_to} ${subject}`)) errors.push("send-to-carrier is not a fictional sample (banned name)");
  const send_to_carrier: SendToCarrierRecord = {
    sent: sendRaw.sent === true,
    sent_at,
    sent_to,
    subject,
    method: typeof sendRaw.method === "string" ? sendRaw.method : "MOCK recorded send",
    confirmation_id,
    live_mailbox: false,
    notes: typeof sendRaw.notes === "string" ? sendRaw.notes : "",
  };

  const rulesRaw = raw.carrier_rules as Record<string, unknown> | undefined;
  if (!rulesRaw || typeof rulesRaw !== "object") {
    errors.push("consent packet needs a carrier_rules note");
    return { ok: false, errors };
  }
  if (rulesRaw.auto_applied !== false) errors.push("carrier rules must be marked not auto-applied");
  const profile = typeof rulesRaw.profile === "string" ? rulesRaw.profile : "";
  const note = typeof rulesRaw.note === "string" ? rulesRaw.note : "";
  if (!profile) errors.push("carrier_rules needs a profile");
  if (!/never auto-applied/i.test(note)) errors.push("carrier_rules note must say the rules are never auto-applied");
  if (bannedSampleName(`${profile} ${note}`)) errors.push("carrier_rules is not a fictional sample (banned name)");

  if (errors.length) return { ok: false, errors };
  const packet: ConsentPacket = {
    entries,
    send_to_carrier,
    carrier_rules: { profile, note, auto_applied: false },
  };
  return { ok: true, packet, complete: consentPacketComplete(packet) };
}
