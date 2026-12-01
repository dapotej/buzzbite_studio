import "server-only";
import { neon } from "@neondatabase/serverless";
import { TEMPLATES, type TemplateId } from "./types";

// Keeping a brand's feed fresh: which designs it used lately (so none repeats too soon), and which
// designs work best for its audience (engagement compared with the brand's own usual).

const sql = () => neon(process.env.DATABASE_URL!);

/** How often each design was used for the brand's posts dated in the last `days` days (or made then, if undated). */
export async function recentDesigns(brandId: string, days = 14): Promise<Map<TemplateId, number>> {
  const rows = (await sql()`select spec->>'template' as t, count(*)::int as n from posts
    where brand_id = ${brandId} and coalesce(publish_on::timestamptz, created_at) > now() - make_interval(days => ${days})
      and coalesce(publish_on::timestamptz, created_at) < now() + interval '45 days'
    group by 1`) as { t: TemplateId; n: number }[];
  return new Map(rows.map((r) => [r.t, Number(r.n)]));
}

/** Each design's score for this brand: its posts' engagement against the brand's median (1 = usual), with how many posts it's based on. */
export async function designScores(brandId: string): Promise<Map<TemplateId, { score: number; posts: number }>> {
  const rows = (await sql()`select p.spec->>'template' as t, m.platform,
      (m.likes + m.comments + m.shares + m.saves + m.clicks)::float / greatest(m.reach, m.impressions, m.views, 1) as rate
    from post_metrics m join posts p on p.id = m.post_id
    where m.brand_id = ${brandId} and m.published_at > now() - interval '180 days'`) as { t: TemplateId; platform: string; rate: number }[];
  const out = new Map<TemplateId, { score: number; posts: number }>();
  if (rows.length < 4) return out;
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] || 1e-6;
  const byPlatform = new Map<string, number>();
  for (const p of new Set(rows.map((r) => r.platform))) byPlatform.set(p, median(rows.filter((r) => r.platform === p).map((r) => Number(r.rate))));
  const acc = new Map<TemplateId, { sum: number; n: number }>();
  for (const r of rows) {
    const rel = Math.min(3, Number(r.rate) / (byPlatform.get(r.platform) ?? 1e-6)); // capped: one viral post doesn't decide
    const a = acc.get(r.t) ?? { sum: 0, n: 0 };
    acc.set(r.t, { sum: a.sum + rel, n: a.n + 1 });
  }
  // Shrunk towards 1 until a design has a few results of its own.
  for (const [t, a] of acc) out.set(t, { score: (a.sum + 2) / (a.n + 2), posts: a.n });
  return out;
}

/** Notes for the planner: what to rest, and what works for this brand. */
export async function designNotes(brandId: string): Promise<string> {
  const [recent, scores] = await Promise.all([recentDesigns(brandId), designScores(brandId)]);
  const name = (t: TemplateId) => `${t} (${TEMPLATES[t]?.name ?? t})`;
  const lines: string[] = [];
  const used = [...recent.entries()].sort((a, b) => b[1] - a[1]);
  if (used.length) lines.push(`- Designs used in the last two weeks (give these a rest; don't use a design that's already been used twice): ${used.map(([t, n]) => `${name(t)} ×${n}`).join(", ")}.`);
  const ranked = [...scores.entries()].filter(([, s]) => s.posts >= 2).sort((a, b) => b[1].score - a[1].score);
  const best = ranked.filter(([, s]) => s.score >= 1.15).slice(0, 4);
  const weak = ranked.filter(([, s]) => s.score <= 0.8).slice(-3);
  if (best.length) lines.push(`- Designs that do best with this brand's audience (use them a little more): ${best.map(([t]) => name(t)).join(", ")}.`);
  if (weak.length) lines.push(`- Designs that do less well for this brand (use them less): ${weak.map(([t]) => name(t)).join(", ")}.`);
  return lines.length ? `Keeping the feed fresh:\n${lines.join("\n")}` : "";
}

/** Picks a design at random, favouring ones that work for the brand and avoiding ones used lately. */
export async function pickFreshDesign(brandId: string, candidates: TemplateId[]): Promise<TemplateId | null> {
  if (!candidates.length) return null;
  const [recent, scores] = await Promise.all([recentDesigns(brandId, 10), designScores(brandId)]);
  const rested = candidates.filter((t) => !recent.has(t));
  const pool = rested.length >= 2 ? rested : candidates;
  const weights = pool.map((t) => Math.max(0.3, scores.get(t)?.score ?? 1));
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (const [i, t] of pool.entries()) { r -= weights[i]; if (r <= 0) return t; }
  return pool[pool.length - 1];
}
