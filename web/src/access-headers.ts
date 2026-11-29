import { DEFAULT_TENANT } from "./launch/store.ts";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Acting role headers for Review, Pack, and Export. Omitted when no member is stored yet. */
export function accessHeaders(): Record<string, string> {
  try {
    const tenant = localStorage.getItem("packout.launch.activeTenant") || DEFAULT_TENANT;
    const actor = readJson<string>(`packout.launch.${tenant}.acting-as`, "");
    const members = readJson<{ email: string; role: string; active?: boolean }[]>(`packout.launch.${tenant}.members`, []);
    const gov = readJson<{ roleEnforcement?: boolean }>(`packout.launch.${tenant}.government`, { roleEnforcement: true });
    const role = members.find((m) => m.email === actor && m.active !== false)?.role ?? "";
    if (!role) return {};
    return {
      "X-PackOut-Actor": String(actor),
      "X-PackOut-Role": String(role),
      "X-PackOut-Rbac": gov.roleEnforcement === false ? "false" : "true",
    };
  } catch {
    return {};
  }
}
