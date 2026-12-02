export function displayBoxLabel(id: string): string {
  const raw = String(id ?? "").trim();
  const m = raw.match(/^box-(.+)$/i);
  if (!m) return raw;
  return m[1]
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function displayLineLabel(id: string): string {
  const raw = String(id ?? "").trim();
  const m = raw.match(/^item-(\d+)$/i);
  if (!m) return raw;
  return `Line ${m[1]}`;
}
