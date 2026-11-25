// Read-only claim summary shown above every screen (R10). MOCK data from GET /api/claim; nothing here is editable.
import { useData } from "../useData.ts";
import { STATUS_BADGE, clean, type ClaimData } from "../claim.ts";

export default function ClaimHeader() {
  const { data } = useData<ClaimData>("/api/claim");
  if (!data) return <div className="claim-header claim-header-loading" aria-hidden="true" />;
  const { customer, claim, adjuster, job } = data;
  return (
    <section className="claim-header" aria-label="Claim summary (read-only, MOCK sample data)">
      <div className="claim-header-main">
        <span className="claim-header-name">{clean(customer.insured_name)}</span>
        <span className={`badge ${STATUS_BADGE[job.status]}`}>{job.status}</span>
        <span className="mock-tag" title={data.label}>MOCK</span>
      </div>
      <dl className="claim-header-facts">
        <div><dt>Claim</dt><dd>{claim.claim_number}</dd></div>
        <div><dt>Carrier</dt><dd>{clean(claim.carrier)}</dd></div>
        <div><dt>Adjuster</dt><dd>{clean(adjuster.name)}</dd></div>
      </dl>
    </section>
  );
}
