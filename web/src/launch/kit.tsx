// Small shared UI pieces for launch screens: page frame, honest status labels, inputs, photo picker,
// signature pad, and downloads. Matches the existing card/badge/button styles.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { sha256Hex } from "./logic/hash.ts";
import type { PhotoRef } from "./logic/field.ts";
import type { InkStroke } from "./logic/pdf.ts";
import { PAD_H, PAD_W, checkInk } from "./logic/esign.ts";
import { uid } from "./store.ts";

export function Page({ id, title, desc, children, gate }: { id: number | string; title: string; desc: string; children: ReactNode; gate?: string }) {
  return (
    <section className="group-section launch-page" data-screen={id}>
      <div className="page-head">
        <div>
          <p className="launch-eyebrow">Screen {id}{gate ? ` · ${gate}` : ""}</p>
          <h1 className="page-title">{title}</h1>
          <p className="page-desc">{desc}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

/** Says plainly what works and what is not connected. Every launch screen shows one. */
export function Honest({ works, notYet }: { works: string; notYet?: string }) {
  return (
    <div className="launch-honest" role="note">
      <span className="badge badge-success">Works now</span>
      <span>{works}</span>
      {notYet && (<><span className="badge badge-warn">Not connected yet</span><span>{notYet}</span></>)}
    </div>
  );
}

export function Card({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card card-pad launch-card" aria-label={title}>
      <header className="launch-card-head"><h2 className="info-card-title">{title}</h2>{actions && <div className="launch-actions">{actions}</div>}</header>
      {children}
    </section>
  );
}

export function Text({ label, value, onChange, placeholder, type = "text", required, area }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string; required?: boolean; area?: boolean }) {
  return (
    <label className="launch-field">
      <span className="field-label">{label}{required && <span className="launch-req" aria-hidden="true"> *</span>}</span>
      {area
        ? <textarea className="field-input" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} rows={3} />
        : <input className="field-input" type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} required={required} />}
    </label>
  );
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void }) {
  return (
    <label className="launch-field">
      <span className="field-label">{label}</span>
      <select className="field-input" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function Check({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="launch-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Errors({ list }: { list: string[] }) {
  if (list.length === 0) return null;
  return <ul className="launch-errors" role="alert">{list.map((e) => <li key={e}>{e}</li>)}</ul>;
}

export function Ok({ children }: { children: ReactNode }) {
  return <p className="launch-ok" role="status">{children}</p>;
}

export function Status({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return <span className={`badge ${ok ? "badge-success" : "badge-warn"}`}>{ok ? yes : no}</span>;
}

/** Downscale an image to a small JPEG preview in the browser. */
export async function jpegThumb(file: Blob, max = 320, quality = 0.72): Promise<string> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * s));
  c.height = Math.max(1, Math.round(bmp.height * s));
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", quality);
}

/** Hash the original file bytes and keep a small preview. The original never leaves this device. */
export async function photoFromFile(file: File): Promise<PhotoRef> {
  const sha256 = await sha256Hex(new Uint8Array(await file.arrayBuffer()));
  let thumb: string | undefined;
  try { thumb = await jpegThumb(file, 240, 0.7); } catch { thumb = undefined; }
  return { id: uid("ph"), name: file.name, sha256, takenAt: new Date(file.lastModified || Date.now()).toISOString(), thumb };
}

export function PhotoPick({ label, photo, onPick, capture = true }: { label: string; photo: PhotoRef | null | undefined; onPick: (p: PhotoRef | null) => void; capture?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="launch-photo">
      <span className="field-label">{label}</span>
      {photo ? (
        <div className="launch-photo-row">
          {photo.thumb ? <img src={photo.thumb} alt={label} /> : <span className="launch-photo-ph">No preview</span>}
          <span className="small muted mono" title={photo.sha256}>{photo.name} · SHA-256 {photo.sha256.slice(0, 12)}…</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPick(null)}>Remove</button>
        </div>
      ) : (
        <label className="btn btn-sm launch-file">
          {busy ? "Hashing…" : "Add photo"}
          <input type="file" accept="image/*" {...(capture ? { capture: "environment" as const } : {})} onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setBusy(true);
            try { onPick(await photoFromFile(f)); } finally { setBusy(false); e.target.value = ""; }
          }} />
        </label>
      )}
    </div>
  );
}

/** Visible-ink signature pad. Pointer events cover mouse, pen, and touch. */
export function SignaturePad({ label, onChange, disabled }: { label: string; onChange: (s: InkStroke[]) => void; disabled?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<InkStroke[]>([]);
  const drawing = useRef(false);
  const [info, setInfo] = useState("Sign inside the box with a finger, pen, or mouse.");

  const redraw = () => {
    const c = ref.current!;
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, c.width, c.height);
    g.strokeStyle = "#12295a"; g.lineWidth = 2.4; g.lineCap = "round"; g.lineJoin = "round";
    for (const st of strokes.current) {
      g.beginPath();
      st.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      if (st.length === 1) g.lineTo(st[0].x + 0.5, st[0].y);
      g.stroke();
    }
    g.strokeStyle = "#c9c0b4"; g.lineWidth = 1; g.beginPath(); g.moveTo(16, PAD_H - 28); g.lineTo(PAD_W - 16, PAD_H - 28); g.stroke();
  };
  useEffect(redraw, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.min(PAD_W, Math.max(0, ((e.clientX - r.left) / r.width) * PAD_W)), y: Math.min(PAD_H, Math.max(0, ((e.clientY - r.top) / r.height) * PAD_H)) };
  };
  const finish = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const chk = checkInk(strokes.current);
    setInfo(chk.ok ? "Signature captured." : chk.reasons[0]);
    onChange(strokes.current.map((s) => s.map((p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }))));
  };

  return (
    <div className="launch-sig">
      <span className="field-label">{label}</span>
      <canvas
        ref={ref} width={PAD_W} height={PAD_H} className={`launch-sig-canvas${disabled ? " disabled" : ""}`} aria-label={label} role="img"
        onPointerDown={(e) => { if (disabled) return; e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; strokes.current.push([point(e)]); redraw(); }}
        onPointerMove={(e) => { if (!drawing.current) return; const s = strokes.current[strokes.current.length - 1]; if (s.length < 1500) s.push(point(e)); redraw(); }}
        onPointerUp={finish} onPointerCancel={finish} onPointerLeave={finish}
      />
      <div className="launch-sig-foot">
        <span className="small muted">{info}</span>
        <button type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={() => { strokes.current = []; redraw(); setInfo("Cleared. Sign again."); onChange([]); }}>Clear signature</button>
      </div>
    </div>
  );
}

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function Kpis({ items }: { items: { label: string; value: ReactNode; hint?: string }[] }) {
  return (
    <div className="kpi-grid launch-kpis">
      {items.map((k) => (
        <div key={k.label} className="kpi-card"><span className="kpi-label">{k.label}</span><strong className="kpi-value">{k.value}</strong>{k.hint && <span className="kpi-hint">{k.hint}</span>}</div>
      ))}
    </div>
  );
}
