// Intake import, confirmations, keep-warm poll, and the Zoho webhook. Sends are
// recorded in the job outbox only. No live mailbox or CPaaS call is made.
import { ensureLovingGraceCompany, getClaimStore, persistJob } from "./wiring.ts";
import { createJobRecord, getJob, listJobRecords } from "../jobs.ts";
import { LOVING_GRACE_COMPANY_ID } from "../company.ts";
import { requiredPerm, roleAllows, roleDeniedMessage } from "../rbac.ts";
import { flagTextOnZeroPath, smsPathUpgraded } from "../contact.ts";
import {
  JOB_INBOX,
  canCompleteContactedStep,
  confirmationOneBody,
  evaluateSla,
  importAssignment,
  nextHumanJobNumber,
  nextInternalJobId,
} from "../intake-pipeline.ts";
import { hookInstalled, mailCredentialsConfigured, pollMailFromApi, recordHookProbe, verifyHookSignature, webhookPlainText, type MailMessage } from "../mail/zoho.ts";
import { roomsInScopeFromText } from "../assignment-intake.ts";
import type { ContactMethod, JobConfirmationRecord } from "./store.ts";

type HeaderMap = Record<string, string | string[] | undefined>;
interface HandleResult { status: number; type: string; body: string | Buffer; headers?: Record<string, string> }

function json(status: number, data: unknown): HandleResult {
  return { status, type: "application/json", body: JSON.stringify(data) };
}

function headerValue(headers: HeaderMap, name: string): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
  }
  return "";
}

function parseJson(body: string): { ok: true; value: Record<string, any> } | { ok: false; result: HandleResult } {
  if (!body.trim()) return { ok: true, value: {} };
  try {
    const v = JSON.parse(body);
    if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, result: json(400, { error: "JSON body must be an object." }) };
    return { ok: true, value: v };
  } catch {
    return { ok: false, result: json(400, { error: "Malformed JSON body." }) };
  }
}

function rbac(path: string, method: string, headers: HeaderMap): HandleResult | null {
  const role = headerValue(headers, "x-packout-role");
  const rbacOn = headerValue(headers, "x-packout-rbac").toLowerCase() !== "false";
  const perm = requiredPerm(path, method);
  if (perm && rbacOn && !role) return json(403, { error: "Acting role is required when role checks are on." });
  if (perm && rbacOn && role && !roleAllows(role, perm)) return json(403, { error: roleDeniedMessage(role, perm) });
  return null;
}

async function importMessage(opts: { message_id: string; raw_text?: string; html?: string; received_at: string; now?: string }): Promise<HandleResult> {
  const store = getClaimStore();
  if (!store) return json(503, { error: "A data directory is required for intake import." });
  const existing = await store.getIntakeByMessageId(opts.message_id);
  if (existing) {
    const conf = await store.getJobConfirmation(existing.job_id);
    const job = getJob(existing.job_id);
    return json(200, {
      job_id: existing.job_id,
      human_job_number: conf?.human_job_number ?? job?.humanJobNumber ?? null,
      duplicate: true,
      inbox: JOB_INBOX,
    });
  }
  const parsed = importAssignment({
    message_id: opts.message_id,
    raw_text: opts.raw_text,
    html: opts.html,
    received_at: opts.received_at,
  });
  if (!parsed.ok) return json(400, { error: parsed.errors[0], errors: parsed.errors });
  const storedJobs = await store.listJobs();
  const memoryJobs = listJobRecords();
  const human = nextHumanJobNumber([...storedJobs.map((j) => j.human_job_number ?? ""), ...memoryJobs.map((j) => j.humanJobNumber ?? "")].filter(Boolean));
  const jobId = nextInternalJobId([...storedJobs.map((j) => j.id), ...memoryJobs.map((j) => j.id)]);
  await ensureLovingGraceCompany();
  const rec = createJobRecord({
    id: jobId,
    name: parsed.draft.insured_name || "Intake job (MOCK)",
    humanJobNumber: human,
    companyId: LOVING_GRACE_COMPANY_ID,
    roomsInScope: roomsInScopeFromText(parsed.raw_text),
  });
  rec.intake = { ...parsed.draft, preferred_contact: parsed.preferred_contact };
  rec.preferredContact = parsed.preferred_contact;
  await persistJob(rec);
  const received = opts.received_at;
  const nowIso = opts.now ?? received;
  await store.storeIntake({
    id: `intake-${opts.message_id}`,
    job_id: jobId,
    message_id: opts.message_id,
    received_at: received,
    raw_text: parsed.raw_text,
    parsed: { ...parsed.draft, preferred_contact: parsed.preferred_contact },
    clock_started_at: received,
  });
  const flagged = flagTextOnZeroPath(parsed.preferred_contact);
  await store.setPreferredContact({
    job_id: jobId,
    method: parsed.preferred_contact,
    flagged_text_unproven: flagged,
    updated_at: nowIso,
  });
  const body = confirmationOneBody(human, parsed.draft.insured_name);
  const outbox = [
    { kind: "confirmation_one", to: "insurer", channel: "email", body, at: nowIso },
    { kind: "confirmation_one", to: "client", channel: parsed.preferred_contact === "email" ? "email" : "call", body, at: nowIso, sent: parsed.preferred_contact === "email" },
  ];
  await store.upsertJobConfirmation({
    job_id: jobId,
    human_job_number: human,
    confirmation_one_at: nowIso,
    confirmation_two_at: null,
    confirmation_three_at: null,
    clock_started_at: received,
    sla_clock_started_at: parsed.preferred_contact === "text" ? null : received,
    past_sla: false,
    assigned_at: null,
    inspection_set_at: null,
    payload: { outbox, inbox: JOB_INBOX, clock_started_at: received },
  });
  const rooms = rec.roomsInScope ?? [];
  return json(200, {
    job_id: jobId,
    human_job_number: human,
    company_id: LOVING_GRACE_COMPANY_ID,
    rooms_in_scope: rooms,
    needs_rooms: rooms.length === 0,
    duplicate: false,
    inbox: JOB_INBOX,
  });
}

function confirmView(row: JobConfirmationRecord, method: string, flagged: boolean, now: Date) {
  const sla = evaluateSla({
    method,
    receivedAt: row.clock_started_at ?? row.confirmation_one_at ?? new Date().toISOString(),
    now,
    confirmationThreeAt: row.confirmation_three_at,
    slaClockStartedAt: row.sla_clock_started_at,
    flaggedText: flagged,
  });
  const outbox = Array.isArray(row.payload.outbox) ? row.payload.outbox as { kind?: string; body?: string }[] : [];
  const one = outbox.find((e) => e.kind === "confirmation_one");
  const clock = typeof row.payload.clock_started_at === "string" ? row.payload.clock_started_at : row.clock_started_at;
  return {
    ...row,
    clock_started_at: clock,
    past_sla: sla.past_sla || row.past_sla,
    outbox,
    confirmation_one_body: one?.body ?? null,
  };
}

export async function handleIntakeRoutes(method: string, url: string, body: string, headers: HeaderMap, jobId: string): Promise<HandleResult | null> {
  const path = url.split("?")[0];
  const store = getClaimStore();
  if (path === "/api/keep-warm" && method === "GET") {
    if (!store) return json(200, { polled: false, imported: 0, error: "no data directory" });
    if (!mailCredentialsConfigured()) {
      return json(200, { polled: false, imported: 0, mail_not_configured: true });
    }
    let imported = 0;
    try {
      const fetched = await pollMailFromApi();
      for (const msg of fetched) {
        const result = await importMessage({
          message_id: msg.messageId,
          raw_text: msg.content,
          html: msg.content,
          received_at: new Date().toISOString(),
        });
        if (result.status === 200) imported += 1;
      }
      return json(200, { polled: true, imported });
    } catch (e) {
      return json(200, { polled: false, imported, error: e instanceof Error ? e.message : String(e) });
    }
  }

  if (path === "/api/webhooks/zoho-mail" && method === "POST") {
    const secret = (process.env.PACKOUT_ZOHO_HOOK_SECRET ?? "").trim();
    const sig = headerValue(headers, "x-hook-signature");
    const ok = verifyHookSignature(body, sig, secret);
    const status = ok ? 200 : 401;
    recordHookProbe(status);
    if (!ok) return json(401, { error: "Invalid x-hook-signature.", hook_installed: hookInstalled() });
    const parsed = parseJson(body);
    if (!parsed.ok) {
      recordHookProbe(400);
      return parsed.result;
    }
    const plain = webhookPlainText(parsed.value);
    if (!store) return json(200, { hook_installed: hookInstalled() });
    return importMessage({
      message_id: String(parsed.value.messageId ?? parsed.value.message_id ?? `hook-${Date.now()}`),
      raw_text: plain,
      html: typeof parsed.value.html === "string" ? parsed.value.html : undefined,
      received_at: String(parsed.value.received_at ?? new Date().toISOString()),
    });
  }

  if (!path.startsWith("/api/intake/import") && path !== "/api/confirmations" && path !== "/api/jobs/assign" && path !== "/api/inspection/set" && path !== "/api/hooks/zoho-mail") {
    return null;
  }
  if (!store) return json(503, { error: "A data directory is required." });
  const denied = rbac(path, method, headers);
  if (denied) return denied;

  if (path === "/api/hooks/zoho-mail" && method === "GET") {
    return json(200, { hook_installed: hookInstalled() });
  }

  if (path === "/api/intake/import" && method === "POST") {
    const parsed = parseJson(body);
    if (!parsed.ok) return parsed.result;
    const message_id = String(parsed.value.message_id ?? "").trim();
    if (!message_id) return json(400, { error: "message_id is required." });
    return importMessage({
      message_id,
      raw_text: typeof parsed.value.raw_text === "string" ? parsed.value.raw_text : undefined,
      html: typeof parsed.value.html === "string" ? parsed.value.html : undefined,
      received_at: String(parsed.value.received_at ?? new Date().toISOString()),
    });
  }

  const job = getJob(jobId);
  if (!job || job.kind === "demo") return json(404, { error: "Unknown job." });

  if (path === "/api/confirmations" && method === "GET") {
    const row = await store.getJobConfirmation(jobId);
    if (!row) return json(404, { error: "No confirmation record for this job." });
    const contact = await store.getPreferredContact(jobId);
    const view = confirmView(row, contact?.method ?? "call", Boolean(contact?.flagged_text_unproven), new Date());
    if (view.past_sla && !row.past_sla) {
      await store.upsertJobConfirmation({ ...row, past_sla: true });
    }
    return json(200, view);
  }

  if (path === "/api/jobs/assign" && method === "POST") {
    const row = await store.getJobConfirmation(jobId);
    if (!row) return json(409, { error: "Import an assignment before assigning the job." });
    if (row.confirmation_two_at) return json(200, row);
    const nowIso = new Date().toISOString();
    const outbox = Array.isArray(row.payload.outbox) ? [...(row.payload.outbox as object[])] : [];
    outbox.push({ kind: "confirmation_two", to: "insurer", channel: "email", body: `Job ${row.human_job_number} has been assigned (MOCK).`, at: nowIso });
    const next = { ...row, confirmation_two_at: nowIso, assigned_at: nowIso, payload: { ...row.payload, outbox } };
    await store.upsertJobConfirmation(next);
    return json(200, next);
  }

  if (path === "/api/inspection/set" && method === "POST") {
    const parsed = parseJson(body);
    if (!parsed.ok) return parsed.result;
    const channel = String(parsed.value.contacted_by ?? "call");
    const contact = await store.getPreferredContact(jobId);
    const methodPref = contact?.method ?? "call";
    if (!canCompleteContactedStep({ method: methodPref, channel, smsUpgraded: smsPathUpgraded() })) {
      return json(409, { error: "The contacted step cannot be completed by that method on the $0 path." });
    }
    const row = await store.getJobConfirmation(jobId);
    if (!row || !row.confirmation_two_at) return json(409, { error: "Assign the job before setting the inspection." });
    const nowIso = new Date().toISOString();
    const outbox = Array.isArray(row.payload.outbox) ? [...(row.payload.outbox as object[])] : [];
    outbox.push({ kind: "confirmation_three", to: "insurer", channel: "email", body: `Client contacted and initial inspection set for job ${row.human_job_number} (MOCK).`, at: nowIso });
    const next: JobConfirmationRecord = {
      ...row,
      confirmation_three_at: nowIso,
      inspection_set_at: String(parsed.value.at ?? nowIso),
      past_sla: false,
      payload: { ...row.payload, outbox },
    };
    await store.upsertJobConfirmation(next);
    return json(200, next);
  }

  return json(404, { error: "not found" });
}

export async function startSlaClockIfSwitched(jobId: string, previous: ContactMethod | undefined, next: ContactMethod): Promise<void> {
  const store = getClaimStore();
  if (!store) return;
  if ((previous === "text" || previous == null) && (next === "call" || next === "email")) {
    const row = await store.getJobConfirmation(jobId);
    if (!row || row.sla_clock_started_at || row.confirmation_three_at) return;
    await store.upsertJobConfirmation({ ...row, sla_clock_started_at: new Date().toISOString() });
  }
}
