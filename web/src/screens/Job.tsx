import { useData } from "../useData.ts";
export default function Job() {
  const { data } = useData("/api/job");
  if (!data) return <p>Loading…</p>;
  return (
    <section>
      <h2>{data.job.name}</h2>
      <p className="muted">Rooms and photos for this job. Photos: Open Images, CC BY 2.0 (see photos/ATTRIBUTION.md). No client photos.</p>
      {data.job.rooms.map((r: any) => (
        <div key={r.name} className="room">
          <h3>{r.name} <span className="muted">({r.photos.length} photos)</span></h3>
          <div className="grid">{r.photos.slice(0, 12).map((p: string) => <img key={p} src={`/${p}`} alt="" loading="lazy" />)}</div>
        </div>
      ))}
    </section>
  );
}
