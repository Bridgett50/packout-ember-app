// Company admin: 30 (Tenant signup + company switcher), 31 (Subscription and billing), 32 (Users and roles),
// 35 (Legal hold), 36 (Sender setup), 39 (Cancellation and export), 40 (Support).
import { useState } from "react";
import { get } from "../../api.ts";
import { Card, Check, Errors, Honest, Kpis, Ok, Page, Select, Status, Text, download } from "../kit.tsx";
import { useJob, useTenantProfile, todayCT } from "../job.ts";
import { DEMO_JOB_ID, useActiveJob } from "../../active-job.ts";
import { DEFAULT_TENANT, activeTenant, readPlatform, setActiveTenant, useLaunch, useTenant, writePlatform, writeStore, nowCentral } from "../store.ts";
import {
  DEFAULT_SUPPORT,
  EXPORT_WINDOW_DAYS, LEAVING_ALSO_DOWNLOAD, LEAVING_EXPORT_LABEL, LEGAL_DOCS, leavingExport, PERMISSIONS, ROLES, canCreateJob, canDeleteAccount, deletionBlocked, exportDaysLeft, invite, placeHold,
  ownerMembers, releaseHold, removeUser, signupErrors, slugId, startCancellation, supportGaps,
  type Cancellation, type Hold, type Member, type PayStatus, type Role, type SupportInfo, type Tenant,
} from "../logic/admin.ts";
import { DEFAULT_ACTOR, DEFAULT_MEMBERS, DEFAULT_SUBSCRIPTION, type Subscription } from "../access.ts";
import { domainOf, senderDnsStatus, senderDomainProblem, type DnsResult } from "../logic/billing.ts";

const DEMO_TENANT_RECORD: Tenant = { id: DEFAULT_TENANT, legalName: "Harbor Lane Restoration LLC (MOCK)", dba: "Harbor Lane Restoration (MOCK)", businessEmail: "owner@harborlane.example", emailConfirmed: true, states: ["MS"], licenses: "Sample only", acceptances: LEGAL_DOCS.map((d) => ({ doc: d.id, version: d.version, at: "demo" })), createdAt: "demo" };
export function tenants(): Tenant[] { return readPlatform<Tenant[]>("tenants", [DEMO_TENANT_RECORD]); }

export function CompanySwitcher() {
  const current = useTenant();
  const list = tenants();
  return (
    <label className="launch-switch">
      <span className="small muted">Company</span>
      <select className="field-input" value={current} onChange={(e) => setActiveTenant(e.target.value)}>
        {list.map((t) => <option key={t.id} value={t.id}>{t.dba || t.legalName}</option>)}
      </select>
    </label>
  );
}

export function SignupScreen() {
  const [t, setT] = useState({ legalName: "", dba: "", businessEmail: "", emailConfirmed: false, states: [] as string[], licenses: "", acceptances: [] as Tenant["acceptances"] });
  const [err, setErr] = useState<string[]>([]);
  const [created, setCreated] = useState("");
  const current = useTenant();
  const list = tenants();
  return (
    <Page id={30} title="Tenant signup" desc="Onboards a new packout or restoration company into its own empty workspace, with logged acceptance of each legal document version." gate="Company admin">
      <Honest works="Company creation with an isolated workspace (separate storage per company), legal acceptance log, and a company switcher." notYet="Mailbox code verification and hosted multi-company database; workspaces live in this browser for now. Legal documents are drafts." />
      <Card title="Companies in this workspace">
        <ul className="launch-rows">{list.map((x) => <li key={x.id}><span><strong>{x.dba || x.legalName}</strong> · {x.businessEmail} · {x.states.join(", ")}</span>{x.id === current ? <span className="badge badge-success">Active</span> : <button type="button" className="btn btn-sm" onClick={() => setActiveTenant(x.id)}>Switch</button>}</li>)}</ul>
      </Card>
      <Card title="New company">
        <div className="launch-form">
          <Text label="Company legal name" value={t.legalName} onChange={(v) => setT({ ...t, legalName: v })} required />
          <Text label="DBA / brand name" value={t.dba} onChange={(v) => setT({ ...t, dba: v })} />
          <Text label="Business email" type="email" value={t.businessEmail} onChange={(v) => setT({ ...t, businessEmail: v })} required />
          <Text label="Operating states (codes, comma separated)" value={t.states.join(", ")} onChange={(v) => setT({ ...t, states: v.toUpperCase().split(",").map((s) => s.trim()).filter(Boolean) })} />
          <Text label="Contractor license or registration numbers" value={t.licenses} onChange={(v) => setT({ ...t, licenses: v })} />
        </div>
        <Check label="I confirm I control this business mailbox (no email code is sent yet)" checked={t.emailConfirmed} onChange={(v) => setT({ ...t, emailConfirmed: v })} />
        {LEGAL_DOCS.map((d) => <Check key={d.id} label={`I accept the ${d.label} (${d.version})`} checked={t.acceptances.some((a) => a.doc === d.id)} onChange={(v) => setT({ ...t, acceptances: v ? [...t.acceptances.filter((a) => a.doc !== d.id), { doc: d.id, version: d.version, at: nowCentral() }] : t.acceptances.filter((a) => a.doc !== d.id) })} />)}
        <Errors list={err} />
        {created && <Ok>Created {created}. It is now the active company and you are its Owner. It starts empty; switched to it.</Ok>}
        <button type="button" className="btn btn-primary" onClick={() => {
          const e = signupErrors(t, list.map((x) => x.id));
          setErr(e);
          if (e.length) return;
          const rec: Tenant = { ...t, id: slugId(t.legalName), createdAt: nowCentral() };
          const owner = rec.businessEmail.trim().toLowerCase();
          writeStore("members", ownerMembers(owner), rec.id);
          writeStore("acting-as", owner, rec.id);
          writeStore("subscription", DEFAULT_SUBSCRIPTION, rec.id);
          writePlatform("tenants", [...list, rec]);
          setActiveTenant(rec.id);
          setCreated(rec.dba || rec.legalName);
        }}>Create company</button>
      </Card>
    </Page>
  );
}

export function BillingScreen() {
  const [plan, setPlan] = useLaunch<Subscription>("subscription", DEFAULT_SUBSCRIPTION);
  const gate = canCreateJob(plan.status);
  return (
    <Page id={31} title="Subscription and billing" desc="The company's PackOut subscription. A failed payment blocks new jobs but never blocks exporting existing jobs." gate="Company admin">
      <Honest works="Plan and payment status. Create job on Project home (24) reads this status and is refused while payment has failed or no plan is active; exporting existing jobs is never blocked." notYet="Live card billing through the Loving Grace Square account; plan prices are set by Bridgett and not shown here. A Starter MOCK trial is the default so Create job works; it is not a live charge. Set payment to Failed or No plan to block new jobs." />
      <Kpis items={[{ label: "Plan", value: plan.plan || "None" }, { label: "Payment", value: plan.status }, { label: "New jobs", value: gate.ok ? "Allowed" : "Blocked" }, { label: "Export existing jobs", value: "Always allowed" }]} />
      <Card title="Manage plan">
        <div className="launch-form">
          <Select label="Plan" value={plan.plan} onChange={(v) => setPlan({ ...plan, plan: v })} options={[{ value: "", label: "Choose…" }, { value: "Starter", label: "Starter" }, { value: "Team", label: "Team" }, { value: "Enterprise", label: "Enterprise" }]} />
          <Select<PayStatus> label="Payment status (manual stand-in until Square is connected)" value={plan.status} onChange={(v) => setPlan({ ...plan, status: v, receipts: [...plan.receipts, { at: nowCentral(), note: `status set to ${v} (manual test)` }] })} options={[{ value: "none", label: "No plan" }, { value: "active", label: "Active" }, { value: "failed", label: "Failed" }]} />
        </div>
        {!gate.ok && <Errors list={[gate.reason]} />}
      </Card>
      <Card title="Receipts"><ul className="launch-log">{plan.receipts.length ? plan.receipts.map((r, i) => <li key={i}>{r.at} · {r.note}</li>) : <li>No receipts yet.</li>}</ul></Card>
    </Page>
  );
}

export function UsersScreen() {
  const [members, setMembers] = useLaunch<Member[]>("members", DEFAULT_MEMBERS);
  const [actor, setActor] = useLaunch<string>("acting-as", DEFAULT_ACTOR);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("Crew");
  const [err, setErr] = useState<string[]>([]);
  return (
    <Page id={32} title="Users and roles" desc="Per-company roles. Removing someone blocks them at once from the launch actions that check access: company signatures, package and payment-instruction sends, live links, the upload queue, and new jobs." gate="Company admin">
      <Honest works="Invite, role permissions, Owner protections, and immediate removal. With PACKOUT_REQUIRE_AUTH, Review, Pack, Export, and share use a server-issued session; the browser cannot switch roles with 'Acting as'." notYet="Email one-time codes wait until the PR 4 mailer is connected. until hosted sign-in is connected on a deployment without PACKOUT_REQUIRE_AUTH, 'Acting as' still sends a role header and the server trusts it." />
      <Card title="Acting as">
        <Select label="Member" value={actor} onChange={setActor} options={members.filter((m) => m.active).map((m) => ({ value: m.email, label: `${m.email} (${m.role})` }))} />
      </Card>
      <Card title="Invite user">
        <div className="launch-form">
          <Text label="Email" value={email} onChange={setEmail} type="email" />
          <Select<Role> label="Role" value={role} onChange={setRole} options={ROLES.map((r) => ({ value: r, label: r }))} />
        </div>
        <Errors list={err} />
        <button type="button" className="btn btn-primary" onClick={() => { try { setMembers(invite(members, actor, email, role)); setEmail(""); setErr([]); } catch (e) { setErr([(e as Error).message]); } }}>Invite user</button>
      </Card>
      <Card title="Members">
        <ul className="launch-rows">{members.map((m) => <li key={m.email + m.revokedAt}><span>{m.email} · <strong>{m.role}</strong>{m.revokedAt ? ` · access revoked ${m.revokedAt}` : ""}</span>{m.active ? <button type="button" className="btn btn-sm btn-danger-soft" onClick={() => { try { setMembers(removeUser(members, actor, m.email, nowCentral())); setErr([]); } catch (e) { setErr([(e as Error).message]); } }}>Remove user</button> : <span className="badge badge-neutral">Removed</span>}</li>)}</ul>
      </Card>
      <Card title="Roles"><ul className="launch-rows">{ROLES.map((r) => <li key={r}><strong>{r}</strong><span className="small muted">{PERMISSIONS[r].join(", ").replace(/_/g, " ")}</span></li>)}</ul></Card>
    </Page>
  );
}

export function LegalHoldScreen() {
  const activeJob = useActiveJob();
  const { header } = useJob();
  const jobId = activeJob === DEMO_JOB_ID ? "demo-job" : activeJob;
  const jobLabel = activeJob === DEMO_JOB_ID ? "Demo job (MOCK)" : `${header?.insured_name ?? activeJob} (MOCK)`;
  const [holds, setHolds] = useLaunch<Hold[]>("legal-holds", [{ jobId, onHold: false, reason: "", effective: "", history: [] }]);
  const [reason, setReason] = useState("");
  const [eff, setEff] = useState(todayCT());
  const [by, setBy] = useState("");
  const [err, setErr] = useState<string[]>([]);
  const h = holds.find((x) => x.jobId === jobId) ?? { jobId, onHold: false, reason: "", effective: "", history: [] };
  const save = (n: Hold) => setHolds(holds.some((x) => x.jobId === jobId) ? holds.map((x) => (x.jobId === jobId ? n : x)) : [...holds, n]);
  return (
    <Page id={35} title="Legal hold and retention" desc="A hold stops any user, retention rule, or cancellation from deleting or purging a job's records. Auto-purge is off by default." gate="Company admin">
      <Honest works="Place and release holds with reasons and history; deletion checks on Leaving honor every hold." />
      <Kpis items={[{ label: "Job", value: jobLabel }, { label: "Hold", value: h.onHold ? "On hold" : "Released" }, { label: "Auto-purge", value: "Off" }]} />
      <Card title={h.onHold ? "Release hold" : "Place hold"}>
        <div className="launch-form">
          <Text label="Reason" value={reason} onChange={setReason} />
          {!h.onHold && <Text label="Effective date" type="date" value={eff} onChange={setEff} />}
          <Text label="Your name" value={by} onChange={setBy} />
        </div>
        <Errors list={err} />
        <button type="button" className="btn btn-primary" onClick={() => { try { save(h.onHold ? releaseHold(h, by, nowCentral(), reason) : placeHold(h, reason, eff, by, nowCentral())); setReason(""); setErr([]); } catch (e) { setErr([(e as Error).message]); } }}>{h.onHold ? "Release" : "Place hold"}</button>
        {deletionBlocked(holds, jobId) && <p className="small">{deletionBlocked(holds, jobId)}</p>}
      </Card>
      {h.history.length > 0 && <Card title="History"><ul className="launch-log">{h.history.map((x, i) => <li key={i}>{x.at} · {x.action} by {x.by} · {x.reason}</li>)}</ul></Card>}
    </Page>
  );
}

export function SenderScreen() {
  const [tenant, setTenant] = useTenantProfile();
  const [selector, setSelector] = useState("google");
  const [dns, setDns] = useState<DnsResult | null>(null);
  const [owner, setOwner] = useState(false);
  const [busy, setBusy] = useState(false);
  const problem = tenant.sender_email ? senderDomainProblem(tenant.sender_email) : "Enter your business email.";
  const status = dns ? senderDnsStatus(dns) : null;
  return (
    <Page id={36} title="Sender setup" desc="Claim mail goes only from your company's verified business address. Unverified companies cannot send claim mail, and there is no fallback to the Loving Grace address." gate="Company admin">
      <Honest works="Live DNS lookup of SPF, DKIM, and DMARC for your domain, plus payee name and mailing address." notYet="Mailbox ownership code by email needs a mail provider; you confirm ownership yourself below." />
      <Card title="Company payee">
        <div className="launch-form">
          <Text label="Legal payee name" value={tenant.legal_name} onChange={(v) => setTenant({ ...tenant, legal_name: v })} />
          <Text label="Mailing address" value={tenant.mailing_address} onChange={(v) => setTenant({ ...tenant, mailing_address: v })} />
        </div>
      </Card>
      <Card title="Claim mail sender" actions={<Status ok={tenant.sender_verified} yes="Verified" no="Blocked" />}>
        <div className="launch-form">
          <Text label="Business email" type="email" value={tenant.sender_email} onChange={(v) => setTenant({ ...tenant, sender_email: v, sender_verified: false })} />
          <Text label="DKIM selector (from your email provider)" value={selector} onChange={setSelector} />
        </div>
        {problem && <Errors list={[problem]} />}
        <button type="button" className="btn" disabled={Boolean(problem) || busy} onClick={async () => {
          setBusy(true);
          try { setDns(await get<DnsResult>(`/api/launch/sender-dns?domain=${encodeURIComponent(domainOf(tenant.sender_email) ?? "")}&selector=${encodeURIComponent(selector)}`)); } catch (e) { setDns({ spf: null, dkim: null, dmarc: null, error: String(e) }); } finally { setBusy(false); }
        }}>{busy ? "Checking…" : "Verify address"}</button>
        {status && <ul className="launch-checklist"><li><Status ok={Boolean(dns?.spf)} yes="SPF found" no="No SPF" /> {dns?.spf ?? ""}</li><li><Status ok={Boolean(dns?.dkim)} yes="DKIM found" no="No DKIM" /> selector {selector}</li><li><Status ok={Boolean(dns?.dmarc)} yes="DMARC found" no="No DMARC" /> {dns?.dmarc ?? "recommended"}</li>{status.notes.map((n) => <li key={n} className="small">{n}</li>)}</ul>}
        <Check label="I confirm I own and can send from this mailbox" checked={owner} onChange={setOwner} />
        <button type="button" className="btn btn-primary" disabled={!status?.ok || !owner || Boolean(problem)} onClick={() => setTenant({ ...tenant, sender_verified: true })}>Mark verified</button>
        <p className="small muted">Platform notices (billing, signup, security, support) come from the Loving Grace platform address. It never sends claim mail.</p>
      </Card>
    </Page>
  );
}

export function LeavingScreen() {
  const [c, setC] = useLaunch<Cancellation | null>("cancellation", null);
  const [holds] = useLaunch<Hold[]>("legal-holds", []);
  const [msg, setMsg] = useState("");
  const today = todayCT();
  const block = canDeleteAccount(c, today, holds);
  return (
    <Page id={39} title="Cancellation and export" desc={`At least ${EXPORT_WINDOW_DAYS} days to export everything after cancelling. Records under legal hold are never deleted.`} gate="Company admin">
      <Honest works="Export window countdown, one JSON file of this company's saved launch-screen form data, and a deletion gate that honors the window and legal holds." notYet="A single bundle of every file (spreadsheets, PDFs, photos) is not built; download those from the screens listed below." />
      <Kpis items={[{ label: "Export window", value: c ? `${exportDaysLeft(c, today)} days left` : "Not started" }, { label: "Window ends", value: c?.windowEnds ?? "—" }, { label: "Jobs on hold", value: holds.filter((h) => h.onHold).length }]} />
      <Card title="What you should also download from Export and the signing screens"><ul className="launch-list">{LEAVING_ALSO_DOWNLOAD.map((b) => <li key={b}>{b}</li>)}</ul></Card>
      <div className="launch-actions">
        <button type="button" className="btn btn-primary" onClick={() => {
          if (!c) setC(startCancellation(today));
          const entries: [string, string][] = [];
          for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; entries.push([k, localStorage.getItem(k) ?? ""]); }
          download(`packout-export-${activeTenant()}.json`, JSON.stringify(leavingExport(entries, activeTenant(), nowCentral()), null, 2), "application/json");
        }}>{LEAVING_EXPORT_LABEL}</button>
        <button type="button" className="btn btn-danger-soft" onClick={() => setMsg(block ?? "Deletion would be allowed now. Contact support to complete it; PackOut never deletes automatically.")}>Request deletion</button>
      </div>
      {msg && <p className="launch-note">{msg}</p>}
      <p className="small muted">The inventory CSV, contents workbook, and Product Links report stay available on the Export screen during the window.</p>
    </Page>
  );
}

export function SupportScreen() {
  const [s, setS] = useLaunch<SupportInfo>("support", DEFAULT_SUPPORT);
  const [incident, setIncident] = useLaunch<{ at: string; text: string }[]>("incidents", []);
  const [text, setText] = useState("");
  const gaps = supportGaps(s);
  return (
    <Page id={40} title="Support and incident contact" desc="Named support owner, published hours, security incident contact, and a backup delivery path when email fails." gate="Company admin">
      <Honest works="Support card with gaps shown, and a dated incident log." notYet="Support hours, a security incident email, and a backup delivery path are not published yet." />
      <Card title="Support details">
        <div className="launch-form">
          <Text label="Support owner" value={s.owner} onChange={(v) => setS({ ...s, owner: v })} />
          <Text label="Support hours" value={s.hours} onChange={(v) => setS({ ...s, hours: v })} placeholder="Mon–Fri 9 AM–5 PM CT" />
          <Text label="Security incident email" value={s.incidentEmail} onChange={(v) => setS({ ...s, incidentEmail: v })} />
          <Text label="Backup delivery path when email fails" value={s.backupPath} onChange={(v) => setS({ ...s, backupPath: v })} placeholder="Printed packet by courier" />
        </div>
        <Errors list={gaps} />
        {s.incidentEmail && !gaps.some((g) => g.includes("incident")) && <a className="btn btn-sm" href={`mailto:${s.incidentEmail}`}>Contact support</a>}
      </Card>
      <Card title="Report incident">
        <Text label="What happened" value={text} onChange={setText} area />
        <button type="button" className="btn btn-primary" disabled={text.trim().length < 5} onClick={() => { setIncident([...incident, { at: nowCentral(), text: text.trim() }]); setText(""); }}>Report incident</button>
        {incident.length > 0 && <ul className="launch-log">{incident.map((i, k) => <li key={k}>{i.at} · {i.text}</li>)}</ul>}
      </Card>
    </Page>
  );
}
