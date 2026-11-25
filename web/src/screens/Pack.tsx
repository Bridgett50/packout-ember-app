import { useData } from "../useData.ts";
import { post } from "../api.ts";
export default function Pack() {
  const { data, reload } = useData("/api/pack");
  if (!data) return <p>Loading…</p>;
  return (
    <section>
      <h2>Pack: {data.room}</h2>
      <p className="muted">MOCK. The pack agent is not built yet and no Muse Ember call has been made. The tool log and box below are fixture data that show the planned layout. A box is final only after a person approves it here, and only once every line in it is approved on Review.</p>
      {data.boxes.map((b: any) => {
        const ready = b.lines.every((l: any) => l.status === "approved");
        return (
          <div key={b.box_id} className="room">
            <h3>Box {b.box_id} <span className="muted">({b.size}{b.fragile ? ", fragile" : ""}) · {b.status}</span></h3>
            <ul>{b.lines.map((l: any) => <li key={l.id}>{l.id}: {l.description} <small className="muted">[{l.status}]</small></li>)}</ul>
            {b.status !== "approved" && (
              <button disabled={!ready} onClick={() => post(`/api/pack/box/${b.box_id}/approve`, { reviewToken: data.reviewToken }).then(reload)}>
                {ready ? `Approve box ${b.box_id}` : "Approve every line in this box on Review first"}
              </button>
            )}
          </div>
        );
      })}
      <h3>Tool log (MOCK)</h3>
      <ol className="log">{data.tool_log.map((s: any) => (
        <li key={s.step} className={s.check.startsWith("rejected") ? "bad" : ""}><code>{s.tool}({JSON.stringify(s.args)})</code> → {s.result} <small>[{s.check}]</small></li>
      ))}</ol>
    </section>
  );
}
