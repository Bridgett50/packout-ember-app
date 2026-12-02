/** Demo Owner role headers. Protected Review/Pack/Export mutations require an acting role when checks are on. */
export const OWNER_ROLE_HDR = {
  "x-packout-role": "Owner",
  "x-packout-rbac": "true",
  "x-packout-actor": "owner@harborlane.example",
};
