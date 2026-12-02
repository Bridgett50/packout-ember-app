import { jobHeaders } from "./active-job.ts";
import { accessHeaders } from "./access-headers.ts";
import { testApi, testPayload } from "./test-api.ts";

export const SIGN_IN_REQUIRED = "packout-sign-in-required";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function notifyUnauthorized(path: string, response: Response): void {
  if (response.status === 401 && !path.startsWith("/api/auth/") && typeof window !== "undefined") {
    window.dispatchEvent(new Event(SIGN_IN_REQUIRED));
  }
}

export async function get<T = any>(path: string): Promise<T> {
  const seeded = testPayload(path);
  if (seeded !== undefined) return seeded as T;
  const r = await fetch(path, { credentials: "same-origin", headers: { ...jobHeaders(), ...accessHeaders() } });
  if (!r.ok) {
    notifyUnauthorized(path, r);
    throw new ApiError(r.status, `${path}: HTTP ${r.status}`);
  }
  return r.json();
}

export async function post<T = any>(path: string, body: unknown = {}): Promise<T> {
  if (testApi.post) return testApi.post(path, body);
  const r = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...jobHeaders(), ...accessHeaders() },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  notifyUnauthorized(path, r);
  if (!r.ok) alert(data.error ?? `HTTP ${r.status}`);
  return data;
}

export async function postChecked<T>(path: string, body: unknown = {}): Promise<T> {
  if (testApi.post) return testApi.post(path, body);
  const r = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...jobHeaders(), ...accessHeaders() },
    body: JSON.stringify(body),
  });
  notifyUnauthorized(path, r);
  const data = await r.json();
  if (!r.ok) throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
  return data;
}

export async function postQuiet(path: string, body: unknown = {}): Promise<boolean> {
  const r = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...jobHeaders(), ...accessHeaders() },
    body: JSON.stringify(body),
  });
  return r.ok;
}

// Like post(), but never pops an alert: the caller reads the status and message itself.
export async function postSilent(path: string, body: unknown = {}): Promise<{ ok: boolean; status: number; data: any }> {
  const r = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}
