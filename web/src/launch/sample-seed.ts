// Sample-job seeding for the App Map screens. Runs only for a fictional sample job (the server marks its
// claim with sample: true). Each screen's storage is filled only when it is empty, so edits are never
// overwritten. Every name, number, phone, email, and address here is made up (MOCK). Nothing is sent.
import { useEffect } from "react";
import { get } from "../api.ts";
import { STORE_EVENT, activeTenant, readPlatform, setActiveTenant, storeKey, writePlatform } from "./store.ts";
import { accessCode, addSignature, docHash, giveConsent, newSignState, type SignableDoc, type SignState } from "./logic/esign.ts";
import { changeOrderDoc, directPay, headerFromClaim, satisfactionDoc, workAuthorization, type TenantProfile } from "./logic/agreements.ts";
import { sha256Hex } from "./logic/hash.ts";
import { LEGAL_DOCS } from "./logic/admin.ts";
import type { ClaimData } from "../claim.ts";

export function sampleTenantId(companyId: string, jobId: string): string {
  return `${companyId}-${jobId}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 60);
}

function ink(offset = 0) {
  const a = Array.from({ length: 40 }, (_, i) => ({ x: 30 + i * 8, y: 80 + Math.sin(i / 2) * 25 + offset }));
  const b = Array.from({ length: 10 }, (_, i) => ({ x: 120 + i * 10, y: 120 }));
  return [a, b];
}

async function photo(name: string, takenAt: string, thumb?: string) {
  return { id: `ph-${(await sha256Hex(name)).slice(0, 10)}`, name, sha256: await sha256Hex(`sample:${name}`), takenAt, ...(thumb ? { thumb } : {}) };
}

async function signed(doc: SignableDoc, names: Record<string, string>, at: string): Promise<SignState> {
  const hash = await docHash(doc);
  let state = giveConsent(newSignState(hash), { checked: true, typedCode: accessCode(hash), name: names.insured, now: at });
  let i = 0;
  for (const role of doc.requiredSigners) {
    state = await addSignature(doc, state, { role, name: names[role] ?? names.insured, email: "", verification: "in_person_device", strokes: ink(i++ * 6), now: at, userAgent: "PackOut sample seed (MOCK)" });
  }
  return state;
}

export async function seedSampleJob(opts: { tenant: string; jobId: string; jobName: string; companyName: string; claim: ClaimData }): Promise<number> {
  const { tenant, jobId, jobName, companyName, claim } = opts;
  let wrote = 0;
  const empty = (m: string) => localStorage.getItem(storeKey(tenant, m)) === null;
  const put = (m: string, v: unknown) => { if (empty(m)) { localStorage.setItem(storeKey(tenant, m), JSON.stringify(v)); wrote++; } };
  const c: any = claim;
  const dol = String(c.claim?.date_of_loss || "2026-11-20");
  const day = (n: number) => { const d = new Date(`${dol}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const at = (n: number, hm = "10:00") => `${day(n)}T${hm}:00-06:00`;
  const insured = String(c.customer?.insured_name || jobName).replace(/\s*\(MOCK\)\s*$/i, "");
  const rep = String(c.job?.project_manager || "Dana Whitfield (MOCK)");
  const ownerEmail = "owner@judgedemo.example.tld";

  const profile: TenantProfile = { legal_name: `${companyName} LLC (MOCK)`, dba: `${companyName} (MOCK)`, mailing_address: "PO Box 0142, Fairhaven, ZZ 00000 (MOCK)", sender_email: "claims@judgedemo.example.tld", sender_verified: false };
  put("tenant-profile", profile);
  const tp = JSON.parse(localStorage.getItem(storeKey(tenant, "tenant-profile")) as string) as TenantProfile;
  const header = headerFromClaim(claim, tp);
  const names = { insured, representative: rep };
  if (empty("sign-work-auth")) put("sign-work-auth", await signed(workAuthorization(header), names, at(1, "09:15")));
  const dpSigned = /^signed/i.test(String(c.schedule?.direct_pay_status ?? ""));
  if (dpSigned && empty("sign-direct-pay")) put("sign-direct-pay", await signed(directPay(header), names, at(1, "09:20")));
  if (empty("sign-satisfaction")) put("sign-satisfaction", await signed(satisfactionDoc(header), names, at(58, "15:30")));
  put("preferred-contact-method", String(c.customer?.preferred_contact || "call"));
  put("pay-instructions-log", [{ at: at(2, "11:00"), action: "Package prepared for carrier (MOCK). Not sent: you send it from your business mailbox.", by: rep }]);

  const ext = ["4670406821", "2530788268", "870427245", "3716836335", "3325245595", "6409092729"];
  const slots = ["front", "rear", "left", "right", "entry", "access"];
  const photos: Record<string, unknown> = {};
  for (let i = 0; i < slots.length; i++) photos[slots[i]] = await photo(`exterior-${slots[i]}.jpg`, at(1, "08:3" + i), `/photos/exterior/${ext[i]}.jpg`);
  put("exterior", { photos, weather: "Clear, 54°F, dry ground (MOCK)", access: "Box truck fits in driveway; crew uses side door off the carport (MOCK)", preExistingDamage: true, preExistingNotes: "Cracked storm-door glass noted before entry; photographed (MOCK)." });

  put("receipts", [
    { id: "rc-1", photo: await photo("receipt-boxes.jpg", at(1, "07:40")), vendor: "Harbor Supply Co. (MOCK)", date: day(1), amount: "86.40", link: "Kitchen · dish packs", savedAt: at(1, "07:45") },
    { id: "rc-2", photo: await photo("receipt-wrap.jpg", at(2, "08:05")), vendor: "Fairhaven Hardware (MOCK)", date: day(2), amount: "24.99", link: "Living room · furniture pads", savedAt: at(2, "08:10") },
  ]);
  put("custody-dol", [
    { id: "cu-1", date: dol, kind: "at_property", location: String(c.customer?.loss_address || "Loss address (MOCK)"), method: "Left in place after loss", by: "Insured (MOCK)", condition: "Smoke odor, soot on hard surfaces", handoffPhoto: null, notes: "Date of loss (MOCK)." },
    { id: "cu-2", date: day(1), kind: "photographed", location: "Kitchen and living room", method: "Room-by-room photos", by: rep, condition: "As found", handoffPhoto: await photo("custody-photographed.jpg", at(1, "10:30")), notes: "" },
    { id: "cu-3", date: day(1), kind: "inventoried", location: "On site", method: "Draft inventory, reviewed by a person", by: rep, condition: "As found", handoffPhoto: null, notes: "" },
    { id: "cu-4", date: day(2), kind: "loaded", location: "Box truck MOCK-TRK-07", method: "Sealed boxes, paper QR labels", by: "Marcus Oyelaran (MOCK)", condition: "Sealed", handoffPhoto: await photo("custody-loaded.jpg", at(2, "15:00")), notes: "" },
    { id: "cu-5", date: day(2), kind: "delivered_to_storage", location: "Climate-controlled vault, Bay 3 (MOCK)", method: "Vault storage", by: "Marcus Oyelaran (MOCK)", condition: "Sealed", handoffPhoto: await photo("custody-vault.jpg", at(2, "17:10")), notes: "" },
  ]);
  put("mold-flags", [{ id: "mf-1", item: "Upholstered dining chair, lower rail (MOCK)", waterEventLogged: true, waterPhotoDates: [day(1)], policyNoteRef: "Sample policy note 4.2 (MOCK)", status: "sent_to_person", decision: "", decidedBy: "" }]);
  put("pre-disposal", [{ id: "pd-1", room: "Kitchen", description: "Open dry-goods pantry items, smoke exposed (MOCK)", category: "Food", reason: "Smoke-exposed open food", replacementCost: "48.00", qty: 1, identicalGroup: false, beforePhoto: await photo("discard-pantry.jpg", at(1, "11:00")), customerSignoff: { name: insured, signed: true }, carrierSignoff: { name: String(c.adjuster?.name || "Avery Quinlan (MOCK)"), signed: true }, disposalMethod: "Licensed hauler (MOCK)", disposalProof: await photo("disposal-proof.jpg", at(3, "13:00")), status: "disposed" }]);
  put("scope-log", [{ id: "SC-1", at: at(2, "12:00"), category: "Added storage days", reason: "Insured asked to hold contents 14 extra days while the kitchen is rebuilt (MOCK).", amount: "210.00", signed: true, billed: false }]);
  const sc = { id: "SC-1", category: "Added storage days", reason: "Insured asked to hold contents 14 extra days while the kitchen is rebuilt (MOCK).", amountCents: 21000 };
  if (empty("co-sc-1")) put("co-sc-1", await signed(changeOrderDoc(header, sc), names, at(2, "12:30")));
  put("scope-log-signed", { "SC-1": true });

  put("return-option", { mode: "full_unpack", contractIncludesPackback: true, alternateAddress: "", storageExtensionDays: 14, reassemblyHours: 3, debrisRemoval: true, boxes: 11, scheduledDate: day(58) });
  put("return-scans", [
    { box_id: "MOCK-BOX-LAUNDRY-01", status: "returned", at: at(58, "10:05"), notes: "", photo: null },
    { box_id: "MOCK-BOX-OFFICE-01", status: "returned", at: at(58, "10:12"), notes: "", photo: null },
    { box_id: "MOCK-BOX-BEDROOM-01", status: "damaged", at: at(58, "10:20"), notes: "Corner crushed; contents checked, no damage (MOCK).", photo: "/photos/exterior/870427245.jpg" },
  ]);
  put("profile-attachment", { profileId: "sample-carrier", attachedBy: rep, at: at(2, "16:00"), acknowledgedSample: true });
  put("both-totals-generated", true);
  put("billing-total-choice", "company");
  put("follow-up", { invoiceRef: `INV-${String(c.job?.job_number || "LG-2026-0001")}-01 (MOCK)`, recipients: [String(c.adjuster?.email || "adjuster@example.tld")], cadenceDays: [7, 14, 30], startDate: day(60), state: "armed", approvedBy: rep, sentLog: [{ date: day(67), to: String(c.adjuster?.email || "adjuster@example.tld") }] });

  put("carrier-qa-notes", "Sample answers for a fictional job (MOCK).");
  put("pol-dates", { requestDate: day(10), insuredSignatureDate: day(40), submissionDate: day(45) });
  put("pol-extra", { Invoices: true, Receipts: true });
  put("nfip-lines", [
    { id: "nf-1", qty: 1, description: "Sofa, 3-seat, fabric (MOCK)", acv: "420.00", loss: "420.00", receipt: false },
    { id: "nf-2", qty: 4, description: "Dining chairs, wood (MOCK)", acv: "160.00", loss: "160.00", receipt: true },
    { id: "nf-3", qty: 1, description: "Area rug, 8x10 (MOCK)", acv: "95.00", loss: "95.00", receipt: false },
  ]);
  put("package-log", [{ at: at(45, "14:00"), action: "Carrier package checklist reviewed (MOCK). Not sent." }]);

  put("legal-holds", [{ jobId, onHold: true, reason: "Sample litigation hold for a fictional claim (MOCK)", effective: day(30), history: [{ at: at(30, "09:00"), by: rep, action: "place", reason: "Sample litigation hold for a fictional claim (MOCK)" }] }]);
  put("support", { owner: rep, hours: "Mon–Fri, 8 AM–5 PM CT (MOCK)", incidentEmail: "security@judgedemo.example.tld", backupPath: "Phone (555) 010-0199 (MOCK)" });
  put("incidents", [{ at: at(20, "13:00"), text: "Sample: portal link expired early for one adjuster; reissued (MOCK)." }]);
  put("members", [
    { email: "owner@harborlane.example", role: "Owner", active: true, revokedAt: null },
    { email: "office@judgedemo.example.tld", role: "Office", active: true, revokedAt: null },
    { email: "fieldlead@judgedemo.example.tld", role: "Field lead", active: true, revokedAt: null },
    { email: "crew2@judgedemo.example.tld", role: "Crew", active: false, revokedAt: at(25, "16:00") },
  ]);
  put("government", { roleEnforcement: true, retentionScheduleName: "Sample county records schedule GS-7 (MOCK)", federalRecords: false, naraReference: "", notes: "Sample settings (MOCK)." });
  put("fema", { applicationNumber: "990142015", disasterNumber: "DR-0142-ZZ (MOCK)", decisionLetterDate: day(30), docs: { Photos: true, "Personal-property loss list": true, Receipts: true, "Insurance settlement or denial letter": false } });
  put("sba", { applicationNumber: "MOCK-SBA-0142", docs: { "Loss list": true, Photos: true, Receipts: true, "Insurance settlement or denial": false } });
  put("preservation-profile", "fha_4000_1");
  put("preservation-items", [{ id: "pi-1", description: "Garage shelving contents (MOCK)", action: "move_secure", stateLawRef: "Sample state reference ZZ 12-34 (MOCK)", beforePhoto: await photo("preserve-before.jpg", at(3, "09:00")), afterPhoto: await photo("preserve-after.jpg", at(3, "11:00")), done: true }]);
  put("campus", { institutionRuleRef: "Sample University surplus policy 7.1 (MOCK)", items: [{ id: "ca-1", description: "Mini fridge (student-owned, MOCK)", owner: "student" }, { id: "ca-2", description: "Dorm desk chair (institution asset, MOCK)", owner: "institution" }], savedAt: at(4, "10:00") });

  const tenants = readPlatform<any[]>("tenants", []);
  if (!tenants.some((t) => t?.id === tenant)) {
    writePlatform("tenants", [...tenants, { id: tenant, legalName: profile.legal_name, dba: profile.dba, businessEmail: ownerEmail, emailConfirmed: true, states: ["ZZ"], licenses: "Sample only (MOCK)", acceptances: LEGAL_DOCS.map((d) => ({ doc: d.id, version: d.version, at: at(0, "08:00") })), createdAt: at(0, "08:00") }]);
  }
  if (wrote) window.dispatchEvent(new Event(STORE_EVENT));
  return wrote;
}

/** For a sample job, fill that job's App Map storage (only empty screens) and switch to it; otherwise use the company's own storage. */
export function useSampleSeed(companyId: string | null, jobId: string | null, jobName: string): void {
  useEffect(() => {
    if (!companyId) return;
    let live = true;
    const companyTenant = companyId.toLowerCase();
    if (!jobId) { if (activeTenant() !== companyTenant) setActiveTenant(companyTenant); return; }
    void (async () => {
      try {
        const claim = await get<ClaimData & { sample?: boolean }>("/api/claim");
        if (!live) return;
        if (!claim?.sample) { if (activeTenant() !== companyTenant) setActiveTenant(companyTenant); return; }
        let companyName = "Judge Demo Restoration";
        try {
          const row = await get<{ legal_name?: string }>(`/api/launch/company/${encodeURIComponent(companyId)}`);
          if (row?.legal_name) companyName = row.legal_name.replace(/\s*\((fictional|MOCK)\)\s*$/i, "");
        } catch { /* keep the default name */ }
        const tenant = sampleTenantId(companyId, jobId);
        await seedSampleJob({ tenant, jobId, jobName, companyName, claim });
        if (live && activeTenant() !== tenant) setActiveTenant(tenant);
      } catch { /* seeding is best-effort; screens keep their defaults */ }
    })();
    return () => { live = false; };
  }, [companyId, jobId, jobName]);
}
