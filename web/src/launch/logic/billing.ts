// Rate card (37), rules profiles (34), both invoice totals (4), pack-back return options (19),
// payment follow-up schedule (15), and sender DNS check parsing (36). Pure rules, money in cents.
import { addDays, isIsoDate } from "./dates.ts";

export type RateGroup = "labor" | "materials" | "transport" | "storage";
export const RATE_GROUP_LABEL: Record<RateGroup, string> = { labor: "Labor", materials: "Packing materials and boxes", transport: "Transport / van", storage: "Storage" };

export interface RateLine { id: string; group: RateGroup; name: string; unit: string; rateCents: number }
export interface RateAudit { at: string; by: string; lineId: string; field: string; from: string; to: string }
export interface RateCard { version: number; lines: RateLine[]; audit: RateAudit[] }

export const DEMO_RATE_CARD: RateCard = {
  version: 1,
  audit: [],
  lines: [
    { id: "lab-packout", group: "labor", name: "Packout labor", unit: "hour", rateCents: 6500 },
    { id: "lab-unpack", group: "labor", name: "Unpack and placement labor", unit: "hour", rateCents: 6500 },
    { id: "lab-delivery", group: "labor", name: "Delivery labor", unit: "hour", rateCents: 5500 },
    { id: "lab-reassembly", group: "labor", name: "Furniture reassembly", unit: "hour", rateCents: 7500 },
    { id: "mat-box-md", group: "materials", name: "Medium box", unit: "each", rateCents: 450 },
    { id: "mat-box-lg", group: "materials", name: "Large box", unit: "each", rateCents: 575 },
    { id: "mat-wrap", group: "materials", name: "Packing paper and wrap", unit: "box", rateCents: 300 },
    { id: "tr-van", group: "transport", name: "Box truck with driver", unit: "trip", rateCents: 22500 },
    { id: "st-vault", group: "storage", name: "Storage vault", unit: "vault-day", rateCents: 650 },
  ],
};

export function editRate(card: RateCard, lineId: string, rateText: string, by: string, at: string): RateCard {
  const line = card.lines.find((l) => l.id === lineId);
  if (!line) throw new Error("Unknown rate line.");
  if (!by.trim()) throw new Error("Record who changed the rate.");
  const s = rateText.trim().replace(/^\$/, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error("Rate must be a dollar amount like 65 or 65.00.");
  const cents = Math.round(Number(s) * 100);
  if (cents > 100_000_00) throw new Error("Rate is unrealistically high.");
  if (cents === line.rateCents) return card;
  return {
    version: card.version + 1,
    lines: card.lines.map((l) => (l.id === lineId ? { ...l, rateCents: cents } : l)),
    audit: [...card.audit, { at, by: by.trim(), lineId, field: "rate", from: (line.rateCents / 100).toFixed(2), to: (cents / 100).toFixed(2) }],
  };
}

// ---- 34. Rules profiles ----
export type ProfileStatus = "official" | "tenant" | "sample";
export const PROFILE_STATUS_LABEL: Record<ProfileStatus, string> = { official: "Official verified", tenant: "Tenant-authored rules", sample: "Unverified sample" };

export interface RulesProfile { id: string; name: string; status: ProfileStatus; sourceRef: string; requiredDocs: string[]; rates: Record<string, number> }

export const DEMO_PROFILES: RulesProfile[] = [
  {
    id: "sample-carrier", name: "Example carrier contents profile (sample)", status: "sample",
    sourceRef: "None. Made-up numbers for the demo; not any real carrier's program.",
    requiredDocs: ["Itemized inventory", "Photos", "Signed Work Authorization"],
    rates: { "lab-packout": 5800, "lab-unpack": 5800, "mat-box-md": 400, "mat-box-lg": 525, "tr-van": 20000, "st-vault": 600 },
  },
];

export function validateProfile(p: RulesProfile): string[] {
  const e: string[] = [];
  if (!p.name.trim()) e.push("Profile name is required.");
  if (p.status === "official" && !/^https?:\/\//.test(p.sourceRef.trim())) e.push("An Official profile needs a source register link (https://...).");
  for (const [k, v] of Object.entries(p.rates)) if (!Number.isInteger(v) || v < 0) e.push(`Rate for ${k} must be whole cents >= 0.`);
  return e;
}

export interface Attachment { profileId: string; attachedBy: string; at: string; acknowledgedSample: boolean }

/** A profile only applies after a named person attaches it; a sample also needs an explicit "unverified" acknowledgment. */
export function attachProfile(p: RulesProfile, by: string, at: string, acknowledgedSample: boolean): Attachment {
  if (!by.trim()) throw new Error("A person must attach a profile; profiles never auto-apply.");
  if (p.status === "sample" && !acknowledgedSample) throw new Error("Confirm you understand this is an unverified sample profile.");
  const errs = validateProfile(p);
  if (errs.length) throw new Error(errs[0]);
  return { profileId: p.id, attachedBy: by.trim(), at, acknowledgedSample };
}

// ---- 4. Both totals ----
export interface Usage { lineId: string; qty: number }
export interface TotalLine { lineId: string; name: string; qty: number; unit: string; rateCents: number; amountCents: number }
export interface BothTotals { company: { lines: TotalLine[]; totalCents: number }; profile: { lines: TotalLine[]; totalCents: number; unmapped: string[] } | null }

export function bothTotals(card: RateCard, usage: Usage[], profile: RulesProfile | null, attachment: Attachment | null): BothTotals {
  const byId = new Map(card.lines.map((l) => [l.id, l]));
  const company: TotalLine[] = [];
  for (const u of usage) {
    const l = byId.get(u.lineId);
    if (!l) throw new Error(`Usage refers to unknown line ${u.lineId}.`);
    if (!Number.isFinite(u.qty) || u.qty < 0) throw new Error(`Quantity for ${l.name} must be 0 or more.`);
    company.push({ lineId: l.id, name: l.name, qty: u.qty, unit: l.unit, rateCents: l.rateCents, amountCents: Math.round(u.qty * l.rateCents) });
  }
  const companyTotal = company.reduce((s, x) => s + x.amountCents, 0);
  if (!profile || !attachment || attachment.profileId !== profile.id) return { company: { lines: company, totalCents: companyTotal }, profile: null };
  const lines: TotalLine[] = [];
  const unmapped: string[] = [];
  for (const c of company) {
    const r = profile.rates[c.lineId];
    if (r === undefined) { unmapped.push(c.name); continue; }
    lines.push({ ...c, rateCents: r, amountCents: Math.round(c.qty * r) });
  }
  return { company: { lines: company, totalCents: companyTotal }, profile: { lines, totalCents: lines.reduce((s, x) => s + x.amountCents, 0), unmapped } };
}

// ---- 19. Return options ----
export type ReturnMode = "full_unpack" | "delivery_only" | "staged" | "customer_pickup";
export const RETURN_MODE_LABEL: Record<ReturnMode, string> = {
  full_unpack: "Full unpack and placement", delivery_only: "Delivery only", staged: "Staged return", customer_pickup: "Customer pickup (later module)",
};
export interface ReturnOption { mode: ReturnMode; contractIncludesPackback: boolean; alternateAddress: string; storageExtensionDays: number; reassemblyHours: number; debrisRemoval: boolean; boxes: number; scheduledDate: string }

export function returnOptionErrors(o: ReturnOption): string[] {
  const e: string[] = [];
  if (!o.contractIncludesPackback) e.push("This job's contract does not include pack-back; add it by change order first.");
  if (o.mode === "customer_pickup") e.push("Customer pickup is a later (Gate 3) option and is not available yet.");
  if (o.alternateAddress.trim()) e.push("Return to an alternate address is a later (Gate 3) option; return goes to the loss address.");
  if (!Number.isInteger(o.storageExtensionDays) || o.storageExtensionDays < 0 || o.storageExtensionDays > 365) e.push("Storage extension must be 0 to 365 days.");
  if (!(o.reassemblyHours >= 0 && o.reassemblyHours <= 200)) e.push("Reassembly hours must be 0 to 200.");
  if (!Number.isInteger(o.boxes) || o.boxes < 0) e.push("Box count must be a whole number.");
  if (o.scheduledDate && !isIsoDate(o.scheduledDate)) e.push("Scheduled date must be YYYY-MM-DD.");
  return e;
}

/** Turn a return option into rate-card usage so both totals can price it. */
export function returnUsage(o: ReturnOption): Usage[] {
  const u: Usage[] = [{ lineId: "tr-van", qty: Math.max(1, Math.ceil(o.boxes / 120)) }];
  const deliveryHours = Math.ceil(o.boxes / 15);
  u.push({ lineId: "lab-delivery", qty: deliveryHours });
  if (o.mode === "full_unpack") u.push({ lineId: "lab-unpack", qty: Math.ceil(o.boxes / 6) });
  if (o.mode === "staged") u.push({ lineId: "lab-unpack", qty: Math.ceil(o.boxes / 12) });
  if (o.reassemblyHours > 0) u.push({ lineId: "lab-reassembly", qty: o.reassemblyHours });
  if (o.storageExtensionDays > 0) u.push({ lineId: "st-vault", qty: o.storageExtensionDays * Math.max(1, Math.ceil(o.boxes / 60)) });
  return u;
}

// ---- 15. Payment follow-up ----
export type FollowState = "draft" | "armed" | "paused" | "posted";
export interface FollowUp { invoiceRef: string; recipients: string[]; cadenceDays: number[]; startDate: string; state: FollowState; approvedBy: string; sentLog: { date: string; to: string }[] }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function followUpErrors(f: FollowUp, senderVerified: boolean): string[] {
  const e: string[] = [];
  if (!senderVerified) e.push("Blocked: the tenant business sender email is not verified.");
  if (!f.invoiceRef.trim()) e.push("Invoice reference is required.");
  if (f.recipients.length === 0) e.push("Add at least one recipient (the adjuster).");
  for (const r of f.recipients) if (!EMAIL.test(r)) e.push(`Recipient ${r} is not a valid email.`);
  if (f.cadenceDays.length === 0) e.push("Add at least one follow-up day.");
  const sorted = [...f.cadenceDays].sort((a, b) => a - b);
  if (sorted.some((d, i) => !Number.isInteger(d) || d < 1 || d > 180 || (i > 0 && d === sorted[i - 1]))) e.push("Follow-up days must be unique whole numbers from 1 to 180.");
  if (!isIsoDate(f.startDate)) e.push("Invoice date must be YYYY-MM-DD.");
  return e;
}

export function schedule(f: FollowUp): string[] {
  if (!isIsoDate(f.startDate)) return [];
  return [...new Set(f.cadenceDays)].sort((a, b) => a - b).map((d) => addDays(f.startDate, d));
}

export function followTransition(f: FollowUp, to: FollowState, senderVerified: boolean, by = ""): FollowUp {
  if (f.state === "posted") throw new Error("Payment is posted; the sequence is closed.");
  if (to === "armed") {
    const e = followUpErrors(f, senderVerified);
    if (e.length) throw new Error(e[0]);
    if (!by.trim() && !f.approvedBy) throw new Error("A person must approve the sequence before it is armed.");
    return { ...f, state: "armed", approvedBy: f.approvedBy || by.trim() };
  }
  if (to === "paused" && f.state !== "armed") throw new Error("Only an armed sequence can be paused.");
  return { ...f, state: to };
}

/** Follow-ups due on `today` that have not been logged yet. The app drafts them; a person sends them. */
export function dueToday(f: FollowUp, today: string): string[] {
  if (f.state !== "armed") return [];
  return schedule(f).filter((d) => d === today && !f.sentLog.some((s) => s.date === d));
}

// ---- 36. Sender DNS check ----
export interface DnsResult { spf: string | null; dkim: string | null; dmarc: string | null; error?: string }
export function senderDnsStatus(r: DnsResult): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  if (r.error) return { ok: false, notes: [r.error] };
  if (!r.spf) notes.push("No SPF record (v=spf1) found on the domain.");
  if (!r.dkim) notes.push("No DKIM key found at the selector you entered.");
  if (!r.dmarc) notes.push("No DMARC record found (recommended, not required).");
  return { ok: Boolean(r.spf && r.dkim), notes };
}

export function domainOf(email: string): string | null {
  const m = /^[^\s@]+@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(email.trim());
  return m ? m[1].toLowerCase() : null;
}

/** Blocked domains: free mailboxes cannot be a verified business sender, and the platform address is never a fallback. */
export function senderDomainProblem(email: string): string | null {
  const d = domainOf(email);
  if (!d) return "Enter a valid business email address.";
  if (["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "aol.com", "proton.me"].includes(d)) return "Use your company's own domain, not a free mailbox.";
  if (d === "lovinggracetechnologies.com") return "The Loving Grace platform address sends platform notices only, never claim mail.";
  return null;
}
