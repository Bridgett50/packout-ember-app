import { useEffect, useState, useCallback } from "react";
import { useData } from "../useData.ts";
import { post, postQuiet } from "../api.ts";

// R9: every line is rendered and acked on screen before it can be approved. There is no "approve all".
function ReviewRow({ item, reviewToken, acked, onAck, onAct }: {
  item: any;
  reviewToken: string;
  acked: boolean;
  onAck: (id: string) => void;
  onAct: (id: string, action: "approve" | "reject") => void;
}) {
  useEffect(() => {
    let cancelled = false;
    if (!reviewToken) return;
    postQuiet("/api/review/shown", { id: item.id, reviewToken }).then((ok) => {
      if (ok && !cancelled) onAck(item.id);
    });
    return () => { cancelled = true; };
  }, [item.id, reviewToken, onAck]);

  return (
    <li>
      <img src={`/${item.photo}`} alt="" />
      <span>{item.description}<br /><small className="muted">{item.room} · {item.review_reason ?? `confidence ${item.confidence} (MOCK)`}</small></span>
      <span>
        {item.status === "draft" ? (
          <>
            <button disabled={!acked} onClick={() => onAct(item.id, "approve")}>Approve</button>
            <button disabled={!acked} onClick={() => onAct(item.id, "reject")}>Reject</button>
          </>
        ) : <b>{item.status}</b>}
      </span>
    </li>
  );
}

export default function Review() {
  const { data, reload } = useData("/api/review");
  const [ackedIds, setAckedIds] = useState<Set<string>>(() => new Set());
  const onAck = useCallback((id: string) => {
    setAckedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  if (!data) return <p>Loading…</p>;
  const reviewToken: string = data.reviewToken;
  const act = (id: string, a: "approve" | "reject") => post(`/api/review/${id}/${a}`, { reviewToken }).then(reload);
  const closer = data.items.filter((i: any) => i.needs_review);
  const confident = data.items.filter((i: any) => !i.needs_review);
  const confidentDrafts = confident.filter((i: any) => i.status === "draft");
  const allConfidentAcked = confidentDrafts.every((i: any) => ackedIds.has(i.id));

  return (
    <section>
      <h2>Review</h2>
      <p className="muted">MOCK lines. Nothing is final until a person approves it. Every line is rendered below before it can be approved.</p>
      <h3>Needs a closer look ({closer.length})</h3>
      <p className="muted">Low-confidence and high-value lines. Approve or reject each one on its own.</p>
      <ul className="list">
        {closer.map((i: any) => (
          <ReviewRow key={i.id} item={i} reviewToken={reviewToken} acked={ackedIds.has(i.id)} onAck={onAck} onAct={act} />
        ))}
      </ul>
      <h3>Confident lines ({confident.length})</h3>
      <p className="muted">Read each line below. You can approve or reject one at a time, or approve the {confidentDrafts.length} draft lines listed here together.</p>
      <ul className="list">
        {confident.map((i: any) => (
          <ReviewRow key={i.id} item={i} reviewToken={reviewToken} acked={ackedIds.has(i.id)} onAck={onAck} onAct={act} />
        ))}
      </ul>
      {confidentDrafts.length > 0 && (
        <button
          disabled={!allConfidentAcked}
          onClick={() => post("/api/review/approve-listed", { ids: confidentDrafts.map((i: any) => i.id), reviewToken }).then(reload)}
        >
          Approve the {confidentDrafts.length} confident lines listed above
        </button>
      )}
    </section>
  );
}
