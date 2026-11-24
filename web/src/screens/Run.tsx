import { useData } from "../useData.ts";
export default function Run() {
  const { data } = useData("/api/run");
  if (!data) return <p>Loading…</p>;
  const review = data.items.filter((i: any) => i.needs_review).length;
  return (
    <section>
      <h2>Run</h2>
      <p className="muted">Photos go to muse-ember-1.0 {data.batch_size} per request at 512 px. Counters below are MOCK until the first live run.</p>
      <div className="stats">
        <div><b>{data.items.length}</b><span>drafts (MOCK)</span></div>
        <div><b>{review}</b><span>waiting for a person</span></div>
        <div><b>{data.photos_total}</b><span>photos in job</span></div>
      </div>
      <ul className="list">{data.items.map((i: any) => <li key={i.id}><img src={`/${i.photo}`} alt="" /><span>{i.description}</span><span className="muted">{i.room} · conf {i.confidence}</span></li>)}</ul>
    </section>
  );
}
