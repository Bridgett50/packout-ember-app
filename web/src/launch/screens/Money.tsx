// Screens 37 (Company rate card), 34 (Rules profiles), 4 (Invoice: both totals), 19 (Pack-back options),
// 15 (Payment follow-up).
import { useState } from "react";
import { Card, Check, Errors, Honest, Kpis, Ok, Page, Select, Status, Text, download } from "../kit.tsx";
import { useJob, useTenantProfile, todayCT } from "../job.ts";
import { useLaunch, nowCentral } from "../store.ts";
import {
  DEMO_PROFILES, DEMO_RATE_CARD, PROFILE_STATUS_LABEL, RATE_GROUP_LABEL, RETURN_MODE_LABEL, attachProfile, bothTotals, dueToday, editRate, followTransition,
  followUpErrors, returnOptionErrors, returnUsage, schedule, validateProfile,
  type Attachment, type FollowUp, type RateCard, type RateGroup, type ReturnMode, type ReturnOption, type RulesProfile, type Usage,
} from "../logic/billing.ts";
import { usd } from "../logic/money.ts";

export function useRates() { return useLaunch<RateCard>("rate-card", DEMO_RATE_CARD); }
export function useProfiles() { return useLaunch<RulesProfile[]>("profiles", DEMO_PROFILES); }
export function useAttachment() { return useLaunch<Attachment | null>("profile-attachment", null); }
export const DEFAULT_USAGE: Usage[] = [
  { lineId: "lab-packout", qty: 14 }, { lineId: "mat-box-md", qty: 32 }, { lineId: "mat-box-lg", qty: 12 }, { lineId: "mat-wrap", qty: 44 },
  { lineId: "tr-van", qty: 1 }, { lineId: "st-vault", qty: 30 },
];
export function useUsage() { return useLaunch<Usage[]>("job-usage", DEFAULT_USAGE); }

export function RateCardScreen() {
  const [card, setCard] = useRates();
  const [by, setBy] = useState("");
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const groups = Object.keys(RATE_GROUP_LABEL) as RateGroup[];
  return (
    <Page id={37} title="Company rate card" desc="Your own rates for labor, boxes and materials, transport, and storage. Changing these never changes a carrier or program profile total." gate="Billing">
      <Honest works="Versioned rates with a who-changed-what audit log. Starting rates are made-up examples; enter your own." />
      <Card title={`Rates · version ${card.version}`} actions={<button type="button" className="btn btn-sm" onClick={() => setShowHistory(!showHistory)}>History ({card.audit.length})</button>}>
        <div className="launch-form"><Text label="Your name (for the change log)" value={by} onChange={setBy} required /></div>
        {groups.map((g) => (
          <div key={g} className="launch-group">
            <h3 className="launch-sub">{RATE_GROUP_LABEL[g]}</h3>
            <ul className="launch-rows">{card.lines.filter((l) => l.group === g).map((l) => (
              <li key={l.id}><span>{l.name} <span className="muted small">per {l.unit}</span></span>
                <input className="field-input launch-num" aria-label={`${l.name} rate`} value={edit[l.id] ?? (l.rateCents / 100).toFixed(2)} onChange={(e) => setEdit({ ...edit, [l.id]: e.target.value })} />
                <button type="button" className="btn btn-sm" onClick={() => { try { setCard(editRate(card, l.id, edit[l.id] ?? (l.rateCents / 100).toFixed(2), by, nowCentral())); setErr([]); const n = { ...edit }; delete n[l.id]; setEdit(n); } catch (e) { setErr([(e as Error).message]); } }}>Save</button></li>
            ))}</ul>
          </div>
        ))}
        <Errors list={err} />
        {showHistory && <ul className="launch-log">{card.audit.length === 0 ? <li>No changes yet.</li> : card.audit.map((a, i) => <li key={i}>{a.at} · {a.by} changed {a.lineId} {a.field} ${a.from} → ${a.to}</li>)}</ul>}
      </Card>
    </Page>
  );
}

export function ProfilesScreen() {
  const [profiles, setProfiles] = useProfiles();
  const [att, setAtt] = useAttachment();
  const [rates] = useRates();
  const [by, setBy] = useState("");
  const [ack, setAck] = useState(false);
  const [err, setErr] = useState<string[]>([]);
  const [draft, setDraft] = useState<RulesProfile>({ id: "", name: "", status: "tenant", sourceRef: "", requiredDocs: [], rates: {} });
  return (
    <Page id={34} title="Rules-profile admin" desc="Official, tenant-authored, and unverified-sample carrier or program profiles. A person must attach a profile to a job; it never applies on its own." gate="Billing">
      <Honest works="Profile list with status badges, copy, create, and a human-only attach step with a sample acknowledgment." notYet="No official carrier profile is loaded; official status requires a source register link." />
      <Card title="Attach to this job">
        <div className="launch-form"><Text label="Attached by" value={by} onChange={setBy} required /></div>
        <Check label="I understand a sample profile is unverified and made-up." checked={ack} onChange={setAck} />
        <Errors list={err} />
        {att ? <p>Attached: <strong>{profiles.find((p) => p.id === att.profileId)?.name ?? att.profileId}</strong> by {att.attachedBy} · {att.at} <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAtt(null)}>Detach</button></p> : <p className="muted">No profile attached. Only the company rate-card total is produced.</p>}
      </Card>
      {profiles.map((p) => (
        <Card key={p.id} title={p.name} actions={<span className={`badge ${p.status === "official" ? "badge-success" : p.status === "sample" ? "badge-warn" : "badge-teal"}`}>{PROFILE_STATUS_LABEL[p.status]}</span>}>
          <p className="small">Source: {p.sourceRef || "none"}</p>
          <p className="small">Required documents: {p.requiredDocs.join(", ") || "none listed"}</p>
          <p className="small">Unit mapping: {Object.entries(p.rates).map(([k, v]) => `${rates.lines.find((l) => l.id === k)?.name ?? k} ${usd(v)}`).join(" · ") || "none"}</p>
          <div className="launch-actions">
            <button type="button" className="btn btn-sm btn-primary" onClick={() => { try { setAtt(attachProfile(p, by, nowCentral(), ack)); setErr([]); } catch (e) { setErr([(e as Error).message]); } }}>Attach to job</button>
            <button type="button" className="btn btn-sm" onClick={() => setProfiles([...profiles, { ...p, id: `${p.id}-copy-${profiles.length}`, name: `${p.name} (copy)`, status: p.status === "official" ? "tenant" : p.status }])}>Copy</button>
          </div>
        </Card>
      ))}
      <Card title="New profile">
        <div className="launch-form">
          <Text label="Profile name" value={draft.name} onChange={(v) => setDraft({ ...draft, name: v })} />
          <Select label="Status" value={draft.status} onChange={(v) => setDraft({ ...draft, status: v })} options={[{ value: "tenant", label: PROFILE_STATUS_LABEL.tenant }, { value: "official", label: PROFILE_STATUS_LABEL.official }, { value: "sample", label: PROFILE_STATUS_LABEL.sample }]} />
          <Text label="Source register link or quote check" value={draft.sourceRef} onChange={(v) => setDraft({ ...draft, sourceRef: v })} />
          <Text label="Required documents (comma separated)" value={draft.requiredDocs.join(", ")} onChange={(v) => setDraft({ ...draft, requiredDocs: v.split(",").map((s) => s.trim()).filter(Boolean) })} />
        </div>
        <button type="button" className="btn btn-primary" onClick={() => { const p = { ...draft, id: `p-${Date.now().toString(36)}` }; const e = validateProfile(p); setErr(e); if (!e.length) { setProfiles([...profiles, p]); setDraft({ ...draft, name: "", sourceRef: "" }); } }}>New profile</button>
      </Card>
    </Page>
  );
}

export function BothTotalsScreen() {
  const [rates] = useRates();
  const [profiles] = useProfiles();
  const [att] = useAttachment();
  const [usage, setUsage] = useUsage();
  const [which, setWhich] = useLaunch<"company" | "profile">("billing-total-choice", "company");
  const [generated, setGenerated] = useLaunch<boolean>("both-totals-generated", false);
  const profile = att ? profiles.find((p) => p.id === att.profileId) ?? null : null;
  let totals: ReturnType<typeof bothTotals> | undefined; let err = "";
  try { totals = bothTotals(rates, usage, profile, att); } catch (e) { err = (e as Error).message; }
  const { header } = useJob();
  const csv = () => {
    if (!totals) return "";
    const rows = [["Line", "Qty", "Unit", "Company rate", "Company amount", "Profile rate", "Profile amount"]];
    for (const c of totals.company.lines) {
      const p = totals.profile?.lines.find((x) => x.lineId === c.lineId);
      rows.push([c.name, String(c.qty), c.unit, usd(c.rateCents), usd(c.amountCents), p ? usd(p.rateCents) : "unmapped", p ? usd(p.amountCents) : ""]);
    }
    rows.push(["Total", "", "", "", usd(totals.company.totalCents), "", totals.profile ? usd(totals.profile.totalCents) : "no profile attached"]);
    return rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";
  };
  return (
    <Page id={4} title="Invoice · both totals" desc="Shows your company rate-card total and, when a person has attached one, the carrier or program profile total, so you choose which to bill." gate="Billing">
      <Honest works="Both totals from the same quantities, unmapped lines listed, a billing choice, and a CSV download." />
      <Kpis items={[
        { label: "Company rate card", value: totals ? usd(totals.company.totalCents) : "…" },
        { label: "Attached profile", value: totals?.profile ? usd(totals.profile.totalCents) : "None", hint: profile ? PROFILE_STATUS_LABEL[profile.status] : "Attach on Rules profiles" },
        { label: "Billing", value: which === "company" ? "Company total" : "Profile total" },
      ]} />
      <Card title="Quantities on this job">
        <ul className="launch-rows">{usage.map((u, i) => {
          const l = rates.lines.find((x) => x.id === u.lineId);
          return <li key={u.lineId}><span>{l?.name ?? u.lineId} <span className="muted small">({l?.unit})</span></span>
            <input className="field-input launch-num" aria-label={`${l?.name} quantity`} type="number" min={0} value={u.qty} onChange={(e) => setUsage(usage.map((x, j) => (j === i ? { ...x, qty: Math.max(0, Number(e.target.value) || 0) } : x)))} /></li>;
        })}</ul>
        {err && <Errors list={[err]} />}
        {totals?.profile && totals.profile.unmapped.length > 0 && <p className="small">Not in the profile (left out of the profile total): {totals.profile.unmapped.join(", ")}</p>}
      </Card>
      <Card title="Choose the total to bill">
        <div className="launch-actions">
          <button type="button" className={`btn btn-sm ${which === "company" ? "btn-primary" : ""}`} onClick={() => setWhich("company")}>Company rate card</button>
          <button type="button" className={`btn btn-sm ${which === "profile" ? "btn-primary" : ""}`} disabled={!totals?.profile} onClick={() => setWhich("profile")}>Attached profile</button>
          <button type="button" className="btn btn-sm" disabled={!totals} onClick={() => { setGenerated(true); download(`both-totals-${header?.claim_number ?? "job"}.csv`, csv(), "text/csv"); }}>Generate both</button>
        </div>
        {generated && <Ok>Both totals downloaded as CSV.</Ok>}
      </Card>
    </Page>
  );
}

export function ReturnOptionsScreen() {
  const [rates] = useRates();
  const [profiles] = useProfiles();
  const [att] = useAttachment();
  const [o, setO] = useLaunch<ReturnOption>("return-option", { mode: "full_unpack", contractIncludesPackback: true, alternateAddress: "", storageExtensionDays: 0, reassemblyHours: 0, debrisRemoval: false, boxes: 44, scheduledDate: "" });
  const [saved, setSaved] = useState(false);
  const errs = returnOptionErrors(o);
  const profile = att ? profiles.find((p) => p.id === att.profileId) ?? null : null;
  const t = bothTotals(rates, returnUsage(o), profile, att);
  return (
    <Page id={19} title="Pack-back options" desc="Return service level for jobs whose contract includes pack-back, priced in both totals." gate="Pack-back">
      <Honest works="Service level, extras, and return pricing in both totals." notYet="Customer pickup and alternate return addresses are later (Gate 3) options." />
      <Card title="Service">
        <div className="launch-form">
          <Select<ReturnMode> label="Service mode" value={o.mode} onChange={(v) => setO({ ...o, mode: v })} options={(Object.keys(RETURN_MODE_LABEL) as ReturnMode[]).map((m) => ({ value: m, label: RETURN_MODE_LABEL[m], disabled: m === "customer_pickup" }))} />
          <Text label="Boxes to return" type="number" value={String(o.boxes)} onChange={(v) => setO({ ...o, boxes: Math.floor(Number(v) || 0) })} />
          <Text label="Storage extension (days)" type="number" value={String(o.storageExtensionDays)} onChange={(v) => setO({ ...o, storageExtensionDays: Math.floor(Number(v) || 0) })} />
          <Text label="Reassembly hours" type="number" value={String(o.reassemblyHours)} onChange={(v) => setO({ ...o, reassemblyHours: Number(v) || 0 })} />
          <Text label="Scheduled date" type="date" value={o.scheduledDate} onChange={(v) => setO({ ...o, scheduledDate: v })} />
        </div>
        <Check label="Contract includes pack-back" checked={o.contractIncludesPackback} onChange={(v) => setO({ ...o, contractIncludesPackback: v })} />
        <Check label="Debris removal" checked={o.debrisRemoval} onChange={(v) => setO({ ...o, debrisRemoval: v })} />
        <p className="small muted">Return address: the loss address on the claim.</p>
      </Card>
      <Kpis items={[{ label: "Return price · company", value: usd(t.company.totalCents) }, { label: "Return price · profile", value: t.profile ? usd(t.profile.totalCents) : "No profile attached" }]} />
      <Errors list={errs} />
      {saved && !errs.length && <Ok>Saved{o.scheduledDate ? ` and scheduled for ${o.scheduledDate}` : ""}.</Ok>}
      <div className="launch-actions">
        <button type="button" className="btn btn-primary" disabled={errs.length > 0} onClick={() => setSaved(true)}>Save option</button>
        <button type="button" className="btn" disabled={errs.length > 0 || !o.scheduledDate} onClick={() => setSaved(true)}>Schedule</button>
      </div>
    </Page>
  );
}

export function FollowUpScreen() {
  const { claim } = useJob();
  const [tenant] = useTenantProfile();
  const [f, setF] = useLaunch<FollowUp>("follow-up", { invoiceRef: "", recipients: claim ? [claim.adjuster.email] : [], cadenceDays: [7, 14, 30], startDate: todayCT(), state: "draft", approvedBy: "", sentLog: [] });
  const [by, setBy] = useState("");
  const [err, setErr] = useState<string[]>([]);
  const today = todayCT();
  const due = dueToday(f, today);
  const act = (to: FollowUp["state"]) => { try { setF(followTransition(f, to, tenant.sender_verified, by)); setErr([]); } catch (e) { setErr([(e as Error).message]); } };
  return (
    <Page id={15} title="Payment follow-up" desc="A person-approved follow-up schedule from your verified business email until payment posts." gate="Billing">
      <Honest works="Schedule, approval, pause, posted state, and today's due drafts with a send log." notYet="Automatic sending: the app shows what is due; you send from your business mailbox and log it here." />
      <Card title="Sequence" actions={<span className={`badge ${f.state === "armed" ? "badge-success" : f.state === "posted" ? "badge-teal" : "badge-warn"}`}>{f.state}</span>}>
        <p><Status ok={tenant.sender_verified} yes="Sender verified" no="Sender not verified" /> {tenant.sender_email || "Set it on Sender setup"}</p>
        <div className="launch-form">
          <Text label="Invoice reference" value={f.invoiceRef} onChange={(v) => setF({ ...f, invoiceRef: v })} />
          <Text label="Invoice date" type="date" value={f.startDate} onChange={(v) => setF({ ...f, startDate: v })} />
          <Text label="Recipients (comma separated)" value={f.recipients.join(", ")} onChange={(v) => setF({ ...f, recipients: v.split(",").map((s) => s.trim()).filter(Boolean) })} />
          <Text label="Follow-up days after invoice (comma separated)" value={f.cadenceDays.join(", ")} onChange={(v) => setF({ ...f, cadenceDays: v.split(",").map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n)) })} />
          <Text label="Approved by" value={by} onChange={setBy} />
        </div>
        <p className="small">Schedule: {schedule(f).join(" · ") || "—"}</p>
        <Errors list={[...followUpErrors(f, tenant.sender_verified).slice(0, 3), ...err]} />
        <div className="launch-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => act("armed")}>Approve sequence</button>
          <button type="button" className="btn btn-sm" onClick={() => act("paused")}>Pause</button>
          <button type="button" className="btn btn-sm" onClick={() => act("posted")}>Mark payment posted</button>
        </div>
      </Card>
      {due.length > 0 && <Card title="Due today"><p>Follow-up due {today} for {f.invoiceRef}. Send it from your mailbox, then log it.</p><button type="button" className="btn btn-sm" onClick={() => setF({ ...f, sentLog: [...f.sentLog, ...due.map((d) => ({ date: d, to: f.recipients.join(", ") }))] })}>Log as sent</button></Card>}
      {f.sentLog.length > 0 && <Card title="Sent log"><ul className="launch-log">{f.sentLog.map((s, i) => <li key={i}>{s.date} → {s.to}</li>)}</ul></Card>}
    </Page>
  );
}
