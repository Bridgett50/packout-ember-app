// Role-split live links for the customer (14) and adjuster (13), insured uploads (17), and the tenant review
// queue (18). Tokens are random 32-byte hex, time-limited, revocable, and checked on every request; every view
// and download is logged. Views read the owner session's live approvals, so unapproved AI drafts never appear.
// In-memory only (replay deployments do not write to disk); a server restart ends every link.
import { randomBytes } from "node:crypto";
import { createHash } from "node:crypto";
import { MAX_UPLOADS_PER_LINK, validateUpload, uploadFlags, type InsuredUploadInput, type UploadStatus } from "../web/src/launch/logic/uploads.ts";

export type PortalRole = "customer" | "adjuster";
export const MAX_TTL_HOURS = 24 * 30;

export interface PortalLink<O = unknown> {
  token: string;
  role: PortalRole;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  createdBy: string;
  owner: O;
  /** Company (tenant) id from the company switcher. Lists, revokes, queues, and adjuster views never cross companies. */
  company: string;
  /** Job the link was created for. Recipient views use this job, not the request's active job. */
  jobId: string;
}

export interface PortalUpload extends InsuredUploadInput {
  id: string;
  token: string;
  submittedAt: string;
  status: UploadStatus;
  reviewNote: string;
  reviewedAt: string | null;
  flags: string[];
  thumbSha256: string;
}

export interface AuditEntry { at: string; token: string; role: PortalRole | "staff"; action: string; ok: boolean }

export type Access<O> = { ok: true; link: PortalLink<O> } | { ok: false; status: 404 | 410; reason: string };

export function isPortalToken(v: unknown): v is string {
  return typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
}

export class PortalStore<O = unknown> {
  private links = new Map<string, PortalLink<O>>();
  private uploads: PortalUpload[] = [];
  private log: AuditEntry[] = [];
  private clock: () => Date;
  constructor(clock: () => Date = () => new Date()) { this.clock = clock; }

  private now(): string { return this.clock().toISOString(); }

  create(owner: O, role: PortalRole, ttlHours: number, createdBy: string, company = "", jobId = ""): PortalLink<O> {
    if (role !== "customer" && role !== "adjuster") throw new Error("Role must be customer or adjuster.");
    if (!Number.isFinite(ttlHours) || ttlHours < 1 || ttlHours > MAX_TTL_HOURS) throw new Error(`Link lifetime must be 1 to ${MAX_TTL_HOURS} hours.`);
    const token = randomBytes(32).toString("hex");
    const created = this.clock();
    const link: PortalLink<O> = {
      token, role, owner, company, jobId, createdBy: String(createdBy || "staff").slice(0, 100),
      createdAt: created.toISOString(), expiresAt: new Date(created.getTime() + Math.round(ttlHours * 3_600_000)).toISOString(), revokedAt: null,
    };
    this.links.set(token, link);
    this.audit(token, "staff", `created ${role} link`, true);
    return link;
  }

  revoke(owner: O, token: string, company?: string): PortalLink<O> | null {
    const l = this.links.get(token);
    if (!l || l.owner !== owner || (company !== undefined && l.company !== company)) return null;
    if (!l.revokedAt) l.revokedAt = this.now();
    this.audit(token, "staff", "revoked", true);
    return l;
  }

  /** Checked on every portal request: unknown, revoked, and expired links are refused. */
  access(token: string, action: string): Access<O> {
    const l = isPortalToken(token) ? this.links.get(token) : undefined;
    if (!l) { this.audit(token, "staff", `refused ${action}: unknown`, false); return { ok: false, status: 404, reason: "This link does not exist." }; }
    if (l.revokedAt) { this.audit(token, l.role, `refused ${action}: revoked`, false); return { ok: false, status: 410, reason: "This link was turned off by the company." }; }
    if (this.clock().getTime() >= Date.parse(l.expiresAt)) { this.audit(token, l.role, `refused ${action}: expired`, false); return { ok: false, status: 410, reason: "This link has expired. Ask the company for a new one." }; }
    this.audit(token, l.role, action, true);
    return { ok: true, link: l };
  }

  listFor(owner: O, company?: string): PortalLink<O>[] {
    return [...this.links.values()].filter((l) => l.owner === owner && (company === undefined || l.company === company));
  }

  auditFor(owner: O, company?: string): AuditEntry[] {
    const mine = new Set(this.listFor(owner, company).map((l) => l.token));
    return this.log.filter((e) => mine.has(e.token)).map((e) => ({ ...e, token: `${e.token.slice(0, 8)}…` }));
  }

  private audit(token: string, role: AuditEntry["role"], action: string, ok: boolean) {
    this.log.push({ at: this.now(), token: String(token).slice(0, 64), role, action, ok });
    if (this.log.length > 5000) this.log.splice(0, this.log.length - 5000);
  }

  submitUpload(link: PortalLink<O>, input: Record<string, unknown>, rooms: string[], today: string): { ok: true; upload: PortalUpload } | { ok: false; errors: string[] } {
    if (link.role !== "customer") return { ok: false, errors: ["Only the customer link can upload."] };
    if (this.uploads.filter((u) => u.token === link.token).length >= MAX_UPLOADS_PER_LINK) return { ok: false, errors: ["Upload limit for this link reached. Ask the company for help."] };
    const errors = validateUpload(input as Partial<InsuredUploadInput>, rooms, today);
    if (errors.length) return { ok: false, errors };
    const u = input as unknown as InsuredUploadInput;
    const clean: InsuredUploadInput = {
      kind: u.kind, fileName: u.fileName.trim(), sha256: u.sha256, originalBytes: u.originalBytes, capturedAt: String(u.capturedAt ?? ""), thumb: u.thumb,
      vendor: String(u.vendor ?? "").trim(), date: String(u.date ?? ""), amount: String(u.amount ?? ""), room: u.room, itemId: String(u.itemId ?? ""), note: String(u.note ?? "").trim(),
    };
    const upload: PortalUpload = {
      ...clean, id: `up-${randomBytes(6).toString("hex")}`, token: link.token, submittedAt: this.now(), status: "in_review",
      reviewNote: "", reviewedAt: null, flags: uploadFlags(clean), thumbSha256: createHash("sha256").update(clean.thumb).digest("hex"),
    };
    this.uploads.push(upload);
    this.audit(link.token, "customer", `uploaded ${upload.id}`, true);
    return { ok: true, upload };
  }

  queueFor(owner: O, company?: string): PortalUpload[] {
    const mine = new Set(this.listFor(owner, company).map((l) => l.token));
    return this.uploads.filter((u) => mine.has(u.token));
  }

  decide(owner: O, id: string, decision: "approve" | "send_back", note: string, company?: string): PortalUpload | null {
    const u = this.queueFor(owner, company).find((x) => x.id === id);
    if (!u) return null;
    if (decision === "send_back" && !note.trim()) throw new Error("Tell the insured what to fix when sending an upload back.");
    if (u.status !== "in_review") throw new Error(`Upload is already ${u.status}.`);
    u.status = decision === "approve" ? "approved" : "returned";
    u.reviewNote = note.trim().slice(0, 500);
    u.reviewedAt = this.now();
    this.audit(u.token, "staff", `${u.status} ${u.id}`, true);
    return u;
  }

  /** Customer sees their own uploads with status. Adjuster sees approved uploads only, from customer links of the same owner and company. */
  uploadsVisibleTo(link: PortalLink<O>): PortalUpload[] {
    if (link.role === "customer") return this.uploads.filter((u) => u.token === link.token);
    return this.queueFor(link.owner, link.company).filter((u) => u.status === "approved");
  }

  clear(): void {
    this.links.clear();
    this.uploads = [];
    this.log = [];
  }

  allLinks(): PortalLink<O>[] { return [...this.links.values()]; }
  allUploads(): PortalUpload[] { return [...this.uploads]; }
  allAudit(): AuditEntry[] { return [...this.log]; }

  importLink(link: PortalLink<O>): void { this.links.set(link.token, link); }
  importUpload(upload: PortalUpload): void {
    this.uploads = this.uploads.filter((u) => u.id !== upload.id);
    this.uploads.push(upload);
  }
  importAudit(entry: AuditEntry): void { this.log.push(entry); }

  rebindOwner(owner: O, company?: string, jobId?: string): void {
    for (const link of this.links.values()) {
      if (company !== undefined && link.company !== company) continue;
      if (jobId !== undefined && link.jobId !== jobId) continue;
      link.owner = owner;
    }
  }
}
