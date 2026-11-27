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
  contents_summary: string;
  materials: MaterialCounts;
  condition_notes: string;
  status: "draft" | "approved" | "edited";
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
  placards: RoomPlacardView[];
  staging: StagingLocationView[];
}

export function placardDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
