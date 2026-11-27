// Types for GET /api/ops (fictional MOCK assignment intake, materials, placards, and staging).
export type MaterialKey = "boxes" | "wrap" | "picture_boxes" | "wardrobe_boxes" | "dish_packs";
export type MaterialCounts = Record<MaterialKey, number>;

export const MATERIAL_LABELS: { key: MaterialKey; label: string }[] = [
  { key: "boxes", label: "Boxes" },
  { key: "wrap", label: "Wrap" },
  { key: "picture_boxes", label: "Picture boxes" },
  { key: "wardrobe_boxes", label: "Wardrobe boxes" },
  { key: "dish_packs", label: "Dish packs" },
];

export interface IntakeConfirmation {
  field: string;
  parsed_value: string;
  confirmed: boolean;
  edited_value?: string;
}

export interface RoomPlacardView {
  room: string;
  placard_id: string;
  claim_number: string;
  posted_at: string;
  captured_at: string;
  status: "posted";
  stays_until: "packout_complete";
  svg?: string;
  on_record?: boolean;
}

export interface StagingLocationView {
  id: string;
  name: string;
  team_id: string;
  team_name: string;
  lead: string;
  members: string[];
  rooms: string[];
}

export interface RoomMaterialsView {
  room: string;
  contents: string;
  condition: string;
  materials_needed: MaterialCounts & { tools: string[]; labor_or_vendor: string };
  status: "draft" | "approved" | "edited";
  contents_summary?: string;
  materials?: MaterialCounts;
  condition_notes?: string;
}

export interface ExteriorPhotoView {
  photo_type: string;
  label: string;
  is_required: boolean;
  photo: string;
  status: string;
  captured_at: string;
  notes: string;
  gps_lat: number | null;
  gps_lng: number | null;
  gps_is_fictional: true;
}

export interface AddressVerificationView {
  status: string;
  address_confirmed: boolean;
  confirmed_by: string;
  confirmed_at: string;
  property_type: string;
  crew_arrival_at: string;
  gps_lat: number;
  gps_lng: number;
  gps_accuracy: number | null;
  gps_captured_at: string;
  gps_is_fictional: true;
  notes: string;
  discrepancy_flag: boolean;
}

export interface PackoutDayFlagView {
  id: string;
  room: string;
  flag: "moved" | "newly_damaged" | "matches_inspection" | "needs_closer_look";
  summary: string;
  reason: string;
  inspection_photo: string;
  packout_photo: string;
  status: "draft" | "accepted" | "rejected";
}

export interface MockSignoffView {
  status: string;
  signer: string;
  signed_at: string | null;
  method: string;
  role?: string;
}

export interface DiscardHoldView {
  authorization_type: "discard";
  label: string;
  description: string;
  warning: string;
  item: { id: string; room: string; description: string; photo: string };
  insured_signoff: MockSignoffView;
  carrier_signoff: MockSignoffView;
  photo: string;
}

export interface OpsData {
  mock: boolean;
  label: string;
  intake: {
    channel: string;
    received_at: string;
    from: string;
    to: string;
    subject: string;
    raw_email: string;
    draft: Record<string, string>;
    confirmations: IntakeConfirmation[];
    confirmed_at: string;
    confirmed_by: string;
    status: string;
  };
  materials: {
    status: string;
    approved_by: string;
    approved_at: string;
    source: string;
    rooms: RoomMaterialsView[];
    totals: MaterialCounts;
  };
  exterior?: {
    address_verification: AddressVerificationView;
    photos: ExteriorPhotoView[];
  };
  packout_day_match?: {
    label: string;
    source: string;
    flags: PackoutDayFlagView[];
  };
  discard_hold?: DiscardHoldView;
  placards: RoomPlacardView[];
  staging: StagingLocationView[];
}

export function placardDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
