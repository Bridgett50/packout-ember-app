import { jobHeaders } from "./active-job.ts";

export async function get<T = any>(path: string): Promise<T> {
  const r = await fetch(path, { credentials: "same-origin", headers: jobHeaders() });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

export async function post<T = any>(path: string, body: unknown = {}): Promise<T> {
  const r = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...jobHeaders() },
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
    headers: { "Content-Type": "application/json", ...jobHeaders() },
    body: JSON.stringify(body),
  });
  return r.ok;
}
