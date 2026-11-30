// Preferred contact method captured when a new contract is signed.
export type PreferredMethod = "call" | "text" | "email";

export function saveContractForm(input: { preferred_method?: string } = {}): { preferred_method: PreferredMethod } {
  const method = String(input.preferred_method ?? "").trim().toLowerCase();
  if (method !== "call" && method !== "text" && method !== "email") {
    throw new Error("Preferred contact method must be call, text, or email.");
  }
  return { preferred_method: method };
}
