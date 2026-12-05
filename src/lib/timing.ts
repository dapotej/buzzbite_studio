import "server-only";
import { neon } from "@neondatabase/serverless";
import { PLATFORMS, type Brand, type Platform } from "./types";

// Best posting times. Each post goes out at one of a few daily slots. A slot's score starts from
// what usually works on each platform for that weekday, and each brand's own results take over as
// they come in (engagement per post, compared with the brand's usual). About one post in five
// tries a different good slot, so the system keeps learning.

export const SLOTS = ["08:30", "10:00", "12:00", "17:30", "19:30"] as const;
type Slot = (typeof SLOTS)[number];

// Typical relative performance by slot (weekday 0 = Monday). 1 is the best slot of a usual day.
const WEEKDAY: Record<Platform, Record<Slot, number>> = {
  instagram: { "08:30": 0.6, "10:00": 0.75, "12:00": 0.95, "17:30": 0.85, "19:30": 1.0 },
  linkedin: { "08:30": 1.0, "10:00": 0.95, "12:00": 0.9, "17:30": 0.55, "19:30": 0.35 },
  tiktok: { "08:30": 0.55, "10:00": 0.6, "12:00": 0.85, "17:30": 0.9, "19:30": 1.0 },
};
const WEEKEND: Record<Platform, Record<Slot, number>> = {
  instagram: { "08:30": 0.45, "10:00": 1.0, "12:00": 0.9, "17:30": 0.7, "19:30": 0.85 },
  linkedin: { "08:30": 0.3, "10:00": 0.4, "12:00": 0.35, "17:30": 0.25, "19:30": 0.2 },
  tiktok: { "08:30": 0.5, "10:00": 0.85, "12:00": 0.9, "17:30": 0.8, "19:30": 1.0 },
};
/** How many results of its own a slot needs before they count as much as the starting guess. */
const PRIOR_WEIGHT = 3;

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const nearestSlot = (hhmm: string): Slot => SLOTS.reduce((best, s) => (Math.abs(toMin(s) - toMin(hhmm)) < Math.abs(toMin(best) - toMin(hhmm)) ? s : best), SLOTS[0]);
const weekdayOf = (date: string) => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;

type Learned = Map<string, { n: number; sum: number }>; // key: platform|weekend|slot

/** The brand's own results by slot: each post's engagement compared with the brand's median on that platform. */
async function learned(brandId: string, tz: string): Promise<Learned> {
  const rows = (await neon(process.env.DATABASE_URL!)`
    select platform, published_at, likes + comments + shares + saves + clicks as acts, greatest(reach, impressions, views, 1) as seen
    from post_metrics where brand_id = ${brandId} and published_at is not null and published_at > now() - interval '180 days'`) as { platform: Platform; published_at: string; acts: number; seen: number }[];
  const out: Learned = new Map();
  for (const platform of PLATFORMS) {
    const mine = rows.filter((r) => r.platform === platform).map((r) => ({ ...r, rate: Number(r.acts) / Number(r.seen) }));
    if (mine.length < 3) continue;
    const median = [...mine].sort((a, b) => a.rate - b.rate)[Math.floor(mine.length / 2)].rate || 1e-6;
    for (const r of mine) {
      const local = new Date(r.published_at).toLocaleString("sv-SE", { timeZone: tz, hour12: false });
      const [date, time] = local.split(" ");
      const key = `${platform}|${weekdayOf(date) >= 5}|${nearestSlot(time.slice(0, 5))}`;
      const cur = out.get(key) ?? { n: 0, sum: 0 };
      // Capped, so one viral post doesn't decide everything.
      out.set(key, { n: cur.n + 1, sum: cur.sum + Math.min(3, r.rate / median) });
    }
  }
  return out;
}

/** Each slot's score for a date across the platforms the post goes to, best first. */
export async function rankSlots(brand: Brand, date: string, platforms: Platform[]): Promise<{ slot: Slot; score: number; results: number }[]> {
  const weekend = weekdayOf(date) >= 5;
  const mine = await learned(brand.id, brand.settings.tz);
  const list = platforms.length ? platforms : (["instagram", "linkedin"] as Platform[]);
  return SLOTS.map((slot) => {
    let score = 0, results = 0;
    for (const p of list) {
      const prior = (weekend ? WEEKEND : WEEKDAY)[p]?.[slot] ?? 0.5;
      const own = mine.get(`${p}|${weekend}|${slot}`);
      // Blend the starting guess with the brand's own results (own results are relative to its median, ~1).
      score += own ? (prior * PRIOR_WEIGHT + own.sum) / (PRIOR_WEIGHT + own.n) : prior;
      results += own?.n ?? 0;
    }
    return { slot, score: score / list.length, results };
  }).sort((a, b) => b.score - a.score);
}

/**
 * The time a post goes out: the brand's fixed time, or (in best-time mode) the best slot for its
 * day, sometimes a close runner-up to keep learning. On the day itself, only slots still ahead.
 */
export async function postingTime(brand: Brand, postId: string, date: string, platforms: Platform[], nowLocal: string): Promise<{ time: string; why: "fixed" | "best" | "trying" }> {
  if (brand.settings.timeMode === "fixed") return { time: brand.settings.time, why: "fixed" };
  const today = nowLocal.slice(0, 10) === date;
  const soonest = today ? toMin(nowLocal.slice(11, 16)) + 20 : -1;
  const ranked = (await rankSlots(brand, date, platforms)).filter((s) => toMin(s.slot) >= soonest);
  if (!ranked.length) return { time: brand.settings.time, why: "fixed" };
  const [best, second] = ranked;
  const explore = second && second.score >= best.score * 0.75 && [...postId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 5 === 0;
  return explore ? { time: second.slot, why: "trying" } : { time: best.slot, why: "best" };
}
