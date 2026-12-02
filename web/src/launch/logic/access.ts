// Who may do what on the launch screens, in one place. Pure rules; the screens read them through ../access.ts.
// Removal always blocks. Role checks apply when "Enforce role-based access" is on (Government mode, on by default).
// Launch screens check the acting member in this browser. Review, Pack, and Export also send the acting role
// header to the server, which refuses approvals when role checks are on and the role cannot approve, or when
// the role header is missing. Until hosted sign-in is connected, the server trusts the browser-sent role.
import { PERMISSIONS, canCreateJob, type Member, type PayStatus, type Permission } from "./admin.ts";

export interface AccessContext { members: Member[]; actor: string; rbacEnforced: boolean; payStatus: PayStatus; holdPackageSend: boolean }

const PERM_LABEL: Record<Permission, string> = {
  manage_company: "manage the company", manage_users: "manage users", billing: "manage billing", approve_items: "approve items",
  send_packages: "send packages", capture: "capture photos", view: "view", create_jobs: "create jobs",
};

/** null when allowed; otherwise the plain reason shown on screen. */
export function actionBlock(ctx: AccessContext, perm: Permission): string | null {
  if (!ctx.actor.trim()) return "Pick who is acting on Users and roles.";
  const m = ctx.members.find((x) => x.email.toLowerCase() === ctx.actor.trim().toLowerCase());
  if (!m) return `${ctx.actor} is not a member of this company.`;
  if (!m.active) return `${m.email} was removed on ${m.revokedAt ?? "an earlier date"}; their access is revoked.`;
  if (ctx.rbacEnforced && !PERMISSIONS[m.role].includes(perm)) return `The ${m.role} role cannot ${PERM_LABEL[perm]}.`;
  return null;
}

/** Every package or payment-instructions send checks the acting user and the Project home hold. */
export function packageSendBlock(ctx: AccessContext): string | null {
  return actionBlock(ctx, "send_packages") ?? (ctx.holdPackageSend ? "Package send is on hold (Project home). Release the hold to send." : null);
}

export interface JobRecord { id: string; name: string; createdAt: string; createdBy: string }

export function jobNameSaved(name: string): { name: string; shortened: boolean } {
  const trimmed = name.trim();
  if (trimmed.length <= 120) return { name: trimmed, shortened: false };
  return { name: trimmed.slice(0, 120), shortened: true };
}

export function nextJobId(jobs: JobRecord[], now = Date.now()): string {
  const used = new Set(jobs.map((j) => j.id));
  let n = 1;
  while (used.has(`job-${n}`)) n += 1;
  return `job-${n}-${now.toString(36)}`;
}

/** New jobs need an active plan and a member allowed to create jobs. Existing jobs can always be exported. */
export function createJob(jobs: JobRecord[], name: string, ctx: AccessContext, at: string, id?: string): JobRecord[] {
  const pay = canCreateJob(ctx.payStatus);
  if (!pay.ok) throw new Error(pay.reason);
  const block = actionBlock(ctx, "create_jobs");
  if (block) throw new Error(block);
  const saved = jobNameSaved(name);
  if (!saved.name) throw new Error("Name the job.");
  return [...jobs, { id: id ?? nextJobId(jobs), name: saved.name, createdAt: at, createdBy: ctx.actor.trim().toLowerCase() }];
}

/** The approve buttons on screens 2 and 11 only log an approval; the app never sends the email. */
export const APPROVE_LABEL = "Approve (you send the email yourself)";

/** Hold / Release on screens 2 and 11 flips the same company hold as the Project home checkbox. */
export function holdChange(current: boolean, by: string, at: string): { hold: boolean; entry: { at: string; action: string } } {
  const who = by.trim() || "unknown";
  return current
    ? { hold: false, entry: { at, action: `hold released by ${who}` } }
    : { hold: true, entry: { at, action: `hold on: package send blocked by ${who} until released` } };
}
