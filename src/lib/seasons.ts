import type { TemplateId } from "./types";

// The year's moments, by audience: what the planner should tie posts to, and when each seasonal
// design is offered. A seasonal design appears only in its moment's window, and only for brands whose
// audience celebrates it (read from the brand's time zone). New seasonal packs only need their
// template ids added to `designs` below.

export type Market = "west-africa" | "uk" | "north-america" | "global";

export function marketOf(tz: string): Market {
  if (/^Africa\/(Lagos|Accra|Abidjan|Dakar|Porto-Novo|Lome|Freetown)/.test(tz)) return "west-africa";
  if (/^Europe\/(London|Dublin)/.test(tz)) return "uk";
  if (/^America\/(New_York|Chicago|Denver|Los_Angeles|Toronto|Vancouver|Phoenix)/.test(tz)) return "north-america";
  return "global";
}

type Moment = {
  name: string;
  /** The day itself (YYYY-MM-DD) in a given year, or null if unknown for that year. */
  on: (year: number) => string | null;
  /** Which audiences it's for; empty means everyone. */
  markets: Market[];
  /** Days before the day that posts can lead up to it, and days after it still counts. */
  lead: number;
  after: number;
  /** Seasonal designs offered in this window. */
  designs: TemplateId[];
};

const fixed = (mmdd: string) => (y: number) => `${y}-${mmdd}`;
const table = (dates: Record<number, string>) => (y: number) => dates[y] ?? null;
const pad = (n: number) => String(n).padStart(2, "0");
/** The nth given weekday (0 = Sunday) of a month; n = -1 for the last one. */
const nthWeekday = (month: number, weekday: number, n: number) => (y: number) => {
  if (n > 0) {
    const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay();
    return `${y}-${pad(month)}-${pad(1 + ((weekday - first + 7) % 7) + (n - 1) * 7)}`;
  }
  const lastDay = new Date(Date.UTC(y, month, 0));
  return `${y}-${pad(month)}-${pad(lastDay.getUTCDate() - ((lastDay.getUTCDay() - weekday + 7) % 7))}`;
};
const plusDays = (iso: string, d: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10);

// Moving dates (Islamic dates are expected dates; they can shift a day with the moon).
const EASTER: Record<number, string> = { 2026: "2026-04-05", 2027: "2027-03-28", 2028: "2028-04-16", 2029: "2029-04-01", 2030: "2030-04-21" };
const RAMADAN: Record<number, string> = { 2026: "2026-02-18", 2027: "2027-02-08", 2028: "2028-01-28", 2029: "2029-01-16", 2030: "2030-01-06" };
const EID_FITR: Record<number, string> = { 2026: "2026-03-20", 2027: "2027-03-10", 2028: "2028-02-27", 2029: "2029-02-15", 2030: "2030-02-05" };
const EID_ADHA: Record<number, string> = { 2026: "2026-05-27", 2027: "2027-05-16", 2028: "2028-05-05", 2029: "2029-04-24", 2030: "2030-04-13" };
const MOTHERING_SUNDAY = (y: number) => (EASTER[y] ? plusDays(EASTER[y], -21) : null);

const ALL: Market[] = [];
export const MOMENTS: Moment[] = [
  { name: "New Year", on: fixed("01-01"), markets: ALL, lead: 7, after: 10, designs: [] },
  { name: "Ramadan", on: table(RAMADAN), markets: ["west-africa", "uk"], lead: 5, after: 28, designs: [] },
  { name: "Valentine's Day", on: fixed("02-14"), markets: ALL, lead: 14, after: 0, designs: [] },
  { name: "International Women's Day", on: fixed("03-08"), markets: ALL, lead: 5, after: 0, designs: [] },
  { name: "Mother's Day (Mothering Sunday)", on: MOTHERING_SUNDAY, markets: ["uk", "west-africa"], lead: 14, after: 0, designs: [] },
  { name: "Eid al-Fitr", on: table(EID_FITR), markets: ["west-africa", "uk"], lead: 5, after: 3, designs: [] },
  { name: "Easter", on: table(EASTER), markets: ALL, lead: 10, after: 1, designs: [] },
  { name: "Mother's Day", on: nthWeekday(5, 0, 2), markets: ["north-america"], lead: 14, after: 0, designs: [] },
  { name: "Eid al-Adha", on: table(EID_ADHA), markets: ["west-africa", "uk"], lead: 5, after: 3, designs: [] },
  { name: "Children's Day", on: fixed("05-27"), markets: ["west-africa"], lead: 5, after: 0, designs: [] },
  { name: "Democracy Day", on: fixed("06-12"), markets: ["west-africa"], lead: 4, after: 0, designs: [] },
  { name: "Father's Day", on: nthWeekday(6, 0, 3), markets: ALL, lead: 10, after: 0, designs: [] },
  { name: "Back to school", on: fixed("09-05"), markets: ALL, lead: 21, after: 10, designs: [] },
  { name: "Independence Day", on: fixed("10-01"), markets: ["west-africa"], lead: 10, after: 0, designs: [] },
  { name: "Halloween", on: fixed("10-31"), markets: ["uk", "north-america"], lead: 14, after: 0, designs: [] },
  { name: "Bonfire Night", on: fixed("11-05"), markets: ["uk"], lead: 4, after: 0, designs: [] },
  { name: "Thanksgiving", on: nthWeekday(11, 4, 4), markets: ["north-america"], lead: 7, after: 0, designs: [] },
  { name: "Black Friday", on: (y) => plusDays(nthWeekday(11, 4, 4)(y)!, 1), markets: ALL, lead: 10, after: 3, designs: [] },
  { name: "Christmas", on: fixed("12-25"), markets: ALL, lead: 24, after: 6, designs: ["tree"] },
];

/** Every seasonal design (offered only in its window). */
export const SEASONAL_DESIGNS = new Set<TemplateId>(MOMENTS.flatMap((m) => m.designs));

function forAudience(m: Moment, tz: string) {
  return !m.markets.length || m.markets.includes(marketOf(tz));
}

/** The moments a date falls in for this audience, each with its own date that year. */
export function momentsOn(date: string, tz: string): { moment: Moment; day: string }[] {
  const y = Number(date.slice(0, 4));
  const out: { moment: Moment; day: string }[] = [];
  for (const m of MOMENTS) {
    if (!forAudience(m, tz)) continue;
    for (const yr of [y - 1, y, y + 1]) {
      const day = m.on(yr);
      if (day && date >= plusDays(day, -m.lead) && date <= plusDays(day, m.after)) { out.push({ moment: m, day }); break; }
    }
  }
  return out;
}

/** Whether a design can be used for a post on this date: always for everyday designs; seasonal ones only in season. */
export function designInSeason(t: TemplateId, date: string | null | undefined, tz: string): boolean {
  if (!SEASONAL_DESIGNS.has(t)) return true;
  return momentsOn(date ?? new Date().toISOString().slice(0, 10), tz).some((x) => x.moment.designs.includes(t));
}

/** Seasonal designs that fit at least one of these dates. */
export function seasonalDesignsFor(dates: string[], tz: string): TemplateId[] {
  return [...SEASONAL_DESIGNS].filter((t) => dates.some((d) => designInSeason(t, d, tz)));
}

/** Notes for the planner: the moments near these dates for this audience, and the seasonal designs it may use. */
export function seasonNotes(dates: string[], tz: string): string {
  const seen = new Map<string, { day: string; dates: string[]; designs: TemplateId[] }>();
  for (const d of dates) {
    for (const { moment, day } of momentsOn(d, tz)) {
      const k = `${moment.name}|${day}`;
      const e = seen.get(k) ?? { day, dates: [], designs: moment.designs };
      e.dates.push(d);
      seen.set(k, e);
    }
  }
  if (!seen.size) return "";
  const lines = [...seen.entries()].map(([k, e]) => {
    const name = k.split("|")[0];
    return `- ${name} (${e.day}): near ${e.dates.length === 1 ? e.dates[0] : `${e.dates[0]} to ${e.dates[e.dates.length - 1]}`}.${e.designs.length ? ` Seasonal design${e.designs.length > 1 ? "s" : ""} you may use for these dates, on top of the brand's own: ${e.designs.join(", ")}.` : ""}`;
  });
  return `Moments this brand's audience marks near these dates (at most one post per moment, in the brand's own angle, and only where it fits the brand):\n${lines.join("\n")}`;
}
