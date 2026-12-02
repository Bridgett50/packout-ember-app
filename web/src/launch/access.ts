// Reads who is acting, their role, the role-check switch, the plan status, and the package-send hold for the
// active company, so every gated launch action asks the same rules (logic/access.ts).
import { useLaunch } from "./store.ts";
import type { Member, PayStatus } from "./logic/admin.ts";
import type { GovMode } from "./logic/programs.ts";
import type { AccessContext } from "./logic/access.ts";
import { useWorkspaceSession } from "../workspace-session.ts";

export const DEFAULT_MEMBERS: Member[] = [{ email: "owner@harborlane.example", role: "Owner", active: true, revokedAt: null }];
export const DEFAULT_ACTOR = "owner@harborlane.example";
export const DEFAULT_GOV: GovMode = { roleEnforcement: true, retentionScheduleName: "", federalRecords: false, naraReference: "", notes: "" };
export interface Subscription { plan: string; status: PayStatus; receipts: { at: string; note: string }[] }
export const DEFAULT_SUBSCRIPTION: Subscription = { plan: "Starter", status: "active", receipts: [{ at: "demo", note: "Starter MOCK trial (sample). Not a live charge." }] };

export function useAccess(): AccessContext {
  const session = useWorkspaceSession();
  const [members] = useLaunch<Member[]>("members", DEFAULT_MEMBERS);
  const [actor] = useLaunch<string>("acting-as", DEFAULT_ACTOR);
  const [gov] = useLaunch<GovMode>("government", DEFAULT_GOV);
  const [plan] = useLaunch<Subscription>("subscription", DEFAULT_SUBSCRIPTION);
  const [hold] = useLaunch<boolean>("hold-package-send", false);
  if (session) {
    return {
      members: [{ email: session.email, role: session.role, active: true, revokedAt: null }],
      actor: session.email,
      rbacEnforced: true,
      payStatus: plan.status ?? "none",
      holdPackageSend: hold,
    };
  }
  return { members, actor, rbacEnforced: gov.roleEnforcement !== false, payStatus: plan.status ?? "none", holdPackageSend: hold };
}
