// Job-scoped inventory run: a fake Ember client in tests and replay, Trace scoped to the job,
// a $0.25 per-job cap inside the existing $0.50 live cap, and the $6 hard stop.
// Live Muse Ember stays off until Bridgett approves a live run. No .env file is read.
import { EMBER_MODEL, HARD_STOP_USD, LIVE_DEMO_CAP_USD } from "./config.ts";
import { blankPack, jobInventoryLines, jobRoomPhotos, setJobInventoryLines, type PackOutJob } from "./jobs.ts";

export const PER_JOB_CAP_USD = 0.25;
export const INVENTORY_MODEL: typeof EMBER_MODEL = "muse-ember-1.0";

export type CallGate = { ok: true } | { ok: false; reason: string };

export function canCallForJob(args: {
  jobSpentUsd: number;
  nextCostUsd: number;
  ledgerSpentUsd: number;
  sendFailed: boolean;
}): CallGate {
  if (args.sendFailed) {
    return { ok: false, reason: "This job has a send_failed flag. A person must clear it before the next live call." };
  }
  if (args.ledgerSpentUsd + args.nextCostUsd > HARD_STOP_USD) {
    return { ok: false, reason: `The $${HARD_STOP_USD} hard stop would be exceeded. The next call is refused.` };
  }
  if (args.jobSpentUsd + args.nextCostUsd > PER_JOB_CAP_USD) {
    return { ok: false, reason: `The $${PER_JOB_CAP_USD} per-job cap would be exceeded. The next call is refused.` };
  }
  if (args.ledgerSpentUsd + args.nextCostUsd > LIVE_DEMO_CAP_USD && args.ledgerSpentUsd >= LIVE_DEMO_CAP_USD) {
    return { ok: false, reason: `The $${LIVE_DEMO_CAP_USD} live cap would be exceeded. The next call is refused.` };
  }
  return { ok: true };
}

export type InventoryItem = {
  id: string;
  photo: string;
  image_id: string;
  room: string;
  description: string;
  category: string;
  brand: null;
  model: null;
  serial_number: null;
  condition_observed: string;
  damage_notes: string;
  fragile: boolean;
  electronics: boolean;
  high_value: boolean;
  confidence: number;
  needs_review: boolean;
  review_reason: string;
  status: string;
  source: string;
};

export function fakeInventoryForPhotos(photos: { id: string; room: string; sha256?: string }[]): InventoryItem[] {
  return photos.map((photo, index) => ({
    id: `item-${String(index + 1).padStart(3, "0")}`,
    photo: photo.id,
    image_id: photo.sha256 || photo.id,
    room: photo.room,
    description: `Inventory line from the stored room photo in ${photo.room} (fake Ember, MOCK).`,
    category: "Household",
    brand: null,
    model: null,
    serial_number: null,
    condition_observed: "as photographed",
    damage_notes: "",
    fragile: false,
    electronics: false,
    high_value: false,
    confidence: 0.9,
    needs_review: true,
    review_reason: "Fake inventory run — review before export.",
    status: "draft",
    source: "fake-ember",
  }));
}

export function packFromInventory(items: { id: string; image_id?: unknown; category?: unknown; description?: unknown; fragile?: unknown; room?: unknown }[]) {
  const packItems = items.map((item) => ({
    id: `pack-${item.id}`,
    image_id: String(item.image_id ?? item.id),
    category: String(item.category ?? "Household"),
    description: String(item.description ?? ""),
    fragile: Boolean(item.fragile),
    room: String(item.room ?? ""),
  }));
  return {
    ...blankPack(),
    label: items.length ? "Boxes from this job's inventory" : "Blank job — no boxes yet",
    room: packItems[0]?.room ?? "",
    items: packItems,
    boxes: packItems.length
      ? [{ box_id: "box-job-1", size: "medium", fragile: packItems.some((i) => i.fragile), items: packItems.map((i) => i.id) }]
      : [],
  };
}

export function inventoryForJob(jobId: string): InventoryItem[] {
  return jobInventoryLines(jobId) as InventoryItem[];
}

export function applyInventory(jobId: string, items: InventoryItem[]): void {
  setJobInventoryLines(jobId, items);
}

export function roomPhotosForInventory(jobId: string): { id: string; room: string; sha256?: string }[] {
  return jobRoomPhotos(jobId).map((photo) => ({ id: photo.id, room: photo.room, sha256: photo.sha256 }));
}

export function jobSendFailedFlag(job: PackOutJob | undefined): boolean {
  return job?.sendFailed === true;
}

export { INVENTORY_MODEL as MODEL_NAME };
