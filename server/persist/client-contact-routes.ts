// HTTP routes for contacting the client and reading the contact log.
// Twilio is faked on the $0 / replay path. No live dial is made.
import { getClaimStore, persistJob } from "./wiring.ts";
import { getJob, setJobAppointment } from "../jobs.ts";
import { requiredPerm, roleAllows, roleDeniedMessage } from "../rbac.ts";
import { contactClient, createMemoryTransport, type InspectionAppointment } from "../client-contact.ts";
import { twilioForcedFailure } from "../voice/twilio.ts";
import { smsPathUpgraded } from "../contact.ts";
import { canCompleteContactedStep } from "../intake-pipeline.ts";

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

function asAppointment(raw: unknown): InspectionAppointment | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const starts = String(v.starts_at ?? "").trim();
  const ends = String(v.ends_at ?? "").trim();
  if (!starts || !ends) return null;
  const status = v.status === "proposed" || v.status === "completed" ? v.status : "confirmed";
  return {
    status,
    starts_at: starts,
    ends_at: ends,
    with: String(v.with ?? ""),
    location: String(v.location ?? ""),
    notes: String(v.notes ?? ""),
  };
}

export async function handleClientContactRoutes(method: string, url: string, body: string, headers: HeaderMap, jobId: string): Promise<HandleResult | null> {
  const path = url.split("?")[0];
  if (path !== "/api/client-contact" && path !== "/api/contact/log") return null;
  const store = getClaimStore();
  if (!store) return json(503, { error: "A data directory is required." });
  const denied = rbac(path, method, headers);
  if (denied) return denied;
  const job = getJob(jobId);
  if (!job || job.kind === "demo") return json(404, { error: "Unknown job." });

  if (path === "/api/contact/log" && method === "GET") {
    return json(200, { attempts: await store.listContactAttempts(jobId) });
  }

  if (path === "/api/client-contact" && method === "POST") {
    const parsed = parseJson(body);
    if (!parsed.ok) return parsed.result;
    const preferred = (await store.getPreferredContact(jobId))?.method ?? "call";
    const channel = String(parsed.value.channel ?? preferred);
    const appointment = asAppointment(parsed.value.appointment);
    const transport = createMemoryTransport({ failCalls: twilioForcedFailure() });
    const result = await contactClient({
      method: channel,
      to: String(parsed.value.to ?? ""),
      twiml: typeof parsed.value.twiml === "string" ? parsed.value.twiml : undefined,
      body: typeof parsed.value.body === "string" ? parsed.value.body : undefined,
      appointment: appointment ?? { status: "confirmed", starts_at: "", ends_at: "", with: "", location: "", notes: "" },
      smsUpgraded: smsPathUpgraded(),
    }, transport);
    const nowIso = new Date().toISOString();
    await store.recordContactAttempt({
      id: `attempt-${Date.now()}`,
      job_id: jobId,
      channel,
      status: result.ok ? "ok" : "failed",
      to_address: String(parsed.value.to ?? "") || null,
      error: result.error ?? null,
      attempted_at: nowIso,
      payload: { called: result.called, emailed: result.emailed, texted: result.texted, vendor: result.vendor ?? null },
    });
    if (!result.ok) {
      return json(502, { ...result, logged: true, appointment: null });
    }
    if (!appointment) return json(400, { error: "An inspection appointment is required.", logged: true });
    if (!canCompleteContactedStep({ method: preferred, channel, smsUpgraded: smsPathUpgraded() })) {
      return json(409, { error: "The contacted step cannot be completed by that method on the $0 path.", logged: true, appointment: null });
    }
    const rec = setJobAppointment(jobId, appointment);
    await persistJob(rec);
    const row = await store.getJobConfirmation(jobId);
    if (row && row.confirmation_two_at && !row.confirmation_three_at) {
      const outbox = Array.isArray(row.payload.outbox) ? [...(row.payload.outbox as object[])] : [];
      outbox.push({ kind: "confirmation_three", to: "insurer", channel: "email", body: `Client contacted and initial inspection set for job ${row.human_job_number} (MOCK).`, at: nowIso });
      await store.upsertJobConfirmation({
        ...row,
        confirmation_three_at: nowIso,
        inspection_set_at: appointment.starts_at,
        past_sla: false,
        payload: { ...row.payload, outbox, inspection_appointment: appointment },
      });
    }
    return json(200, { ...result, appointment, logged: true });
  }

  return json(404, { error: "not found" });
}
