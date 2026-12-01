// HTTP routes that write and read durable claim rows through ClaimStore.
import { getClaimStore, liveSpendEntries, persistJob } from "./wiring.ts";
import { getJob, listJobRecords, setJobInventoryLines } from "../jobs.ts";
import { nextHumanJobNumber } from "../intake-pipeline.ts";
import { requiredPerm, roleAllows, roleDeniedMessage } from "../rbac.ts";
import type { DirectPaySigner, FinalSignoffSigner, ContactMethod } from "./store.ts";
import { assertContactAttempt, flagTextOnZeroPath, smsPathUpgraded } from "../contact.ts";
import { startSlaClockIfSwitched } from "./intake-routes.ts";
import { canAdvanceInvoice, canAdvancePackout, documentIsComplete, directPayRequired, invoiceAddressee, waiverLogged } from "../direct-pay-gate.ts";
import { draftInvoice, getInvoice, recordCpaasSend, recordSquarePayment, storeInvoiceDurable } from "../invoice.ts";
import { canAdvance, type PackbackBox, type PackbackStatus } from "../packback.ts";
import { preferredContactFromText } from "../assignment-intake.ts";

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

function requireJob(jobId: string): HandleResult | { rec: NonNullable<ReturnType<typeof getJob>> } {
  const rec = getJob(jobId);
  if (!rec || rec.kind === "demo" && jobId !== rec.id) {
    // getJob returns demo for empty ids; callers pass a real id
  }
  if (!rec || rec.kind === "demo") return json(404, { error: "Unknown job." });
  return { rec };
}

function b64Bytes(v: unknown): Uint8Array | null {
  if (typeof v !== "string" || !v) return null;
  return Uint8Array.from(Buffer.from(v, "base64"));
}

export async function handlePersistRoutes(method: string, url: string, body: string, headers: HeaderMap, jobId: string): Promise<HandleResult | null> {
  const store = getClaimStore();
  if (!store) return null;
  const path = url.split("?")[0];
  const query = new URLSearchParams(url.includes("?") ? url.slice(url.indexOf("?") + 1) : "");
  const persistPaths = [
    "/api/intake", "/api/preferred-contact", "/api/consent",
    "/api/direct-pay", "/api/direct-pay/waiver", "/api/direct-pay/status", "/api/packout/advance", "/api/invoice", "/api/invoice/draft", "/api/invoice/send", "/api/invoice/pay",
    "/api/packback", "/api/packback/advance", "/api/packback/stage-photo", "/api/packback/signature",
    "/api/final-signoff", "/api/launch/company", "/api/launch/direct-pay",
    "/api/inventory/lines", "/api/spend", "/api/contact/attempt",
  ];
  const isCompanyGet = method === "GET" && path.startsWith("/api/launch/company/");
  if (!persistPaths.includes(path) && !isCompanyGet) return null;
  const denied = rbac(path, method, headers);
  if (denied) return denied;

  const parsed = method === "GET" ? { ok: true as const, value: {} as Record<string, any> } : parseJson(body);
  if (!parsed.ok) return parsed.result;
  const input = parsed.value;

  if (path === "/api/launch/company" && method === "POST") {
    const id = String(input.id ?? "").trim();
    const legal_name = String(input.legal_name ?? "").trim();
    if (!id || !legal_name) return json(400, { error: "Company id and legal_name are required." });
    const created_at = String(input.created_at ?? new Date().toISOString());
    await store.upsertCompany({ id, legal_name, created_at, payload: (input.payload && typeof input.payload === "object") ? input.payload : {} });
    return json(200, await store.getCompany(id));
  }
  if (isCompanyGet) {
    const id = path.slice("/api/launch/company/".length);
    const row = await store.getCompany(id);
    if (!row) return json(404, { error: "Unknown company." });
    return json(200, row);
  }
  if (path === "/api/launch/direct-pay" && method === "POST") {
    const targetJob = String(input.job_id ?? jobId);
    return handleDirectPay(store, method, input, targetJob);
  }
  if (path === "/api/spend" && method === "POST") {
    const job = getJob(jobId);
    if (!job || job.kind === "demo") return json(404, { error: "Unknown job." });
    const id = String(input.id ?? `spend-${Date.now()}`);
    await store.recordSpend({
      id,
      job_id: jobId,
      recorded_at: String(input.recorded_at ?? new Date().toISOString()),
      cost_usd: Number(input.cost_usd ?? 0),
      feature: String(input.feature ?? "inventory"),
      payload: (input.payload && typeof input.payload === "object") ? input.payload : {},
    });
    return json(200, { id });
  }
  if (path === "/api/spend" && method === "GET") {
    return json(200, { live: await liveSpendEntries() });
  }

  const job = requireJob(jobId);
  if ("status" in job) return job;

  if (path === "/api/intake") {
    if (method === "GET") return json(200, (await store.getIntakeByJob(jobId)) ?? {});
    const raw_text = String(input.raw_text ?? "");
    const parsed = (input.parsed && typeof input.parsed === "object") ? input.parsed as Record<string, unknown> : {};
    const fromParsed = typeof parsed.preferred_contact === "string" ? parsed.preferred_contact : "";
    const fromText = preferredContactFromText(raw_text);
    let contactMethod: ContactMethod = "call";
    if (fromParsed === "call" || fromParsed === "text" || fromParsed === "email") contactMethod = fromParsed;
    else if (fromText.ok) contactMethod = fromText.method;
    else return json(400, { error: fromText.ok ? "preferred contact method must be call, text, or email." : fromText.error });
    await store.storeIntake({
      id: String(input.id ?? `intake-${Date.now()}`),
      job_id: jobId,
      message_id: String(input.message_id ?? ""),
      received_at: String(input.received_at ?? new Date().toISOString()),
      raw_text,
      parsed: { ...parsed, preferred_contact: contactMethod },
      clock_started_at: input.clock_started_at == null ? null : String(input.clock_started_at),
    });
    await store.setPreferredContact({
      job_id: jobId,
      method: contactMethod,
      flagged_text_unproven: flagTextOnZeroPath(contactMethod),
      updated_at: new Date().toISOString(),
    });
    const saved = getJob(jobId);
    if (saved && saved.kind !== "demo") {
      saved.intake = stringFields({ ...parsed, preferred_contact: contactMethod });
      saved.preferredContact = contactMethod;
      if (!saved.humanJobNumber) {
        const stored = await store.listJobs();
        saved.humanJobNumber = nextHumanJobNumber([...stored.map((j) => j.human_job_number ?? ""), ...listJobRecords().map((j) => j.humanJobNumber ?? "")].filter(Boolean));
      }
      await persistJob(saved);
    }
    return json(200, await store.getIntakeByJob(jobId));
  }
  if (path === "/api/preferred-contact") {
    if (method === "GET") return json(200, (await store.getPreferredContact(jobId)) ?? {});
    const methodValue = String(input.method ?? "");
    if (methodValue !== "call" && methodValue !== "text" && methodValue !== "email") return json(400, { error: "method must be call, text, or email." });
    const prior = await store.getPreferredContact(jobId);
    const flagged = flagTextOnZeroPath(methodValue as ContactMethod) || Boolean(input.flagged_text_unproven);
    await store.setPreferredContact({
      job_id: jobId,
      method: methodValue as ContactMethod,
      flagged_text_unproven: flagged,
      updated_at: String(input.updated_at ?? new Date().toISOString()),
    });
    await startSlaClockIfSwitched(jobId, prior?.method, methodValue as ContactMethod);
    const saved = getJob(jobId);
    if (saved && saved.kind !== "demo") saved.preferredContact = methodValue;
    return json(200, await store.getPreferredContact(jobId));
  }
  if (path === "/api/contact/attempt" && method === "POST") {
    const stored = await store.getPreferredContact(jobId);
    const preferred = stored?.method ?? "call";
    if (!stored) {
      await store.setPreferredContact({
        job_id: jobId,
        method: "call",
        flagged_text_unproven: false,
        updated_at: new Date().toISOString(),
      });
    }
    const consents = await store.listConsent(jobId);
    const optIn = consents.filter((c) => c.kind === "text_opt_in").at(-1);
    const consent = optIn && optIn.who_consented && optIn.phone && optIn.words
      ? { who_consented: optIn.who_consented, phone: optIn.phone, consented_at: optIn.consented_at, method: optIn.method, words: optIn.words }
      : null;
    try {
      const allowed = assertContactAttempt({
        preferred,
        channel: String(input.channel ?? ""),
        consent,
        smsUpgraded: smsPathUpgraded(),
        customBody: typeof input.body === "string" ? input.body : undefined,
      });
      return json(200, { ok: true, recorded: true, sent: false, channel: allowed.channel });
    } catch (e) {
      return json(409, { error: (e as Error).message });
    }
  }
  if (path === "/api/consent") {
    if (method === "GET") return json(200, await store.listConsent(jobId));
    try {
      await store.storeConsent({
        id: String(input.id ?? `consent-${Date.now()}`),
        job_id: jobId,
        kind: String(input.kind ?? "text_opt_in"),
        who_consented: String(input.who_consented ?? ""),
        phone: input.phone == null ? null : String(input.phone),
        consented_at: String(input.consented_at ?? new Date().toISOString()),
        method: String(input.method ?? "written"),
        words: String(input.words ?? ""),
        payload: (input.payload && typeof input.payload === "object") ? input.payload : {},
      });
    } catch (e) {
      return json(409, { error: (e as Error).message });
    }
    return json(200, await store.listConsent(jobId));
  }
  if (path === "/api/direct-pay" || path === "/api/launch/direct-pay") {
    return handleDirectPay(store, method, input, jobId);
  }
  if (path === "/api/direct-pay/status" && method === "GET") {
    return json(200, await directPayStatus(store, jobId));
  }
  if (path === "/api/packout/advance" && method === "POST") {
    const gate = await directPayStatus(store, jobId);
    if (!gate.can_packout) return json(409, { error: gate.packout_reason || "Packout is blocked until Direct Pay is complete.", ...gate });
    return json(200, { ok: true, advanced: true, ...gate });
  }
  if (path === "/api/invoice" && method === "GET") {
    const invoice = getInvoice(jobId);
    if (!invoice) return json(404, { error: "No invoice is on file for this job." });
    return json(200, invoice);
  }
  if (path === "/api/invoice/draft" && method === "POST") {
    const gate = await directPayStatus(store, jobId);
    if (!gate.can_invoice) return json(409, { error: gate.invoice_reason || "Invoicing is blocked until Direct Pay is complete.", ...gate });
    const rec = getJob(jobId);
    const usage = Array.isArray(input.usage) ? input.usage : [];
    try {
      const draft = draftInvoice({
        jobType: rec?.jobType ?? "insurance",
        insurer: String(input.insurer ?? gate.invoice_payee?.payee ?? ""),
        insured: String(input.insured ?? ""),
        usage,
        deliverySigned: Boolean(input.delivery_signed),
        closeSigned: Boolean(input.close_signed),
      });
      await storeInvoiceDurable(jobId, { ...draft, job_id: jobId });
      return json(200, { ok: true, mock: true, ...gate.invoice_payee, ...draft });
    } catch (e) {
      return json(409, { error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (path === "/api/invoice/send" && method === "POST") {
    try {
      const sent = await recordCpaasSend(jobId, String(input.to ?? ""));
      return json(200, { ok: true, mock: true, faked: true, channel: sent.sent?.channel, to: sent.sent?.to, sent_at: sent.sent?.sent_at });
    } catch (e) {
      return json(409, { error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (path === "/api/invoice/pay" && method === "POST") {
    const fail = String(process.env.PACKOUT_SQUARE_FAIL ?? "").trim().toLowerCase() === "yes";
    try {
      const payment = await recordSquarePayment(jobId, fail);
      if (!payment.payment?.ok) return json(402, { ok: false, sandbox: true, live: false, error: payment.payment?.error ?? "Square sandbox payment failed (faked)." });
      return json(200, { ok: true, sandbox: true, live: false, at: payment.payment.at });
    } catch (e) {
      return json(409, { error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (path === "/api/direct-pay/waiver") {
    if (method === "GET") return json(200, (await store.getDirectPayWaiver(jobId)) ?? {});
    const rec = getJob(jobId);
    if (rec && directPayRequired(rec.jobType ?? "insurance")) {
      return json(409, { error: "A Direct Pay waiver cannot be used on an insurance claim." });
    }
    await store.storeDirectPayWaiver({
      id: String(input.id ?? `dpw-${Date.now()}`),
      job_id: jobId,
      decided_by: String(input.decided_by ?? ""),
      decided_at: String(input.decided_at ?? new Date().toISOString()),
      reason: String(input.reason ?? ""),
    });
    return json(200, await store.getDirectPayWaiver(jobId));
  }
  if (path === "/api/packback") {
    if (method === "GET") {
      const boxId = query.get("box_id") ?? String(input.box_id ?? "");
      const row = boxId ? await store.getPackbackBox(jobId, boxId) : null;
      if (!row) return json(404, { error: "Unknown pack-back box." });
      return json(200, row);
    }
    await store.storePackbackBox({
      id: String(input.id ?? `pb-${Date.now()}`),
      job_id: jobId,
      box_id: String(input.box_id ?? ""),
      current_status: String(input.current_status ?? "created"),
      payload: (input.payload && typeof input.payload === "object") ? input.payload : {},
    });
    return json(200, await store.getPackbackBox(jobId, String(input.box_id)));
  }
  if (path === "/api/packback/advance" && method === "POST") {
    const existingBox = await store.getPackbackBox(jobId, String(input.box_id ?? ""));
    if (!existingBox) return json(404, { error: "Unknown pack-back box." });
    const payload = existingBox.payload ?? {};
    const box: PackbackBox = {
      box_id: existingBox.box_id,
      box_label: String(payload.box_label ?? existingBox.box_id),
      paper_label_id: String(payload.paper_label_id ?? existingBox.box_id),
      room: String(payload.room ?? ""),
      item_count: Number(payload.item_count ?? 0),
      current_status: (existingBox.current_status || "at_storage") as PackbackStatus,
      advances: Array.isArray(payload.advances) ? payload.advances as PackbackBox["advances"] : [],
      delivery_signoff: (payload.delivery_signoff as PackbackBox["delivery_signoff"]) ?? null,
      close_signoff: (payload.close_signoff as PackbackBox["close_signoff"]) ?? null,
    };
    if (box.current_status === "created" as string) box.current_status = "at_storage";
    const photo = typeof input.photo === "string" ? input.photo : "";
    const gate = canAdvance(box, photo);
    if (!gate.ok) return json(409, { error: gate.reason });
    const stages = ["at_storage", "in_cleaning", "ready_for_packback", "loaded_for_return", "returned_to_room", "closed"];
    const idx = Math.max(0, stages.indexOf(box.current_status));
    const next = stages[idx + 1] ?? box.current_status;
    const advance = {
      to_status: next,
      photo,
      advanced_at: String(input.advanced_at ?? new Date().toISOString()),
      advanced_by: String(input.advanced_by ?? ""),
    };
    const nextPayload = { ...payload, advances: [...(Array.isArray(payload.advances) ? payload.advances : []), advance] };
    await store.storePackbackBox({
      id: existingBox.id,
      job_id: jobId,
      box_id: existingBox.box_id,
      current_status: next,
      payload: nextPayload,
    });
    return json(200, { ok: true, box_id: existingBox.box_id, current_status: next, advance });
  }
  if (path === "/api/packback/stage-photo" && method === "POST") {
    const photoIn = input.photo && typeof input.photo === "object" ? input.photo : {};
    const photoId = String(input.photo_id ?? photoIn.id ?? `photo-${Date.now()}`);
    const existingBox = await store.getPackbackBox(jobId, String(input.box_id ?? ""));
    if (!existingBox) return json(404, { error: "Unknown pack-back box." });
    if (!await store.getPhoto(photoId)) {
      await store.storePhoto({
        id: photoId,
        job_id: jobId,
        kind: String(photoIn.kind ?? "packback_stage"),
        photo_type: photoIn.photo_type == null ? null : String(photoIn.photo_type),
        storage_key: photoIn.storage_key == null ? null : String(photoIn.storage_key),
        content_type: photoIn.content_type == null ? "image/jpeg" : String(photoIn.content_type),
        sha256: photoIn.sha256 == null ? null : String(photoIn.sha256),
        bytes: b64Bytes(photoIn.bytes_b64),
        captured_at: photoIn.captured_at == null ? null : String(photoIn.captured_at),
        created_at: String(photoIn.created_at ?? new Date().toISOString()),
        metadata: {},
      });
    }
    await store.addPackbackStagePhoto({
      id: String(input.id ?? `pb-photo-${Date.now()}`),
      box_row_id: existingBox.id,
      stage: String(input.stage ?? ""),
      photo_id: photoId,
      advanced_at: String(input.advanced_at ?? new Date().toISOString()),
      advanced_by: input.advanced_by == null ? null : String(input.advanced_by),
    });
    return json(200, await store.getPackbackBox(jobId, existingBox.box_id));
  }
  if (path === "/api/packback/signature" && method === "POST") {
    const existingBox = await store.getPackbackBox(jobId, String(input.box_id ?? ""));
    if (!existingBox) return json(404, { error: "Unknown pack-back box." });
    const kind = String(input.kind ?? "");
    if (kind !== "delivery" && kind !== "close") return json(400, { error: "kind must be delivery or close." });
    await store.addPackbackSignature({
      id: String(input.id ?? `pb-sig-${Date.now()}`),
      box_row_id: existingBox.id,
      kind,
      signer: String(input.signer ?? ""),
      signed_at: String(input.signed_at ?? new Date().toISOString()),
      method: input.method == null ? null : String(input.method),
      status: input.status == null ? null : String(input.status),
      payload: (input.payload && typeof input.payload === "object") ? input.payload : {},
    });
    return json(200, await store.getPackbackBox(jobId, existingBox.box_id));
  }
  if (path === "/api/final-signoff") {
    if (method === "GET") return json(200, (await store.getFinalSignoff(jobId)) ?? {});
    const signers = Array.isArray(input.signers) ? input.signers as Omit<FinalSignoffSigner, "signoff_id">[] : [];
    try {
      await store.storeFinalSignoff({
        id: String(input.id ?? `fs-${Date.now()}`),
        job_id: jobId,
        status: String(input.status ?? "draft"),
        created_at: String(input.created_at ?? new Date().toISOString()),
        payload: (input.payload && typeof input.payload === "object") ? input.payload : {},
      }, signers.map((s, i) => ({
        id: String(s.id ?? `fs-s-${i}`),
        role: String(s.role ?? ""),
        name: String(s.name ?? ""),
        signed_at: String(s.signed_at ?? new Date().toISOString()),
        payload: (s.payload && typeof s.payload === "object") ? s.payload : {},
      })));
    } catch (e) {
      return json(400, { error: (e as Error).message });
    }
    return json(200, await store.getFinalSignoff(jobId));
  }
  if (path === "/api/inventory/lines") {
    if (method === "GET") return json(200, { lines: await store.listInventoryLines(jobId) });
    const lineId = String(input.line_id ?? input.id ?? "");
    if (!lineId) return json(400, { error: "line_id is required." });
    const body = (input.body && typeof input.body === "object") ? input.body : { id: lineId };
    const status = String(body.status ?? input.status ?? "draft");
    await store.upsertInventoryLine({
      id: `${jobId}:${lineId}`,
      job_id: jobId,
      line_id: lineId,
      body: { ...body, id: lineId },
      status,
      updated_at: new Date().toISOString(),
    });
    const lines = await store.listInventoryLines(jobId);
    setJobInventoryLines(jobId, lines.map((l) => ({ ...l.body, id: l.line_id, status: l.status ?? l.body.status })));
    return json(200, { lines });
  }
  return null;
}

async function handleDirectPay(store: NonNullable<ReturnType<typeof getClaimStore>>, method: string, input: Record<string, any>, jobId: string): Promise<HandleResult> {
  const rec = getJob(jobId);
  if (!rec || rec.kind === "demo") return json(404, { error: "Unknown job." });
  if (method === "GET") return json(200, (await store.getDirectPayDocument(jobId)) ?? {});
  const signers = (Array.isArray(input.signers) ? input.signers : []) as Omit<DirectPaySigner, "document_id">[];
  await store.storeDirectPayDocument({
    id: String(input.id ?? `dp-${Date.now()}`),
    job_id: jobId,
    status: String(input.status ?? "draft"),
    title: String(input.title ?? "Direct Pay Authorization"),
    version: input.version == null ? null : String(input.version),
    created_at: String(input.created_at ?? new Date().toISOString()),
    payload: (input.payload && typeof input.payload === "object") ? input.payload : {},
  }, signers.map((s, i) => ({
    id: String(s.id ?? `dp-s-${i}`),
    role: String(s.role ?? ""),
    name: String(s.name ?? ""),
    signed_at: String(s.signed_at ?? new Date().toISOString()),
    signature: (s.signature && typeof s.signature === "object") ? s.signature : {},
  })));
  rec.directPayStatus = String(input.status ?? "draft");
  return json(200, await store.getDirectPayDocument(jobId));
}

function stringFields(input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) if (typeof v === "string") out[k] = v.slice(0, 200);
  return out;
}



async function directPayStatus(store: NonNullable<ReturnType<typeof getClaimStore>>, jobId: string) {
  const rec = getJob(jobId);
  const jobType = rec?.jobType === "not_insurance" ? "not_insurance" as const : "insurance" as const;
  const doc = await store.getDirectPayDocument(jobId);
  const waiverRow = await store.getDirectPayWaiver(jobId);
  const waiver = waiverRow && waiverLogged(waiverRow) ? waiverRow : null;
  const completed = documentIsComplete(doc);
  const pack = canAdvancePackout({ jobType, documentCompleted: completed, waiver });
  const inv = canAdvanceInvoice({ jobType, documentCompleted: completed, waiver });
  const payee = invoiceAddressee({
    jobType,
    insurer: "Northwind Mutual (MOCK)",
    insured: rec?.name ?? "Insured (MOCK)",
  });
  return {
    required: directPayRequired(jobType),
    job_type: jobType,
    document_completed: completed,
    waived: Boolean(waiver),
    can_packout: pack.ok,
    can_invoice: inv.ok,
    packout_reason: pack.reason,
    invoice_reason: inv.reason,
    invoice_payee: payee,
  };
}
