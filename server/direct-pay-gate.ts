// Direct Pay is required on insurance claims. A non-insurance job may advance
// only with a logged waiver. This module never sends a bill and never reads a .env file.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, extname } from "node:path";
import { fileURLToPath } from "node:url";

export type JobType = "insurance" | "not_insurance";

export type DirectPayWaiverInput = { decided_by: string; decided_at: string; reason: string } | null;

export type GateInput = {
  jobType: JobType | string;
  documentCompleted: boolean;
  waiver: DirectPayWaiverInput;
};

const BANNED_OPTIONAL = [
  new RegExp(["Optional.", "Direct pay from carrier to restorer"].join(" ")),
  new RegExp(["Direct Pay Authorization", "is optional"].join(" "), "i"),
];

export function directPayRequired(jobType: JobType | string): boolean {
  return jobType !== "not_insurance";
}

export function waiverLogged(waiver: DirectPayWaiverInput): boolean {
  if (!waiver) return false;
  return Boolean(waiver.decided_by?.trim() && waiver.decided_at?.trim() && waiver.reason?.trim());
}

export function documentIsComplete(doc: { status?: string; signers?: { signed_at?: string }[] } | null | undefined): boolean {
  if (!doc) return false;
  const signed = String(doc.status ?? "").toLowerCase() === "signed" || String(doc.status ?? "").toLowerCase() === "complete";
  const signers = Array.isArray(doc.signers) ? doc.signers : [];
  return signed && signers.length > 0 && signers.every((s) => Boolean(s.signed_at));
}

export function canAdvancePackout(input: GateInput): { ok: boolean; reason: string } {
  if (directPayRequired(input.jobType)) {
    if (input.documentCompleted) return { ok: true, reason: "" };
    return { ok: false, reason: "An insurance job cannot advance to packout without a completed Direct Pay." };
  }
  if (waiverLogged(input.waiver) || input.documentCompleted) return { ok: true, reason: "" };
  return { ok: false, reason: "A non-insurance job needs a logged Direct Pay waiver (who decided, when, and why) before packout." };
}

export function canAdvanceInvoice(input: GateInput): { ok: boolean; reason: string } {
  if (directPayRequired(input.jobType)) {
    if (input.documentCompleted) return { ok: true, reason: "" };
    return { ok: false, reason: "An insurance job cannot advance to invoicing without a completed Direct Pay." };
  }
  if (waiverLogged(input.waiver) || input.documentCompleted) return { ok: true, reason: "" };
  return { ok: false, reason: "A non-insurance job needs a logged Direct Pay waiver (who decided, when, and why) before invoicing." };
}

export function invoiceAddressee(input: { jobType: JobType | string; insurer: string; insured: string }): { addressed_to: "insurer" | "insured"; payee: string } {
  if (directPayRequired(input.jobType)) {
    return { addressed_to: "insurer", payee: input.insurer || "Insurer (MOCK)" };
  }
  return { addressed_to: "insured", payee: input.insured || "Insured (MOCK)" };
}

function walk(dir: string, acc: string[]): void {
  let entries: string[] = [];
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (name === "node_modules" || name === "dist" || name === ".git" || name === "data" || name === "trace") continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, acc);
    else if (/\.(ts|tsx|js|mjs|md)$/.test(extname(name)) || name === "README.md") acc.push(full);
  }
}

export function leftoverOptionalDirectPayHits(root = join(dirname(fileURLToPath(import.meta.url)), "..")): string[] {
  const hits: string[] = [];
  const roots = ["server", "web", "docs", "README.md"].map((p) => join(root, p));
  const files: string[] = [];
  for (const r of roots) {
    try {
      if (statSync(r).isDirectory()) walk(r, files);
      else files.push(r);
    } catch { /* missing */ }
  }
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    for (const re of BANNED_OPTIONAL) {
      if (re.test(src)) hits.push(`${file}: matches ${re}`);
    }
  }
  return hits;
}
