// Import an assignment message, number the job, and record confirmation emails.
// Zoho CPaaS sends are recorded in an outbox; nothing is sent on the $0 path.
import { htmlToPlainText } from "./mail/html-to-text.ts";
import { parseAssignmentEmail, type PreferredContactMethod } from "./assignment-intake.ts";

export const JOB_INBOX = "bridgettsanders50@lovinggracetechnologies.com";
export const SLA_MS = 2 * 60 * 60 * 1000;

export type SlaInput = {
  method: string;
  receivedAt: string;
  now: string | Date;
  confirmationThreeAt: string | null;
  slaClockStartedAt: string | null;
  flaggedText?: boolean;
};

export function evaluateSla(input: SlaInput): { past_sla: boolean } {
  if (input.confirmationThreeAt) return { past_sla: false };
  const start = input.slaClockStartedAt ?? ((input.method === "text" || input.flaggedText) ? null : input.receivedAt);
  if (!start) return { past_sla: false };
  const t0 = Date.parse(start);
  const t1 = typeof input.now === "string" ? Date.parse(input.now) : input.now.getTime();
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return { past_sla: false };
  return { past_sla: t1 - t0 > SLA_MS };
}

export function canCompleteContactedStep(input: { method: string; channel: string; smsUpgraded: boolean }): boolean {
  if (input.channel !== input.method) return false;
  if (input.channel === "text") return Boolean(input.smsUpgraded);
  return input.channel === "call" || input.channel === "email";
}

export function importAssignment(input: {
  message_id: string;
  html?: string;
  raw_text?: string;
  received_at: string;
  now?: Date;
  privateIntake?: boolean;
}): { ok: true; draft: Record<string, string>; preferred_contact: PreferredContactMethod; raw_text: string } | { ok: false; errors: string[] } {
  const raw = String(input.raw_text ?? "") || (input.html ? htmlToPlainText(String(input.html)) : "");
  if (!raw.trim()) return { ok: false, errors: ["Limited Data List or empty body is incomplete and was not imported."] };
  const parsed = parseAssignmentEmail(raw, { privateIntake: input.privateIntake });
  if (!parsed.ok) return parsed;
  return { ok: true, draft: parsed.draft, preferred_contact: parsed.preferred_contact, raw_text: raw };
}

export function confirmationOneBody(humanJobNumber: string, insured: string): string {
  return `We received your assignment for ${insured}. The job number is ${humanJobNumber}. This notice was sent to ${JOB_INBOX} (MOCK).`;
}

export function nextHumanJobNumber(existing: string[], year = 2026): string {
  let max = 0;
  const re = new RegExp(`^LG-${year}-(\\d+)$`);
  for (const n of existing) {
    const m = re.exec(n);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `LG-${year}-${String(max + 1).padStart(4, "0")}`;
}

export function nextInternalJobId(existingIds: string[], now = Date.now()): string {
  let n = 1;
  const used = new Set(existingIds);
  while (used.has(`job-${n}-${now.toString(36)}`)) n += 1;
  const id = `job-${n}-${now.toString(36)}`;
  if (used.has(id)) return `job-${n}-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return id;
}
