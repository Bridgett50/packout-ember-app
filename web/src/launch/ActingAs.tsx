import { useLaunch } from "./store.ts";
import { DEFAULT_ACTOR, DEFAULT_MEMBERS, useAccess } from "./access.ts";
import type { Member } from "./logic/admin.ts";

/** Compact acting-member picker so a person can switch role without leaving the current screen. */
export function ActingAs() {
  const [actor, setActor] = useLaunch<string>("acting-as", DEFAULT_ACTOR);
  const [members] = useLaunch<Member[]>("members", DEFAULT_MEMBERS);
  const access = useAccess();
  const active = members.filter((m) => m.active);
  const current = active.find((m) => m.email === actor);
  if (active.length === 0) return null;
  return (
    <label className="acting-as">
      <span className="acting-as-label">Acting as</span>
      <select
        className="field-input"
        value={actor}
        onChange={(e) => setActor(e.target.value)}
        aria-label="Acting as"
      >
        {active.map((m) => (
          <option key={m.email} value={m.email}>{m.email} ({m.role})</option>
        ))}
      </select>
      {current ? <span className="muted small">{current.role}{access.rbacEnforced ? "" : " · role checks off"}</span> : null}
    </label>
  );
}
