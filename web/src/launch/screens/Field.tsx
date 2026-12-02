// Screens 5 (Outside inspection), 7 (Non-salvageable gate), 8 (Custody since date of loss), 10 (Crew receipts),
// 38 (Possible resulting damage).
import { useState } from "react";
import { Card, Check, Errors, Honest, Kpis, Ok, Page, PhotoPick, Select, SignaturePad, Status, Text } from "../kit.tsx";
import { useJob, todayCT } from "../job.ts";
import { useLaunch, nowCentral, uid } from "../store.ts";
import {
  CUSTODY_KINDS, CUSTODY_LABEL, EXTERIOR_SLOTS, MOLD_WORDING, canSendMold, decideMold, exteriorReady, proposeErrors, transition,
  addCustodyEntry, validateCustodyLog, validateReceipt, type CustodyEntry, type DiscardLine, type DiscardStatus, type ExteriorInspection, type MoldFlag, type Receipt,
} from "../logic/field.ts";
import { checkInk } from "../logic/esign.ts";
import { usd, toCents } from "../logic/money.ts";

const PHOTO_NOTE = "Photos are hashed (SHA-256) and previewed on this device; originals are not uploaded anywhere.";

export function ExteriorScreen() {
  const [x, setX] = useLaunch<ExteriorInspection>("exterior", { photos: {}, weather: "", access: "", preExistingDamage: null, preExistingNotes: "" });
  const [done, setDone] = useState(false);
  const r = exteriorReady(x);
  return (
    <Page id={5} title="Outside inspection" desc="Exterior elevations, the entry the crew uses, truck access, weather, and any damage that was already there, before anyone goes inside." gate="Claim workflow">
      <Honest works={`Required-photo checklist with timestamps and hashes, conditions, and a pre-existing damage gate. ${PHOTO_NOTE}`} />
      <Card title="Elevation and access photos">
        <div className="launch-grid">
          {EXTERIOR_SLOTS.map((s) => <PhotoPick key={s.id} label={s.label} photo={x.photos[s.id]} onPick={(p) => setX({ ...x, photos: { ...x.photos, [s.id]: p ?? undefined } })} />)}
        </div>
      </Card>
      <Card title="Conditions">
        <div className="launch-form">
          <Text label="Weather" value={x.weather} onChange={(v) => setX({ ...x, weather: v })} placeholder="Clear, 54°F" required />
          <Text label="Site access" value={x.access} onChange={(v) => setX({ ...x, access: v })} placeholder="Driveway fits a box truck" required />
          <Select label="Pre-existing visible damage?" value={x.preExistingDamage === null ? "" : x.preExistingDamage ? "yes" : "no"} onChange={(v) => setX({ ...x, preExistingDamage: v === "" ? null : v === "yes" })} options={[{ value: "", label: "Choose…" }, { value: "no", label: "No" }, { value: "yes", label: "Yes" }]} />
        </div>
        {x.preExistingDamage && <Text label="Describe the pre-existing damage" value={x.preExistingNotes} onChange={(v) => setX({ ...x, preExistingNotes: v })} area />}
      </Card>
      <Errors list={done ? r.missing.map((m) => `Missing: ${m}`) : []} />
      {done && r.ready && <Ok>Outside inspection complete. Continue inside to Room Scan (Run).</Ok>}
      <button type="button" className="btn btn-primary" onClick={() => setDone(true)}>Continue inside</button>
    </Page>
  );
}

export function ReceiptsScreen() {
  const { claim } = useJob();
  const [list, setList] = useLaunch<Receipt[]>("receipts", []);
  const blank: Receipt = { id: "", photo: null, vendor: "", date: "", amount: "", link: "" };
  const [r, setR] = useState<Receipt>(blank);
  const [err, setErr] = useState<string[]>([]);
  const rooms = claim?.schedule.rooms_in_scope ?? [];
  const total = list.reduce((s, x) => s + (toCents(x.amount) ?? 0), 0);
  return (
    <Page id={10} title="Crew proof of purchase" desc="Out-of-pocket supply receipts, linked to a room or item. Save is blocked if vendor, date, or amount is missing." gate="Claim workflow">
      <Honest works={`Receipt capture with required fields and a running total. ${PHOTO_NOTE}`} />
      <Kpis items={[{ label: "Receipts", value: list.length }, { label: "Total", value: usd(total) }]} />
      <Card title="New receipt">
        <PhotoPick label="Photo of receipt" photo={r.photo} onPick={(p) => setR({ ...r, photo: p })} />
        <div className="launch-form">
          <Text label="Vendor name" value={r.vendor} onChange={(v) => setR({ ...r, vendor: v })} required />
          <Text label="Purchase date" type="date" value={r.date} onChange={(v) => setR({ ...r, date: v })} required />
          <Text label="Amount ($)" value={r.amount} onChange={(v) => setR({ ...r, amount: v })} required />
          <Select label="Linked room" value={r.link} onChange={(v) => setR({ ...r, link: v })} options={[{ value: "", label: "Choose…" }, ...rooms.map((x) => ({ value: x, label: x }))]} />
        </div>
        <Errors list={err} />
        <button type="button" className="btn btn-primary" onClick={() => {
          const e = validateReceipt(r, todayCT());
          setErr(e);
          if (!e.length) { setList([...list, { ...r, id: uid("rc"), savedAt: nowCentral() }]); setR(blank); }
        }}>Save receipt</button>
      </Card>
      {list.length > 0 && (
        <Card title="Saved receipts">
          <ul className="launch-rows">{list.map((x) => (
            <li key={x.id}>{x.photo?.thumb && <img src={x.photo.thumb} alt="" />}<span><strong>{x.vendor}</strong> · {x.date} · {usd(toCents(x.amount) ?? 0)} · {x.link}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setList(list.filter((y) => y.id !== x.id))}>Remove</button></li>
          ))}</ul>
        </Card>
      )}
    </Page>
  );
}

export function CustodyScreen() {
  const { claim } = useJob();
  const dol = claim?.claim.date_of_loss ?? "";
  const [entries, setEntries] = useLaunch<CustodyEntry[]>("custody-dol", []);
  const blank: CustodyEntry = { id: "", date: "", kind: "at_property", location: "", method: "", by: "", condition: "", handoffPhoto: null, notes: "" };
  const [e, setE] = useState<CustodyEntry>(blank);
  const [addErr, setAddErr] = useState<string[]>([]);
  const errs = validateCustodyLog(dol, entries, todayCT());
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <Page id={8} title="Storage since date of loss" desc="Extends the chain of custody back to the date of loss: where things were, prior-vendor handoffs, and every move after that." gate="Claim workflow">
      <Honest works="Dated custody timeline that must start on the date of loss, with required handoff evidence and storage method." />
      <Kpis items={[{ label: "Date of loss", value: dol || "…" }, { label: "Entries", value: entries.length }, { label: "Timeline check", value: errs.length ? "Needs fixes" : "Complete" }]} />
      <Card title="Add entry">
        <div className="launch-form">
          <Text label="Date" type="date" value={e.date} onChange={(v) => setE({ ...e, date: v })} required />
          <Select label="Event" value={e.kind} onChange={(v) => setE({ ...e, kind: v })} options={CUSTODY_KINDS.map((k) => ({ value: k, label: CUSTODY_LABEL[k] }))} />
          <Text label="Location / facility" value={e.location} onChange={(v) => setE({ ...e, location: v })} required />
          <Text label="Storage method" value={e.method} onChange={(v) => setE({ ...e, method: v })} placeholder="Vault, shelf, climate room" />
          <Text label="Handled by" value={e.by} onChange={(v) => setE({ ...e, by: v })} required />
          <Text label="Condition at receipt" value={e.condition} onChange={(v) => setE({ ...e, condition: v })} />
        </div>
        {e.kind === "prior_vendor" && <PhotoPick label="Signed handoff photo" photo={e.handoffPhoto} onPick={(p) => setE({ ...e, handoffPhoto: p })} />}
        <Text label="Notes" value={e.notes} onChange={(v) => setE({ ...e, notes: v })} area />
        <button type="button" className="btn btn-primary" onClick={() => { const r = addCustodyEntry(entries, { ...e, id: uid("cu") }, dol); if (!r.ok) { setAddErr([r.error]); return; } setAddErr([]); setEntries(r.entries); setE(blank); }}>Add entry</button>
      </Card>
      <Errors list={[...addErr, ...errs]} />
      {sorted.length > 0 && (
        <Card title="Timeline">
          <ol className="launch-timeline">{sorted.map((x) => (
            <li key={x.id}><strong>{x.date}</strong> · {CUSTODY_LABEL[x.kind]} · {x.location}{x.method ? ` (${x.method})` : ""} · by {x.by}{x.condition ? ` · condition: ${x.condition}` : ""}{x.handoffPhoto ? " · handoff photo on file" : ""}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEntries(entries.filter((y) => y.id !== x.id))}>Remove</button></li>
          ))}</ol>
        </Card>
      )}
    </Page>
  );
}

export function MoldScreen() {
  const { claim } = useJob();
  const dol = claim?.claim.date_of_loss ?? "";
  const [flags, setFlags] = useLaunch<MoldFlag[]>("mold-flags", []);
  const [item, setItem] = useState("");
  const [photoDate, setPhotoDate] = useState("");
  const [err, setErr] = useState<Record<string, string[]>>({});
  const [decision, setDecision] = useState<Record<string, { text: string; by: string }>>({});
  const update = (f: MoldFlag) => setFlags(flags.map((x) => (x.id === f.id ? f : x)));
  return (
    <Page id={38} title="Possible resulting damage" desc={MOLD_WORDING} gate="Claim workflow">
      <Honest works="Water event first with dated photos, a policy-note reference, a wording guard, and a person's recorded decision." />
      <Card title="Flag an item">
        <div className="launch-form"><Text label="Item description (what you see, no conclusions)" value={item} onChange={setItem} /></div>
        <button type="button" className="btn btn-primary" disabled={!item.trim()} onClick={() => { setFlags([...flags, { id: uid("mf"), item: item.trim(), waterEventLogged: false, waterPhotoDates: [], policyNoteRef: "", status: "flagged", decision: "", decidedBy: "" }]); setItem(""); }}>Flag item</button>
      </Card>
      {flags.map((f) => (
        <Card key={f.id} title={f.item} actions={<span className={`badge ${f.status === "decided" ? "badge-success" : "badge-warn"}`}>{f.status === "flagged" ? "Flagged" : f.status === "sent_to_person" ? "With a person" : "Decided"}</span>}>
          <p className="small">{MOLD_WORDING}</p>
          <Check label="Initial loss event (water) is logged first" checked={f.waterEventLogged} disabled={f.status !== "flagged"} onChange={(v) => update({ ...f, waterEventLogged: v })} />
          <div className="launch-form">
            <Text label="Add a dated water photo (date)" type="date" value={photoDate} onChange={setPhotoDate} />
            <Text label="Policy language note reference" value={f.policyNoteRef} onChange={(v) => update({ ...f, policyNoteRef: v })} />
          </div>
          <div className="launch-actions">
            <button type="button" className="btn btn-sm" disabled={!photoDate || f.status !== "flagged"} onClick={() => { update({ ...f, waterPhotoDates: [...f.waterPhotoDates, photoDate] }); setPhotoDate(""); }}>Add photo date</button>
            <span className="small muted">Water photos: {f.waterPhotoDates.join(", ") || "none"}</span>
          </div>
          <Errors list={err[f.id] ?? []} />
          {f.status === "flagged" && <button type="button" className="btn btn-primary" onClick={() => { const e = canSendMold(f, dol); setErr({ ...err, [f.id]: e }); if (!e.length) update({ ...f, status: "sent_to_person" }); }}>Send to a person to decide</button>}
          {f.status === "sent_to_person" && (
            <div className="launch-form">
              <Text label="Decision (their words)" value={decision[f.id]?.text ?? ""} onChange={(v) => setDecision({ ...decision, [f.id]: { text: v, by: decision[f.id]?.by ?? "" } })} />
              <Text label="Decided by" value={decision[f.id]?.by ?? ""} onChange={(v) => setDecision({ ...decision, [f.id]: { text: decision[f.id]?.text ?? "", by: v } })} />
              <button type="button" className="btn btn-primary" onClick={() => { try { update(decideMold(f, decision[f.id]?.text ?? "", decision[f.id]?.by ?? "")); } catch (e) { setErr({ ...err, [f.id]: [(e as Error).message] }); } }}>Record decision</button>
            </div>
          )}
          {f.status === "decided" && <p><strong>Decision:</strong> {f.decision} — {f.decidedBy}</p>}
        </Card>
      ))}
    </Page>
  );
}

const DISCARD_LABEL: Record<DiscardStatus, string> = { proposed: "Proposed", approved: "Approved", rejected: "Rejected", held: "On hold", disposed: "Disposed" };

export function PreDisposalScreen() {
  const { claim } = useJob();
  const rooms = claim?.schedule.rooms_in_scope ?? [];
  const [lines, setLines] = useLaunch<DiscardLine[]>("pre-disposal", []);
  const blank: DiscardLine = { id: "", room: "", description: "", category: "", reason: "", replacementCost: "", qty: 1, identicalGroup: false, beforePhoto: null, customerSignoff: null, carrierSignoff: null, disposalMethod: "", disposalProof: null, status: "proposed" };
  const [d, setD] = useState<DiscardLine>(blank);
  const [err, setErr] = useState<Record<string, string[]>>({});
  const update = (l: DiscardLine) => setLines(lines.map((x) => (x.id === l.id ? l : x)));
  const act = (l: DiscardLine, to: DiscardStatus) => { try { update(transition(l, to)); setErr({ ...err, [l.id]: [] }); } catch (e) { setErr({ ...err, [l.id]: [(e as Error).message] }); } };
  return (
    <Page id={7} title="Non-salvageable gate" desc="Nothing is thrown out without a before-photo, a written reason, and written authorization with a visible signature. Authorization is always on." gate="Claim workflow">
      <Honest works={`Discard proposals, always-on written authorization with a visible signature, and disposal proof. ${PHOTO_NOTE}`} />
      <Card title="Propose discard">
        <PhotoPick label="Before-photo of the item" photo={d.beforePhoto} onPick={(p) => setD({ ...d, beforePhoto: p })} />
        <div className="launch-form">
          <Select label="Room" value={d.room} onChange={(v) => setD({ ...d, room: v })} options={[{ value: "", label: "Choose…" }, ...rooms.map((r) => ({ value: r, label: r }))]} />
          <Text label="Item" value={d.description} onChange={(v) => setD({ ...d, description: v })} />
          <Text label="Discard category" value={d.category} onChange={(v) => setD({ ...d, category: v })} />
          <Text label="Estimated replacement cost ($)" value={d.replacementCost} onChange={(v) => setD({ ...d, replacementCost: v })} />
          <Text label="Quantity" type="number" value={String(d.qty)} onChange={(v) => setD({ ...d, qty: Math.max(1, Math.floor(Number(v) || 1)) })} />
        </div>
        {d.qty > 1 && <Check label="These items are identical (grouped line)" checked={d.identicalGroup} onChange={(v) => setD({ ...d, identicalGroup: v })} />}
        <Text label="Justification reason" value={d.reason} onChange={(v) => setD({ ...d, reason: v })} area />
        <Errors list={err.new ?? []} />
        <button type="button" className="btn btn-primary" onClick={() => { const e = proposeErrors(d); setErr({ ...err, new: e }); if (!e.length) { setLines([...lines, { ...d, id: uid("dc") }]); setD(blank); } }}>Propose discard</button>
      </Card>
      {lines.map((l) => <DiscardCard key={l.id} l={l} errs={err[l.id] ?? []} update={update} act={act} />)}
    </Page>
  );
}

function DiscardCard({ l, errs, update, act }: { l: DiscardLine; errs: string[]; update: (l: DiscardLine) => void; act: (l: DiscardLine, to: DiscardStatus) => void }) {
  const [customerName, setCustomerName] = useState(l.customerSignoff?.name ?? "");
  const [carrierName, setCarrierName] = useState(l.carrierSignoff?.name ?? "");
  const [customerInk, setCustomerInk] = useState(Boolean(l.customerSignoff?.signed));
  const [carrierInk, setCarrierInk] = useState(Boolean(l.carrierSignoff?.signed));
  return (
    <Card title={`${l.description} · ${l.room}`} actions={<span className={`badge ${l.status === "disposed" || l.status === "approved" ? "badge-success" : l.status === "rejected" ? "badge-danger" : "badge-warn"}`}>{DISCARD_LABEL[l.status]}</span>}>
      <p className="small">{l.qty} × {l.category} · {usd(toCents(l.replacementCost) ?? 0)} each · {l.reason}</p>
      <Check label="The customer and the carrier must both sign before any discard (always on; cannot be turned off)" checked disabled onChange={() => {}} />
      {(l.status === "proposed" || l.status === "held") && (
        <>
          <div className="launch-form">
            <Text label="Customer name" value={customerName} onChange={setCustomerName} />
            <Text label="Carrier name" value={carrierName} onChange={setCarrierName} />
          </div>
          <SignaturePad label="Customer signature" onChange={(s) => { const ok = checkInk(s).ok; setCustomerInk(ok); update({ ...l, customerSignoff: { name: customerName, signed: ok } }); }} />
          <SignaturePad label="Carrier signature" onChange={(s) => { const ok = checkInk(s).ok; setCarrierInk(ok); update({ ...l, carrierSignoff: { name: carrierName, signed: ok } }); }} />
        </>
      )}
      {l.status === "approved" && (
        <>
          <div className="launch-form"><Text label="Disposal method" value={l.disposalMethod} onChange={(v) => update({ ...l, disposalMethod: v })} /></div>
          <PhotoPick label="Disposal proof photo" photo={l.disposalProof} onPick={(p) => update({ ...l, disposalProof: p })} />
        </>
      )}
      <Errors list={errs} />
      <div className="launch-actions">
        {(l.status === "proposed" || l.status === "held") && <button type="button" className="btn btn-primary btn-sm" onClick={() => act({ ...l, customerSignoff: { name: customerName, signed: customerInk }, carrierSignoff: { name: carrierName, signed: carrierInk } }, "approved")}>Approve discard</button>}
        {(l.status === "proposed" || l.status === "held") && <button type="button" className="btn btn-danger-soft btn-sm" onClick={() => act(l, "rejected")}>Reject</button>}
        {(l.status === "proposed" || l.status === "approved") && <button type="button" className="btn btn-sm" onClick={() => act(l, "held")}>Hold</button>}
        {l.status === "approved" && <button type="button" className="btn btn-primary btn-sm" onClick={() => act(l, "disposed")}>Confirm disposal</button>}
      </div>
      {l.customerSignoff?.signed && l.carrierSignoff?.signed && <p className="small muted"><Status ok yes="Signed" no="" /> Customer {l.customerSignoff.name} and carrier {l.carrierSignoff.name}</p>}
    </Card>
  );
}
