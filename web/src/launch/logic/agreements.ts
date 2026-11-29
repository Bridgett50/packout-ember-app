// Work Authorization (1), Direct Pay (33), change orders (9), Certificate of Satisfaction (16), and the
// payment-instructions package gate (2). Clause wording is our own sample text for a fictional job.
import type { ClaimData } from "../../claim.ts";
import { clean } from "../../claim.ts";
import type { JobHeader, SignableDoc, SignState } from "./esign.ts";
import { missingSigners } from "./esign.ts";

export interface TenantProfile { legal_name: string; dba: string; mailing_address: string; sender_email: string; sender_verified: boolean }

export const DEMO_TENANT: TenantProfile = {
  legal_name: "Harbor Lane Restoration LLC (MOCK)",
  dba: "Harbor Lane Restoration (MOCK)",
  mailing_address: "PO Box 0000, Fairhaven, ZZ 00000 (MOCK)",
  sender_email: "",
  sender_verified: false,
};

export function headerFromClaim(c: ClaimData, tenant: TenantProfile): JobHeader {
  return {
    insured_name: clean(c.customer.insured_name),
    property_address: clean(c.customer.loss_address),
    claim_number: c.claim.claim_number,
    policy_number: c.claim.policy_number,
    carrier: clean(c.claim.carrier),
    type_of_loss: c.claim.type_of_loss,
    date_of_loss: c.claim.date_of_loss,
    start_date: c.schedule.packout_start,
    target_date: c.schedule.packback_target,
    tenant_legal_name: tenant.legal_name,
    tenant_mailing_address: tenant.mailing_address,
  };
}

export const WORK_AUTH_CLAUSES = [
  { id: "scope", title: "1. Scope of work", body: "The company will pack, inventory, photograph, move to storage, clean where approved, and return the contents of the rooms listed in scope. Rooms marked excluded are not touched." },
  { id: "prior_packed", title: "2. Boxes packed before we arrived", body: "Boxes the owner or another vendor packed before the crew arrived are logged as received sealed. The company records their outside condition but does not vouch for what is inside unless the owner asks for them to be opened and inventoried." },
  { id: "exclusions", title: "3. Items we do not move", body: "Cash, firearms, ammunition, hazardous materials, perishable food, live plants and animals, and prescription medication are not packed. The owner keeps these." },
  { id: "owner_duties", title: "4. Owner duties", body: "The owner points out heirlooms, high-value items, and do-not-pack instructions before packing starts, keeps a safe path for the crew, and tells the company about any item already damaged before the loss." },
  { id: "insurance", title: "5. Insurance coordination", body: "The company will share its inventory, photos, and invoices with the insurance company named above when the owner asks or the claim requires it." },
  { id: "no_guarantee", title: "6. No coverage promise", body: "The company does not decide or promise insurance coverage. The owner is responsible for charges the insurance company does not pay, as stated in the company price list." },
  { id: "change_orders", title: "7. Changes to the job", body: "Added rooms, hidden contents, extra storage days, or special handling are written up as a change order with a reason, and the owner signs the change order before extra charges are billed." },
  { id: "restricted", title: "8. Restricted and high-value items", body: "Jewelry, collections, art, documents, and electronics are photographed, sealed in labeled boxes, and listed separately. The owner may keep any of them instead." },
];

export function workAuthorization(h: JobHeader): SignableDoc {
  return { kind: "work_authorization", title: "Work Authorization (contents packout)", version: "sample-2026-07-02", header: h, clauses: WORK_AUTH_CLAUSES, requiredSigners: ["insured", "representative"], optionalSigners: [] };
}

export const NON_ASSIGNMENT_NOTICE = "This is a direction to pay, not an assignment of the insurance policy or of any claim benefit. The insured keeps every right under the policy and may talk with the insurance company directly.";

export function directPay(h: JobHeader): SignableDoc {
  return {
    kind: "direct_pay",
    title: "Direct Pay Authorization",
    version: "sample-2026-07-02",
    header: h,
    clauses: [
      { id: "payee", title: "1. Payee", body: `Please include the company as payee, or pay directly, for contents packout, storage, cleaning, and pack-back charges on this claim: ${h.tenant_legal_name}, ${h.tenant_mailing_address}.` },
      { id: "claim", title: "2. Claim", body: `Claim ${h.claim_number}, policy ${h.policy_number}, ${h.carrier}.` },
      { id: "non_assignment", title: "3. Not an assignment", body: NON_ASSIGNMENT_NOTICE },
      { id: "limit", title: "4. Limit", body: "This direction covers only the company's invoiced charges for this claim and ends when those charges are paid." },
    ],
    requiredSigners: ["insured", "representative"],
    optionalSigners: ["adjuster"],
  };
}

export function changeOrderDoc(h: JobHeader, change: { id: string; category: string; reason: string; amountCents: number }): SignableDoc {
  return {
    kind: "change_order", title: `Change order ${change.id}`, version: "sample-2026-07-02", header: h,
    clauses: [
      { id: "change", title: "Change", body: `${change.category}. Reason: ${change.reason}` },
      { id: "amount", title: "Estimated added charge", body: `$${(change.amountCents / 100).toFixed(2)} at the company rate card. Final amount follows the invoice.` },
    ],
    requiredSigners: ["insured"], optionalSigners: [],
  };
}

export function satisfactionDoc(h: JobHeader): SignableDoc {
  return {
    kind: "satisfaction", title: "Certificate of Satisfaction", version: "sample-2026-07-02", header: h,
    clauses: [{ id: "returned", title: "Return", body: "My contents were returned to the rooms listed. Any item missing or damaged at return is listed on the return exception log, and signing here does not waive those exceptions." }],
    requiredSigners: ["insured"], optionalSigners: [],
  };
}

export interface PayPackageCheck { ready: boolean; blockers: string[]; subject: string }

/** Screen 2: the package may go only with both signed PDFs, a payee address, and a verified tenant sender. */
export function payInstructionsCheck(input: {
  workAuth: { doc: SignableDoc; state: SignState | null };
  directPay: { doc: SignableDoc; state: SignState | null };
  tenant: TenantProfile;
  claimNumber: string;
}): PayPackageCheck {
  const blockers: string[] = [];
  if (!input.workAuth.state?.completedAt) blockers.push(`Work Authorization needs visible signatures: ${missingSigners(input.workAuth.doc, input.workAuth.state).join(", ") || "complete signing"}.`);
  if (!input.directPay.state?.completedAt) blockers.push(`Direct Pay needs visible signatures: ${missingSigners(input.directPay.doc, input.directPay.state).join(", ") || "complete signing"}.`);
  if (!input.tenant.legal_name.trim() || !input.tenant.mailing_address.trim()) blockers.push("Tenant legal payee name and mailing address are required (Admin > Sender setup).");
  if (!input.tenant.sender_verified) blockers.push("Tenant business sender email is not verified. Claim mail is blocked until it is (no fallback sender).");
  return { ready: blockers.length === 0, blockers, subject: `Payment instructions - Claim ${input.claimNumber}` };
}
