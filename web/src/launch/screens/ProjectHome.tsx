// Screen 24 improvement: one project hub that reads every launch screen's saved state for this job.
import { useData } from "../../useData.ts";
import { Card, Honest, Kpis, Page, Status } from "../kit.tsx";
import { useJob } from "../job.ts";
import { useLaunch } from "../store.ts";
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
  if (!claim) return <div className="skeleton-card" />;
  let totals = null; try { totals = bothTotals(rates, usage, att ? profiles.find((p) => p.id === att.profileId) ?? null : null, att); } catch { totals = null; }
  const critical = claim.schedule.client_instructions.filter((i) => i.severity !== "info");
  const row = (label: string, ok: boolean, yes: string, no: string, to: string) => (
    <li><Status ok={ok} yes={yes} no={no} /> <button type="button" className="launch-link" onClick={() => go(to)}>{label}</button></li>
  );
  return (
    <Page id={24} title={`Project home · ${clean(claim.customer.insured_name)}`} desc="Everything about this job in one place: claim, signatures, totals, field records, and portals." gate="Claim workflow">
      <Honest works="Live summary read from every launch screen for this company." />
      <Kpis items={[
        { label: "Approved items", value: exp?.approvedCount ?? "…" },
        { label: "Company total", value: totals ? usd(totals.company.totalCents) : "…" },
        { label: "Profile total", value: totals?.profile ? usd(totals.profile.totalCents) : "None attached" },
        { label: "Company", value: tenant.dba },
      ]} />
      {critical.length > 0 && <Card title="Client do-not-pack instructions"><ul className="launch-list">{critical.map((c) => <li key={c.title}><strong>{c.title}:</strong> {c.body}</li>)}</ul></Card>}
      <div className="info-grid">
        <Card title="Signatures" actions={<label className="launch-check"><input type="checkbox" checked={hold} onChange={(e) => setHold(e.target.checked)} /> Hold package send</label>}>
          <ul className="launch-checklist">
            {row("Work Authorization", Boolean(wa?.completedAt), "OK", "Pending", "1")}
            {row("Direct Pay", Boolean(dp?.completedAt), "OK", "Pending", "33")}
            {row("Certificate of Satisfaction", Boolean(sat?.completedAt), "OK", "Pending", "16")}
          </ul>
        </Card>
        <Card title="Field records">
          <ul className="launch-checklist">
            {row(`Custody since date of loss (${custody.length})`, custody.length > 0, "Started", "Empty", "8")}
            {row(`Crew receipts (${receipts.length})`, true, "Open", "", "10")}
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
