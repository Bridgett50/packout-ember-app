import { jobHeaders } from "./active-job.ts";
import { accessHeaders } from "./access-headers.ts";
import { testApi, testPayload } from "./test-api.ts";

export async function get<T = any>(path: string): Promise<T> {
  const seeded = testPayload(path);
  if (seeded !== undefined) return seeded as T;
  const r = await fetch(path, { credentials: "same-origin", headers: { ...jobHeaders(), ...accessHeaders() } });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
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
  if (!r.ok) alert(data.error ?? `HTTP ${r.status}`);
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
