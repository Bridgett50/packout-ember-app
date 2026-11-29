// Screen 24 improvement: one project hub that reads the saved signatures, field records, rates, and export counts for this job.
import { useState } from "react";
import { useData } from "../../useData.ts";
import { Card, Errors, Honest, Kpis, Ok, Page, Status, Text } from "../kit.tsx";
import { useJob } from "../job.ts";
import { useLaunch, nowCentral } from "../store.ts";
import { useAccess } from "../access.ts";
import { createJob, type JobRecord } from "../logic/access.ts";
import type { SignState } from "../logic/esign.ts";
import type { Receipt, ScopeChange, DiscardLine, CustodyEntry, MoldFlag } from "../logic/field.ts";
import { bothTotals, type Attachment, type RateCard, type RulesProfile, type Usage, DEMO_PROFILES, DEMO_RATE_CARD } from "../logic/billing.ts";
import { DEFAULT_USAGE } from "./Money.tsx";
import { usd } from "../logic/money.ts";
import { clean } from "../../claim.ts";

export function ProjectHomeScreen({ go }: { go: (id: string) => void }) {
  const { claim, tenant } = useJob();
  const { data: exp } = useData<{ approvedCount: number; approvedBoxesCount: number }>("/api/export");
  const [wa] = useLaunch<SignState | null>("sign-work-auth", null);
  const [dp] = useLaunch<SignState | null>("sign-direct-pay", null);
  const [sat] = useLaunch<SignState | null>("sign-satisfaction", null);
  const [receipts] = useLaunch<Receipt[]>("receipts", []);
  const [scope] = useLaunch<ScopeChange[]>("scope-log", []);
  const [discards] = useLaunch<DiscardLine[]>("pre-disposal", []);
  const [custody] = useLaunch<CustodyEntry[]>("custody-dol", []);
  const [mold] = useLaunch<MoldFlag[]>("mold-flags", []);
  const [rates] = useLaunch<RateCard>("rate-card", DEMO_RATE_CARD);
  const [profiles] = useLaunch<RulesProfile[]>("profiles", DEMO_PROFILES);
  const [att] = useLaunch<Attachment | null>("profile-attachment", null);
  const [usage] = useLaunch<Usage[]>("job-usage", DEFAULT_USAGE);
  const [hold, setHold] = useLaunch<boolean>("hold-package-send", false);
  const [jobs, setJobs] = useLaunch<JobRecord[]>("jobs", []);
  const [jobName, setJobName] = useState("");
  const [jobErr, setJobErr] = useState<string[]>([]);
  const access = useAccess();
  if (!claim) return <div className="skeleton-card" />;
  let totals = null; try { totals = bothTotals(rates, usage, att ? profiles.find((p) => p.id === att.profileId) ?? null : null, att); } catch { totals = null; }
  const critical = claim.schedule.client_instructions.filter((i) => i.severity !== "info");
  const row = (label: string, ok: boolean, yes: string, no: string, to: string) => (
    <li><Status ok={ok} yes={yes} no={no} /> <button type="button" className="launch-link" onClick={() => go(to)}>{label}</button></li>
  );
  return (
    <Page id={24} title={`Project home · ${clean(claim.customer.insured_name)}`} desc="Everything about this job in one place: claim, signatures, totals, field records, and portals." gate="Claim workflow">
      <Honest works="Summary read from this company's saved signatures, field records, rates and totals, and approved-item counts. Hold package send (here, or Hold sending on screens 2 and 11) blocks approval on Payment instructions (2) and Carrier package (11). New job checks the plan status and the acting member." notYet="New jobs are saved in this browser per company; the demo claim stays the one shown here until a hosted database is connected." />
      <Kpis items={[
        { label: "Approved items", value: exp?.approvedCount ?? "…" },
        { label: "Company total", value: totals ? usd(totals.company.totalCents) : "…" },
        { label: "Profile total", value: totals?.profile ? usd(totals.profile.totalCents) : "None attached" },
        { label: "Company", value: tenant.dba },
      ]} />
      {critical.length > 0 && <Card title="Client do-not-pack instructions"><ul className="launch-list">{critical.map((c) => <li key={c.title}><strong>{c.title}:</strong> {c.body}</li>)}</ul></Card>}
      <div className="info-grid">
        <Card title="Signatures" actions={<label className="launch-check"><input type="checkbox" checked={hold} onChange={(e) => setHold(e.target.checked)} /> Hold package send (blocks screens 2 and 11)</label>}>
          <ul className="launch-checklist">
            {row("Work Authorization", Boolean(wa?.completedAt), "OK", "Pending", "1")}
            {row("Direct Pay", Boolean(dp?.completedAt), "OK", "Pending", "33")}
            {row("Certificate of Satisfaction", Boolean(sat?.completedAt), "OK", "Pending", "16")}
          </ul>
        </Card>
        <Card title="Field records">
          <ul className="launch-checklist">
            {row(`Custody since date of loss (${custody.length})`, custody.length > 0, "Started", "Empty", "8")}
            {row(`Crew receipts (${receipts.length})`, receipts.length > 0, "Started", "Empty", "10")}
            {row(`Scope changes (${scope.length})`, scope.every((s) => s.signed), "All signed", "Unsigned changes", "9")}
            {row(`Discards (${discards.length})`, discards.every((d) => d.status !== "proposed"), "Decided", "Awaiting authorization", "7")}
            {row(`Possible resulting damage (${mold.length})`, mold.every((m) => m.status === "decided"), "Decided", "With a person", "38")}
          </ul>
        </Card>
        <Card title="Rooms">
          <p className="small">In scope: {claim.schedule.rooms_in_scope.join(", ")}</p>
          <p className="small muted">Excluded: {claim.schedule.rooms_excluded.join(", ") || "none"}</p>
          <button type="button" className="btn btn-sm" onClick={() => go("hackathon:Run")}>Start capture</button>
        </Card>
        <Card title="New job">
          <Text label="Job name" value={jobName} onChange={setJobName} placeholder="Fairhaven contents (MOCK)" />
          <Errors list={jobErr} />
          <button type="button" className="btn btn-sm btn-primary" onClick={() => {
            try { setJobs(createJob(jobs, jobName, access, nowCentral())); setJobName(""); setJobErr([]); } catch (e) { setJobErr([(e as Error).message]); }
          }}>Create job</button>
          {jobs.length > 0 && <ul className="launch-log">{jobs.map((j) => <li key={j.id}>{j.name} · {j.createdAt} · {j.createdBy}</li>)}</ul>}
          {jobs.length > 0 && <Ok>Saved. A failed payment would block new jobs but never exporting these.</Ok>}
        </Card>
        <Card title="Portals and packages">
          <div className="launch-actions">
            <button type="button" className="btn btn-sm" onClick={() => go("13")}>Live links</button>
            <button type="button" className="btn btn-sm" onClick={() => go("11")}>Open package</button>
            <button type="button" className="btn btn-sm" onClick={() => go("4")}>Both totals</button>
            <button type="button" className="btn btn-sm" onClick={() => go("hackathon:Customer & Claim")}>Customer &amp; Claim</button>
          </div>
        </Card>
      </div>
    </Page>
  );
}
