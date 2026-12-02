// Role checks for Review, Pack, Export, adjuster share, and portal mutations.
// The acting role is sent by the browser (X-PackOut-Role) unless PACKOUT_REQUIRE_AUTH is set,
// in which case the server uses the pe_auth session and ignores a client-chosen role header.
// When role checks are on and the role header is missing, the request is denied.
// When the role is present but lacks the required permission, the request is denied.
export type Role = "Owner" | "Admin" | "Office" | "Field lead" | "Crew" | "Read-only";
export type Permission = "approve_items" | "send_packages" | "view";

const PERMISSIONS: Record<string, Permission[]> = {
  Owner: ["approve_items", "send_packages", "view"],
  Admin: ["approve_items", "send_packages", "view"],
  Office: ["approve_items", "send_packages", "view"],
  "Field lead": ["approve_items", "view"],
  Crew: ["view"],
  "Read-only": ["view"],
};

export function requiredPerm(path: string, method: string): Permission | null {
  if (method !== "POST") return null;
  if (/^\/api\/review\/[A-Za-z0-9_-]+\/(approve|reject)$/.test(path)) return "approve_items";
  if (/^\/api\/review\/[A-Za-z0-9_-]+\/edit$/.test(path)) return "approve_items";
  if (path === "/api/review/product-match" || path === "/api/review/product-lookup") return "approve_items";
  if (/^\/api\/pack\/box\/[^/]+\/approve$/.test(path)) return "approve_items";
  if (path === "/api/discard/approve") return "approve_items";
  if (path === "/api/export/confirm") return "approve_items";
  if (path === "/api/share" || path === "/api/share/revoke") return "send_packages";
  if (path === "/api/portal/links" || path === "/api/portal/revoke") return "send_packages";
  if (path === "/api/portal/queue/decide") return "approve_items";
  if (
    path === "/api/intake"
    || path === "/api/preferred-contact"
    || path === "/api/consent"
    || path === "/api/direct-pay"
    || path === "/api/direct-pay/waiver"
    || path === "/api/packback"
    || path === "/api/packback/advance"
    || path === "/api/packback/stage-photo"
    || path === "/api/packback/signature"
    || path === "/api/final-signoff"
    || path === "/api/launch/company"
    || path === "/api/launch/direct-pay"
    || path === "/api/inventory/lines"
    || path === "/api/spend"
    || path === "/api/contact/attempt"
    || path === "/api/intake/import"
    || path === "/api/jobs/assign"
    || path === "/api/inspection/set"
    || path === "/api/client-contact"
    || path === "/api/packout/advance"
    || path === "/api/invoice"
    || path === "/api/invoice/draft"
    || path === "/api/invoice/send"
    || path === "/api/invoice/pay"
    || path === "/api/job/photos"
    || path.startsWith("/api/job/photos/")
    || path === "/api/job/rooms"
    || path === "/api/run/inventory"
    || path === "/api/live/inventory"
    || path === "/api/live/clear-send-failed"
  ) return "approve_items";
  return null;
}

export function roleAllows(role: string, perm: Permission): boolean {
  return Boolean(PERMISSIONS[role]?.includes(perm));
}

export function roleDeniedMessage(role: string, perm: Permission): string {
  if (perm === "approve_items") return `The ${role} role cannot approve items.`;
  if (perm === "send_packages") return `The ${role} role cannot send packages.`;
  return `The ${role} role cannot ${perm.replace(/_/g, " ")}.`;
}
