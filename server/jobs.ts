// In-memory jobs for this process. The seeded "demo" job keeps the recorded fixtures.
// Any other job id is a blank claim: no photos, no inventory, exterior not complete.
export const DEMO_JOB_ID = "demo";

export interface PackOutJob {
  id: string;
  name: string;
  kind: "demo" | "blank";
  createdAt: string;
  createdBy: string;
  jobType?: "insurance" | "not_insurance";
  roomsInScope?: string[];
  companyId?: string | null;
  humanJobNumber?: string | null;
  inspectionAppointment?: {
    status: string;
    starts_at: string;
    ends_at: string;
    with: string;
    location: string;
    notes: string;
  } | null;
  sendFailed?: boolean;
  discardHold?: { hold: Record<string, unknown>; cleared: boolean };
  // Saved intake fields, contact preference and Direct Pay status (mirrors the durable store) so the
  // Job and Claim screens can show what a person already entered for this job.
  intake?: Record<string, string> | null;
  preferredContact?: string | null;
  directPayStatus?: string | null;
}

/** A sample job opts in with sample_replay "yes" on a MOCK claim number, so it may show the recorded replay. */
export function isSampleJob(job: PackOutJob | null | undefined): boolean {
  const n = job?.intake?.claim_number ?? "";
  return Boolean(job && job.kind === "blank" && job.intake?.sample_replay === "yes" && /^MOCK-/.test(n));
}

const jobs = new Map<string, PackOutJob>();

function nowIso(): string {
  return new Date().toISOString();
}

export function isDemoJob(id: string | null | undefined): boolean {
  return !id || id === DEMO_JOB_ID;
}

export function jobIdFrom(headers: Record<string, string | string[] | undefined>, query: URLSearchParams): string {
  const raw = headers["x-packout-job"] ?? headers["X-PackOut-Job"];
  const header = Array.isArray(raw) ? raw[0] : raw;
  const id = (header || query.get("job") || DEMO_JOB_ID).trim();
  return id || DEMO_JOB_ID;
}

function parseRoomsInScope(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.filter((r): r is string => typeof r === "string" && r.trim() !== "").map((r) => r.trim().slice(0, 80));
}

export function createJobRecord(input: { id?: string; name?: string; createdBy?: string; jobType?: string; roomsInScope?: unknown; companyId?: string | null; humanJobNumber?: string | null }): PackOutJob {
  const name = String(input.name ?? "").trim();
  if (!name) throw new Error("Name the job.");
  const id = String(input.id ?? `job-${cryptoRandom()}`).trim().toLowerCase();
  if (!/^[a-z0-9-]{1,60}$/.test(id) || id === DEMO_JOB_ID) throw new Error("Job id must be a short slug, and cannot be the demo job.");
  const jobType = input.jobType === "not_insurance" ? "not_insurance" as const : "insurance" as const;
  const roomsInScope = parseRoomsInScope(input.roomsInScope);
  const rec: PackOutJob = {
    id,
    name: name.slice(0, 120),
    kind: "blank",
    createdAt: nowIso(),
    createdBy: String(input.createdBy ?? "").trim().toLowerCase(),
    jobType,
    ...(roomsInScope ? { roomsInScope } : {}),
    ...(input.companyId ? { companyId: input.companyId } : {}),
    ...(input.humanJobNumber ? { humanJobNumber: input.humanJobNumber } : {}),
  };
  jobs.set(id, rec);
  return rec;
}


export function setJobRoomsInScope(jobId: string, rooms: unknown): PackOutJob {
  const job = getJob(jobId);
  if (!job || job.kind === "demo") throw new Error("Unknown job.");
  const parsed = parseRoomsInScope(Array.isArray(rooms) ? rooms : []);
  job.roomsInScope = parsed ?? [];
  return job;
}

export function jobNeedsRooms(jobId: string): boolean {
  const job = getJob(jobId);
  return Boolean(job && job.kind !== "demo" && !(job.roomsInScope && job.roomsInScope.length > 0));
}

export function getJob(id: string): PackOutJob | null {
  if (isDemoJob(id)) return { id: DEMO_JOB_ID, name: "Demo job (MOCK)", kind: "demo", createdAt: "demo", createdBy: "demo" };
  return jobs.get(id) ?? null;
}

function cryptoRandom(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function blankJobPayload(job: PackOutJob) {
  return {
    mock: true,
    label: "Blank job — no photos captured yet",
    replay: false,
    job: { name: job.name, rooms: jobRoomPhotos(job.id).reduce((rooms, photo) => {
      const found = rooms.find((r) => r.name === photo.room);
      if (found) found.photos.push(photo.url);
      else rooms.push({ name: photo.room, photos: [photo.url] });
      return rooms;
    }, [] as { name: string; photos: string[] }[]) },
  };
}

export function blankClaim(job: PackOutJob) {
  const insured = job.name.replace(/\s*\(MOCK\)\s*$/i, "").trim() || "New job";
  return {
    mock: true,
    label: "Blank job (MOCK) — fields are empty until a person fills them",
    status_options: ["active", "on hold", "completed", "archived"],
    job: {
      status: "active",
      company: "Not assigned (MOCK)",
      project_manager: "Not assigned (MOCK)",
      field_lead: "Not assigned (MOCK)",
      crew: [] as string[],
      rules_profile: "Not assigned (MOCK)",
    },
    customer: {
      insured_name: `${insured} (MOCK)`,
      phone: "",
      email: "",
      co_insured: "",
      loss_address: "Not entered (MOCK)",
      return_address: "",
    },
    claim: {
      claim_number: "Not assigned (MOCK)",
      policy_number: "Not assigned (MOCK)",
      date_of_loss: "",
      type_of_loss: "",
      carrier: "Not assigned (MOCK)",
      carrier_portal_reference: "",
      mortgage_payee: "",
      invoice_total_to_bill: "",
    },
    adjuster: { name: "Not assigned (MOCK)", email: "", phone: "" },
    schedule: {
      packout_start: "",
      packback_target: "",
      storage: "",
      rooms_in_scope: (job.roomsInScope ?? []) as string[],
      rooms_excluded: [] as string[],
      client_instructions: [] as unknown[],
      work_authorization_status: "not started",
      direct_pay_status: "not started",
      inspection_appointment: job.inspectionAppointment ?? null,
    },
    new_fields: [] as string[],
  };
}

export function blankOps() {
  return {
    mock: true,
    label: "Blank job — capture has not started",
    intake: {
      channel: "none",
      received_at: "",
      from: "",
      to: "",
      subject: "",
      raw_email: "",
      draft: {},
      confirmations: [] as unknown[],
      confirmed_at: "",
      confirmed_by: "",
      status: "not started",
    },
    materials: {
      status: "draft",
      approved_by: "",
      approved_at: "",
      source: "",
      rooms: [] as unknown[],
      totals: { boxes: 0, wrap: 0, picture_boxes: 0, wardrobe_boxes: 0, dish_packs: 0 },
    },
    placards: [] as unknown[],
    staging: [] as unknown[],
    exterior: {
      address_verification: {
        status: "not_started",
        address_confirmed: false,
        confirmed_by: "",
        confirmed_at: "",
        property_type: "single_family",
        crew_arrival_at: "",
        gps_lat: null,
        gps_lng: null,
        gps_is_fictional: true,
        discrepancy_flag: false,
        notes: "No exterior photos yet. Capture for this job starts here.",
      },
      photos: [] as unknown[],
    },
    packout_day_match: { label: "", source: "", flags: [] as unknown[] },
    paper_labels: [] as unknown[],
    custody_events: [] as unknown[],
    packback: { label: "No pack-back boxes yet", boxes: [] as unknown[] },
    discard_hold_cleared: false,
    consent_packet_complete: false,
  };
}

export function blankRun() {
  return { mock: true, label: "Blank job — no inventory run yet", items: [] as unknown[], photos_total: 0, batch_size: 0 };
}

export function blankPack() {
  return {
    mock: true,
    label: "Blank job — no boxes yet",
    room: "",
    items: [] as unknown[],
    boxes: [] as unknown[],
    tool_log: [] as unknown[],
    padWrapped: [] as unknown[],
    padWrappedLines: [] as unknown[],
    flags: [] as unknown[],
    finished: { done: false, summary: "" },
    reviewToken: null as string | null,
  };
}


export function setJobAppointment(jobId: string, appointment: PackOutJob["inspectionAppointment"]): PackOutJob {
  const job = getJob(jobId);
  if (!job || job.kind === "demo") throw new Error("Unknown job.");
  job.inspectionAppointment = appointment ?? null;
  return job;
}

export function catalogFor(jobId: string) {
  if (isDemoJob(jobId)) return { kind: "demo" as const, id: DEMO_JOB_ID };
  const rec = getJob(jobId);
  if (!rec) return { kind: "missing" as const, id: jobId };
  return {
    kind: "blank" as const,
    id: rec.id,
    rec,
    job: blankJobPayload(rec),
    claim: blankClaim(rec),
    ops: withJobDiscard(blankOps(), rec),
    run: { ...blankRun(), items: jobInventoryLines(rec.id).map((item) => ({ ...item, image_id: item.image_id ?? item.id })) },
    pack: packCatalog(rec.id),
  };
}


const inventoryByJob = new Map<string, { id: string; [k: string]: unknown }[]>();
const roomPhotosByJob = new Map<string, { id: string; room: string; sha256: string; url: string; captured_at?: string | null }[]>();

export type JobRoomPhoto = { id: string; room: string; sha256: string; url: string; captured_at?: string | null };

export function recordJobRoomPhoto(jobId: string, photo: JobRoomPhoto): void {
  const list = roomPhotosByJob.get(jobId) ?? [];
  roomPhotosByJob.set(jobId, [...list.filter((p) => p.id !== photo.id), photo]);
}

export function jobRoomPhotos(jobId: string): JobRoomPhoto[] {
  return roomPhotosByJob.get(jobId) ?? [];
}


export function setJobInventoryLines(jobId: string, lines: { id: string; [k: string]: unknown }[]): void {
  inventoryByJob.set(jobId, lines);
}

export function jobInventoryLines(jobId: string): { id: string; [k: string]: unknown }[] {
  return inventoryByJob.get(jobId) ?? [];
}

function packCatalog(jobId: string) {
  const items = jobInventoryLines(jobId);
  if (!items.length) return blankPack();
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
    label: "Boxes from this job's inventory",
    room: String(packItems[0]?.room ?? ""),
    items: packItems,
    boxes: [{ box_id: "box-job-1", size: "medium", fragile: packItems.some((i) => i.fragile), items: packItems.map((i) => i.id) }],
  };
}

export function setJobSendFailed(jobId: string, value: boolean): void {
  const job = getJob(jobId);
  if (!job || job.kind === "demo") return;
  job.sendFailed = value;
}

function withJobDiscard(ops: ReturnType<typeof blankOps>, rec: PackOutJob) {
  if (!rec.discardHold) return ops;
  return { ...ops, discard_hold: rec.discardHold.hold, discard_hold_cleared: rec.discardHold.cleared };
}

export function setJobDiscardHold(jobId: string, hold: Record<string, unknown>, cleared: boolean): void {
  const job = getJob(jobId);
  if (!job || job.kind === "demo") return;
  job.discardHold = { hold, cleared };
}

export function loadJobRecord(rec: PackOutJob): void {
  jobs.set(rec.id, rec);
}

export function listJobRecords(): PackOutJob[] {
  return [...jobs.values()];
}

export function clearPersistedJobMaps(): void {
  jobs.clear();
  inventoryByJob.clear();
  roomPhotosByJob.clear();
}
