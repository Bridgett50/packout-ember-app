// Shared types and helpers for the MOCK Customer & Claim fixture (GET /api/claim). Read-only.
export type JobStatus = "active" | "on hold" | "completed" | "archived";

export interface Instruction { title: string; body: string; severity: "info" | "warning" | "critical"; }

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
