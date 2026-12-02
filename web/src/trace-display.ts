export const TRACE_BADGE_DECIMALS = 6;

export function formatTraceBadge(cost: number): string {
  return `$${Number(cost).toFixed(TRACE_BADGE_DECIMALS)}`;
}

export function sumRenderedBadgeStrings(entries: { cost_usd?: number }[] = []) {
  const badges = entries.map((e) => formatTraceBadge(Number(e.cost_usd ?? 0)));
  const sum = badges.reduce((total, badge) => total + Number(badge.replace("$", "")), 0);
  return { badges, sum, label: `$${sum.toFixed(TRACE_BADGE_DECIMALS)}` };
}
