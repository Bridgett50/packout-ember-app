// One CSV cell guard for every CSV download in PackOut (inventory, product links, portal, NFIP).
// A cell that starts with =, +, -, @, tab, or carriage return could run as a spreadsheet formula,
// so it gets a leading apostrophe. Commas, quotes, and line breaks are quoted per RFC 4180.
export function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
