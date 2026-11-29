// Later program modules: 26 (FEMA IHP file), 27 (Preservation log), 28 (Campus mode), 29 (Government mode),
// 41 (SBA loan support). Supporting documents only.
import { useState } from "react";
import { Card, Check, Errors, Honest, Kpis, Ok, Page, PhotoPick, Select, Text, download } from "../kit.tsx";
import { todayCT } from "../job.ts";
import { useLaunch, nowCentral, uid, activeTenant } from "../store.ts";
import { DEFAULT_GOV } from "../access.ts";
import {
  FEMA_DISCLAIMER, FEMA_DOCS, FERPA_REMINDER, PRESERVATION_PROFILES, SBA_DISCLAIMER, SBA_DOCS, campusErrors, campusSavedAt, saveCampusMode, femaAppealWindow, femaErrors, femaPageStamp,
  govErrors, preservationErrors, sbaErrors,
  type CampusMode, type FemaFile, type GovMode, type PreservationItem, type PreservationProfile, type SbaFile,
} from "../logic/programs.ts";

const GATE = "Program modules (later)";

function packetText(title: string, lines: string[], disclaimer: string, stamp?: (p: number, t: number) => string) {
  const body = [title, `Assembled ${nowCentral()}`, "", ...lines, "", disclaimer];
  return stamp ? `${stamp(1, 1)}\n\n${body.join("\n")}\n` : `${body.join("\n")}\n`;
}

export function FemaScreen() {
  const [f, setF] = useLaunch<FemaFile>("fema", { applicationNumber: "", disasterNumber: "", decisionLetterDate: "", docs: {} });
  const [hold, setHold] = useLaunch<boolean>("fema-hold", false);
  const errs = femaErrors(f);
  const w = femaAppealWindow(f, todayCT());
  return (
    <Page id={26} title="FEMA IHP personal-property file" desc="Organizes photos, the loss list, receipts, and the insurance settlement or denial into a FEMA Individuals and Households Program supporting file." gate={GATE}>
      <Honest works={FEMA_DISCLAIMER} />
      <Kpis items={[{ label: "Appeal window", value: w ? `${w.daysLeft} days` : "Enter letter date", hint: w ? `Due ${w.due}` : "60 days from the decision letter" }, { label: "Documents ready", value: `${FEMA_DOCS.filter((d) => f.docs[d]).length} / ${FEMA_DOCS.length}` }]} />
      <Card title="Numbers">
        <div className="launch-form">
          <Text label="FEMA application number (9 digits)" value={f.applicationNumber} onChange={(v) => setF({ ...f, applicationNumber: v })} />
          <Text label="Disaster number" value={f.disasterNumber} onChange={(v) => setF({ ...f, disasterNumber: v })} placeholder="DR-4800-TX" />
          <Text label="Decision letter date" type="date" value={f.decisionLetterDate} onChange={(v) => setF({ ...f, decisionLetterDate: v })} />
        </div>
        <Errors list={errs} />
      </Card>
      <Card title="Supporting documents">{FEMA_DOCS.map((d) => <Check key={d} label={d} checked={Boolean(f.docs[d])} onChange={(v) => setF({ ...f, docs: { ...f.docs, [d]: v } })} />)}</Card>
      <div className="launch-actions">
        <button type="button" className="btn btn-primary" disabled={errs.length > 0 || hold} onClick={() => download(`fema-ihp-file-${f.applicationNumber}.txt`, packetText("FEMA IHP personal-property supporting file", FEMA_DOCS.map((d) => `${d}: ${f.docs[d] ? "included" : "MISSING"}`).concat(w ? [`Appeal window ends ${w.due}`] : []), FEMA_DISCLAIMER, (p, t) => femaPageStamp(f, p, t)), "text/plain")}>Assemble packet</button>
        <button type="button" className="btn" onClick={() => setHold(!hold)}>{hold ? "Release hold" : "Hold"}</button>
      </div>
    </Page>
  );
}

export function SbaScreen() {
  const [f, setF] = useLaunch<SbaFile>("sba", { applicationNumber: "", docs: {} });
  const [hold, setHold] = useLaunch<boolean>("sba-hold", false);
  const errs = sbaErrors(f);
  return (
    <Page id={41} title="SBA personal-property loan support" desc="Prepares supporting loss lists, photos, receipts, and insurance settlement or denial records for an SBA disaster loan file." gate={GATE}>
      <Honest works={SBA_DISCLAIMER} />
      <Card title="Application">
        <div className="launch-form"><Text label="SBA application number" value={f.applicationNumber} onChange={(v) => setF({ ...f, applicationNumber: v })} /></div>
        {SBA_DOCS.map((d) => <Check key={d} label={d} checked={Boolean(f.docs[d])} onChange={(v) => setF({ ...f, docs: { ...f.docs, [d]: v } })} />)}
        <Errors list={errs} />
      </Card>
      <div className="launch-actions">
        <button type="button" className="btn btn-primary" disabled={errs.length > 0 || hold} onClick={() => download(`sba-support-${f.applicationNumber}.txt`, packetText(`SBA supporting documents for application ${f.applicationNumber}`, SBA_DOCS.map((d) => `${d}: included`), SBA_DISCLAIMER), "text/plain")}>Assemble packet</button>
        <button type="button" className="btn" onClick={() => setHold(!hold)}>{hold ? "Release hold" : "Hold"}</button>
      </div>
    </Page>
  );
}

export function PreservationScreen() {
  const [profile, setProfile] = useLaunch<PreservationProfile | "">("preservation-profile", "");
  const [items, setItems] = useLaunch<PreservationItem[]>("preservation-items", []);
  const [desc, setDesc] = useState("");
  const update = (i: PreservationItem) => setItems(items.map((x) => (x.id === i.id ? i : x)));
  return (
    <Page id={27} title="Investor personal-property log" desc="Mortgage-preservation or REO personal property under a named profile, with date-stamped photos and a required action choice. There is no trash-out button." gate={GATE}>
      <Honest works="Named profile, per-item action choice with state-law reference, and required before and after photo files (hashed on this device)." notYet="Freddie Mac Form 1013 stays disabled until its Gate 3 review." />
      <Card title="Profile">
        <Select label="Named profile" value={profile} onChange={setProfile} options={[{ value: "", label: "Choose…" }, ...PRESERVATION_PROFILES.map((p) => ({ value: p.id, label: p.label, disabled: !p.enabled }))]} />
      </Card>
      <Card title="Add item">
        <div className="launch-form"><Text label="Item" value={desc} onChange={setDesc} /></div>
        <button type="button" className="btn btn-primary" disabled={!desc.trim()} onClick={() => { setItems([...items, { id: uid("pv"), description: desc.trim(), action: "", stateLawRef: "", beforePhoto: null, afterPhoto: null, done: false }]); setDesc(""); }}>Add</button>
      </Card>
      {items.map((i) => {
        const errs = preservationErrors(profile, i);
        return (
          <Card key={i.id} title={i.description} actions={<span className={`badge ${i.done && !errs.length ? "badge-success" : "badge-warn"}`}>{i.done && !errs.length ? "Done" : "Open"}</span>}>
            <div className="launch-form">
              <Select label="Action" value={i.action} onChange={(v) => update({ ...i, action: v })} options={[{ value: "", label: "Choose…" }, { value: "move_secure", label: "Move to a secure location" }, { value: "remove_state_law", label: "Remove under state law" }]} />
              {i.action === "remove_state_law" && <Text label="State law reference" value={i.stateLawRef} onChange={(v) => update({ ...i, stateLawRef: v })} />}
            </div>
            <PhotoPick label="Before photo (file name, capture time, and SHA-256 are kept)" photo={i.beforePhoto} onPick={(p) => update({ ...i, beforePhoto: p, done: p ? i.done : false })} />
            <PhotoPick label="After photo" photo={i.afterPhoto} onPick={(p) => update({ ...i, afterPhoto: p, done: p ? i.done : false })} />
            <Errors list={errs} />
            <button type="button" className="btn btn-sm" disabled={preservationErrors(profile, { ...i, done: true }).length > 0} onClick={() => update({ ...i, done: true })}>Mark done</button>
            {!i.done && <p className="small muted">This item cannot be marked done until the profile, the action, and both photo files are in.</p>}
          </Card>
        );
      })}
    </Page>
  );
}

export function CampusScreen() {
  const [m, setM] = useLaunch<CampusMode>("campus", { institutionRuleRef: "", items: [] });
  const [desc, setDesc] = useState("");
  const [owner, setOwner] = useState<"student" | "institution">("student");
  const savedAt = campusSavedAt(m);
  const errs = campusErrors(m);
  const list = (o: "student" | "institution") => m.items.filter((i) => i.owner === o);
  return (
    <Page id={28} title="College tenant mode" desc="Keeps student-owned property separate from institution-owned assets, with a visible FERPA reminder and the institution's own surplus rules." gate={GATE}>
      <Honest works="Two separate inventories, FERPA reminder, and a required institution rule reference (no default)." />
      <p className="launch-note" role="note">{FERPA_REMINDER}</p>
      <Card title="Settings">
        <div className="launch-form"><Text label="Institution surplus and disposal rule reference" value={m.institutionRuleRef} onChange={(v) => setM({ ...m, institutionRuleRef: v })} /></div>
      </Card>
      <Card title="Add item">
        <div className="launch-form">
          <Text label="Item" value={desc} onChange={setDesc} />
          <Select label="Owner" value={owner} onChange={setOwner} options={[{ value: "student", label: "Student-owned" }, { value: "institution", label: "Institution-owned" }]} />
        </div>
        <button type="button" className="btn btn-primary" disabled={!desc.trim()} onClick={() => { setM({ ...m, items: [...m.items, { id: uid("cp"), description: desc.trim(), owner }] }); setDesc(""); }}>Add</button>
      </Card>
      <div className="info-grid">
        {(["student", "institution"] as const).map((o) => <Card key={o} title={o === "student" ? `Student-owned (${list(o).length})` : `Institution-owned (${list(o).length})`}><ul className="launch-rows">{list(o).map((i) => <li key={i.id}>{i.description}</li>)}</ul></Card>)}
      </div>
      <Errors list={errs} />
      {savedAt && !errs.length && <Ok data-testid="campus-saved">Saved mode at {savedAt} (kept with this company in this browser).</Ok>}
      <button type="button" className="btn btn-primary" onClick={() => {
        const result = saveCampusMode(m, nowCentral());
        if (!result.ok) return;
        setM(result.mode);
      }}>Save mode</button>
    </Page>
  );
}

export function GovernmentScreen() {
  const [g, setG] = useLaunch<GovMode>("government", DEFAULT_GOV);
  const errs = govErrors(g);
  return (
    <Page id={29} title="Government tenant mode" desc="Audit exports, role-access enforcement, a tenant-named retention schedule (NARA reference for federal records), and a Section 508 build target. No certification or set-aside claims." gate={GATE}>
      <Honest works="Settings with validation and an audit bundle export of this company's saved records." notYet="Section 508 is a build target, not a certification." />
      <Card title="Settings">
        <Check label="Enforce role-based access (company signatures, package sends, live links, the upload queue, and new jobs check the acting member's role; removal is always checked)" checked={g.roleEnforcement} onChange={(v) => setG({ ...g, roleEnforcement: v })} />
        <div className="launch-form">
          <Text label="Retention schedule name" value={g.retentionScheduleName} onChange={(v) => setG({ ...g, retentionScheduleName: v })} />
          {g.federalRecords && <Text label="NARA schedule reference" value={g.naraReference} onChange={(v) => setG({ ...g, naraReference: v })} placeholder="GRS 5.2" />}
          <Text label="Notes" value={g.notes} onChange={(v) => setG({ ...g, notes: v })} />
        </div>
        <Check label="These are federal records" checked={g.federalRecords} onChange={(v) => setG({ ...g, federalRecords: v })} />
        <p className="small"><span className="badge badge-teal">Section 508 build target</span> Keyboard navigation, labels, and contrast are build goals; not a certification.</p>
        <Errors list={errs} />
      </Card>
      <button type="button" className="btn btn-primary" disabled={errs.length > 0} onClick={() => {
        const prefix = `packout.launch.${activeTenant()}.`;
        const logs: Record<string, unknown> = {};
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; if (k.startsWith(prefix) && /log|audit|history|holds|rate-card|members|incidents|sign-/.test(k)) logs[k.slice(prefix.length)] = JSON.parse(localStorage.getItem(k)!); }
        download(`audit-bundle-${activeTenant()}-${todayCT()}.json`, JSON.stringify({ exported_at: nowCentral(), retention: g.retentionScheduleName, records: logs }, null, 2), "application/json");
      }}>Export audit bundle</button>
    </Page>
  );
}
