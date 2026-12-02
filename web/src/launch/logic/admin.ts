// Company admin: tenant signup (30), subscription policy (31), users and roles (32), legal hold (35),
// cancellation export window (39), support contact (40). Pure rules; storage isolation lives in store.ts.
import { addDays, daysBetween, isIsoDate } from "./dates.ts";
import { senderDomainProblem } from "./billing.ts";

export const LEGAL_DOCS = [
  { id: "tos", label: "Terms of Service", version: "draft-2026-11" },
  { id: "privacy", label: "Privacy Notice", version: "draft-2026-11" },
  { id: "ssa", label: "Software Subscription Agreement", version: "draft-2026-11" },
] as const;

export interface Tenant {
  id: string; legalName: string; dba: string; businessEmail: string; emailConfirmed: boolean;
  states: string[]; licenses: string; acceptances: { doc: string; version: string; at: string }[]; createdAt: string;
}

const STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));

export function slugId(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "company";
}

export function signupErrors(t: Omit<Tenant, "id" | "createdAt">, existingIds: string[]): string[] {
  const e: string[] = [];
  if (t.legalName.trim().length < 3) e.push("Company legal name is required.");
  const dp = senderDomainProblem(t.businessEmail);
  if (dp) e.push(dp);
  if (!t.emailConfirmed) e.push("Confirm you control this business mailbox (a code-based check needs a mail provider, which is not connected).");
  if (t.states.length === 0) e.push("Pick at least one operating state.");
  for (const s of t.states) if (!STATES.has(s)) e.push(`${s} is not a US state code.`);
  for (const d of LEGAL_DOCS) if (!t.acceptances.some((a) => a.doc === d.id && a.version === d.version)) e.push(`Accept the ${d.label} (${d.version}).`);
  if (existingIds.includes(slugId(t.legalName))) e.push("A company with this name already exists in this workspace.");
  return e;
}

// ---- 31. Billing policy ----
export type PayStatus = "active" | "failed" | "none";
export function canCreateJob(s: PayStatus): { ok: boolean; reason: string } {
  if (s === "active") return { ok: true, reason: "" };
  return { ok: false, reason: s === "failed" ? "Payment failed. New jobs are blocked until billing is fixed. Existing jobs stay open and can always be exported." : "No active plan. Pick a plan to create jobs." };
}
export function canExport(_s: PayStatus): boolean { return true; }

// ---- 32. Users and roles ----
export const ROLES = ["Owner", "Admin", "Office", "Field lead", "Crew", "Read-only"] as const;
export type Role = (typeof ROLES)[number];
export type Permission = "manage_company" | "manage_users" | "billing" | "approve_items" | "send_packages" | "capture" | "view" | "create_jobs";
export const PERMISSIONS: Record<Role, Permission[]> = {
  "Owner": ["manage_company", "manage_users", "billing", "approve_items", "send_packages", "capture", "view", "create_jobs"],
  "Admin": ["manage_users", "approve_items", "send_packages", "capture", "view", "create_jobs"],
  "Office": ["approve_items", "send_packages", "view", "create_jobs"],
  "Field lead": ["approve_items", "capture", "view"],
  "Crew": ["capture", "view"],
  "Read-only": ["view"],
};

export interface Member { email: string; role: Role; active: boolean; revokedAt: string | null }

export function ownerMembers(email: string): Member[] {
  const addr = email.trim().toLowerCase();
  if (!addr) throw new Error("A company owner email is required.");
  return [{ email: addr, role: "Owner", active: true, revokedAt: null }];
}

export function can(members: Member[], email: string, perm: Permission): boolean {
  const m = members.find((x) => x.email.toLowerCase() === email.toLowerCase());
  return Boolean(m && m.active && PERMISSIONS[m.role].includes(perm));
}

export function invite(members: Member[], actor: string, email: string, role: Role): Member[] {
  if (!can(members, actor, "manage_users")) throw new Error("Only an Owner or Admin can invite users.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error("Enter a valid email.");
  if (!ROLES.includes(role)) throw new Error("Pick a role.");
  if (role === "Owner" && !can(members, actor, "manage_company")) throw new Error("Only an Owner can add another Owner.");
  if (members.some((m) => m.email.toLowerCase() === email.trim().toLowerCase() && m.active)) throw new Error("That person is already a member.");
  return [...members.filter((m) => m.email.toLowerCase() !== email.trim().toLowerCase()), { email: email.trim().toLowerCase(), role, active: true, revokedAt: null }];
}

export function removeUser(members: Member[], actor: string, email: string, at: string): Member[] {
  if (!can(members, actor, "manage_users")) throw new Error("Only an Owner or Admin can remove users.");
  const target = members.find((m) => m.email.toLowerCase() === email.toLowerCase() && m.active);
  if (!target) throw new Error("No active member with that email.");
  if (target.role === "Owner" && !can(members, actor, "manage_company")) throw new Error("Only an Owner can remove an Owner.");
  if (target.role === "Owner" && members.filter((m) => m.active && m.role === "Owner").length === 1) throw new Error("A company must keep at least one Owner.");
  return members.map((m) => (m === target ? { ...m, active: false, revokedAt: at } : m));
}

// ---- 35. Legal hold ----
export interface Hold { jobId: string; onHold: boolean; reason: string; effective: string; history: { at: string; by: string; action: "place" | "release"; reason: string }[] }
export interface Retention { autoPurge: boolean }
export const DEFAULT_RETENTION: Retention = { autoPurge: false };

export function placeHold(h: Hold, reason: string, effective: string, by: string, at: string): Hold {
  if (h.onHold) throw new Error("Job is already on hold.");
  if (reason.trim().length < 5) throw new Error("Write the hold reason.");
  if (!isIsoDate(effective)) throw new Error("Effective date must be YYYY-MM-DD.");
  if (!by.trim()) throw new Error("Record who placed the hold.");
  return { ...h, onHold: true, reason: reason.trim(), effective, history: [...h.history, { at, by: by.trim(), action: "place", reason: reason.trim() }] };
}

export function releaseHold(h: Hold, by: string, at: string, reason: string): Hold {
  if (!h.onHold) throw new Error("Job is not on hold.");
  if (!by.trim() || reason.trim().length < 5) throw new Error("Record who released the hold and why.");
  return { ...h, onHold: false, history: [...h.history, { at, by: by.trim(), action: "release", reason: reason.trim() }] };
}

/** Deletion is refused for any job on hold, by any user, retention rule, or cancellation. */
export function deletionBlocked(holds: Hold[], jobId: string): string | null {
  const h = holds.find((x) => x.jobId === jobId);
  return h?.onHold ? `Legal hold since ${h.effective}: ${h.reason}. Nothing on this job can be deleted or purged.` : null;
}

// ---- 39. Leaving ----
export const EXPORT_WINDOW_DAYS = 30;
export const LEAVING_EXPORT_LABEL = "Download this company's saved form data (JSON)";
/** Files the cancellation button does not build; each names where it is downloaded. */
export const LEAVING_ALSO_DOWNLOAD = [
  "Inventory CSV, contents workbook (.xlsx), and Product Links report (Export screen, after Confirm export)",
  "Signed Work Authorization, Direct Pay, and Certificate of Satisfaction PDFs (screen 1, screen 33, screen 16)",
  "NFIP contents schedule CSV (screen 25)",
  "Audit bundle of logs, holds, members, and signatures (screen 29)",
];

/** The one JSON file the cancellation button creates: every saved launch record for this company, nothing else. */
export function leavingExport(entries: [string, string][], tenant: string, exportedAt: string) {
  const prefix = `packout.launch.${tenant}.`;
  const data: Record<string, unknown> = {};
  for (const [k, raw] of entries) {
    if (!k.startsWith(prefix)) continue;
    try { data[k.slice(prefix.length)] = JSON.parse(raw); } catch { data[k.slice(prefix.length)] = raw; }
  }
  return { exported_at: exportedAt, company: tenant, files: [`packout-export-${tenant}.json (this company's saved launch-screen form data)`], data };
}

export interface Cancellation { requestedAt: string; windowEnds: string }
export function startCancellation(today: string): Cancellation {
  return { requestedAt: today, windowEnds: addDays(today, EXPORT_WINDOW_DAYS) };
}
export function exportDaysLeft(c: Cancellation, today: string): number {
  return Math.max(0, daysBetween(today, c.windowEnds));
}
export function canDeleteAccount(c: Cancellation | null, today: string, holds: Hold[]): string | null {
  if (!c) return "Start cancellation first; the export window must run before deletion.";
  if (daysBetween(today, c.windowEnds) > 0) return `The export window is open until ${c.windowEnds}. Deletion waits until it ends.`;
  const held = holds.filter((h) => h.onHold);
  if (held.length) return `${held.length} job(s) are on legal hold; their records cannot be deleted.`;
  return null;
}

// ---- 40. Support ----
export interface SupportInfo { owner: string; hours: string; incidentEmail: string; backupPath: string }
/** Support owner named by the company owner (Nov 29, 2026). Name only; hours and contacts are still unpublished. */
export const DEFAULT_SUPPORT: SupportInfo = { owner: "Bridgett Sanders", hours: "", incidentEmail: "", backupPath: "" };
export function supportGaps(s: SupportInfo): string[] {
  const g: string[] = [];
  if (!s.owner.trim()) g.push("Support owner not named yet.");
  if (!s.hours.trim()) g.push("Support hours not published yet.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.incidentEmail.trim())) g.push("Security incident contact email not set.");
  if (!s.backupPath.trim()) g.push("Backup delivery path when email fails is not set.");
  return g;
}
