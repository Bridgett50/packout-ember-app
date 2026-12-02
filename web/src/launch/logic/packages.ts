// Carrier questions (3), Carrier package with compress-and-split planner (11), Proof of Loss exhibits (12),
// NFIP contents schedule (25), and the return checklist scan (20). Pure rules, no network.
import { daysBetween, deadline, isIsoDate, type Deadline } from "./dates.ts";
import { toCents } from "./money.ts";
import { csvCell } from "./csv.ts";

// ---- 3. Carrier questions ----
export interface CarrierAnswer { id: string; question: string; answer: string; source: string; editedBy: string; editedAt: string }

export function prefillCarrierAnswers(input: { jobStatus: string; storageLocation: string | null; xlsxTemplateVerified: boolean }): CarrierAnswer[] {
  return [
    { id: "xactimate", question: "Do you use Xactimate for invoices?", answer: input.xlsxTemplateVerified ? "We deliver a contents spreadsheet in PackOut's own columns, and its values have been checked against your import template." : "We deliver a contents spreadsheet in PackOut's own columns; paste its values into your estimating system's own import template. A live import has not been tested.", source: "Export settings", editedBy: "", editedAt: "" },
    { id: "work_completed", question: "Is the work completed?", answer: input.jobStatus === "completed" ? "Yes, the job is marked completed." : `Not yet. Job status: ${input.jobStatus}.`, source: "Job status", editedBy: "", editedAt: "" },
    { id: "storage", question: "Where have the contents been stored since the date of loss?", answer: input.storageLocation ?? "No storage entry in the custody log yet.", source: "Custody log", editedBy: "", editedAt: "" },
  ];
}

export function editAnswer(a: CarrierAnswer, answer: string, by: string, at: string): CarrierAnswer {
  if (!by.trim()) throw new Error("Record who edited the answer.");
  if (!answer.trim()) throw new Error("An answer cannot be blank.");
  if (answer.length > 2000) throw new Error("Keep answers under 2,000 characters.");
  return { ...a, answer: answer.trim(), source: "Edited by staff", editedBy: by.trim(), editedAt: at };
}

// ---- 11. Carrier package ----
export interface PackageFile { name: string; bytes: number; kind: "photo" | "spreadsheet" | "pdf" | "other"; compressible: boolean }
export interface EmailPart { index: number; files: PackageFile[]; bytes: number }
export interface SplitPlan { parts: EmailPart[]; tooLarge: PackageFile[]; limitBytes: number }

/** Email size limits count the encoded message; base64 grows attachments by about 4/3, so plan against raw bytes. */
export function rawLimit(messageLimitMb: number): number {
  return Math.floor((messageLimitMb * 1024 * 1024 * 3) / 4) - 64 * 1024;
}

/** Estimated size after re-encoding photos at 1600 px JPEG quality 0.8 (the in-browser compressor). */
export function estimateCompressed(f: PackageFile): number {
  if (!f.compressible) return f.bytes;
  return Math.min(f.bytes, Math.max(150_000, Math.round(f.bytes * 0.35)));
}

/** First-fit decreasing: fewest emails, each under the limit. Files over the limit on their own are reported, never linked. */
export function planSplit(files: PackageFile[], messageLimitMb = 20, compress = true): SplitPlan {
  if (!(messageLimitMb >= 1 && messageLimitMb <= 150)) throw new Error("Message limit must be between 1 and 150 MB.");
  const limit = rawLimit(messageLimitMb);
  const sized = files.map((f) => ({ ...f, bytes: compress ? estimateCompressed(f) : f.bytes })).sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  const parts: EmailPart[] = [];
  const tooLarge: PackageFile[] = [];
  for (const f of sized) {
    if (f.bytes > limit) { tooLarge.push(f); continue; }
    const part = parts.find((p) => p.bytes + f.bytes <= limit);
    if (part) { part.files.push(f); part.bytes += f.bytes; } else parts.push({ index: parts.length + 1, files: [f], bytes: f.bytes });
  }
  return { parts, tooLarge, limitBytes: limit };
}

export interface PackageReadiness { ready: boolean; items: { label: string; ok: boolean; note: string }[] }

export function packageReadiness(s: { approvedPhotos: number; spreadsheetReady: boolean; templateVerified: boolean; invoiceReady: boolean; workAuthSigned: boolean; directPaySigned: boolean; senderVerified: boolean; tooLarge: number }): PackageReadiness {
  const items = [
    { label: "Approved photos", ok: s.approvedPhotos > 0, note: `${s.approvedPhotos} approved` },
    { label: "Estimating spreadsheet", ok: s.spreadsheetReady, note: s.templateVerified ? "Import tested" : "Pending template check (labeled on the file)" },
    { label: "Revised invoice", ok: s.invoiceReady, note: s.invoiceReady ? "Generated from rate card" : "Generate both totals first" },
    { label: "Signed Work Authorization", ok: s.workAuthSigned, note: s.workAuthSigned ? "Visible signatures present" : "Signatures missing" },
    { label: "Signed Direct Pay", ok: s.directPaySigned, note: s.directPaySigned ? "Visible signatures present" : "Signatures missing" },
    { label: "Verified tenant sender", ok: s.senderVerified, note: s.senderVerified ? "Verified" : "Blocked until verified" },
    { label: "Every file fits in an email", ok: s.tooLarge === 0, note: s.tooLarge ? `${s.tooLarge} file(s) too large even after compression` : "Yes" },
  ];
  return { ready: items.every((i) => i.ok), items };
}

export function packageNotReadyReasons(r: PackageReadiness): string[] {
  if (r.ready) return [];
  return r.items.filter((i) => !i.ok).map((i) => `${i.label}: ${i.note}`);
}

// ---- 12. Proof of Loss exhibits ----
export const POL_EXHIBITS = ["Inventory", "Photos", "Invoices", "Signed authorizations", "Receipts", "Custody log", "Scope-change log"] as const;
export interface PolDates { requestDate: string; insuredSignatureDate: string; submissionDate: string }

export function polDateErrors(d: PolDates): string[] {
  const e: string[] = [];
  const set = (["requestDate", "insuredSignatureDate", "submissionDate"] as const).filter((k) => d[k]);
  for (const k of set) if (!isIsoDate(d[k])) e.push(`${k} must be YYYY-MM-DD.`);
  if (e.length) return e;
  if (d.requestDate && d.insuredSignatureDate && daysBetween(d.requestDate, d.insuredSignatureDate) < 0) e.push("The insured cannot sign before the Proof of Loss was requested.");
  if (d.submissionDate && !d.insuredSignatureDate) e.push("Record the insured's signature date before a submission date. PackOut never signs or swears for the insured.");
  if (d.submissionDate && d.insuredSignatureDate && daysBetween(d.insuredSignatureDate, d.submissionDate) < 0) e.push("Submission cannot be before the insured signed.");
  return e;
}

// ---- 25. NFIP contents schedule ----
export interface NfipLine { id: string; qty: number; description: string; acv: string; loss: string; receipt: boolean }
export const NFIP_DISCLAIMER = "Supporting documents only. PackOut does not file a Proof of Loss, sign for the policyholder, or decide coverage. Actual cash value figures are entered by a person, never by AI.";

export function nfipLineErrors(l: NfipLine): string[] {
  const e: string[] = [];
  if (!Number.isInteger(l.qty) || l.qty < 1) e.push("Quantity must be a whole number of 1 or more.");
  if (l.description.trim().length < 3) e.push("Description is required.");
  const acv = toCents(l.acv);
  const loss = toCents(l.loss);
  if (acv === null || acv < 0) e.push("Actual cash value is required (a person enters it).");
  if (loss === null || loss < 0) e.push("Amount of loss is required.");
  if (acv !== null && loss !== null && Number.isInteger(l.qty) && loss > acv * l.qty) e.push("Amount of loss cannot be more than quantity times actual cash value.");
  return e;
}

export function nfipTotals(lines: NfipLine[]) {
  let acv = 0, loss = 0, receipts = 0;
  for (const l of lines) { acv += (toCents(l.acv) ?? 0) * l.qty; loss += toCents(l.loss) ?? 0; if (l.receipt) receipts++; }
  return { acvCents: acv, lossCents: loss, receipts, lines: lines.length };
}

/** 60 days from the date of loss unless FEMA grants a written extension (enter that later date). */
export function nfipPolDeadline(dateOfLoss: string, today: string, extension?: string | null): Deadline {
  return deadline(dateOfLoss, 60, today, extension);
}


export function nfipCsv(lines: NfipLine[], claimNumber: string): string {
  const rows = [["Claim", "Line", "Quantity", "Description", "Actual cash value (each)", "Amount of loss", "Receipt attached"]];
  lines.forEach((l, i) => rows.push([claimNumber, String(i + 1), String(l.qty), l.description, l.acv, l.loss, l.receipt ? "Yes" : "No"]));
  return `${rows.map((r) => r.map(csvCell).join(",")).join("\n")}\n`;
}

// ---- 20. Return checklist ----
export interface OutboundBox { box_id: string; paper_label_id: string; room: string; box_label: string }
export type ReturnStatus = "returned" | "missing" | "damaged";
export interface ReturnScan { box_id: string; status: ReturnStatus; at: string; notes: string; photo: string | null }

export function resolveScan(input: string, outbound: OutboundBox[]): OutboundBox | null {
  const v = input.trim().toUpperCase();
  if (!v) return null;
  return outbound.find((b) => b.box_id.toUpperCase() === v || b.paper_label_id.toUpperCase() === v) ?? null;
}

export function recordScan(scans: ReturnScan[], outbound: OutboundBox[], input: { code: string; status: ReturnStatus; at: string; notes: string; photo: string | null }): ReturnScan[] {
  const box = resolveScan(input.code, outbound);
  if (!box) throw new Error(`"${input.code}" is not on this job's outbound custody list.`);
  if (input.status === "damaged" && (!input.notes.trim() || !input.photo)) throw new Error("Damaged at return needs notes and a return condition photo.");
  if (input.status === "missing" && !input.notes.trim()) throw new Error("Missing at return needs a note (where it was last seen).");
  const prev = scans.find((s) => s.box_id === box.box_id);
  if (prev && prev.status === input.status) throw new Error(`${box.box_id} is already marked ${input.status}.`);
  return [...scans.filter((s) => s.box_id !== box.box_id), { box_id: box.box_id, status: input.status, at: input.at, notes: input.notes.trim(), photo: input.photo }];
}

export function returnSummary(scans: ReturnScan[], outbound: OutboundBox[]) {
  const by = new Map(scans.map((s) => [s.box_id, s]));
  const unscanned = outbound.filter((b) => !by.has(b.box_id)).map((b) => b.box_id);
  const exceptions = scans.filter((s) => s.status !== "returned");
  return { total: outbound.length, returned: scans.filter((s) => s.status === "returned").length, exceptions, unscanned, complete: unscanned.length === 0 };
}
