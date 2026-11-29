// Later program modules (Gate 3): FEMA IHP file (26), mortgage-preservation log (27), campus mode (28),
// government mode (29), SBA loan support (41). Supporting documents only; never applies or decides.
import { deadline, isIsoDate, type Deadline } from "./dates.ts";
import { checkPhotoRef, type PhotoRef } from "./field.ts";

export const FEMA_DISCLAIMER = "Supporting documents only. PackOut does not apply to FEMA, appeal for anyone, or decide an award.";
export const SBA_DISCLAIMER = "Supporting documents only. PackOut does not apply to the SBA or decide a loan.";

export interface FemaFile { applicationNumber: string; disasterNumber: string; decisionLetterDate: string; docs: Record<string, boolean> }
export const FEMA_DOCS = ["Photos", "Personal-property loss list", "Receipts", "Insurance settlement or denial letter"];

export function femaErrors(f: FemaFile): string[] {
  const e: string[] = [];
  if (!/^\d{9}$/.test(f.applicationNumber.trim())) e.push("FEMA application (registration) number is 9 digits.");
  if (!/^(DR|EM)-\d{4}(-[A-Z]{2})?$/.test(f.disasterNumber.trim().toUpperCase())) e.push("Disaster number looks like DR-4800 or DR-4800-TX.");
  if (f.decisionLetterDate && !isIsoDate(f.decisionLetterDate)) e.push("Decision letter date must be YYYY-MM-DD.");
  return e;
}

export function femaAppealWindow(f: FemaFile, today: string): Deadline | null {
  return isIsoDate(f.decisionLetterDate) ? deadline(f.decisionLetterDate, 60, today) : null;
}

/** Each appeal page is stamped with both numbers so loose pages can be matched. */
export function femaPageStamp(f: FemaFile, page: number, total: number): string {
  return `FEMA application ${f.applicationNumber.trim()} | Disaster ${f.disasterNumber.trim().toUpperCase()} | Page ${page} of ${total}`;
}

export interface SbaFile { applicationNumber: string; docs: Record<string, boolean> }
export const SBA_DOCS = ["Loss list", "Photos", "Receipts", "Insurance settlement or denial"];
export function sbaErrors(f: SbaFile): string[] {
  const e: string[] = [];
  if (!/^[A-Za-z0-9-]{6,20}$/.test(f.applicationNumber.trim())) e.push("Enter the SBA application number (6-20 letters, digits, or dashes).");
  const missing = SBA_DOCS.filter((d) => !f.docs[d]);
  if (missing.length) e.push(`Missing: ${missing.join(", ")}.`);
  return e;
}

// ---- 27. Preservation ----
export type PreservationProfile = "fha_4000_1" | "fannie_mae_2025_06" | "freddie_1013";
export const PRESERVATION_PROFILES: { id: PreservationProfile; label: string; enabled: boolean }[] = [
  { id: "fha_4000_1", label: "FHA Single Family Handbook 4000.1", enabled: true },
  { id: "fannie_mae_2025_06", label: "Fannie Mae servicing (June 2025 profile)", enabled: true },
  { id: "freddie_1013", label: "Freddie Mac Form 1013 (disabled until Gate 3 review)", enabled: false },
];
export interface PreservationItem { id: string; description: string; action: "" | "move_secure" | "remove_state_law"; stateLawRef: string; beforePhoto: PhotoRef | null; afterPhoto: PhotoRef | null; done: boolean }

export function preservationErrors(profile: PreservationProfile | "", item: PreservationItem): string[] {
  const e: string[] = [];
  const p = PRESERVATION_PROFILES.find((x) => x.id === profile);
  if (!p) e.push("Pick a named profile.");
  else if (!p.enabled) e.push(`${p.label} is not available yet.`);
  if (!item.action) e.push("Choose an action: move to a secure location, or remove under state law. There is no trash-out button.");
  if (item.action === "remove_state_law" && item.stateLawRef.trim().length < 4) e.push("Removal needs the state law reference.");
  if (!item.beforePhoto || checkPhotoRef(item.beforePhoto)) e.push("A before photo file is required (its name, capture time, and SHA-256 are kept).");
  if (item.done && (!item.afterPhoto || checkPhotoRef(item.afterPhoto))) e.push("An after photo file is required to mark it done.");
  return e;
}

// ---- 28. Campus ----
export interface CampusItem { id: string; description: string; owner: "student" | "institution" }
export interface CampusMode { institutionRuleRef: string; items: CampusItem[]; savedAt?: string }
export const FERPA_REMINDER = "FERPA reminder: student names and records tied to these items are education records. Share only with school officials who have a legitimate educational interest, or with written consent.";

export function campusSavedAt(m: CampusMode): string | null {
  return m.savedAt && m.savedAt.trim() ? m.savedAt.trim() : null;
}

export function saveCampusMode(m: CampusMode, at: string): { ok: true; mode: CampusMode } | { ok: false; errors: string[] } {
  const errors = campusErrors(m);
  if (errors.length) return { ok: false, errors };
  return { ok: true, mode: { ...m, savedAt: at } };
}

export function campusErrors(m: CampusMode): string[] {
  const e: string[] = [];
  if (m.institutionRuleRef.trim().length < 4) e.push("Enter the institution's official surplus and disposal rule reference. There is no default.");
  const ids = new Set<string>();
  for (const i of m.items) { if (ids.has(i.id)) e.push(`Item ${i.id} appears twice.`); ids.add(i.id); if (i.owner !== "student" && i.owner !== "institution") e.push(`Item ${i.id} needs an owner list.`); }
  return e;
}

// ---- 29. Government ----
export interface GovMode { roleEnforcement: boolean; retentionScheduleName: string; federalRecords: boolean; naraReference: string; notes: string }
const GOV_BANNED = [/fedramp/i, /govramp/i, /set[- ]aside/i, /hub\s*zone/i, /\bwosb\b/i, /8\(a\)/i, /section 508 (certified|compliant)/i];

export function govErrors(g: GovMode): string[] {
  const e: string[] = [];
  if (!g.retentionScheduleName.trim()) e.push("Name the tenant's retention schedule.");
  if (g.federalRecords && !/GRS|N1-|DAA-/i.test(g.naraReference)) e.push("Federal records need a NARA schedule reference (for example GRS 5.2 or DAA-...).");
  for (const re of GOV_BANNED) if (re.test(`${g.notes} ${g.retentionScheduleName}`)) e.push("Remove certification or set-aside claims; PackOut makes none.");
  return e;
}
