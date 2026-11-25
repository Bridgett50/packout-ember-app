import { useData } from "../useData.ts";
import { post } from "../api.ts";
// R9: every line is listed here before it can be approved. There is no "approve all".
export default function Review() {
  const { data, reload } = useData("/api/review");
  if (!data) return <p>Loading…</p>;
  const act = (id: string, a: "approve" | "reject") => post(`/api/review/${id}/${a}`).then(reload);
  const closer = data.items.filter((i: any) => i.needs_review);
  const confident = data.items.filter((i: any) => !i.needs_review);
  const confidentDrafts = confident.filter((i: any) => i.status === "draft");
  const row = (i: any) => (
    <li key={i.id}>
      <img src={`/${i.photo}`} alt="" />
      <span>{i.description}<br /><small className="muted">{i.room} · {i.review_reason ?? `confidence ${i.confidence} (MOCK)`}</small></span>
      <span>{i.status === "draft" ? <><button onClick={() => act(i.id, "approve")}>Approve</button><button onClick={() => act(i.id, "reject")}>Reject</button></> : <b>{i.status}</b>}</span>
    </li>
  );
  return (
    <section>
      <h2>Review</h2>
      <p className="muted">MOCK lines. Nothing is final until a person approves it. Every line is listed below before it can be approved.</p>
      <h3>Needs a closer look ({closer.length})</h3>
      <p className="muted">Low-confidence and high-value lines. Approve or reject each one on its own.</p>
      <ul className="list">{closer.map(row)}</ul>
      <h3>Confident lines ({confident.length})</h3>
      <p className="muted">Read each line below. You can approve or reject one at a time, or approve the {confidentDrafts.length} draft lines listed here together.</p>
      <ul className="list">{confident.map(row)}</ul>
      {confidentDrafts.length > 0 && (
        <button onClick={() => post("/api/review/approve-listed", { ids: confidentDrafts.map((i: any) => i.id) }).then(reload)}>
          Approve the {confidentDrafts.length} confident lines listed above
        </button>
      )}
    </section>
  );
}
