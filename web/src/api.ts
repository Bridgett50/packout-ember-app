export async function get<T = any>(path: string): Promise<T> {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}
export async function post<T = any>(path: string): Promise<T> {
  const r = await fetch(path, { method: "POST" });
  return r.json();
}
