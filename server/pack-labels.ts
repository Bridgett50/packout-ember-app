// Paper QR box labels, named as in Lovable Professional Packout (label_records,
// paper_label_id, assignment_status unassigned / assigned / voided).
// Demo labels are generated SVG, not a live printer stack and not photos of a real house.
import { bannedSampleName } from "./assignment-intake.ts";

export const LABEL_ASSIGNMENT = ["unassigned", "assigned", "voided"] as const;
export type LabelAssignmentStatus = (typeof LABEL_ASSIGNMENT)[number];

export interface PaperQrLabel {
  paper_label_id: string;
  box_id: string;
  box_label: string;
  room: string;
  claim_number: string;
  assignment_status: LabelAssignmentStatus;
  printed_at: string;
}

const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;

function hashBits(s: string, n: number): boolean[] {
  const out: boolean[] = [];
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  for (let i = 0; i < n; i++) {
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    out.push((h >>> 0) % 2 === 1);
  }
  return out;
}

function finder(cells: boolean[][], r0: number, c0: number) {
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      const edge = r === 0 || r === 6 || c === 0 || c === 6;
      const inner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      cells[r0 + r][c0 + c] = edge || inner;
    }
  }
}

/** Deterministic MOCK QR pattern for the paper label id. Not a live scanner payload. */
export function renderPaperQrSvg(label: PaperQrLabel): string {
  const size = 21;
  const cells = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  finder(cells, 0, 0);
  finder(cells, 0, size - 7);
  finder(cells, size - 7, 0);
  const bits = hashBits(label.paper_label_id + label.box_id, size * size);
  let i = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inFinder =
        (r < 9 && c < 9) || (r < 9 && c >= size - 9) || (r >= size - 9 && c < 9);
      if (!inFinder) cells[r][c] = bits[i];
      i++;
    }
  }
  const scale = 6;
  const pad = 8;
  const qr = size * scale;
  const width = 280;
  const height = 340;
  const mods = cells
    .flatMap((row, r) =>
      row.map((on, c) =>
        on
          ? `<rect x="${pad + c * scale}" y="${pad + r * scale}" width="${scale}" height="${scale}" fill="#1b1b1b"/>`
          : "",
      ),
    )
    .join("");
  const escape = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="MOCK paper QR label ${escape(label.paper_label_id)}">
  <rect width="${width}" height="${height}" fill="#f7f1e6" stroke="#c9c0b4"/>
  <rect x="6" y="6" width="${qr + pad * 2}" height="${qr + pad * 2}" fill="#fff" stroke="#1b1b1b"/>
  ${mods}
  <text x="14" y="${qr + pad * 2 + 28}" font-family="system-ui, sans-serif" font-size="13" font-weight="700" fill="#1b1b1b">${escape(label.box_label)}</text>
  <text x="14" y="${qr + pad * 2 + 46}" font-family="ui-monospace, monospace" font-size="11" fill="#333">${escape(label.paper_label_id)}</text>
  <text x="14" y="${qr + pad * 2 + 62}" font-family="system-ui, sans-serif" font-size="11" fill="#444">${escape(label.room)} · ${escape(label.box_id)}</text>
  <text x="14" y="${qr + pad * 2 + 78}" font-family="ui-monospace, monospace" font-size="10" fill="#555">${escape(label.claim_number)}</text>
  <text x="14" y="${height - 12}" font-family="system-ui, sans-serif" font-size="9" fill="#6a6258">MOCK paper QR label — demo pattern, not a live printer stack</text>
</svg>`;
}

export function validatePaperQrLabels(
  input: unknown,
  roomsInScope: string[],
  boxIds: string[],
): { ok: true; labels: PaperQrLabel[] } | { ok: false; errors: string[] } {
  if (!Array.isArray(input)) return { ok: false, errors: ["paper QR labels must be an array"] };
  const errors: string[] = [];
  const out: PaperQrLabel[] = [];
  const seenLabel = new Set<string>();
  const seenBox = new Set<string>();
  for (const [i, row] of input.entries()) {
    const label = `paper QR label ${i + 1}`;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const r = row as Record<string, unknown>;
    const paper_label_id = typeof r.paper_label_id === "string" ? r.paper_label_id.trim() : "";
    const box_id = typeof r.box_id === "string" ? r.box_id.trim() : "";
    const box_label = typeof r.box_label === "string" ? r.box_label.trim() : "";
    const room = typeof r.room === "string" ? r.room.trim() : "";
    const claim_number = typeof r.claim_number === "string" ? r.claim_number.trim() : "";
    const assignment_status = r.assignment_status;
    const printed_at = typeof r.printed_at === "string" ? r.printed_at : "";
    if (!/^MOCK-LBL-/.test(paper_label_id)) errors.push(`${label} needs a MOCK-LBL- paper_label_id`);
    if (seenLabel.has(paper_label_id)) errors.push(`duplicate paper_label_id: ${paper_label_id}`);
    else if (paper_label_id) seenLabel.add(paper_label_id);
    if (!box_id) errors.push(`${label} is missing a box_id`);
    if (boxIds.length && box_id && !boxIds.includes(box_id)) errors.push(`${label} box_id is not in the pack-back set: ${box_id}`);
    if (seenBox.has(box_id)) errors.push(`two paper labels assigned to the same box: ${box_id}`);
    else if (box_id) seenBox.add(box_id);
    if (!box_label) errors.push(`${label} needs a box_label`);
    if (!roomsInScope.includes(room)) errors.push(`${label} room is not in scope: ${room}`);
    if (!/^MOCK-/.test(claim_number)) errors.push(`${label} claim_number must be a MOCK- sample`);
    if (!LABEL_ASSIGNMENT.includes(assignment_status as LabelAssignmentStatus)) {
      errors.push(`${label} assignment_status must be unassigned, assigned, or voided`);
    }
    if (!ISO_OFFSET.test(printed_at)) errors.push(`${label} printed_at must be an ISO timestamp with an offset`);
    if (bannedSampleName(`${box_label} ${room} ${claim_number}`)) errors.push(`${label} is not a fictional sample (banned name)`);
    if (!errors.some((e) => e.startsWith(label) || e.includes(paper_label_id) || e.includes(box_id))) {
      out.push({
        paper_label_id,
        box_id,
        box_label,
        room,
        claim_number,
        assignment_status: assignment_status as LabelAssignmentStatus,
        printed_at,
      });
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, labels: out };
}
