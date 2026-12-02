import { useMemo, useState } from "react";
import { useData } from "../useData.ts";
import { DEMO_JOB_ID, useActiveJob } from "../active-job.ts";
import { IconSearch } from "../components/Icons.tsx";
import { MATERIAL_LABELS, type OpsData } from "../ops.ts";
import { clean, fmtDateTime } from "../claim.ts";
import { postChecked } from "../api.ts";
import { InventoryPhoto } from "../components/InventoryPhoto.tsx";

function cleanTitle(s: string) {
  const cleaned = s.replace(/^MOCK draft:\s*/i, "");
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export default function Run() {
  const { data, error, reload } = useData("/api/run");
  const { data: ops } = useData<OpsData>("/api/ops");
  const { data: status } = useData<{ inventoryReplayEnabled?: boolean }>("/api/status");
  const isDemo = useActiveJob() === DEMO_JOB_ID;
  const [roomFilter, setRoomFilter] = useState("All");
  const [query, setQuery] = useState("");
  const [running, setRunning] = useState(false);
  const [generated, setGenerated] = useState(false);
  const [runError, setRunError] = useState("");

  const items: any[] = data?.items ?? [];
  const rooms = useMemo(() => ["All", ...Array.from(new Set(items.map((i) => i.room)))], [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (roomFilter !== "All" && i.room !== roomFilter) return false;
      if (!q) return true;
      return (
        String(i.description).toLowerCase().includes(q) ||
        String(i.category).toLowerCase().includes(q) ||
        String(i.room).toLowerCase().includes(q)
      );
    });
  }, [items, roomFilter, query]);

  if (error) return <p role="alert">Could not load inventory drafts. <button className="btn btn-sm" onClick={reload}>Try again</button></p>;
  if (!data) {
    return (
      <section className="skeleton-stack" aria-label="Loading run drafts">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </section>
    );
  }

  const needsReview = items.filter((i) => i.needs_review).length;

  return (
    <section className="group-section">
      <div className="page-head">
        <div>
          <h1 className="page-title">Draft inventory run</h1>
          <p className="page-desc">
            {isDemo
              ? <>Recorded Muse Ember room-scan results on licensed sample photos for the fictional Jordan Ellery seeded demo claim.</>
              : <>Inventory drafts for this job. Review each line before it can appear in an export.</>}
          </p>
        </div>
      </div>

      {!isDemo && status && <section className="card card-pad group-section" aria-label="Generate inventory drafts">
        {status.inventoryReplayEnabled ? (
          <>
            <p>Generate test drafts from this job’s saved room photos. Replay uses sample results and makes no live model calls.</p>
            <button type="button" className="btn btn-primary" disabled={running || generated || items.length > 0} onClick={async () => {
              setRunning(true);
              setRunError("");
              try {
                await postChecked("/api/run/inventory");
                setGenerated(true);
                reload();
              } catch (e) {
                setRunError(e instanceof Error ? e.message : "Could not generate inventory drafts.");
              } finally {
                setRunning(false);
              }
            }}>{running ? "Generating drafts…" : "Generate test drafts"}</button>
            {(generated || items.length > 0) && <p>Drafts are available for this job. Open Review to decide them.</p>}
            {runError && <p role="alert">{runError}</p>}
          </>
        ) : <p>Live inventory generation is unavailable on this build.</p>}
      </section>}

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Draft items</span>
          <strong className="kpi-value">{items.length}</strong>
          {isDemo && <span className="kpi-hint">Sample preview set</span>}
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Closer look flagged</span>
          <strong className="kpi-value">{needsReview}</strong>
          <span className="kpi-hint">Low confidence or high value</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{isDemo ? "Demo photo pool" : "Photos processed"}</span>
          <strong className="kpi-value">{data.photos_total}</strong>
          {isDemo && <span className="kpi-hint">Batch size {data.batch_size} @ 512 px</span>}
        </div>
      </div>

      {isDemo && ops && (
        <section className="card card-pad" aria-label="Room-scan materials needed" style={{ marginBottom: 20 }} data-testid="room-scan">
          <div className="page-head" style={{ marginBottom: 8 }}>
            <div>
              <h2 className="info-card-title">Room-scan materials needed</h2>
              <p className="page-desc" style={{ margin: "6px 0 0" }}>
                {ops.materials.source} Approved by {clean(ops.materials.approved_by)} on {fmtDateTime(ops.materials.approved_at)}.
                Counts are a MOCK approval estimate, not a live vendor order.
              </p>
            </div>
            <span className="badge badge-success">{ops.materials.status}</span>
          </div>
          <div className="materials-counts" style={{ marginBottom: 12 }}>
            {MATERIAL_LABELS.map(({ key, label }) => (
              <div key={key} className="materials-count">
                <span>{label}</span>
                <strong>{ops.materials.totals[key]}</strong>
              </div>
            ))}
          </div>
          <div className="materials-stack">
            {(ops.materials.rooms ?? []).map((room) => (
              <article key={room.room} className="card materials-card" aria-label={`${room.room} materials`}>
                <div className="item-title-line">
                  <span className="item-name">{room.room}</span>
                  <span className="badge badge-success">{room.status}</span>
                </div>
                <p className="materials-note"><span className="item-field-label">Contents:</span> {room.contents || room.contents_summary}</p>
                <p className="materials-note"><span className="item-field-label">Condition:</span> {room.condition || room.condition_notes}</p>
                <div className="materials-counts">
                  {MATERIAL_LABELS.map(({ key, label }) => (
                    <div key={key} className="materials-count">
                      <span>{label}</span>
                      <strong>{(room.materials_needed || room.materials)?.[key]}</strong>
                    </div>
                  ))}
                </div>
                {room.materials_needed?.tools?.length ? (
                  <p className="materials-note"><span className="item-field-label">Tools:</span> {room.materials_needed.tools.join(", ")}</p>
                ) : null}
                {room.materials_needed?.labor_or_vendor ? (
                  <p className="materials-note"><span className="item-field-label">Labor or vendor:</span> {room.materials_needed.labor_or_vendor}</p>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      )}

      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="Filter by room">
          {rooms.map((r) => (
            <button
              key={r}
              type="button"
              role="tab"
              aria-selected={roomFilter === r}
              className={`tab-btn${roomFilter === r ? " active" : ""}`}
              onClick={() => setRoomFilter(r)}
            >
              {r}
            </button>
          ))}
        </div>
        <div className="search-box">
          <IconSearch size={16} />
          <input
            className="search-input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search items or rooms…"
            aria-label="Search draft items"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card empty-state">
          <strong>No matching drafts</strong>
          <span className="muted">Try clearing the search query or switching room filters.</span>
        </div>
      ) : (
        Array.from(
          filtered.reduce<Map<string, any[]>>((m, item) => {
            const arr = m.get(item.room) ?? [];
            arr.push(item);
            m.set(item.room, arr);
            return m;
          }, new Map()),
        ).map(([roomName, roomItems]) => (
          <div key={roomName} className="group-section">
            <div className="group-head">
              <h2 className="group-title">{roomName}</h2>
              <span className="muted" style={{ fontSize: 13 }}>{roomItems.length} item{roomItems.length === 1 ? "" : "s"}</span>
            </div>
            <div className="item-stack">
              {roomItems.map((i: any) => {
                const pct = Math.round((i.confidence ?? 0) * 100);
                const statusClass =
                  i.status === "approved" ? "badge-success" :
                  i.status === "rejected" ? "badge-danger" :
                  i.needs_review ? "badge-warn" : "badge-neutral";
                return (
                  <div key={i.id} className="item-row">
                    <InventoryPhoto photo={i.photo} alt={cleanTitle(i.description)} />
                    <div className="item-main">
                      <div className="item-title-line">
                        <span className="item-name">{cleanTitle(i.description)}</span>
                        {i.high_value && <span className="badge badge-warn">High value</span>}
                        {i.fragile && <span className="badge badge-teal">Fragile</span>}
                      </div>
                      <div className="item-fields">
                        <span><span className="item-field-label">Room:</span> {i.room}</span>
                        <span><span className="item-field-label">Category:</span> {i.category}</span>
                        <span><span className="item-field-label">Qty:</span> {i.qty ?? 1}</span>
                        <span><span className="item-field-label">Est. value:</span> {i.est_value ?? (i.high_value ? "Confirm value" : "Pending live run")}</span>
                      </div>
                    </div>
                    <div className="item-right">
                      <span className={`badge ${pct >= 80 ? "badge-teal" : "badge-warn"}`}>{pct}% conf</span>
                      <span className={`badge ${statusClass}`}>{i.status}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}
    </section>
  );
}
