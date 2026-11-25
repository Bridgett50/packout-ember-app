import { useData } from "../useData.ts";
import { post } from "../api.ts";
import { IconBox, IconCheck } from "../components/Icons.tsx";

export default function Pack() {
  const { data, reload } = useData("/api/pack");
  if (!data) {
    return (
      <section className="skeleton-stack" aria-label="Loading pack boxes">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </section>
    );
  }

  const boxes = data.boxes ?? [];
  const approvedBoxes = boxes.filter((b: any) => b.status === "approved").length;
  const totalLines = boxes.reduce((s: number, b: any) => s + (b.lines?.length ?? 0), 0);

  return (
    <section className="group-section">
      <div className="page-head">
        <div>
          <h1 className="page-title">Pack plan: {data.room}</h1>
          <p className="page-desc">
            Sample pack layout and tool log. A box becomes final only after you approve it here, and only once every item inside it is approved on Review.
          </p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Active room</span>
          <strong className="kpi-value">{data.room}</strong>
          <span className="kpi-hint">Sample pack workspace</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Boxes approved</span>
          <strong className="kpi-value">{approvedBoxes} / {boxes.length}</strong>
          <span className="kpi-hint">{totalLines} assigned items</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Tool calls logged</span>
          <strong className="kpi-value">{data.tool_log?.length ?? 0}</strong>
          <span className="kpi-hint">Validated one-item-one-box</span>
        </div>
      </div>

      <div className="box-grid">
        {boxes.map((b: any) => {
          const ready = b.lines.every((l: any) => l.status === "approved");
          const approved = b.status === "approved";
          return (
            <div key={b.box_id} className="card box-card">
              <div className="box-head">
                <div>
                  <div className="item-title-line">
                    <IconBox size={18} />
                    <h2 className="room-name">Box {b.box_id}</h2>
                  </div>
                  <p className="room-sub">Size: {b.size}{b.fragile ? " · Fragile handling" : ""}</p>
                </div>
                <span className={`badge ${approved ? "badge-success" : "badge-neutral"}`}>{b.status}</span>
              </div>

              <ul className="box-lines">
                {b.lines.map((l: any) => (
                  <li key={l.id} className="box-line">
                    <span>
                      <strong className="mono">{l.id}</strong> · {String(l.description ?? "").replace(/^MOCK draft:\s*/i, "")}
                    </span>
                    <span className={`badge ${l.status === "approved" ? "badge-success" : l.status === "rejected" ? "badge-danger" : "badge-warn"}`}>
                      {l.status}
                    </span>
                  </li>
                ))}
              </ul>

              {!approved && (
                <button
                  type="button"
                  className={`btn ${ready ? "btn-primary" : ""}`}
                  disabled={!ready}
                  onClick={() => post(`/api/pack/box/${b.box_id}/approve`, { reviewToken: data.reviewToken }).then(reload)}
                >
                  <IconCheck size={16} />
                  {ready ? `Approve box ${b.box_id}` : "Approve every item in this box on Review first"}
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="card card-pad group-section">
        <div>
          <h2 className="room-name">Pack agent tool log (sample)</h2>
          <p className="room-sub">Step-by-step constraint checks recorded during box assignment.</p>
        </div>
        <ol className="timeline">
          {data.tool_log.map((s: any) => {
            const bad = String(s.check).startsWith("rejected");
            return (
              <li key={s.step} className={`timeline-item${bad ? " bad" : ""}`}>
                <span className="timeline-dot" />
                <div className="timeline-card">
                  <div className="timeline-top">
                    <span className="mono">
                      #{s.step} {s.tool}({JSON.stringify(s.args)})
                    </span>
                    <span className={`badge ${bad ? "badge-danger" : "badge-success"}`}>{s.check}</span>
                  </div>
                  <span className="muted" style={{ fontSize: 13 }}>Result: {s.result}</span>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
