// Wires ClaimStore to the running HTTP server. Opens only when a data directory
// is already in the process environment or passed in by tests. Never reads a .env file.
import { randomBytes } from "node:crypto";
import { openClaimStore, databaseUrlFromEnv, type ClaimStore, type JobType, type ShareLinkRecord, type PortalLinkRecord, type SpendLogRecord } from "./store.ts";
import { bindInvoicePersist, hydrateInvoices } from "../invoice.ts";
import { LOVING_GRACE_COMPANY_ID, LOVING_GRACE_LEGAL_NAME } from "../company.ts";
import { getJob, loadJobRecord, setJobInventoryLines, jobInventoryLines, recordJobRoomPhoto, type PackOutJob } from "../jobs.ts";
import { loadJobExterior, storedExterior, type StoredExterior } from "../job-exterior.ts";
import type { ShareStore, ShareSnapshot } from "../share.ts";
import type { PortalStore, PortalLink, PortalUpload, AuditEntry } from "../portal-links.ts";
import type { ReviewState } from "../review.ts";
import type { LedgerEntry } from "../ledger.ts";
import { setLedgerSpendSink, flushLedgerSpend } from "../ledger.ts";

let claimStore: ClaimStore | null = null;
let sharesRef: ShareStore | null = null;
let portalsRef: PortalStore<ReviewState> | null = null;
const reviewByJob = new Map<string, Record<string, unknown>>();

export function persistDataDirFromEnv(env: Record<string, string | undefined> = process.env): string | null {
  const dir = (env.PACKOUT_DATA_DIR ?? "").trim();
  return dir || null;
}

export function persistDatabaseUrlFromEnv(env: Record<string, string | undefined> = process.env): string | null {
  return databaseUrlFromEnv(env);
}

export function persistStoreBackend(env: Record<string, string | undefined> = process.env): "postgres" | "pglite" | "none" {
  if (databaseUrlFromEnv(env)) return "postgres";
  if ((env.PACKOUT_DATA_DIR ?? "").trim()) return "pglite";
  return "none";
}

export function getClaimStore(): ClaimStore | null {
  return claimStore;
}

type ReviewSessionRow = { sid: string; job_id: string | null; snapshot: Record<string, unknown>; updated_at: string };
let restoreReviewSessionsFn: ((rows: ReviewSessionRow[]) => void) | null = null;

export function bindReviewSessionRestore(fn: ((rows: ReviewSessionRow[]) => void) | null): void {
  restoreReviewSessionsFn = fn;
}

export async function ensureLovingGraceCompany(): Promise<void> {
  if (!claimStore) return;
  const existing = await claimStore.getCompany(LOVING_GRACE_COMPANY_ID);
  if (existing) return;
  await claimStore.createCompany({
    id: LOVING_GRACE_COMPANY_ID,
    legal_name: LOVING_GRACE_LEGAL_NAME,
    created_at: new Date().toISOString(),
    payload: { mock: true },
  });
}

export async function persistReviewSession(sid: string, jobId: string, snapshot: Record<string, unknown>): Promise<void> {
  if (!claimStore || !sid) return;
  await claimStore.upsertReviewSession({
    sid,
    job_id: jobId || null,
    snapshot,
    updated_at: new Date().toISOString(),
  });
}

export function bindPersistTargets(shares: ShareStore, portals: PortalStore<ReviewState>): void {
  sharesRef = shares;
  portalsRef = portals;
}

export function reviewSnapshotFor(jobId: string): Record<string, unknown> | null {
  return reviewByJob.get(jobId) ?? null;
}

export function rememberReviewSnapshot(jobId: string, snapshot: Record<string, unknown>): void {
  reviewByJob.set(jobId, snapshot);
}

export async function openServerStore(dir?: string | null): Promise<ClaimStore> {
  const url = databaseUrlFromEnv();
  const dataDir = (dir ?? "").trim();
  if (!url && !dataDir) throw new Error("Refused: a data directory or PACKOUT_DATABASE_URL is required to open ClaimStore.");
  if (claimStore) await closeServerStore();
  claimStore = await openClaimStore({ dataDir, databaseUrl: url });
  bindInvoicePersist(async (jobId, invoice) => {
    if (!claimStore) return;
    await claimStore.upsertInvoice(jobId, new Date().toISOString(), invoice as unknown as Record<string, unknown>);
  });
  setLedgerSpendSink((entry) => persistSpend(entry));
  await hydrateFromStore(claimStore);
  return claimStore;
}

export async function closeServerStore(): Promise<void> {
  await flushLedgerSpend();
  setLedgerSpendSink(null);
  bindInvoicePersist(null);
  if (claimStore) {
    await claimStore.close();
    claimStore = null;
  }
}

function asJob(rec: PackOutJob): { id: string; name: string; kind: string; job_type: JobType; created_at: string; created_by: string; company_id: string | null; human_job_number: string | null; payload: Record<string, unknown> } {
  return {
    id: rec.id,
    company_id: rec.companyId ?? null,
    name: rec.name,
    kind: rec.kind,
    job_type: rec.jobType === "not_insurance" ? "not_insurance" : "insurance",
    human_job_number: rec.humanJobNumber ?? null,
    created_at: rec.createdAt,
    created_by: rec.createdBy || null as unknown as string,
    payload: { createdAt: rec.createdAt, createdBy: rec.createdBy, rooms_in_scope: rec.roomsInScope ?? [], inspection_appointment: rec.inspectionAppointment ?? null, send_failed: rec.sendFailed === true, discard_hold: rec.discardHold ?? null },
  };
}

async function hydrateFromStore(store: ClaimStore): Promise<void> {
  reviewByJob.clear();
  await ensureLovingGraceCompany();
  hydrateInvoices(await store.listInvoices());
  restoreReviewSessionsFn?.(await store.listReviewSessions());
  for (const job of await store.listJobs()) {
    const roomsRaw = job.payload && Array.isArray((job.payload as { rooms_in_scope?: unknown }).rooms_in_scope)
      ? (job.payload as { rooms_in_scope: unknown[] }).rooms_in_scope
      : [];
    loadJobRecord({
      id: job.id,
      name: job.name,
      kind: job.kind === "demo" ? "demo" : "blank",
      createdAt: job.created_at,
      createdBy: job.created_by ?? "",
      jobType: job.job_type,
      companyId: job.company_id,
      humanJobNumber: job.human_job_number,
      inspectionAppointment: (job.payload as { inspection_appointment?: PackOutJob["inspectionAppointment"] } | undefined)?.inspection_appointment ?? null,
      roomsInScope: roomsRaw.filter((r): r is string => typeof r === "string" && r.trim() !== "").map((r) => r.trim()),
      sendFailed: (job.payload as { send_failed?: unknown } | undefined)?.send_failed === true,
      discardHold: (job.payload as { discard_hold?: PackOutJob["discardHold"] } | undefined)?.discard_hold ?? undefined,
    });
  }
  for (const job of await store.listJobs()) {
    const rec = getJob(job.id);
    if (!rec || rec.kind === "demo") continue;
    const intake = await store.getIntakeByJob(job.id);
    if (intake?.parsed && typeof intake.parsed === "object") {
      rec.intake = Object.fromEntries(Object.entries(intake.parsed as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    }
    rec.preferredContact = (await store.getPreferredContact(job.id))?.method ?? rec.intake?.preferred_contact ?? null;
    rec.directPayStatus = (await store.getDirectPayDocument(job.id))?.status ?? null;
  }
  for (const job of await store.listJobs()) {
    for (const photo of await store.listPhotosByJob(job.id)) {
      if (photo.kind !== "room") continue;
      const room = String(photo.metadata.room ?? "Room");
      recordJobRoomPhoto(job.id, {
        id: photo.id,
        room,
        sha256: photo.sha256 ?? "",
        url: `/api/job/photos/${photo.id}`,
        captured_at: photo.captured_at,
      });
    }
  }
  for (const ext of await store.listJobExteriors()) {
    loadJobExterior(ext.job_id, { verification: ext.verification as unknown as StoredExterior["verification"], photos: ext.photos as unknown as StoredExterior["photos"] });
  }
  const grouped = new Map<string, { id: string; [k: string]: unknown }[]>();
  for (const line of await store.listInventoryLines()) {
    const items = grouped.get(line.job_id) ?? [];
    items.push({ ...line.body, id: line.line_id, status: line.status ?? line.body.status });
    grouped.set(line.job_id, items);
  }
  for (const [jobId, lines] of grouped) setJobInventoryLines(jobId, lines);
  for (const snap of await store.listReviewSnapshots()) reviewByJob.set(snap.job_id, snap.snapshot);
  if (sharesRef) {
    for (const link of await store.listShareLinks()) {
      const rows = Array.isArray(link.payload.rows) ? link.payload.rows : [];
      const snapshot: ShareSnapshot = {
        token: link.token,
        created_at: link.created_at,
        revoked: link.revoked,
        claim_label: link.claim_label ?? "Fictional PackOut Ember claim (MOCK)",
        jobId: link.job_id,
        rows: rows as ShareSnapshot["rows"],
      };
      sharesRef.importSnapshot(snapshot);
    }
  }
  if (portalsRef) {
    for (const link of await store.listPortalLinks()) {
      const restored: PortalLink<ReviewState> = {
        token: link.token,
        role: (link.role === "customer" || link.role === "adjuster" ? link.role : "adjuster"),
        owner: undefined as unknown as ReviewState,
        company: link.company_id ?? "",
        jobId: link.job_id,
        createdBy: String(link.payload.createdBy ?? "staff"),
        createdAt: link.created_at,
        expiresAt: link.expires_at ?? new Date(Date.now() + 86_400_000).toISOString(),
        revokedAt: link.revoked_at,
      };
      portalsRef.importLink(restored);
    }
    for (const up of await store.listPortalUploads()) {
      portalsRef.importUpload({ id: up.id, token: up.token, ...(up.payload as unknown as Omit<PortalUpload, "id" | "token">) } as PortalUpload);
    }
    for (const ev of await store.listPortalAudit()) {
      portalsRef.importAudit({ at: ev.at, token: ev.token, ...(ev.payload as unknown as Omit<AuditEntry, "at" | "token">) } as AuditEntry);
    }
  }
}

export async function persistJob(rec: PackOutJob): Promise<void> {
  if (!claimStore) return;
  await claimStore.upsertJob(asJob(rec));
}

export async function persistExterior(jobId: string): Promise<void> {
  if (!claimStore) return;
  const stored = storedExterior(jobId);
  if (!stored) return;
  await claimStore.storeJobExterior(jobId, stored.verification as unknown as Record<string, unknown>, stored.photos);
}

export async function persistReview(jobId: string, review: ReviewState): Promise<void> {
  if (!claimStore) return;
  const snapshot = review.toSnapshot();
  reviewByJob.set(jobId, snapshot);
  await claimStore.saveReviewSnapshot(jobId, snapshot, new Date().toISOString());
  for (const line of jobInventoryLines(jobId)) {
    const status = review.status(line.id, String(line.status ?? "draft"));
    const body = review.itemWithEdits({ ...line, needs_review: Boolean(line.needs_review), status: String(line.status ?? "draft") });
    await claimStore.upsertInventoryLine({
      id: `${jobId}:${line.id}`,
      job_id: jobId,
      line_id: line.id,
      body: body as unknown as Record<string, unknown>,
      status,
      updated_at: new Date().toISOString(),
    });
  }
}

export async function persistInventoryLines(jobId: string): Promise<void> {
  if (!claimStore) return;
  for (const line of jobInventoryLines(jobId)) {
    await claimStore.upsertInventoryLine({
      id: `${jobId}:${line.id}`,
      job_id: jobId,
      line_id: line.id,
      body: line as unknown as Record<string, unknown>,
      status: String(line.status ?? "draft"),
      updated_at: new Date().toISOString(),
    });
  }
}

export async function jobSpendTotal(jobId: string): Promise<number> {
  if (!claimStore) return 0;
  const rows = await claimStore.listSpend(jobId);
  return rows.reduce((sum, row) => sum + Number(row.cost_usd ?? 0), 0);
}

export async function ledgerSpendTotal(): Promise<number> {
  if (!claimStore) return 0;
  const rows = await claimStore.listAllSpend();
  return rows.reduce((sum, row) => sum + Number(row.cost_usd ?? 0), 0);
}

export async function liveSpendEntriesForJob(jobId: string): Promise<Record<string, unknown>[]> {
  if (!claimStore) return [];
  const rows = await claimStore.listSpend(jobId);
  return rows.map((r) => ({
    id: r.id,
    job_id: r.job_id,
    time: r.recorded_at,
    recorded_at: r.recorded_at,
    cost_usd: r.cost_usd,
    feature: r.feature,
    model: (r.payload as { model?: string }).model ?? "muse-ember-1.0",
    send_failed: (r.payload as { send_failed?: unknown }).send_failed === true,
    payload: r.payload,
  }));
}

export async function persistShare(snapshot: ShareSnapshot): Promise<void> {
  if (!claimStore) return;
  const row: ShareLinkRecord = {
    token: snapshot.token,
    job_id: snapshot.jobId || "unknown",
    created_at: snapshot.created_at,
    revoked: snapshot.revoked,
    claim_label: snapshot.claim_label,
    payload: { rows: snapshot.rows },
  };
  if (row.job_id === "unknown") return;
  await claimStore.upsertShareLink(row);
}

export async function persistPortalLink(link: PortalLink<ReviewState>): Promise<void> {
  if (!claimStore || !link.jobId) return;
  const row: PortalLinkRecord = {
    token: link.token,
    job_id: link.jobId,
    company_id: link.company || null,
    role: link.role,
    created_at: link.createdAt,
    expires_at: link.expiresAt,
    revoked_at: link.revokedAt,
    payload: { createdBy: link.createdBy },
  };
  await claimStore.upsertPortalLink(row);
}

export async function persistPortalUpload(upload: PortalUpload, jobId: string | null): Promise<void> {
  if (!claimStore) return;
  await claimStore.upsertPortalUpload({ id: upload.id, token: upload.token, job_id: jobId, payload: { ...upload } });
}

export async function persistPortalAudit(entry: AuditEntry): Promise<void> {
  if (!claimStore) return;
  await claimStore.addPortalAudit({
    id: `${entry.at}-${entry.token}-${randomBytes(4).toString("hex")}`,
    at: entry.at,
    token: entry.token,
    payload: { role: entry.role, action: entry.action, ok: entry.ok },
  });
}

export async function persistSpend(entry: SpendLogRecord | (LedgerEntry & { id?: string; job_id?: string | null })): Promise<void> {
  if (!claimStore) return;
  const recorded_at = "recorded_at" in entry && entry.recorded_at ? String(entry.recorded_at) : (entry as LedgerEntry).time;
  await claimStore.recordSpend({
    id: entry.id ?? `spend-${randomBytes(6).toString("hex")}`,
    job_id: entry.job_id ?? null,
    recorded_at,
    cost_usd: "cost_usd" in entry ? Number(entry.cost_usd) : 0,
    feature: String(entry.feature ?? "inventory"),
    payload: "payload" in entry && entry.payload && typeof entry.payload === "object" ? entry.payload as Record<string, unknown> : { ...(entry as object) },
  });
}

export async function liveSpendEntries(): Promise<Record<string, unknown>[]> {
  if (!claimStore) return [];
  const rows = await claimStore.listAllSpend();
  return rows.map((r) => ({
    id: r.id,
    job_id: r.job_id,
    time: r.recorded_at,
    recorded_at: r.recorded_at,
    cost_usd: r.cost_usd,
    feature: r.feature,
    ...r.payload,
  }));
}
