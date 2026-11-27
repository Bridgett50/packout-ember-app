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
  flag: "moved" | "newly_damaged" | "matches_inspection" | "needs_closer_look" | "different_room_check_pairing";
  summary: string;
  reason: string;
  inspection_photo: string;
  packout_photo: string;
  status: "draft" | "accepted" | "rejected";
  ember_result?: boolean;
  ember_response_id?: string;
  ember_measured_usd?: number;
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


export interface PaperQrLabelView {
  paper_label_id: string;
  box_id: string;
  box_label: string;
  room: string;
  claim_number: string;
  assignment_status: string;
  printed_at: string;
  svg?: string;
}

export interface CustodyEventView {
  event_id: string;
  box_id: string;
  event_type: string;
  from_location: string | null;
  to_location: string;
  performed_by: string;
  timestamp: string;
  photo_proof: string | null;
  notes: string;
}

export interface PackbackAdvanceView {
  to_status: string;
  photo: string;
  advanced_at: string;
  advanced_by: string;
  photo_note?: string;
}

export interface PackbackBoxView {
  box_id: string;
  box_label: string;
  paper_label_id: string;
  room: string;
  item_count: number;
  current_status: string;
  advances: PackbackAdvanceView[];
  delivery_signoff: MockSignoffView | null;
  close_signoff: MockSignoffView | null;
}

export interface ConsentEntryView {
  authorization_type: string;
  label: string;
  description: string;
  insured_signoff: MockSignoffView;
}

export interface ConsentPacketView {
  entries: ConsentEntryView[];
  send_to_carrier: {
    sent: boolean;
    sent_at: string | null;
    sent_to: string;
    subject: string;
    method: string;
    confirmation_id: string;
    live_mailbox: false;
    notes: string;
  };
  carrier_rules: { profile: string; note: string; auto_applied: false };
}

export interface EstimatePlanView {
  label: string;
  source: string;
  vendor_order: false;
  supplies: MaterialCounts & { tools: string[] };
  trucks: { id: string; type: string; purpose: string; estimate_note: string }[];
  storage: { id: string; name: string; aisle: string; pallet_positions: number; estimate_note: string }[];
}

export interface ExportPreviewLineView {
  id: string;
  room: string;
  description: string;
  internal_note: string | null;
  product_link: string | null;
  product_store: string | null;
  product_price: string | null;
  paid_or_sponsored: boolean;
}


export interface ExportViewLine {
  id: string;
  room: string;
  description: string;
  internal_note: string | null;
  product_link: string | null;
  product_store: string | null;
  product_price: string | null;
}

export interface ExportView {
  label: string;
  audience: "carrier" | "insured";
  hidden_internal_notes: number;
  hidden_paid_links: number;
  paid_links_note: string;
  lines: ExportViewLine[];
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
  discard_hold_cleared?: boolean;
  consent_packet_complete?: boolean;
  paper_labels?: PaperQrLabelView[];
  custody_events?: CustodyEventView[];
  packback?: { label: string; boxes: PackbackBoxView[] };
  consent_packet?: ConsentPacketView;
  estimate_plan?: EstimatePlanView;
  export_preview?: ExportPreviewLineView[];
  export_views?: { carrier: ExportView; insured: ExportView };
  placards: RoomPlacardView[];
  staging: StagingLocationView[];
}

export function placardDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
