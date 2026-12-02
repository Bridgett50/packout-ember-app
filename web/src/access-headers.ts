import { DEFAULT_TENANT } from "./launch/store.ts";
import { DEFAULT_ACTOR, DEFAULT_MEMBERS } from "./launch/access.ts";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Acting role headers for Review, Pack, and Export. Falls back to the demo Owner when no member is stored yet.
 * When a server-issued auth session is active, return no role headers: the pe_auth cookie carries the role
 * and the browser cannot switch it with "Acting as". */
export function accessHeaders(opts?: { sessionActive?: boolean }): Record<string, string> {
  try {
    const signedIn = opts?.sessionActive
      || (typeof localStorage !== "undefined" && (localStorage.getItem("packout.auth.session") || localStorage.getItem("packout.auth.me")));
    if (signedIn) return {};
    const tenant = localStorage.getItem("packout.launch.activeTenant") || DEFAULT_TENANT;
    const actor = String(readJson<string>(`packout.launch.${tenant}.acting-as`, DEFAULT_ACTOR) || DEFAULT_ACTOR);
    const members = readJson<{ email: string; role: string; active?: boolean }[]>(`packout.launch.${tenant}.members`, DEFAULT_MEMBERS);
    const gov = readJson<{ roleEnforcement?: boolean }>(`packout.launch.${tenant}.government`, { roleEnforcement: true });
    const list = members.length ? members : DEFAULT_MEMBERS;
    const role = list.find((m) => m.email === actor && m.active !== false)?.role
      ?? list.find((m) => m.email === DEFAULT_ACTOR && m.active !== false)?.role
      ?? "";
    if (!role) return {};
    return {
      "X-PackOut-Actor": actor || DEFAULT_ACTOR,
      "X-PackOut-Role": String(role),
      "X-PackOut-Rbac": gov.roleEnforcement === false ? "false" : "true",
    };
  } catch {
    return {
      "X-PackOut-Actor": DEFAULT_ACTOR,
      "X-PackOut-Role": "Owner",
      "X-PackOut-Rbac": "true",
    };
  }
}
