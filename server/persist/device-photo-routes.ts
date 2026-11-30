// HTTP routes for storing and listing device photos. No live Ember call.
import { getClaimStore } from "./wiring.ts";
import { getJob, jobNeedsRooms, recordJobRoomPhoto } from "../jobs.ts";
import { requiredPerm, roleAllows, roleDeniedMessage } from "../rbac.ts";
import { ingestDevicePhoto } from "../device-photos.ts";
import { exteriorSnapshot } from "../job-exterior.ts";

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

function photoView(row: { id: string; job_id: string; kind: string; photo_type: string | null; sha256: string | null; content_type: string | null; captured_at: string | null; metadata: Record<string, unknown> }) {
  return {
    id: row.id,
    job_id: row.job_id,
    kind: row.kind,
    photo_type: row.photo_type,
    room: row.metadata.room ?? null,
    sha256: row.sha256,
    content_type: row.content_type,
    captured_at: row.captured_at,
    url: `/api/job/photos/${row.id}`,
  };
}

export async function handleDevicePhotoRoutes(method: string, url: string, body: string, headers: HeaderMap, jobId: string): Promise<HandleResult | null> {
  const path = url.split("?")[0];
  if (path !== "/api/job/photos" && !path.startsWith("/api/job/photos/")) return null;
  const store = getClaimStore();
  if (!store) return json(503, { error: "A data directory is required to store device photos." });
  const denied = rbac(path, method, headers);
  if (denied) return denied;
  const job = getJob(jobId);
  if (!job || job.kind === "demo") return json(404, { error: "Unknown job." });

  if (path.startsWith("/api/job/photos/") && method === "GET") {
    const id = path.slice("/api/job/photos/".length);
    const row = await store.getPhoto(id);
    if (!row || row.job_id !== jobId) return json(404, { error: "Unknown photo." });
    return json(200, { ...photoView(row), sha256: row.sha256, bytes_base64: row.bytes ? Buffer.from(row.bytes).toString("base64") : null });
  }

  if (path === "/api/job/photos" && method === "GET") {
    const rows = await store.listPhotosByJob(jobId);
    const photos = rows.map(photoView);
    const rooms: Record<string, typeof photos> = {};
    for (const p of photos) {
      const room = String(p.room ?? "Room");
      rooms[room] = rooms[room] ?? [];
      rooms[room].push(p);
    }
    return json(200, { photos, rooms });
  }

  if (path === "/api/job/photos" && method === "POST") {
    const parsed = parseJson(body);
    if (!parsed.ok) return parsed.result;
    const kind = String(parsed.value.kind ?? "room");
    const room = String(parsed.value.room ?? "").trim();
    if (kind === "room") {
      const gate = exteriorSnapshot(jobId);
      if (!gate.complete) return json(409, { error: "Room photos can be added after the exterior gate is complete." });
      if (!room) return json(400, { error: "A room name is required." });
      if (jobNeedsRooms(jobId)) return json(409, { error: "This job needs rooms in scope before room photos can be added." });
      const scoped = getJob(jobId)?.roomsInScope ?? [];
      if (!scoped.includes(room)) return json(409, { error: "That room is not in scope." });
    }
    const raw = String(parsed.value.data_base64 ?? "");
    let bytes: Buffer;
    try { bytes = Buffer.from(raw, "base64"); } catch { return json(400, { error: "data_base64 is not valid." }); }
    const ingested = await ingestDevicePhoto({
      bytes,
      contentType: String(parsed.value.content_type ?? "image/jpeg"),
      filename: String(parsed.value.filename ?? "photo.jpg"),
    });
    if (!ingested.ok) return json(400, { error: String(ingested.error ?? "The photo was refused.") });
    const storedBytes: Uint8Array = ingested.bytes;
    const storedType: string = ingested.contentType;
    const storedSha: string = ingested.fingerprint;
    const id = String(parsed.value.id ?? `photo-${Date.now()}`);
    const captured_at = String(parsed.value.captured_at ?? new Date().toISOString());
    await store.storePhoto({
      id,
      job_id: jobId,
      kind,
      photo_type: parsed.value.photo_type == null ? null : String(parsed.value.photo_type),
      storage_key: id,
      content_type: storedType,
      sha256: storedSha,
      bytes: storedBytes,
      captured_at,
      created_at: new Date().toISOString(),
      metadata: { room, width: ingested.width, height: ingested.height, filename: String(parsed.value.filename ?? "") },
    });
    if (kind === "room") {
      recordJobRoomPhoto(jobId, { id, room, sha256: storedSha, url: `/api/job/photos/${id}`, captured_at });
    }
    return json(200, { id, sha256: storedSha, content_type: storedType, room, url: `/api/job/photos/${id}` });
  }

  return json(404, { error: "not found" });
}
