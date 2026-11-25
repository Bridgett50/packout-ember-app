import { useData } from "../useData.ts";
import { post } from "../api.ts";

export default function Export() {
  const { data, reload } = useData("/api/export");
  if (!data) return <p>Loading…</p>;

  return (
    <section>
      <h2>Export</h2>
      <p className="muted">
        The CSV holds only lines a person approved on Review. A box ID appears only for boxes a person approved on Pack.
        Data is MOCK. The spreadsheet adapter is not built yet (Gate 2).
      </p>
      <p>
        Approved lines ready: <b>{data.approvedCount}</b> · Approved boxes: <b>{data.approvedBoxesCount}</b>
      </p>
      {!data.exportConfirmed ? (
        <button disabled={data.approvedCount === 0} onClick={() => post("/api/export/confirm", { reviewToken: data.reviewToken }).then(reload)}>
          {data.approvedCount === 0 ? "Approve at least one line on Review first" : "Confirm export"}
        </button>
      ) : (
        <a className="button" href="/api/export.csv" download="packout-ember-export.csv">
          Download CSV of approved lines
        </a>
      )}
    </section>
  );
}
