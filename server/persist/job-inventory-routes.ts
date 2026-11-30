// HTTP routes for a job inventory run. Fake Ember only in tests and replay. No live Ember call, no .env file.
import { randomBytes } from "node:crypto";
import { getJob, isDemoJob, setJobSendFailed } from "../jobs.ts";
import {
  INVENTORY_MODEL,
  applyInventory,
  canCallForJob,
  fakeInventoryForPhotos,
  inventoryForJob,
  jobSendFailedFlag,
  roomPhotosForInventory,
} from "../job-inventory.ts";
import { persistInventoryLines, persistJob, persistSpend, jobSpendTotal, ledgerSpendTotal } from "./wiring.ts";
import { requiredPerm, roleAllows, roleDeniedMessage } from "../rbac.ts";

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

function rbac(path: string, method: string, headers: HeaderMap): HandleResult | null {
  const role = headerValue(headers, "x-packout-role");
  const rbacOn = headerValue(headers, "x-packout-rbac").toLowerCase() !== "false";
  const perm = requiredPerm(path, method);
  if (perm && rbacOn && !role) return json(403, { error: "Acting role is required when role checks are on." });
  if (perm && rbacOn && role && !roleAllows(role, perm)) return json(403, { error: roleDeniedMessage(role, perm) });
  return null;
}

function envFlag(name: string): boolean {
  return String(process.env[name] ?? "").trim().toLowerCase() === "yes";
}

async function recordInventorySpend(jobId: string, costUsd: number, extra: Record<string, unknown> = {}): Promise<void> {
  await persistSpend({
    id: `spend-${randomBytes(6).toString("hex")}`,
    job_id: jobId,
    recorded_at: new Date().toISOString(),
    cost_usd: costUsd,
    feature: "inventory",
    payload: { model: INVENTORY_MODEL, feature: "inventory", ...extra },
  });
}

async function runFakeInventory(jobId: string, costUsd: number, extra: Record<string, unknown> = {}) {
  const photos = roomPhotosForInventory(jobId);
  if (!photos.length) return json(409, { error: "Store at least one room photo on this job before an inventory run." });
  const items = fakeInventoryForPhotos(photos);
  applyInventory(jobId, items);
  await persistInventoryLines(jobId);
  await recordInventorySpend(jobId, costUsd, extra);
  return json(200, { ok: true, items, cost_usd: costUsd, model: INVENTORY_MODEL, photos: photos.length });
}

export async function handleJobInventoryRoutes(method: string, url: string, _body: string, headers: HeaderMap, jobId: string): Promise<HandleResult | null> {
  const path = url.split("?")[0];
  if (path !== "/api/run/inventory" && path !== "/api/live/inventory" && path !== "/api/live/clear-send-failed") return null;
  const denied = rbac(path, method, headers);
  if (denied) return denied;
  if (method !== "POST") return json(405, { error: "Use POST." });
  if (isDemoJob(jobId) || !getJob(jobId)) return json(404, { error: "Unknown job." });

  if (path === "/api/run/inventory") {
    if (process.env.PACKOUT_DATABASE_URL?.trim() || ["private", "live-demo"].includes(process.env.APP_MODE ?? "")) {
      return json(409, { error: "Simulated inventory is available only in local replay." });
    }
    if (inventoryForJob(jobId).length) return json(409, { error: "Inventory drafts already exist for this job." });
    return runFakeInventory(jobId, 0, { replay: true });
  }

  if (path === "/api/live/clear-send-failed") {
    setJobSendFailed(jobId, false);
    const job = getJob(jobId);
    if (job) await persistJob(job);
    return json(200, { ok: true, send_failed: false, job_id: jobId });
  }

  const job = getJob(jobId);
  const gate = canCallForJob({
    jobSpentUsd: await jobSpendTotal(jobId),
    nextCostUsd: 0.01,
    ledgerSpentUsd: await ledgerSpendTotal(),
    sendFailed: jobSendFailedFlag(job ?? undefined),
  });
  if (!gate.ok) return json(409, { error: gate.reason, send_failed: jobSendFailedFlag(job ?? undefined) });

  if (envFlag("PACKOUT_EMBER_FAIL")) {
    setJobSendFailed(jobId, true);
    if (job) {
      job.sendFailed = true;
      await persistJob(job);
    }
    await recordInventorySpend(jobId, 0, { send_failed: true });
    return json(502, { ok: false, error: "The inventory call failed after it was sent (send_failed). A person must clear the flag before the next live call.", send_failed: true });
  }

  if (envFlag("PACKOUT_EMBER_FAKE")) {
    return runFakeInventory(jobId, 0, { fake: true });
  }

  return json(403, { error: "Live inventory is off until Bridgett approves a live run. Replay and tests use the fake Ember client only." });
}
