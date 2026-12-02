// Staff side of screens 13 and 14 (create, copy, revoke live links) and 18 (tenant review queue), plus the
// public portal pages for the customer (14, with insured upload 17) and adjuster (13).
import { useCallback, useEffect, useState } from "react";
import { get, post } from "../../api.ts";
import { Card, Errors, Honest, Kpis, Ok, Page, Select, Text, jpegThumb } from "../kit.tsx";
import { sha256Hex } from "../logic/hash.ts";
import { UPLOAD_STATUS_LABEL, type UploadStatus } from "../logic/uploads.ts";
import { todayCT } from "../job.ts";
import { useAccess } from "../access.ts";
import { useTenant } from "../store.ts";
import { actionBlock } from "../logic/access.ts";

interface LinkRow { token: string; role: "customer" | "adjuster"; path: string; createdAt: string; expiresAt: string; revokedAt: string | null; live: boolean }

function useStaffSession() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => { void get<{ reviewToken: string }>("/api/review").then((r) => setToken(r.reviewToken)).catch(() => setToken(null)); }, []);
  return token;
}

const fmt = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" }) + " CT";

export function LiveLinksScreen() {
  const reviewToken = useStaffSession();
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [audit, setAudit] = useState<{ at: string; token: string; role: string; action: string; ok: boolean }[]>([]);
  const [role, setRole] = useState<"customer" | "adjuster">("adjuster");
  const [hours, setHours] = useState("72");
  const [copied, setCopied] = useState("");
  const linkBlock = actionBlock(useAccess(), "send_packages");
  const company = useTenant();
  const load = useCallback(() => { void get(`/api/portal/links?company=${encodeURIComponent(company)}`).then((r) => { setLinks(r.links); setAudit(r.audit); }); }, [company]);
  useEffect(() => { if (reviewToken) load(); }, [reviewToken, load]);
  return (
    <Page id="13 · 14" title="Customer and adjuster live links" desc="Revocable, time-limited, view-only links. The customer sees progress and their own uploads; the adjuster sees only approved photos, items, boxes, custody, and approved uploads." gate="Portals">
      <Honest works="Real links served by this app: random tokens, expiry, revoke, every view and download logged, and no unapproved AI drafts ever shown." notYet="Links live in server memory; a server restart ends them until a hosted database is connected. Each link is scoped to the job it was created for. Links and uploads belong to the active company in this browser session; switching company shows that company's links only." />
      <Card title="Create a link">
        <div className="launch-form">
          <Select label="Who it is for" value={role} onChange={setRole} options={[{ value: "adjuster", label: "Adjuster" }, { value: "customer", label: "Customer (policyholder)" }]} />
          <Select label="Expires after" value={hours} onChange={setHours} options={[{ value: "24", label: "1 day" }, { value: "72", label: "3 days" }, { value: "168", label: "7 days" }, { value: "720", label: "30 days" }]} />
        </div>
        {linkBlock && <Errors list={[linkBlock]} />}
        <button type="button" className="btn btn-primary" disabled={!reviewToken || Boolean(linkBlock)} onClick={async () => { if (linkBlock) return; await post("/api/portal/links", { role, ttlHours: Number(hours), reviewToken, company }); load(); }}>Create link</button>
        <p className="small muted">Portals only ever show approved lines. A new job can still open an empty portal until lines are approved on Review.</p>
      </Card>
      {links.map((l) => (
        <Card key={l.token} title={`${l.role === "adjuster" ? "Adjuster" : "Customer"} link`} actions={<span className={`badge ${l.live ? "badge-success" : "badge-neutral"}`}>{l.revokedAt ? "Revoked" : l.live ? "Live" : "Expired"}</span>}>
          <p className="small mono">{location.origin}{l.path}</p>
          <p className="small muted">Created {fmt(l.createdAt)} · expires {fmt(l.expiresAt)}</p>
          <div className="launch-actions">
            <button type="button" className="btn btn-sm" disabled={!l.live} onClick={async () => { await navigator.clipboard?.writeText(`${location.origin}${l.path}`); setCopied(l.token); }}>{copied === l.token ? "Copied" : "Copy link"}</button>
            <a className="btn btn-sm" href={l.path} target="_blank" rel="noreferrer">Open</a>
            <button type="button" className="btn btn-sm btn-danger-soft" disabled={!!l.revokedAt || Boolean(linkBlock)} onClick={async () => { if (linkBlock) return; await post("/api/portal/revoke", { token: l.token, reviewToken, company }); load(); }}>Revoke</button>
          </div>
        </Card>
      ))}
      {audit.length > 0 && <Card title="Access log"><ul className="launch-log">{[...audit].reverse().slice(0, 40).map((a, i) => <li key={i} className={a.ok ? "" : "launch-bad"}>{fmt(a.at)} · {a.role} · {a.token} · {a.action}</li>)}</ul></Card>}
    </Page>
  );
}

interface QueueRow { id: string; kind: string; fileName: string; sha256: string; thumb: string; vendor: string; date: string; amount: string; room: string; itemId: string; note: string; submittedAt: string; status: UploadStatus; flags: string[]; reviewNote: string }

export function UploadQueueScreen() {
  const reviewToken = useStaffSession();
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const queueBlock = actionBlock(useAccess(), "approve_items");
  const company = useTenant();
  const load = useCallback(() => { void get(`/api/portal/queue?company=${encodeURIComponent(company)}`).then((r) => setRows(r.uploads)); }, [company]);
  useEffect(() => { if (reviewToken) load(); }, [reviewToken, load]);
  const pending = rows.filter((r) => r.status === "in_review");
  return (
    <Page id={18} title="Tenant review queue" desc="Receipts and photos the insured uploaded wait here until staff check the fields and approve them to the adjuster view or send them back." gate="Portals">
      <Honest works="Uploads from customer links with SHA-256, room and item tags, field flags, approve, and send back with a note." />
      <Kpis items={[{ label: "In review", value: pending.length }, { label: "Approved", value: rows.filter((r) => r.status === "approved").length }, { label: "Returned", value: rows.filter((r) => r.status === "returned").length }]} />
      <button type="button" className="btn btn-sm" onClick={load}>Refresh</button>
      {rows.length === 0 && <p className="muted">No uploads yet. Create a customer link on Live links and upload from it.</p>}
      {rows.map((u) => (
        <Card key={u.id} title={`${u.kind === "receipt" ? "Receipt" : "Item photo"} · ${u.fileName}`} actions={<span className={`badge ${u.status === "approved" ? "badge-success" : u.status === "returned" ? "badge-danger" : "badge-warn"}`}>{UPLOAD_STATUS_LABEL[u.status]}</span>}>
          <div className="launch-photo-row"><img src={u.thumb} alt={u.fileName} /><span className="small mono">SHA-256 {u.sha256.slice(0, 16)}…</span></div>
          <p className="small">{u.room}{u.itemId ? ` · item ${u.itemId}` : ""}{u.kind === "receipt" ? ` · ${u.vendor} · ${u.date} · $${u.amount}` : ""}{u.note ? ` · “${u.note}”` : ""}</p>
          {u.flags.length > 0 && <p className="small">{u.flags.map((f) => <span key={f} className="badge badge-warn">{f}</span>)}</p>}
          {u.status === "in_review" && queueBlock && <Errors list={[queueBlock]} />}
          {u.status === "in_review" && <>
            <Text label="Note to the insured (required to send back)" value={notes[u.id] ?? ""} onChange={(v) => setNotes({ ...notes, [u.id]: v })} />
            <div className="launch-actions">
              <button type="button" className="btn btn-sm btn-primary" disabled={Boolean(queueBlock)} onClick={async () => { if (queueBlock) return; await post("/api/portal/queue/decide", { id: u.id, decision: "approve", note: notes[u.id] ?? "", reviewToken, company }); load(); }}>Approve</button>
              <button type="button" className="btn btn-sm" disabled={Boolean(queueBlock)} onClick={async () => { if (queueBlock) return; await post("/api/portal/queue/decide", { id: u.id, decision: "send_back", note: notes[u.id] ?? "", reviewToken, company }); load(); }}>Send back</button>
            </div>
          </>}
          {u.reviewNote && <p className="small muted">Note: {u.reviewNote}</p>}
        </Card>
      ))}
    </Page>
  );
}

// ---------------- Public portal pages ----------------
export function PortalPage({ token }: { token: string }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("Rooms");
  const load = useCallback(() => {
    void fetch(`/api/portal/v/${token}`, { credentials: "omit" }).then(async (r) => { const j = await r.json(); if (!r.ok) setError(j.error ?? "This link is not available."); else { setData(j); setError(""); } });
  }, [token]);
  useEffect(load, [load]);
  if (error) return <main className="portal"><Card title="Link unavailable"><p>{error}</p></Card></main>;
  if (!data) return <main className="portal"><div className="skeleton-card" /></main>;
  const h = data.header;
  const isAdj = data.role === "adjuster";
  const tabs = isAdj ? ["Items", "Boxes", "Custody", "Uploads", "Downloads"] : ["Rooms", "Boxes", "Items", "My uploads", "Upload for adjuster"];
  if (!tabs.includes(tab)) setTimeout(() => setTab(tabs[0]), 0);
  return (
    <main className="portal">
      <header className="portal-head">
        <div><p className="launch-eyebrow">{isAdj ? "Adjuster view" : "Your claim"} · view only</p><h1 className="page-title">{h.project}</h1>
          <p className="small">Claim {h.claim_number}{isAdj ? ` · Policy ${h.policy_number} · ${h.carrier}` : ""} · {h.insured_name} · {h.loss_address}</p>
          <p className="small muted">Link expires {fmt(h.expires_at)}</p></div>
        <span className="mock-tag">MOCK sample claim</span>
      </header>
      <Kpis items={[{ label: "Rooms", value: data.kpis.rooms }, { label: "Boxes", value: data.kpis.boxes }, { label: "Approved items", value: data.kpis.approved_items }, { label: "At storage / returned", value: `${data.kpis.at_storage} / ${data.kpis.returned}` }]} />
      <nav className="tabs">{tabs.map((t) => <button key={t} type="button" className={`tab-btn${tab === t ? " active" : ""}`} onClick={() => setTab(t)} aria-pressed={tab === t}>{t}</button>)}</nav>
      {(tab === "Rooms") && <Card title="Rooms in scope"><ul className="launch-rows">{data.rooms.map((r: string) => <li key={r}>{r}</li>)}</ul></Card>}
      {tab === "Items" && <Card title="Approved items">{data.items.length === 0 ? <p className="muted">No items approved yet. Only items a person approved appear here.</p> : <div className="portal-items">{data.items.map((i: any) => <figure key={i.id}><img src={`/${i.photo}`} alt={i.description} loading="lazy" /><figcaption><strong>{i.category}</strong> · {i.room}<br />{i.description}</figcaption></figure>)}</div>}</Card>}
      {tab === "Boxes" && <Card title={isAdj ? "Approved boxes" : "Box progress"}><ul className="launch-rows">{data.boxes.length === 0 ? <li className="muted">None yet.</li> : data.boxes.map((b: any) => <li key={b.box_id}><span>{b.box_label ?? b.box_id} {b.room ? `· ${b.room}` : ""}</span><span className="badge badge-neutral">{b.stage ? String(b.stage).replace(/_/g, " ") : `${b.items.length} approved item(s)`}</span></li>)}</ul></Card>}
      {tab === "Custody" && <Card title="Custody log"><ul className="launch-log">{data.custody.map((c: any) => <li key={c.event_id}>{c.timestamp} · {c.box_id} · {c.event_type} → {c.to_location}</li>)}</ul></Card>}
      {(tab === "Uploads" || tab === "My uploads") && <Card title={isAdj ? "Approved insured uploads" : "Your uploads"}>{data.uploads.length === 0 ? <p className="muted">None yet.</p> : <ul className="launch-rows">{data.uploads.map((u: any) => <li key={u.id}><img src={u.thumb} alt="" /><span>{u.fileName} · {u.room}{u.vendor ? ` · ${u.vendor}` : ""}{u.amount ? ` · $${u.amount}` : ""}{u.reviewNote ? ` · Note: ${u.reviewNote}` : ""}</span>{!isAdj && <span className={`badge ${u.status === "approved" ? "badge-success" : u.status === "returned" ? "badge-danger" : "badge-warn"}`}>{UPLOAD_STATUS_LABEL[u.status as UploadStatus]}</span>}</li>)}</ul>}</Card>}
      {tab === "Downloads" && <Card title="Approved package"><a className="btn btn-primary" href={`/api/portal/v/${token}/inventory.csv`}>Download approved packet (CSV)</a><p className="small muted">Every download is checked against this live link and logged.</p></Card>}
      {tab === "Upload for adjuster" && <InsuredUpload token={token} rooms={data.rooms} items={data.items} onDone={load} />}
      {!isAdj && <Card title="Signing and messages"><p className="small">Your contract and Certificate of Satisfaction are signed with the crew on their device; ask for your PDF copy anytime. In-app messages are not connected yet — call or email the company.</p></Card>}
      <p className="fine-print">You cannot approve, send, or change anything from this page. Fictional sample claim for demonstration.</p>
    </main>
  );
}

function InsuredUpload({ token, rooms, items, onDone }: { token: string; rooms: string[]; items: { id: string; description: string; room: string }[]; onDone: () => void }) {
  const [kind, setKind] = useState<"receipt" | "photo">("receipt");
  const [file, setFile] = useState<File | null>(null);
  const [vendor, setVendor] = useState("");
  const [date, setDate] = useState("");
  const [amount, setAmount] = useState("");
  const [room, setRoom] = useState(rooms[0] ?? "");
  const [itemId, setItemId] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string[]>([]);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Upload for the adjuster">
      <p className="small">Your file goes to the company's review queue first. The original stays on your device; we keep a small preview and a SHA-256 fingerprint of the original. Photos are never sent to shopping or price-lookup services.</p>
      <div className="launch-form">
        <Select label="What is it?" value={kind} onChange={setKind} options={[{ value: "receipt", label: "Receipt" }, { value: "photo", label: "Item photo" }]} />
        <label className="launch-field"><span className="field-label">File</span><input className="field-input" type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        {kind === "receipt" && <><Text label="Vendor name" value={vendor} onChange={setVendor} required /><Text label="Receipt date" type="date" value={date} onChange={setDate} required /><Text label="Amount ($)" value={amount} onChange={setAmount} required /></>}
        <Select label="Room" value={room} onChange={setRoom} options={rooms.map((r) => ({ value: r, label: r }))} />
        <Select label="Item (optional)" value={itemId} onChange={setItemId} options={[{ value: "", label: "Not tied to one item" }, ...items.filter((i) => i.room === room || !room).map((i) => ({ value: i.id, label: i.description.slice(0, 60) }))]} />
        <Text label="Note (optional)" value={note} onChange={setNote} />
      </div>
      <Errors list={err} />
      {ok && <Ok>Sent for review. You'll see its status under My uploads.</Ok>}
      <div className="launch-actions">
        <button type="button" className="btn btn-primary" disabled={!file || busy} onClick={async () => {
          if (!file) return;
          setBusy(true); setOk(false);
          try {
            const sha256 = await sha256Hex(new Uint8Array(await file.arrayBuffer()));
            let thumb = await jpegThumb(file, 320, 0.7);
            if (thumb.length > 60_000) thumb = await jpegThumb(file, 200, 0.6);
            const r = await fetch(`/api/portal/v/${token}/upload`, { method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, fileName: file.name, sha256, originalBytes: file.size, capturedAt: new Date(file.lastModified || Date.now()).toISOString(), thumb, vendor, date, amount, room, itemId, note }) });
            const j = await r.json();
            if (!r.ok) setErr(j.errors ?? [j.error]); else { setErr([]); setOk(true); setFile(null); onDone(); }
          } catch (e) { setErr([`Could not read that file: ${(e as Error).message}`]); } finally { setBusy(false); }
        }}>{busy ? "Sending…" : "Submit for review"}</button>
        <button type="button" className="btn" onClick={() => { setFile(null); setVendor(""); setDate(""); setAmount(""); setNote(""); setErr([]); }}>Cancel</button>
      </div>
      <p className="small muted">Today is {todayCT()} (Central).</p>
    </Card>
  );
}
