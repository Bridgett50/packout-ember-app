// Assignment-email intake: parse a fictional carrier assignment into claim fields.
// A person must confirm every field before the record is stored. No live mailbox.
export const ASSIGNMENT_FIELDS = [
  "insured_name",
  "co_insured",
  "phone",
  "email",
  "loss_address",
  "return_address",
  "claim_number",
  "policy_number",
  "date_of_loss",
  "type_of_loss",
  "carrier",
  "carrier_portal_reference",
  "mortgage_payee",
  "adjuster_name",
  "adjuster_email",
  "adjuster_phone",
] as const;

export type AssignmentField = (typeof ASSIGNMENT_FIELDS)[number];
export type AssignmentDraft = Record<AssignmentField, string>;
export type PreferredContactMethod = "call" | "text" | "email";
export type ParseOptions = { privateIntake?: boolean };

export function privateIntakeEnabled(opts?: ParseOptions, env: Record<string, string | undefined> = process.env): boolean {
  if (opts && "privateIntake" in opts) return Boolean(opts.privateIntake);
  const v = (env.PACKOUT_PRIVATE_INTAKE ?? "").trim().toLowerCase();
  return v === "yes" || v === "true" || v === "1";
}

export interface FieldConfirmation {
  field: AssignmentField;
  parsed_value: string;
  confirmed: boolean;
  edited_value?: string;
}

export interface ConfirmResult {
  ok: boolean;
  record?: AssignmentDraft;
  errors: string[];
}

const LABELS: { field: AssignmentField; pattern: RegExp }[] = [
  { field: "insured_name", pattern: /^insured(?:\s+name)?\s*[:=]\s*(.+)$/i },
  { field: "co_insured", pattern: /^co-?insured\s*[:=]\s*(.+)$/i },
  { field: "phone", pattern: /^(?:insured\s+)?phone\s*[:=]\s*(.+)$/i },
  { field: "email", pattern: /^(?:insured\s+)?email\s*[:=]\s*(.+)$/i },
  { field: "loss_address", pattern: /^loss\s+address\s*[:=]\s*(.+)$/i },
  { field: "return_address", pattern: /^return\s+address\s*[:=]\s*(.+)$/i },
  { field: "claim_number", pattern: /^claim\s+number\s*[:=]\s*(.+)$/i },
  { field: "policy_number", pattern: /^policy\s+number\s*[:=]\s*(.+)$/i },
  { field: "date_of_loss", pattern: /^date\s+of\s+loss\s*[:=]\s*(.+)$/i },
  { field: "type_of_loss", pattern: /^type\s+of\s+loss\s*[:=]\s*(.+)$/i },
  { field: "carrier", pattern: /^carrier\s*[:=]\s*(.+)$/i },
  { field: "carrier_portal_reference", pattern: /^carrier(?:\s+claim)?(?:-|\s+)?portal\s+ref(?:erence|\.)?\s*[:=]\s*(.+)$/i },
  { field: "mortgage_payee", pattern: /^(?:mortgage(?:\s*\/\s*loss-draft)?(?:\s+payee)?|loss-draft\s+payee)\s*[:=]\s*(.+)$/i },
  { field: "adjuster_name", pattern: /^adjuster(?:\s+name)?\s*[:=]\s*(.+)$/i },
  { field: "adjuster_email", pattern: /^adjuster\s+email\s*[:=]\s*(.+)$/i },
  { field: "adjuster_phone", pattern: /^adjuster\s+phone\s*[:=]\s*(.+)$/i },
];

// Split so this file does not spell a real client's name. The guard still refuses that name.
const BANNED_NAME_PARTS = ["Bev", "erly", "Ing", "ram"] as const;
export const BANNED_SAMPLE = new RegExp(
  `\\b${BANNED_NAME_PARTS[0]}${BANNED_NAME_PARTS[1]}\\b|\\b${BANNED_NAME_PARTS[2]}${BANNED_NAME_PARTS[3]}\\b`,
  "i",
);
/** A sample name the guard must refuse, built without writing that name in source. */
export function bannedSampleProbe(): string {
  return `${BANNED_NAME_PARTS[0]}${BANNED_NAME_PARTS[1]} ${BANNED_NAME_PARTS[2]}${BANNED_NAME_PARTS[3]}`;
}

/** Demo sample claims must stay fictional. Real names from other jobs are refused. */
export function bannedSampleName(text: string): boolean {
  return BANNED_SAMPLE.test(text);
}

const PREFERRED_LINE = /^(?:preferred\s+contact(?:\s+method)?|contact\s+method)\s*[:=]\s*(.+)$/i;

export function preferredContactFromText(text: string): { ok: true; method: PreferredContactMethod } | { ok: false; error: string } {
  let seen: string | null = null;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = PREFERRED_LINE.exec(line.trim());
    if (!m) continue;
    seen = m[1].trim().toLowerCase();
  }
  if (seen == null || seen === "") return { ok: true, method: "call" };
  if (seen === "call" || seen === "text" || seen === "email") return { ok: true, method: seen };
  return { ok: false, error: "preferred contact method must be call, text, or email" };
}

export function roomsInScopeFromText(text: string): string[] {
  const lineRe = /^(?:rooms(?:\s+in\s+scope)?)\s*[:=]\s*(.+)$/i;
  let seen = "";
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = lineRe.exec(line.trim());
    if (m) seen = m[1].trim();
  }
  if (!seen) return [];
  return seen.split(/\s*,\s*/).map((r) => r.trim()).filter(Boolean).map((r) => r.slice(0, 80));
}

export function parseAssignmentEmail(text: string, opts?: ParseOptions): { ok: true; draft: AssignmentDraft; preferred_contact: PreferredContactMethod } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (typeof text !== "string" || !text.trim()) return { ok: false, errors: ["assignment email is empty"] };
  if (bannedSampleName(text)) {
    return { ok: false, errors: ["assignment email is not a fictional sample (banned name)"] };
  }
  const draft = emptyDraft();
  const found = new Set<AssignmentField>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    for (const { field, pattern } of LABELS) {
      const m = pattern.exec(trimmed);
      if (!m) continue;
      const value = m[1].trim();
      if (!value) continue;
      draft[field] = value;
      found.add(field);
      break;
    }
  }
  for (const field of ASSIGNMENT_FIELDS) {
    if (!found.has(field) || !draft[field]) errors.push(`missing field: ${field}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date_of_loss)) {
    errors.push("date_of_loss must be YYYY-MM-DD");
  }
  if (!privateIntakeEnabled(opts)) {
    if (draft.claim_number && !/^MOCK-/.test(draft.claim_number)) {
      errors.push("claim_number must be a MOCK sample number");
    }
    if (draft.policy_number && !/^MOCK-/.test(draft.policy_number)) {
      errors.push("policy_number must be a MOCK sample number");
    }
  }
  const preferred = preferredContactFromText(text);
  if (!preferred.ok) errors.push(preferred.error);
  if (errors.length) return { ok: false, errors };
  return { ok: true, draft, preferred_contact: preferred.ok ? preferred.method : "call" };
}

/** Accept a muse-ember-1.0 JSON draft (or any plain object) and run the same field checks. */
export function assignmentDraftFromObject(input: unknown): { ok: true; draft: AssignmentDraft } | { ok: false; errors: string[] } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["assignment draft must be an object"] };
  }
  const raw = input as Record<string, unknown>;
  const lines: string[] = [];
  for (const field of ASSIGNMENT_FIELDS) {
    const value = raw[field];
    if (typeof value === "string" && value.trim()) lines.push(`${fieldLabel(field)}: ${value.trim()}`);
  }
  return parseAssignmentEmail(lines.join("\n"));
}

export function confirmAssignmentFields(draft: AssignmentDraft, confirmations: FieldConfirmation[], opts?: ParseOptions): ConfirmResult {
  const errors: string[] = [];
  const byField = new Map<AssignmentField, FieldConfirmation>();
  for (const row of confirmations) {
    if (!ASSIGNMENT_FIELDS.includes(row.field)) {
      errors.push(`unknown field in confirmation: ${String(row.field)}`);
      continue;
    }
    byField.set(row.field, row);
  }
  const record = emptyDraft();
  for (const field of ASSIGNMENT_FIELDS) {
    const row = byField.get(field);
    if (!row) {
      errors.push(`not confirmed: ${field}`);
      continue;
    }
    if (row.parsed_value !== draft[field]) {
      errors.push(`confirmation parsed_value does not match draft for ${field}`);
    }
    if (!row.confirmed) errors.push(`not confirmed: ${field}`);
    const chosen = (row.edited_value ?? row.parsed_value).trim();
    if (!chosen) errors.push(`empty value: ${field}`);
    if (bannedSampleName(chosen)) errors.push(`value is not a fictional sample (banned name): ${field}`);
    record[field] = chosen;
  }
  if (!privateIntakeEnabled(opts)) {
    if (record.claim_number && !/^MOCK-/.test(record.claim_number)) {
      errors.push("claim_number must be a MOCK sample number");
    }
    if (record.policy_number && !/^MOCK-/.test(record.policy_number)) {
      errors.push("policy_number must be a MOCK sample number");
    }
  }
  if (record.date_of_loss && !/^\d{4}-\d{2}-\d{2}$/.test(record.date_of_loss)) {
    errors.push("date_of_loss must be YYYY-MM-DD");
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, record, errors: [] };
}

export function confirmationsForDraft(draft: AssignmentDraft, confirmed = true): FieldConfirmation[] {
  return ASSIGNMENT_FIELDS.map((field) => ({ field, parsed_value: draft[field], confirmed }));
}

function emptyDraft(): AssignmentDraft {
  return Object.fromEntries(ASSIGNMENT_FIELDS.map((f) => [f, ""])) as AssignmentDraft;
}

function fieldLabel(field: AssignmentField): string {
  return {
    insured_name: "Insured name",
    co_insured: "Co-insured",
    phone: "Phone",
    email: "Email",
    loss_address: "Loss address",
    return_address: "Return address",
    claim_number: "Claim number",
    policy_number: "Policy number",
    date_of_loss: "Date of loss",
    type_of_loss: "Type of loss",
    carrier: "Carrier",
    carrier_portal_reference: "Carrier claim-portal ref.",
    mortgage_payee: "Mortgage / loss-draft payee",
    adjuster_name: "Adjuster name",
    adjuster_email: "Adjuster email",
    adjuster_phone: "Adjuster phone",
  }[field];
}
