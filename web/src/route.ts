export type HackathonScreen = "Job" | "Customer & Claim" | "Run" | "Review" | "Pack" | "Export" | "Trace";

export interface AppRoute {
  screen: HackathonScreen;
  launch: string | null;
}

const SLUG: Record<HackathonScreen, string> = {
  Job: "job",
  "Customer & Claim": "claim",
  Run: "run",
  Review: "review",
  Pack: "pack",
  Export: "export",
  Trace: "trace",
};

const FROM_SLUG = Object.fromEntries(Object.entries(SLUG).map(([name, slug]) => [slug, name])) as Record<string, HackathonScreen>;

export function hashFor(screen: HackathonScreen, launch: string | null): string {
  if (launch === "map") return "#/map";
  if (launch) return `#/launch/${encodeURIComponent(launch)}`;
  return `#/${SLUG[screen] ?? "job"}`;
}

export function parseHash(hash: string): AppRoute {
  const raw = String(hash ?? "").replace(/^#/, "").replace(/^\//, "").trim();
  if (!raw) return { screen: "Job", launch: null };
  if (raw === "map") return { screen: "Job", launch: "map" };
  if (raw.startsWith("launch/")) {
    const id = decodeURIComponent(raw.slice("launch/".length));
    return { screen: "Job", launch: id || null };
  }
  const slug = decodeURIComponent(raw).toLowerCase();
  return { screen: FROM_SLUG[slug] ?? "Job", launch: null };
}
