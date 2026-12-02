// Screens 3 (Carrier questions), 11 (Carrier package), 12 (Proof of Loss exhibits), 25 (NFIP contents schedule),
// 20 (Return checklist scan).
import { useEffect, useState } from "react";
import { useData } from "../../useData.ts";
import type { OpsData } from "../../ops.ts";
import { Card, Check, Errors, Honest, Kpis, Ok, Page, Select, Status, Text, download } from "../kit.tsx";
import { useJob, todayCT, useTenantProfile } from "../job.ts";
import { useLaunch, nowCentral, uid } from "../store.ts";
import { useAccess } from "../access.ts";
import { APPROVE_LABEL, holdChange, packageSendBlock } from "../logic/access.ts";
import {
  NFIP_DISCLAIMER, POL_EXHIBITS, editAnswer, nfipCsv, nfipLineErrors, nfipPolDeadline, nfipTotals, packageNotReadyReasons, packageReadiness, planSplit, polDateErrors,
  prefillCarrierAnswers, recordScan, returnSummary,
  type CarrierAnswer, type NfipLine, type OutboundBox, type PackageFile, type PolDates, type ReturnScan, type ReturnStatus,
} from "../logic/packages.ts";
import type { CustodyEntry, Receipt, ScopeChange } from "../logic/field.ts";
import type { SignState } from "../logic/esign.ts";
import { usd } from "../logic/money.ts";
import { jpegThumb } from "../kit.tsx";

export function CarrierQaScreen() {
  const { claim } = useJob();
  const [custody] = useLaunch<CustodyEntry[]>("custody-dol", []);
  const lastStorage = [...custody].filter((c) => c.kind === "delivered_to_storage").sort((a, b) => b.date.localeCompare(a.date))[0];
  const storage = lastStorage ? `${lastStorage.location}${lastStorage.method ? ` (${lastStorage.method})` : ""}, since ${lastStorage.date}` : null;
  const [answers, setAnswers] = useLaunch<CarrierAnswer[] | null>("carrier-qa", null);
  const [extra, setExtra] = useLaunch<string>("carrier-qa-notes", "");
  const [by, setBy] = useState("");
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string[]>([]);
  const fresh = claim ? prefillCarrierAnswers({ jobStatus: claim.job.status, storageLocation: storage, xlsxTemplateVerified: false }) : [];
  const list = fresh.map((f) => { const s = answers?.find((a) => a.id === f.id); return s?.editedBy ? s : f; });
  return (
    <Page id={3} title="Carrier questions" desc="Standard carrier intake questions answered from the job before any package leaves the company." gate="Packages">
      <Honest works="Answers pre-filled from job status and the custody log; staff edits are named and kept." />
      <div className="launch-form"><Text label="Your name" value={by} onChange={setBy} /></div>
      {list.map((a) => (
        <Card key={a.id} title={a.question} actions={<span className="badge badge-neutral">{a.source}</span>}>
          {editing[a.id] !== undefined
            ? <><Text label="Answer" value={editing[a.id]} onChange={(v) => setEditing({ ...editing, [a.id]: v })} area />
              <button type="button" className="btn btn-sm btn-primary" onClick={() => { try { const n = editAnswer(a, editing[a.id], by, nowCentral()); setAnswers([...(answers ?? []).filter((x) => x.id !== a.id), n]); const e = { ...editing }; delete e[a.id]; setEditing(e); setErr([]); } catch (e) { setErr([(e as Error).message]); } }}>Save answers</button></>
            : <><p>{a.answer}</p>{a.editedBy && <p className="small muted">Edited by {a.editedBy} · {a.editedAt}</p>}<button type="button" className="btn btn-sm" onClick={() => setEditing({ ...editing, [a.id]: a.answer })}>Edit answer</button></>}
        </Card>
      ))}
      <Errors list={err} />
      <Card title="Additional carrier questions and staff notes"><Text label="Notes" value={extra} onChange={setExtra} area /></Card>
    </Page>
  );
}

export function PackageScreen() {
  const { data: exp } = useData<{ approvedCount: number }>("/api/export");
  const [tenant] = useTenantProfile();
  const [wa] = useLaunch<SignState | null>("sign-work-auth", null);
  const [dp] = useLaunch<SignState | null>("sign-direct-pay", null);
  const [files, setFiles] = useState<(PackageFile & { file?: File })[]>([]);
  const [limit, setLimit] = useState(20);
  const [compress, setCompress] = useState(true);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useLaunch<{ at: string; action: string }[]>("package-log", []);
  const [why, setWhy] = useState<string[]>([]);
  const [checkedReady, setCheckedReady] = useState(false);
  const plan = planSplit(files, limit, compress);
  const access = useAccess();
  const [hold, setHold] = useLaunch<boolean>("hold-package-send", false);
  const [invoiceGenerated] = useLaunch<boolean>("both-totals-generated", false);
  const sendBlock = packageSendBlock(access);
  const ready = packageReadiness({ approvedPhotos: exp?.approvedCount ?? 0, spreadsheetReady: (exp?.approvedCount ?? 0) > 0, templateVerified: false, invoiceReady: invoiceGenerated, workAuthSigned: Boolean(wa?.completedAt), directPaySigned: Boolean(dp?.completedAt), senderVerified: tenant.sender_verified, tooLarge: plan.tooLarge.length });
  const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
  return (
    <Page id={11} title="Carrier or program package" desc="Readiness checklist plus a compress-and-split planner so every email stays under the size limit. Never a shared-drive link." gate="Packages">
      <Honest works="Readiness gate, real file sizes from your device, in-browser photo compression, and an email-by-email split plan." notYet="Sending: you attach each planned email's files and send from your verified business mailbox." />
      <Card title="Readiness" actions={<button type="button" className="btn btn-sm" onClick={() => { const reasons = packageNotReadyReasons(ready); setWhy(reasons); setCheckedReady(reasons.length === 0); setLog([...log, { at: nowCentral(), action: ready.ready ? "checked: ready" : `checked: not ready because ${reasons.join("; ")}` }]); }}>Check readiness</button>}>
        <ul className="launch-checklist">{ready.items.map((i) => <li key={i.label}><Status ok={i.ok} yes="Ready" no="Missing" /> {i.label} <span className="muted small">· {i.note}</span></li>)}</ul>
        {why.length > 0 && <Errors list={why} />}
        {why.length > 0 && <p className="small" data-testid="why-not-ready">Not ready because: {why.join("; ")}</p>}
        {checkedReady && <Ok>Package is ready to send.</Ok>}
      </Card>
      <Card title="Attachment planner">
        <div className="launch-form">
          <Select label="Email size limit" value={String(limit)} onChange={(v) => setLimit(Number(v))} options={[{ value: "10", label: "10 MB" }, { value: "20", label: "20 MB" }, { value: "25", label: "25 MB" }]} />
        </div>
        <Check label="Compress photos (1600 px JPEG) before planning" checked={compress} onChange={setCompress} />
        <label className="btn btn-sm launch-file">Add files<input type="file" multiple onChange={(e) => {
          const add = Array.from(e.target.files ?? []).map((f) => ({ name: f.name, bytes: f.size, kind: (f.type.startsWith("image/") ? "photo" : /sheet|excel|xlsx/.test(f.type + f.name) ? "spreadsheet" : f.type === "application/pdf" ? "pdf" : "other") as PackageFile["kind"], compressible: f.type.startsWith("image/"), file: f }));
          setFiles([...files, ...add]); e.target.value = "";
        }} /></label>
        <button type="button" className="btn btn-sm" disabled={busy || !files.some((f) => f.compressible && f.file)} onClick={async () => {
          setBusy(true);
          const out = await Promise.all(files.map(async (f) => {
            if (!f.compressible || !f.file) return f;
            try { const url = await jpegThumb(f.file, 1600, 0.8); const blob = await (await fetch(url)).blob(); return { ...f, bytes: Math.min(f.bytes, blob.size), compressible: false, name: f.name.replace(/\.\w+$/, "") + ".jpg", file: new File([blob], f.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) }; } catch { return f; }
          }));
          setFiles(out); setBusy(false);
        }}>{busy ? "Compressing…" : "Compress photos now"}</button>
        {plan.parts.map((p) => <div key={p.index} className="launch-group"><h3 className="launch-sub">Email {p.index} of {plan.parts.length} · {mb(p.bytes)}</h3><p className="small">{p.files.map((f) => f.name).join(", ")}</p></div>)}
        {plan.tooLarge.length > 0 && <Errors list={plan.tooLarge.map((f) => `${f.name} is ${mb(f.bytes)}, over the ${mb(plan.limitBytes)} per-email limit even alone. Split or re-export it; a drive link is not allowed.`)} />}
        {files.length === 0 && <p className="muted small">Add the package files to see the split.</p>}
      </Card>
      {sendBlock && <Errors list={[sendBlock]} />}
      <div className="launch-actions">
        <button type="button" className="btn btn-primary" disabled={!ready.ready || Boolean(sendBlock)} onClick={() => { if (packageSendBlock(access) ?? !ready.ready) return; setLog([...log, { at: nowCentral(), action: `approved to send in ${plan.parts.length} email(s) by ${access.actor}` }]); }}>{APPROVE_LABEL}</button>
        <button type="button" className="btn" onClick={() => { const c = holdChange(hold, access.actor, nowCentral()); setHold(c.hold); setLog([...log, c.entry]); }}>{hold ? "Release hold" : "Hold sending"}</button>
      </div>
      {log.length > 0 && <ul className="launch-log">{log.map((l, i) => <li key={i}>{l.at} · {l.action}</li>)}</ul>}
    </Page>
  );
}

export function ProofOfLossScreen() {
  const { data: exp } = useData<{ approvedCount: number }>("/api/export");
  const [wa] = useLaunch<SignState | null>("sign-work-auth", null);
  const [dp] = useLaunch<SignState | null>("sign-direct-pay", null);
  const [receipts] = useLaunch<Receipt[]>("receipts", []);
  const [custody] = useLaunch<CustodyEntry[]>("custody-dol", []);
  const [scope] = useLaunch<ScopeChange[]>("scope-log", []);
  const [dates, setDates] = useLaunch<PolDates>("pol-dates", { requestDate: "", insuredSignatureDate: "", submissionDate: "" });
  const [extra, setExtra] = useLaunch<Record<string, boolean>>("pol-extra", {});
  const have: Record<(typeof POL_EXHIBITS)[number], boolean> = {
    "Inventory": (exp?.approvedCount ?? 0) > 0, "Photos": (exp?.approvedCount ?? 0) > 0, "Invoices": Boolean(extra.Invoices),
    "Signed authorizations": Boolean(wa?.completedAt && dp?.completedAt), "Receipts": receipts.length > 0, "Custody log": custody.length > 0, "Scope-change log": scope.length > 0 || Boolean(extra["Scope-change log"]),
  };
  const errs = polDateErrors(dates);
  const [assembled, setAssembled] = useState(false);
  return (
    <Page id={12} title="Proof of Loss exhibits" desc="Gathers supporting exhibits and tracks the dates. PackOut never signs or swears to a Proof of Loss for the insured." gate="Packages">
      <Honest works="Exhibit checklist read from the other screens, date checks, and an exhibit index download." />
      <Card title="Exhibits">
        <ul className="launch-checklist">{POL_EXHIBITS.map((x) => <li key={x}><Status ok={have[x]} yes="On file" no="Missing" /> {x}{(x === "Invoices" || x === "Scope-change log") && <Check label="mark on file" checked={Boolean(extra[x])} onChange={(v) => setExtra({ ...extra, [x]: v })} />}</li>)}</ul>
      </Card>
      <Card title="Dates">
        <div className="launch-form">
          <Text label="Proof of Loss requested" type="date" value={dates.requestDate} onChange={(v) => setDates({ ...dates, requestDate: v })} />
          <Text label="Insured signed (their own signature)" type="date" value={dates.insuredSignatureDate} onChange={(v) => setDates({ ...dates, insuredSignatureDate: v })} />
          <Text label="Submitted" type="date" value={dates.submissionDate} onChange={(v) => setDates({ ...dates, submissionDate: v })} />
        </div>
        <Errors list={errs} />
      </Card>
      <button type="button" className="btn btn-primary" onClick={() => {
        setAssembled(true);
        download("proof-of-loss-exhibit-index.txt", `Proof of Loss exhibit index (supporting documents only)\nGenerated ${nowCentral()}\n\n${POL_EXHIBITS.map((x, i) => `Exhibit ${String.fromCharCode(65 + i)}: ${x} - ${have[x] ? "on file" : "MISSING"}`).join("\n")}\n\nRequested: ${dates.requestDate || "-"}\nInsured signed: ${dates.insuredSignatureDate || "-"}\nSubmitted: ${dates.submissionDate || "-"}\n\nPackOut does not sign or swear to a Proof of Loss for the insured.\n`, "text/plain");
      }}>Assemble exhibits</button>
      {assembled && <Ok>Exhibit index downloaded.</Ok>}
    </Page>
  );
}

export function NfipScreen() {
  const { claim } = useJob();
  const [lines, setLines] = useLaunch<NfipLine[]>("nfip-lines", []);
  const [ext, setExt] = useLaunch<string>("nfip-extension", "");
  const [hold, setHold] = useLaunch<boolean>("nfip-hold", false);
  const [d, setD] = useState<NfipLine>({ id: "", qty: 1, description: "", acv: "", loss: "", receipt: false });
  const [err, setErr] = useState<string[]>([]);
  const dol = claim?.claim.date_of_loss ?? "";
  let dl = null; try { dl = dol ? nfipPolDeadline(dol, todayCT(), ext || null) : null; } catch { dl = null; }
  const t = nfipTotals(lines);
  const bad = lines.flatMap((l) => nfipLineErrors(l).map((e) => `Line "${l.description}": ${e}`));
  return (
    <Page id={25} title="SFIP contents inventory" desc="Formats a person-reviewed inventory as an NFIP Standard Flood Insurance Policy contents schedule (44 C.F.R. Part 61, Appendix A(1)) as supporting documents." gate="Packages">
      <Honest works={NFIP_DISCLAIMER} />
      <Kpis items={[{ label: "Lines", value: t.lines }, { label: "ACV total", value: usd(t.acvCents) }, { label: "Amount of loss", value: usd(t.lossCents) }, { label: "Proof of Loss due", value: dl ? `${dl.due} (${dl.daysLeft} days)` : "…", hint: dl?.state === "overdue" ? "Past due — check for a FEMA extension" : "60 days from date of loss" }]} />
      <Card title="Add line (entered by a person)">
        <div className="launch-form">
          <Text label="Quantity" type="number" value={String(d.qty)} onChange={(v) => setD({ ...d, qty: Math.floor(Number(v) || 0) })} />
          <Text label="Description" value={d.description} onChange={(v) => setD({ ...d, description: v })} />
          <Text label="Actual cash value, each ($)" value={d.acv} onChange={(v) => setD({ ...d, acv: v })} />
          <Text label="Amount of loss ($)" value={d.loss} onChange={(v) => setD({ ...d, loss: v })} />
        </div>
        <Check label="Receipt attached" checked={d.receipt} onChange={(v) => setD({ ...d, receipt: v })} />
        <Errors list={err} />
        <button type="button" className="btn btn-primary" onClick={() => { const e = nfipLineErrors(d); setErr(e); if (!e.length) { setLines([...lines, { ...d, id: uid("nf") }]); setD({ id: "", qty: 1, description: "", acv: "", loss: "", receipt: false }); } }}>Add line</button>
      </Card>
      {lines.length > 0 && <Card title="Schedule"><ul className="launch-rows">{lines.map((l) => <li key={l.id}><span>{l.qty} × {l.description} · ACV {l.acv} · loss {l.loss} · receipt {l.receipt ? "yes" : "no"}</span><button type="button" className="btn btn-ghost btn-sm" onClick={() => setLines(lines.filter((x) => x.id !== l.id))}>Remove</button></li>)}</ul></Card>}
      <Card title="Deadline">
        <div className="launch-form"><Text label="Official FEMA extension date (if granted in writing)" type="date" value={ext} onChange={setExt} /></div>
      </Card>
      <Errors list={bad} />
      <div className="launch-actions">
        <button type="button" className="btn btn-primary" disabled={!lines.length || bad.length > 0 || hold} onClick={() => download(`nfip-contents-${claim?.claim.claim_number ?? "claim"}.csv`, nfipCsv(lines, claim?.claim.claim_number ?? ""), "text/csv")}>Export inventory</button>
        <button type="button" className="btn" onClick={() => setHold(!hold)}>{hold ? "Release hold" : "Hold"}</button>
      </div>
    </Page>
  );
}

export function ReturnScanScreen() {
  const { data: ops } = useData<OpsData>("/api/ops");
  const outbound: OutboundBox[] = ((ops as any)?.packback?.boxes ?? []).map((b: any) => ({ box_id: b.box_id, paper_label_id: b.paper_label_id, room: b.room, box_label: b.box_label }));
  const [scans, setScans] = useLaunch<ReturnScan[]>("return-scans", []);
  const [code, setCode] = useState("");
  const [st, setSt] = useState<ReturnStatus>("returned");
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [err, setErr] = useState<string[]>([]);
  const [camera, setCamera] = useState(false);
  useEffect(() => { setCamera(typeof (window as any).BarcodeDetector !== "undefined"); }, []);
  const s = returnSummary(scans, outbound);
  return (
    <Page id={20} title="Return checklist" desc="Check each box against the outbound custody list during pack-back. Anything missing or damaged opens an exception." gate="Pack-back">
      <Honest works="Box-by-box return check against the outbound list, with required notes and photo for exceptions." notYet={camera ? "Camera scanning reads standard QR codes; the demo's printed labels use a placeholder pattern, so type the label ID." : "This browser has no built-in QR reader; type or paste the label ID."} />
      <Kpis items={[{ label: "Boxes out", value: s.total }, { label: "Returned", value: s.returned }, { label: "Exceptions", value: s.exceptions.length }, { label: "Not yet checked", value: s.unscanned.length }]} />
      <Card title="Scan next">
        <div className="launch-form">
          <Text label="Box ID or label ID" value={code} onChange={setCode} placeholder="MOCK-LBL-001" />
          <Select<ReturnStatus> label="Result" value={st} onChange={setSt} options={[{ value: "returned", label: "Returned" }, { value: "missing", label: "Missing" }, { value: "damaged", label: "Damaged at return" }]} />
          {st !== "returned" && <Text label="Exception notes" value={notes} onChange={setNotes} />}
        </div>
        {st === "damaged" && <label className="btn btn-sm launch-file">{photo ? "Photo added" : "Add return condition photo"}<input type="file" accept="image/*" capture="environment" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setPhoto(await jpegThumb(f, 240)); }} /></label>}
        <Errors list={err} />
        <button type="button" className="btn btn-primary" onClick={() => { try { setScans(recordScan(scans, outbound, { code, status: st, at: nowCentral(), notes, photo })); setCode(""); setNotes(""); setPhoto(null); setErr([]); } catch (e) { setErr([(e as Error).message]); } }}>{st === "damaged" ? "Report damage" : "Scan next"}</button>
      </Card>
      <Card title="Outbound boxes">
        <ul className="launch-rows">{outbound.map((b) => { const x = scans.find((y) => y.box_id === b.box_id); return <li key={b.box_id}><span><strong>{b.paper_label_id}</strong> · {b.box_label} · {b.room}</span><span className={`badge ${!x ? "badge-neutral" : x.status === "returned" ? "badge-success" : "badge-danger"}`}>{x ? x.status : "not checked"}</span></li>; })}</ul>
        {s.complete && s.exceptions.length === 0 && <Ok>Every box is back. Ready for the Certificate of Satisfaction.</Ok>}
      </Card>
    </Page>
  );
}
