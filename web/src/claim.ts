// Shared types and helpers for the MOCK Customer & Claim fixture (GET /api/claim). Read-only.
export type JobStatus = "active" | "on hold" | "completed" | "archived";

export interface Instruction { title: string; body: string; severity: "info" | "warning" | "critical"; }

export interface InspectionAppointment {
  status: "proposed" | "confirmed" | "completed";
  starts_at: string;
  ends_at: string;
  with: string;
  location: string;
  notes: string;
}

export interface ClaimData {
  mock: boolean;
  label: string;
  status_options: JobStatus[];
  job: { status: JobStatus; company: string; project_manager: string; field_lead: string; crew: string[]; rules_profile: string };
  customer: { insured_name: string; phone: string; email: string; co_insured: string; loss_address: string; return_address: string };
  claim: {
    claim_number: string; policy_number: string; date_of_loss: string; type_of_loss: string; carrier: string;
    carrier_portal_reference: string; mortgage_payee: string; invoice_total_to_bill: string;
  };
  adjuster: { name: string; email: string; phone: string };
  schedule: {
    packout_start: string; packback_target: string; storage: string; rooms_in_scope: string[]; rooms_excluded: string[];
    client_instructions: Instruction[]; work_authorization_status: string; direct_pay_status: string;
    inspection_appointment: InspectionAppointment;
  };
  new_fields: string[];
}

export const STATUS_BADGE: Record<JobStatus, string> = {
  "active": "badge-teal",
  "on hold": "badge-warn",
  "completed": "badge-success",
  "archived": "badge-neutral",
};

/** Strip the trailing "(MOCK)" tag for display; the whole screen already carries a visible MOCK label. */
export const clean = (s: string) => s.replace(/\s*\(MOCK\)\s*$/i, "");

/** Format an ISO date (YYYY-MM-DD) as e.g. "Nov 9, 2026" without timezone drift. */
export function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

const DT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?([+-]\d{2}:\d{2}|Z)$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function zoneLabel(offset: string): string {
  if (offset === "-06:00" || offset === "-05:00") return "CT";
  if (offset === "Z") return "UTC";
  return offset;
}

function clock(hour: number, minute: string): string {
  const ampm = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${minute} ${ampm}`;
}

/** Format an ISO datetime with offset as e.g. "Nov 14, 2026, 10:00 AM CT" without converting zones. */
export function fmtDateTime(iso: string): string {
  const m = DT.exec(iso);
  if (!m) return iso;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}, ${clock(Number(m[4]), m[5])} ${zoneLabel(m[7])}`;
}

/** Same as fmtDateTime, but include seconds when the timestamp has them (Trace per-call times). */
export function fmtDateTimeWithSeconds(iso: string): string {
  const m = DT.exec(iso);
  if (!m) return iso;
  const ampm = Number(m[4]) >= 12 ? "PM" : "AM";
  const h12 = Number(m[4]) % 12 === 0 ? 12 : Number(m[4]) % 12;
  const clock = m[6] ? `${h12}:${m[5]}:${m[6]} ${ampm}` : `${h12}:${m[5]} ${ampm}`;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}, ${clock} ${zoneLabel(m[7])}`;
}

/** Format a same-day range as e.g. "Nov 14, 2026, 10:00 AM–12:00 PM CT". */
export function fmtTimeRange(startIso: string, endIso: string): string {
  const a = DT.exec(startIso);
  const b = DT.exec(endIso);
  if (!a || !b) return `${fmtDateTime(startIso)} – ${fmtDateTime(endIso)}`;
  const sameDay = a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
  const startClock = clock(Number(a[4]), a[5]);
  const endClock = clock(Number(b[4]), b[5]);
  const zone = zoneLabel(a[7]);
  if (sameDay) {
    return `${MONTHS[Number(a[2]) - 1]} ${Number(a[3])}, ${a[1]}, ${startClock}–${endClock} ${zone}`;
  }
  return `${fmtDateTime(startIso)} – ${fmtDateTime(endIso)}`;
}
