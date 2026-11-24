import { useData } from "../useData.ts";
import { post } from "../api.ts";
export default function Review() {
  const { data, reload } = useData("/api/review");
  if (!data) return <p>Loading…</p>;
  const act = (id: string, a: "approve" | "reject") => post(`/api/review/${id}/${a}`).then(reload);
  return (
    <section>
      <h2>Review</h2>
      <p className="muted">Nothing is final until a person approves it. Low-confidence and high-value lines wait here.</p>
      <button onClick={() => post("/api/review/approve-confident").then(reload)}>Approve all confident lines</button>
      <ul className="list">{data.items.map((i: any) => (
        <li key={i.id}>
          <img src={`/${i.photo}`} alt="" />
          <span>{i.description}<br /><small className="muted">{i.review_reason}</small></span>
          <span>{i.status === "draft" ? <><button onClick={() => act(i.id, "approve")}>Approve</button><button onClick={() => act(i.id, "reject")}>Reject</button></> : <b>{i.status}</b>}</span>
        </li>))}
      </ul>
    </section>
  );
}
