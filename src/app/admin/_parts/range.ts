// Date ranges for admin pages, picked with ?range=… in the address.

export const RANGES = [
  ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"], ["last-month", "Last month"], ["90d", "Last 90 days"], ["year", "This year"], ["all", "All time"],
] as const;
export type RangeKey = (typeof RANGES)[number][0];
export type Range = { key: RangeKey; label: string; from: Date; to: Date; days: number };

export function rangeOf(key: string | undefined, fallback: RangeKey = "month"): Range {
  const k = (RANGES.some(([r]) => r === key) ? key : fallback) as RangeKey;
  const now = new Date();
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  let from: Date, to = now;
  switch (k) {
    case "7d": from = new Date(now.getTime() - 7 * 86400_000); break;
    case "30d": from = new Date(now.getTime() - 30 * 86400_000); break;
    case "90d": from = new Date(now.getTime() - 90 * 86400_000); break;
    case "month": from = startOfMonth; break;
    case "last-month": from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)); to = startOfMonth; break;
    case "year": from = new Date(Date.UTC(now.getUTCFullYear(), 0, 1)); break;
    default: from = new Date(Date.UTC(2026, 0, 1));
  }
  return { key: k, label: RANGES.find(([r]) => r === k)![1], from, to, days: Math.max(1, (to.getTime() - from.getTime()) / 86400_000) };
}
