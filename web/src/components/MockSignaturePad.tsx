// MOCK SignaturePad receipt only. This is not a production e-sign control and creates no legal signature.
import { fmtDateTime } from "../claim.ts";

export default function MockSignaturePad({
  label,
  signer,
  signedAt,
  method,
  status,
}: {
  label: string;
  signer: string;
  signedAt: string | null;
  method: string;
  status: string;
}) {
  const signed = status === "signed" && Boolean(signedAt);
  return (
    <figure className="signature-pad" aria-label={label}>
      <figcaption>
        <strong>{label}</strong>
        <span className="mock-tag">MOCK</span>
      </figcaption>
      <svg viewBox="0 0 280 72" role="img" aria-label={signed ? `MOCK signature of ${signer}` : "Signature pending"}>
        <rect x="0.5" y="0.5" width="279" height="71" rx="6" fill="#faf8f4" stroke="#d8d0c4" />
        {signed ? (
          <text x="16" y="42" fontFamily="cursive, 'Segoe Script', 'Comic Sans MS', serif" fontSize="22" fill="#1f3a2a">
            {signer.replace(/ \(MOCK\)$/, "")}
          </text>
        ) : (
          <text x="16" y="42" fontFamily="system-ui, sans-serif" fontSize="13" fill="#8a8276">
            Awaiting sign-off
          </text>
        )}
        <line x1="16" y1="54" x2="264" y2="54" stroke="#c9c0b4" />
      </svg>
      <p className="muted small">
        {signed ? `${signer} · ${fmtDateTime(signedAt!)} · ${method}` : `${method} · pending`}
        . Demo receipt only — not a legal signature.
      </p>
    </figure>
  );
}
