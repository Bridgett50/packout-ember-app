// Durable claim store. Tests use in-process PGlite on a temp directory so a
// close-and-reopen simulates a process restart at $0, with no accounts.
// This module never reads a .env file and never logs secret values.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const SCHEMA_PATH = join(dirname(fileURLToPath(import.meta.url)), "schema.sql");

export const FINAL_SIGNOFF_REQUIRED_SIGNERS = ["customer"] as const;

export type JobType = "insurance" | "not_insurance";
export type ContactMethod = "call" | "text" | "email";
export type PackbackSignatureKind = "delivery" | "close";

export type CompanyRecord = {
  id: string;
  legal_name: string;
  created_at: string;
  payload: Record<string, unknown>;
};

export type JobRecord = {
  id: string;
  company_id: string | null;
  name: string;
  kind: string;
  job_type: JobType;
  human_job_number: string | null;
  created_at: string;
  created_by: string | null;
  payload: Record<string, unknown>;
};

export type PhotoRecord = {
  id: string;
  job_id: string;
  kind: string;
  photo_type: string | null;
  storage_key: string | null;
  content_type: string | null;
  sha256: string | null;
  bytes: Uint8Array | null;
  captured_at: string | null;
  created_at: string;
  metadata: Record<string, unknown>;
};

export type IntakeRecord = {
  id: string;
  job_id: string;
  message_id: string;
  received_at: string;
  raw_text: string;
  parsed: Record<string, unknown>;
  clock_started_at: string | null;
};

export type PreferredContactRecord = {
  job_id: string;
  method: ContactMethod;
  flagged_text_unproven: boolean;
  updated_at: string;
};

export type ConsentRecord = {
  id: string;
  job_id: string;
  kind: string;
  who_consented: string;
  phone: string | null;
  consented_at: string;
  method: string;
  words: string;
  payload: Record<string, unknown>;
};

export type DirectPayDocument = {
  id: string;
  job_id: string;
  status: string;
  title: string;
  version: string | null;
  created_at: string;
  payload: Record<string, unknown>;
  signers: DirectPaySigner[];
};

export type DirectPaySigner = {
  id: string;
  document_id: string;
  role: string;
  name: string;
  signed_at: string;
  signature: Record<string, unknown>;
};

export type DirectPayWaiver = {
  id: string;
  job_id: string;
  decided_by: string;
  decided_at: string;
  reason: string;
};

export type ApprovalRecord = {
  id: string;
  job_id: string;
  subject_type: string;
  subject_id: string;
  action: string;
  actor: string;
  approved_at: string;
  payload: Record<string, unknown>;
};

export type PackingRecord = {
  id: string;
  job_id: string;
  box_id: string;
  payload: Record<string, unknown>;
};

export type PortalLinkRecord = {
  token: string;
  job_id: string;
  company_id: string | null;
  role: string | null;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  payload: Record<string, unknown>;
};

export type ShareLinkRecord = {
  token: string;
  job_id: string;
  created_at: string;
  revoked: boolean;
  claim_label: string | null;
  payload: Record<string, unknown>;
};

export type SpendLogRecord = {
  id: string;
  job_id: string | null;
  recorded_at: string;
  cost_usd: number;
  feature: string;
  payload: Record<string, unknown>;
};

export type PackbackBoxRecord = {
  id: string;
  job_id: string;
  box_id: string;
  current_status: string;
  payload: Record<string, unknown>;
  stage_photos: PackbackStagePhoto[];
  signatures: PackbackSignatureRecord[];
};

export type PackbackStagePhoto = {
  id: string;
  box_row_id: string;
  stage: string;
  photo_id: string;
  advanced_at: string;
  advanced_by: string | null;
};

export type PackbackSignatureRecord = {
  id: string;
  box_row_id: string;
  kind: PackbackSignatureKind;
  signer: string;
  signed_at: string;
  method: string | null;
  status: string | null;
  payload: Record<string, unknown>;
};

export type FinalSignoffRecord = {
  id: string;
  job_id: string;
  status: string;
  created_at: string;
  required_signers: string[];
  payload: Record<string, unknown>;
  signers: FinalSignoffSigner[];
};

export type FinalSignoffSigner = {
  id: string;
  signoff_id: string;
  role: string;
  name: string;
  signed_at: string;
  payload: Record<string, unknown>;
};

export type AuthUserRecord = {
  id: string;
  email: string;
  name: string;
  password_salt: string;
  password_hash: string;
  created_at: string;
};

export type CompanyMemberRecord = {
  user_id: string;
  company_id: string;
  role: string;
  active: boolean;
  created_at: string;
};

export type AuthSessionRecord = {
  token: string;
  user_id: string;
  company_id: string;
  role: string;
  created_at: string;
  expires_at: string;
};

export type AuthOtpRecord = {
  id: string;
  email: string;
  code_hash: string;
  created_at: string;
  expires_at: string;
  consumed_at: string | null;
};

export type ContactAttemptRecord = {
  id: string;
  job_id: string;
  channel: string;
  status: string;
  to_address: string | null;
  error: string | null;
  attempted_at: string;
  payload: Record<string, unknown>;
};

export type JobConfirmationRecord = {
  job_id: string;
  human_job_number: string | null;
  confirmation_one_at: string | null;
  confirmation_two_at: string | null;
  confirmation_three_at: string | null;
  clock_started_at: string | null;
  sla_clock_started_at: string | null;
  past_sla: boolean;
  assigned_at: string | null;
  inspection_set_at: string | null;
  payload: Record<string, unknown>;
};

export type OpenClaimStoreOptions = {
  // Directory for an in-process PGlite database. Closing and reopening the
  // same directory is the process-restart test. Do not pass a .env path.
  dataDir: string;
  // Hosted Postgres URL from the process environment only. Never a committed file.
  databaseUrl?: string | null;
};

export function databaseUrlFromEnv(env: Record<string, string | undefined> = process.env, _dir?: string): string | null {
  // `_dir` is accepted so tests can prove a .env file in that directory is never read.
  const url = String(env.PACKOUT_DATABASE_URL ?? "").trim();
  return url || null;
}

export function storeBackend(env: Record<string, string | undefined> = process.env, dir?: string): "postgres" | "pglite" {
  return databaseUrlFromEnv(env, dir) ? "postgres" : "pglite";
}

function asIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function asIsoOrNull(value: unknown): string | null {
  if (value == null) return null;
  return asIso(value);
}

function asJson(value: unknown): Record<string, unknown> {
  if (value == null) return {};
  if (typeof value === "string") {
    const parsed = JSON.parse(value) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    return {};
  }
  if (typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function asBytes(value: unknown): Uint8Array | null {
  if (value == null) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Buffer.isBuffer(value)) return new Uint8Array(value);
  return null;
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  return [];
}

function asNumber(value: unknown): number {
  if (typeof value === "number") return value;
  return Number(value);
}

export interface SqlClient {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  close: () => Promise<void>;
}

export class ClaimStore {
  #db: SqlClient;
  constructor(db: SqlClient) {
    this.#db = db;
  }


  async upsertInvoice(jobId: string, recordedAt: string, payload: Record<string, unknown>): Promise<void> {
    await this.#db.query(
      `INSERT INTO invoices (job_id, recorded_at, payload) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (job_id) DO UPDATE SET recorded_at = EXCLUDED.recorded_at, payload = EXCLUDED.payload`,
      [jobId, recordedAt, JSON.stringify(payload)],
    );
  }

  async getInvoice(jobId: string): Promise<{ job_id: string; recorded_at: string; payload: Record<string, unknown> } | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM invoices WHERE job_id = $1`, [jobId]);
    const r = res.rows[0];
    if (!r) return null;
    return { job_id: String(r.job_id), recorded_at: asIso(r.recorded_at), payload: asJson(r.payload) };
  }

  async listInvoices(): Promise<{ job_id: string; recorded_at: string; payload: Record<string, unknown> }[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM invoices`);
    return res.rows.map((r) => ({ job_id: String(r.job_id), recorded_at: asIso(r.recorded_at), payload: asJson(r.payload) }));
  }

  async upsertReviewSession(row: { sid: string; job_id: string | null; snapshot: Record<string, unknown>; updated_at: string }): Promise<void> {
    await this.#db.query(
      `INSERT INTO review_sessions (sid, job_id, snapshot, updated_at) VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (sid) DO UPDATE SET job_id = EXCLUDED.job_id, snapshot = EXCLUDED.snapshot, updated_at = EXCLUDED.updated_at`,
      [row.sid, row.job_id, JSON.stringify(row.snapshot), row.updated_at],
    );
  }

  async listReviewSessions(): Promise<{ sid: string; job_id: string | null; snapshot: Record<string, unknown>; updated_at: string }[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM review_sessions`);
    return res.rows.map((r) => ({
      sid: String(r.sid),
      job_id: r.job_id == null ? null : String(r.job_id),
      snapshot: asJson(r.snapshot),
      updated_at: asIso(r.updated_at),
    }));
  }

  async close(): Promise<void> {
    await this.#db.close();
  }

  async createCompany(row: CompanyRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO companies (id, legal_name, created_at, payload) VALUES ($1, $2, $3, $4::jsonb)`,
      [row.id, row.legal_name, row.created_at, JSON.stringify(row.payload)],
    );
  }

  async getCompany(id: string): Promise<CompanyRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM companies WHERE id = $1`, [id]);
    const r = res.rows[0];
    if (!r) return null;
    return { id: String(r.id), legal_name: String(r.legal_name), created_at: asIso(r.created_at), payload: asJson(r.payload) };
  }

  async createJob(row: JobRecord): Promise<void> {
    if (row.job_type !== "insurance" && row.job_type !== "not_insurance") {
      throw new Error(`Refused: job_type must be insurance or not_insurance (got ${row.job_type}).`);
    }
    await this.#db.query(
      `INSERT INTO jobs (id, company_id, name, kind, job_type, human_job_number, created_at, created_by, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [row.id, row.company_id, row.name, row.kind, row.job_type, row.human_job_number, row.created_at, row.created_by, JSON.stringify(row.payload)],
    );
  }

  async getJob(id: string): Promise<JobRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM jobs WHERE id = $1`, [id]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      company_id: r.company_id == null ? null : String(r.company_id),
      name: String(r.name),
      kind: String(r.kind),
      job_type: r.job_type as JobType,
      human_job_number: r.human_job_number == null ? null : String(r.human_job_number),
      created_at: asIso(r.created_at),
      created_by: r.created_by == null ? null : String(r.created_by),
      payload: asJson(r.payload),
    };
  }

  async storePhoto(row: PhotoRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO photos (id, job_id, kind, photo_type, storage_key, content_type, sha256, bytes, captured_at, created_at, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)`,
      [row.id, row.job_id, row.kind, row.photo_type, row.storage_key, row.content_type, row.sha256, row.bytes, row.captured_at, row.created_at, JSON.stringify(row.metadata)],
    );
  }

  async getPhoto(id: string): Promise<PhotoRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM photos WHERE id = $1`, [id]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      job_id: String(r.job_id),
      kind: String(r.kind),
      photo_type: r.photo_type == null ? null : String(r.photo_type),
      storage_key: r.storage_key == null ? null : String(r.storage_key),
      content_type: r.content_type == null ? null : String(r.content_type),
      sha256: r.sha256 == null ? null : String(r.sha256),
      bytes: asBytes(r.bytes),
      captured_at: asIsoOrNull(r.captured_at),
      created_at: asIso(r.created_at),
      metadata: asJson(r.metadata),
    };
  }

  async listPhotosByJob(jobId: string): Promise<PhotoRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM photos WHERE job_id = $1 ORDER BY created_at ASC`, [jobId]);
    const out: PhotoRecord[] = [];
    for (const r of res.rows) {
      const row = await this.getPhoto(String(r.id));
      if (row) out.push(row);
    }
    return out;
  }

  async storeIntake(row: IntakeRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO intake_records (id, job_id, message_id, received_at, raw_text, parsed, clock_started_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [row.id, row.job_id, row.message_id, row.received_at, row.raw_text, JSON.stringify(row.parsed), row.clock_started_at],
    );
  }

  async getIntakeByJob(jobId: string): Promise<IntakeRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM intake_records WHERE job_id = $1 ORDER BY received_at DESC, id DESC LIMIT 1`, [jobId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      job_id: String(r.job_id),
      message_id: String(r.message_id),
      received_at: asIso(r.received_at),
      raw_text: String(r.raw_text),
      parsed: asJson(r.parsed),
      clock_started_at: asIsoOrNull(r.clock_started_at),
    };
  }

  async setPreferredContact(row: PreferredContactRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO preferred_contact (job_id, method, flagged_text_unproven, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (job_id) DO UPDATE SET method = EXCLUDED.method, flagged_text_unproven = EXCLUDED.flagged_text_unproven, updated_at = EXCLUDED.updated_at`,
      [row.job_id, row.method, row.flagged_text_unproven, row.updated_at],
    );
  }

  async getPreferredContact(jobId: string): Promise<PreferredContactRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM preferred_contact WHERE job_id = $1`, [jobId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      job_id: String(r.job_id),
      method: r.method as ContactMethod,
      flagged_text_unproven: Boolean(r.flagged_text_unproven),
      updated_at: asIso(r.updated_at),
    };
  }

  async storeConsent(row: ConsentRecord): Promise<void> {
    const existing = await this.#db.query<Record<string, unknown>>(`SELECT id FROM consent_records WHERE id = $1`, [row.id]);
    if (existing.rows[0]) throw new Error("Consent records cannot be altered; add a new logged event.");
    await this.#db.query(
      `INSERT INTO consent_records (id, job_id, kind, who_consented, phone, consented_at, method, words, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [row.id, row.job_id, row.kind, row.who_consented, row.phone, row.consented_at, row.method, row.words, JSON.stringify(row.payload)],
    );
  }

  async listConsent(jobId: string): Promise<ConsentRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM consent_records WHERE job_id = $1 ORDER BY consented_at`, [jobId]);
    return res.rows.map((r) => ({
      id: String(r.id),
      job_id: String(r.job_id),
      kind: String(r.kind),
      who_consented: String(r.who_consented),
      phone: r.phone == null ? null : String(r.phone),
      consented_at: asIso(r.consented_at),
      method: String(r.method),
      words: String(r.words),
      payload: asJson(r.payload),
    }));
  }

  async storeDirectPayDocument(doc: Omit<DirectPayDocument, "signers">, signers: Omit<DirectPaySigner, "document_id">[]): Promise<void> {
    await this.#db.query(
      `INSERT INTO direct_pay_documents (id, job_id, status, title, version, created_at, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [doc.id, doc.job_id, doc.status, doc.title, doc.version, doc.created_at, JSON.stringify(doc.payload)],
    );
    for (const s of signers) {
      await this.#db.query(
        `INSERT INTO direct_pay_signers (id, document_id, role, name, signed_at, signature)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [s.id, doc.id, s.role, s.name, s.signed_at, JSON.stringify(s.signature)],
      );
    }
  }

  async getDirectPayDocument(jobId: string): Promise<DirectPayDocument | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM direct_pay_documents WHERE job_id = $1`, [jobId]);
    const r = res.rows[0];
    if (!r) return null;
    const signers = await this.#db.query<Record<string, unknown>>(`SELECT * FROM direct_pay_signers WHERE document_id = $1 ORDER BY signed_at`, [r.id]);
    return {
      id: String(r.id),
      job_id: String(r.job_id),
      status: String(r.status),
      title: String(r.title),
      version: r.version == null ? null : String(r.version),
      created_at: asIso(r.created_at),
      payload: asJson(r.payload),
      signers: signers.rows.map((s) => ({
        id: String(s.id),
        document_id: String(s.document_id),
        role: String(s.role),
        name: String(s.name),
        signed_at: asIso(s.signed_at),
        signature: asJson(s.signature),
      })),
    };
  }

  async storeDirectPayWaiver(row: DirectPayWaiver): Promise<void> {
    await this.#db.query(
      `INSERT INTO direct_pay_waivers (id, job_id, decided_by, decided_at, reason) VALUES ($1, $2, $3, $4, $5)`,
      [row.id, row.job_id, row.decided_by, row.decided_at, row.reason],
    );
  }

  async getDirectPayWaiver(jobId: string): Promise<DirectPayWaiver | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM direct_pay_waivers WHERE job_id = $1`, [jobId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      job_id: String(r.job_id),
      decided_by: String(r.decided_by),
      decided_at: asIso(r.decided_at),
      reason: String(r.reason),
    };
  }

  async storeApproval(row: ApprovalRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO approvals (id, job_id, subject_type, subject_id, action, actor, approved_at, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [row.id, row.job_id, row.subject_type, row.subject_id, row.action, row.actor, row.approved_at, JSON.stringify(row.payload)],
    );
  }

  async listApprovals(jobId: string): Promise<ApprovalRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM approvals WHERE job_id = $1 ORDER BY approved_at`, [jobId]);
    return res.rows.map((r) => ({
      id: String(r.id),
      job_id: String(r.job_id),
      subject_type: String(r.subject_type),
      subject_id: String(r.subject_id),
      action: String(r.action),
      actor: String(r.actor),
      approved_at: asIso(r.approved_at),
      payload: asJson(r.payload),
    }));
  }

  async storePacking(row: PackingRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO packing_records (id, job_id, box_id, payload) VALUES ($1, $2, $3, $4::jsonb)`,
      [row.id, row.job_id, row.box_id, JSON.stringify(row.payload)],
    );
  }

  async listPacking(jobId: string): Promise<PackingRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM packing_records WHERE job_id = $1 ORDER BY box_id`, [jobId]);
    return res.rows.map((r) => ({
      id: String(r.id),
      job_id: String(r.job_id),
      box_id: String(r.box_id),
      payload: asJson(r.payload),
    }));
  }

  async storePortalLink(row: PortalLinkRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO portal_links (token, job_id, company_id, role, created_at, expires_at, revoked_at, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [row.token, row.job_id, row.company_id, row.role, row.created_at, row.expires_at, row.revoked_at, JSON.stringify(row.payload)],
    );
  }

  async getPortalLink(token: string): Promise<PortalLinkRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM portal_links WHERE token = $1`, [token]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      token: String(r.token),
      job_id: String(r.job_id),
      company_id: r.company_id == null ? null : String(r.company_id),
      role: r.role == null ? null : String(r.role),
      created_at: asIso(r.created_at),
      expires_at: asIsoOrNull(r.expires_at),
      revoked_at: asIsoOrNull(r.revoked_at),
      payload: asJson(r.payload),
    };
  }

  async storeShareLink(row: ShareLinkRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO share_links (token, job_id, created_at, revoked, claim_label, payload)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [row.token, row.job_id, row.created_at, row.revoked, row.claim_label, JSON.stringify(row.payload)],
    );
  }

  async getShareLink(token: string): Promise<ShareLinkRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM share_links WHERE token = $1`, [token]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      token: String(r.token),
      job_id: String(r.job_id),
      created_at: asIso(r.created_at),
      revoked: Boolean(r.revoked),
      claim_label: r.claim_label == null ? null : String(r.claim_label),
      payload: asJson(r.payload),
    };
  }

  async recordSpend(row: SpendLogRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO spend_log (id, job_id, recorded_at, cost_usd, feature, payload)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [row.id, row.job_id, row.recorded_at, row.cost_usd, row.feature, JSON.stringify(row.payload)],
    );
  }

  async listSpend(jobId: string): Promise<SpendLogRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM spend_log WHERE job_id = $1 ORDER BY recorded_at`, [jobId]);
    return res.rows.map((r) => ({
      id: String(r.id),
      job_id: r.job_id == null ? null : String(r.job_id),
      recorded_at: asIso(r.recorded_at),
      cost_usd: asNumber(r.cost_usd),
      feature: String(r.feature),
      payload: asJson(r.payload),
    }));
  }

  async storePackbackBox(box: Omit<PackbackBoxRecord, "stage_photos" | "signatures">): Promise<void> {
    await this.#db.query(
      `INSERT INTO packback_boxes (id, job_id, box_id, current_status, payload) VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (job_id, box_id) DO UPDATE SET current_status = EXCLUDED.current_status, payload = EXCLUDED.payload`,
      [box.id, box.job_id, box.box_id, box.current_status, JSON.stringify(box.payload)],
    );
  }

  async addPackbackStagePhoto(row: PackbackStagePhoto): Promise<void> {
    await this.#db.query(
      `INSERT INTO packback_stage_photos (id, box_row_id, stage, photo_id, advanced_at, advanced_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [row.id, row.box_row_id, row.stage, row.photo_id, row.advanced_at, row.advanced_by],
    );
  }

  async addPackbackSignature(row: PackbackSignatureRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO packback_signatures (id, box_row_id, kind, signer, signed_at, method, status, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [row.id, row.box_row_id, row.kind, row.signer, row.signed_at, row.method, row.status, JSON.stringify(row.payload)],
    );
  }

  async getPackbackBox(jobId: string, boxId: string): Promise<PackbackBoxRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM packback_boxes WHERE job_id = $1 AND box_id = $2`, [jobId, boxId]);
    const r = res.rows[0];
    if (!r) return null;
    const photos = await this.#db.query<Record<string, unknown>>(`SELECT * FROM packback_stage_photos WHERE box_row_id = $1 ORDER BY advanced_at`, [r.id]);
    const sigs = await this.#db.query<Record<string, unknown>>(`SELECT * FROM packback_signatures WHERE box_row_id = $1 ORDER BY signed_at`, [r.id]);
    return {
      id: String(r.id),
      job_id: String(r.job_id),
      box_id: String(r.box_id),
      current_status: String(r.current_status),
      payload: asJson(r.payload),
      stage_photos: photos.rows.map((p) => ({
        id: String(p.id),
        box_row_id: String(p.box_row_id),
        stage: String(p.stage),
        photo_id: String(p.photo_id),
        advanced_at: asIso(p.advanced_at),
        advanced_by: p.advanced_by == null ? null : String(p.advanced_by),
      })),
      signatures: sigs.rows.map((s) => ({
        id: String(s.id),
        box_row_id: String(s.box_row_id),
        kind: s.kind as PackbackSignatureKind,
        signer: String(s.signer),
        signed_at: asIso(s.signed_at),
        method: s.method == null ? null : String(s.method),
        status: s.status == null ? null : String(s.status),
        payload: asJson(s.payload),
      })),
    };
  }

  async storeFinalSignoff(row: Omit<FinalSignoffRecord, "signers" | "required_signers"> & { required_signers?: string[] }, signers: Omit<FinalSignoffSigner, "signoff_id">[]): Promise<void> {
    const required = row.required_signers ?? [...FINAL_SIGNOFF_REQUIRED_SIGNERS];
    if (row.status === "complete") {
      const roles = new Set(signers.map((s) => s.role));
      const missing = required.filter((role) => !roles.has(role));
      if (missing.length || !roles.has("customer")) {
        throw new Error("Refused: final sign-off cannot complete without a customer signer row.");
      }
    }
    await this.#db.query(
      `INSERT INTO final_signoffs (id, job_id, status, created_at, required_signers, payload)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [row.id, row.job_id, row.status, row.created_at, required, JSON.stringify(row.payload)],
    );
    for (const s of signers) {
      await this.#db.query(
        `INSERT INTO final_signoff_signers (id, signoff_id, role, name, signed_at, payload)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [s.id, row.id, s.role, s.name, s.signed_at, JSON.stringify(s.payload)],
      );
    }
  }

  async getFinalSignoff(jobId: string): Promise<FinalSignoffRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM final_signoffs WHERE job_id = $1`, [jobId]);
    const r = res.rows[0];
    if (!r) return null;
    const signers = await this.#db.query<Record<string, unknown>>(`SELECT * FROM final_signoff_signers WHERE signoff_id = $1 ORDER BY signed_at`, [r.id]);
    return {
      id: String(r.id),
      job_id: String(r.job_id),
      status: String(r.status),
      created_at: asIso(r.created_at),
      required_signers: asStringArray(r.required_signers),
      payload: asJson(r.payload),
      signers: signers.rows.map((s) => ({
        id: String(s.id),
        signoff_id: String(s.signoff_id),
        role: String(s.role),
        name: String(s.name),
        signed_at: asIso(s.signed_at),
        payload: asJson(s.payload),
      })),
    };
  }

  async listJobs(): Promise<JobRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM jobs ORDER BY created_at`);
    const out: JobRecord[] = [];
    for (const r of res.rows) {
      const job = await this.getJob(String(r.id));
      if (job) out.push(job);
    }
    return out;
  }

  async upsertJob(row: JobRecord): Promise<void> {
    const existing = await this.getJob(row.id);
    if (existing) {
      await this.#db.query(
        `UPDATE jobs SET company_id = $2, name = $3, kind = $4, job_type = $5, human_job_number = $6, created_by = $7, payload = $8::jsonb WHERE id = $1`,
        [row.id, row.company_id, row.name, row.kind, row.job_type, row.human_job_number, row.created_by, JSON.stringify(row.payload)],
      );
      return;
    }
    await this.createJob(row);
  }

  async storeJobExterior(jobId: string, verification: Record<string, unknown>, photos: unknown[]): Promise<void> {
    await this.#db.query(
      `INSERT INTO job_exterior (job_id, verification, photos) VALUES ($1, $2::jsonb, $3::jsonb)
       ON CONFLICT (job_id) DO UPDATE SET verification = EXCLUDED.verification, photos = EXCLUDED.photos`,
      [jobId, JSON.stringify(verification), JSON.stringify(photos)],
    );
  }

  async listJobExteriors(): Promise<{ job_id: string; verification: Record<string, unknown>; photos: unknown[] }[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM job_exterior`);
    return res.rows.map((r) => ({
      job_id: String(r.job_id),
      verification: asJson(r.verification),
      photos: Array.isArray(r.photos) ? r.photos : typeof r.photos === "string" ? JSON.parse(String(r.photos)) : [],
    }));
  }

  async upsertInventoryLine(row: { id: string; job_id: string; line_id: string; body: Record<string, unknown>; status?: string | null; updated_at: string }): Promise<void> {
    await this.#db.query(
      `INSERT INTO inventory_lines (id, job_id, line_id, body, status, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)
       ON CONFLICT (job_id, line_id) DO UPDATE SET body = EXCLUDED.body, status = EXCLUDED.status, updated_at = EXCLUDED.updated_at`,
      [row.id, row.job_id, row.line_id, JSON.stringify(row.body), row.status ?? null, row.updated_at],
    );
  }

  async listInventoryLines(jobId?: string): Promise<{ id: string; job_id: string; line_id: string; body: Record<string, unknown>; status: string | null; updated_at: string }[]> {
    const res = jobId
      ? await this.#db.query<Record<string, unknown>>(`SELECT * FROM inventory_lines WHERE job_id = $1 ORDER BY line_id`, [jobId])
      : await this.#db.query<Record<string, unknown>>(`SELECT * FROM inventory_lines ORDER BY job_id, line_id`);
    return res.rows.map((r) => ({
      id: String(r.id),
      job_id: String(r.job_id),
      line_id: String(r.line_id),
      body: asJson(r.body),
      status: r.status == null ? null : String(r.status),
      updated_at: asIso(r.updated_at),
    }));
  }

  async saveReviewSnapshot(jobId: string, snapshot: Record<string, unknown>, updatedAt: string): Promise<void> {
    await this.#db.query(
      `INSERT INTO review_snapshots (job_id, snapshot, updated_at) VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (job_id) DO UPDATE SET snapshot = EXCLUDED.snapshot, updated_at = EXCLUDED.updated_at`,
      [jobId, JSON.stringify(snapshot), updatedAt],
    );
  }

  async listReviewSnapshots(): Promise<{ job_id: string; snapshot: Record<string, unknown> }[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM review_snapshots`);
    return res.rows.map((r) => ({ job_id: String(r.job_id), snapshot: asJson(r.snapshot) }));
  }

  async upsertShareLink(row: ShareLinkRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO share_links (token, job_id, created_at, revoked, claim_label, payload)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (token) DO UPDATE SET revoked = EXCLUDED.revoked, claim_label = EXCLUDED.claim_label, payload = EXCLUDED.payload`,
      [row.token, row.job_id, row.created_at, row.revoked, row.claim_label, JSON.stringify(row.payload)],
    );
  }

  async listShareLinks(): Promise<ShareLinkRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM share_links`);
    const out: ShareLinkRecord[] = [];
    for (const r of res.rows) {
      const row = await this.getShareLink(String(r.token));
      if (row) out.push(row);
    }
    return out;
  }

  async upsertPortalLink(row: PortalLinkRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO portal_links (token, job_id, company_id, role, created_at, expires_at, revoked_at, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       ON CONFLICT (token) DO UPDATE SET revoked_at = EXCLUDED.revoked_at, payload = EXCLUDED.payload, role = EXCLUDED.role, company_id = EXCLUDED.company_id`,
      [row.token, row.job_id, row.company_id, row.role, row.created_at, row.expires_at, row.revoked_at, JSON.stringify(row.payload)],
    );
  }

  async listPortalLinks(): Promise<PortalLinkRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM portal_links`);
    const out: PortalLinkRecord[] = [];
    for (const r of res.rows) {
      const row = await this.getPortalLink(String(r.token));
      if (row) out.push(row);
    }
    return out;
  }

  async upsertPortalUpload(row: { id: string; token: string; job_id: string | null; payload: Record<string, unknown> }): Promise<void> {
    await this.#db.query(
      `INSERT INTO portal_uploads (id, token, job_id, payload) VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload`,
      [row.id, row.token, row.job_id, JSON.stringify(row.payload)],
    );
  }

  async listPortalUploads(): Promise<{ id: string; token: string; job_id: string | null; payload: Record<string, unknown> }[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM portal_uploads`);
    return res.rows.map((r) => ({
      id: String(r.id),
      token: String(r.token),
      job_id: r.job_id == null ? null : String(r.job_id),
      payload: asJson(r.payload),
    }));
  }

  async addPortalAudit(row: { id: string; at: string; token: string; payload: Record<string, unknown> }): Promise<void> {
    await this.#db.query(
      `INSERT INTO portal_audit (id, at, token, payload) VALUES ($1, $2, $3, $4::jsonb)`,
      [row.id, row.at, row.token, JSON.stringify(row.payload)],
    );
  }

  async listPortalAudit(): Promise<{ id: string; at: string; token: string; payload: Record<string, unknown> }[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM portal_audit ORDER BY at`);
    return res.rows.map((r) => ({
      id: String(r.id),
      at: asIso(r.at),
      token: String(r.token),
      payload: asJson(r.payload),
    }));
  }

  async listCompanies(): Promise<CompanyRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM companies`);
    const out: CompanyRecord[] = [];
    for (const r of res.rows) {
      const row = await this.getCompany(String(r.id));
      if (row) out.push(row);
    }
    return out;
  }

  async upsertCompany(row: CompanyRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO companies (id, legal_name, created_at, payload) VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (id) DO UPDATE SET legal_name = EXCLUDED.legal_name, payload = EXCLUDED.payload`,
      [row.id, row.legal_name, row.created_at, JSON.stringify(row.payload)],
    );
  }

  async listAllSpend(): Promise<SpendLogRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM spend_log ORDER BY recorded_at`);
    return res.rows.map((r) => ({
      id: String(r.id),
      job_id: r.job_id == null ? null : String(r.job_id),
      recorded_at: asIso(r.recorded_at),
      cost_usd: asNumber(r.cost_usd),
      feature: String(r.feature),
      payload: asJson(r.payload),
    }));
  }

  async listIntake(): Promise<IntakeRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM intake_records`);
    const out: IntakeRecord[] = [];
    for (const r of res.rows) {
      const row = await this.getIntakeByJob(String(r.job_id));
      if (row) out.push(row);
    }
    return out;
  }

  async createUser(row: AuthUserRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO users (id, email, name, password_salt, password_hash, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [row.id, row.email, row.name, row.password_salt, row.password_hash, row.created_at],
    );
  }

  async getUserByEmail(email: string): Promise<AuthUserRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM users WHERE email = $1`, [email]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      password_salt: String(r.password_salt),
      password_hash: String(r.password_hash),
      created_at: asIso(r.created_at),
    };
  }

  async getUserById(id: string): Promise<AuthUserRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM users WHERE id = $1`, [id]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      password_salt: String(r.password_salt),
      password_hash: String(r.password_hash),
      created_at: asIso(r.created_at),
    };
  }

  async addCompanyMember(row: CompanyMemberRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO company_members (user_id, company_id, role, active, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, company_id) DO UPDATE SET role = EXCLUDED.role, active = EXCLUDED.active`,
      [row.user_id, row.company_id, row.role, row.active ? 1 : 0, row.created_at],
    );
  }

  async getCompanyMember(userId: string, companyId: string): Promise<CompanyMemberRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(
      `SELECT * FROM company_members WHERE user_id = $1 AND company_id = $2`,
      [userId, companyId],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      user_id: String(r.user_id),
      company_id: String(r.company_id),
      role: String(r.role),
      active: Number(r.active) !== 0,
      created_at: asIso(r.created_at),
    };
  }

  async listMembershipsForUser(userId: string): Promise<CompanyMemberRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(
      `SELECT * FROM company_members WHERE user_id = $1 AND active = 1`,
      [userId],
    );
    return res.rows.map((r) => ({
      user_id: String(r.user_id),
      company_id: String(r.company_id),
      role: String(r.role),
      active: Number(r.active) !== 0,
      created_at: asIso(r.created_at),
    }));
  }

  async createAuthSession(row: AuthSessionRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO auth_sessions (token, user_id, company_id, role, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [row.token, row.user_id, row.company_id, row.role, row.created_at, row.expires_at],
    );
  }

  async getAuthSession(token: string, now = new Date()): Promise<(AuthSessionRecord & { email: string; name: string }) | null> {
    const res = await this.#db.query<Record<string, unknown>>(
      `SELECT s.*, u.email, u.name
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = $1`,
      [token],
    );
    const r = res.rows[0];
    if (!r) return null;
    const expires = asIso(r.expires_at);
    if (Date.parse(expires) <= now.getTime()) return null;
    return {
      token: String(r.token),
      user_id: String(r.user_id),
      company_id: String(r.company_id),
      role: String(r.role),
      created_at: asIso(r.created_at),
      expires_at: expires,
      email: String(r.email),
      name: String(r.name),
    };
  }

  async deleteAuthSession(token: string): Promise<void> {
    await this.#db.query(`DELETE FROM auth_sessions WHERE token = $1`, [token]);
  }

  async createOtp(row: AuthOtpRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO auth_otp (id, email, code_hash, created_at, expires_at, consumed_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [row.id, row.email, row.code_hash, row.created_at, row.expires_at, row.consumed_at],
    );
  }

  async consumeOtp(email: string, codeHash: string, now = new Date()): Promise<boolean> {
    const res = await this.#db.query<Record<string, unknown>>(
      `SELECT * FROM auth_otp
       WHERE email = $1 AND code_hash = $2 AND consumed_at IS NULL
       ORDER BY created_at DESC`,
      [email, codeHash],
    );
    const r = res.rows[0];
    if (!r) return false;
    if (Date.parse(asIso(r.expires_at)) <= now.getTime()) return false;
    await this.#db.query(`UPDATE auth_otp SET consumed_at = $1 WHERE id = $2`, [now.toISOString(), String(r.id)]);
    return true;
  }

  async getIntakeByMessageId(messageId: string): Promise<IntakeRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM intake_records WHERE message_id = $1`, [messageId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      job_id: String(r.job_id),
      message_id: String(r.message_id),
      received_at: asIso(r.received_at),
      raw_text: String(r.raw_text ?? ""),
      parsed: asJson(r.parsed),
      clock_started_at: asIsoOrNull(r.clock_started_at),
    };
  }

  async upsertJobConfirmation(row: JobConfirmationRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO job_confirmations (
         job_id, human_job_number, confirmation_one_at, confirmation_two_at, confirmation_three_at,
         clock_started_at, sla_clock_started_at, past_sla, assigned_at, inspection_set_at, payload
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
       ON CONFLICT (job_id) DO UPDATE SET
         human_job_number = EXCLUDED.human_job_number,
         confirmation_one_at = EXCLUDED.confirmation_one_at,
         confirmation_two_at = EXCLUDED.confirmation_two_at,
         confirmation_three_at = EXCLUDED.confirmation_three_at,
         clock_started_at = EXCLUDED.clock_started_at,
         sla_clock_started_at = EXCLUDED.sla_clock_started_at,
         past_sla = EXCLUDED.past_sla,
         assigned_at = EXCLUDED.assigned_at,
         inspection_set_at = EXCLUDED.inspection_set_at,
         payload = EXCLUDED.payload`,
      [
        row.job_id, row.human_job_number, row.confirmation_one_at, row.confirmation_two_at, row.confirmation_three_at,
        row.clock_started_at, row.sla_clock_started_at, row.past_sla ? 1 : 0, row.assigned_at, row.inspection_set_at,
        JSON.stringify(row.payload),
      ],
    );
  }

  async getJobConfirmation(jobId: string): Promise<JobConfirmationRecord | null> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM job_confirmations WHERE job_id = $1`, [jobId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      job_id: String(r.job_id),
      human_job_number: r.human_job_number == null ? null : String(r.human_job_number),
      confirmation_one_at: asIsoOrNull(r.confirmation_one_at),
      confirmation_two_at: asIsoOrNull(r.confirmation_two_at),
      confirmation_three_at: asIsoOrNull(r.confirmation_three_at),
      clock_started_at: asIsoOrNull(r.clock_started_at),
      sla_clock_started_at: asIsoOrNull(r.sla_clock_started_at),
      past_sla: Number(r.past_sla) !== 0,
      assigned_at: asIsoOrNull(r.assigned_at),
      inspection_set_at: asIsoOrNull(r.inspection_set_at),
      payload: asJson(r.payload),
    };
  }


  async recordContactAttempt(row: ContactAttemptRecord): Promise<void> {
    await this.#db.query(
      `INSERT INTO contact_attempts (id, job_id, channel, status, to_address, error, attempted_at, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [row.id, row.job_id, row.channel, row.status, row.to_address, row.error, row.attempted_at, JSON.stringify(row.payload)],
    );
  }

  async listContactAttempts(jobId: string): Promise<ContactAttemptRecord[]> {
    const res = await this.#db.query<Record<string, unknown>>(`SELECT * FROM contact_attempts WHERE job_id = $1 ORDER BY attempted_at ASC`, [jobId]);
    return res.rows.map((r) => ({
      id: String(r.id),
      job_id: String(r.job_id),
      channel: String(r.channel),
      status: String(r.status),
      to_address: r.to_address == null ? null : String(r.to_address),
      error: r.error == null ? null : String(r.error),
      attempted_at: asIso(r.attempted_at),
      payload: asJson(r.payload),
    }));
  }


}

export async function openClaimStore(options: OpenClaimStoreOptions): Promise<ClaimStore> {
  const url = (options.databaseUrl ?? databaseUrlFromEnv())?.trim() || "";
  if (url) {
    const { connectPostgres } = await import("./postgres.ts");
    const db = await connectPostgres(url);
    return new ClaimStore(db);
  }
  if (!options.dataDir || options.dataDir.trim() === "") {
    throw new Error("Refused: openClaimStore requires a dataDir for the in-process database.");
  }
  const db = new PGlite(options.dataDir);
  await db.waitReady;
  const schema = readFileSync(SCHEMA_PATH, "utf8");
  await db.exec(schema);
  const client: SqlClient = {
    query: async <T = Record<string, unknown>>(sql: string, params?: unknown[]) => {
      const res = await db.query(sql, params);
      return { rows: res.rows as T[] };
    },
    close: async () => { await db.close(); },
  };
  return new ClaimStore(client);
}
