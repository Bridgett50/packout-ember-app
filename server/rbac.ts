// Role checks for Review, Pack, and Export mutations. The acting role is sent by the
// browser (X-PackOut-Role) until hosted sign-in is connected; if the header is omitted,
// existing session-token checks still apply and the request is not blocked here.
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
  if (/^\/api\/review\/item-\d+\/(approve|reject)$/.test(path)) return "approve_items";
  if (/^\/api\/review\/item-\d+\/edit$/.test(path)) return "approve_items";
  if (path === "/api/review/product-match" || path === "/api/review/product-lookup") return "approve_items";
  if (/^\/api\/pack\/box\/[^/]+\/approve$/.test(path)) return "approve_items";
  if (path === "/api/export/confirm") return "approve_items";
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
