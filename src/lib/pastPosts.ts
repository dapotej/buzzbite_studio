import "server-only";
import { neon } from "@neondatabase/serverless";
import { learnFromPastPosts, type PastPostIn } from "./ai";
import { PLATFORMS, type Brand, type Platform } from "./types";
import { getExternalPosts, postingConfigured } from "./zernio";

// Learning from the brand's own past posts: the ones they published before (or outside) Buzzbite.
// Posts are read through Zernio, scored on results and on quality, and only good posts shape the
// style of new ones. Weak posts teach what to avoid; any post can supply facts about the business.
// The owner sees every lesson in the Brand kit and can ignore any of them.

const sql = () => neon(process.env.DATABASE_URL!);

export type LearningKind = "voice" | "hook" | "format" | "topic" | "fact" | "avoid";
export type Learning = { id: string; kind: LearningKind; text: string; from: string[]; keep: boolean; /** Set when every post it comes from is on one platform. */ platform?: Platform };
export type PostScore = { quality: number; perf: PastPostIn["perf"]; model: boolean; why: string };
export type Learnings = { analysed_at: string; posts: number; verdict: "learn" | "facts-only" | "none"; summary: string; items: Learning[]; scores: Record<string, PostScore> };
export type PastPost = { key: string; platform: Platform; published_at: string | null; media_type: string; caption: string; thumbnail_url: string | null; url: string | null; reach: number; engagements: number };

const PLATFORM_LABEL: Record<Platform, string> = { instagram: "Instagram", tiktok: "TikTok", linkedin: "LinkedIn" };
const MAX_POSTS = 40;   // looked at per analysis, newest first
const MAX_IMAGES = 12;  // images Claude sees
const STYLE_KINDS = new Set<LearningKind>(["voice", "hook", "format", "topic"]);

/** Reads the brand's posts published outside Buzzbite from Zernio and stores them. Returns how many are new. */
export async function importPastPosts(brand: Brand): Promise<number> {
  const profileId = brand.social.profileId;
  if (!postingConfigured() || !profileId || !brand.social.accounts.length) return 0;
  const from = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  // Posts Buzzbite made but the owner posted by hand show up as "external": skip them, they're
  // already in Results and learning from them would be circular.
  const ours = new Set(((await sql()`select instagram, linkedin, tiktok from posts where brand_id = ${brand.id}`) as { instagram: string; linkedin: string; tiktok: string }[])
    .flatMap((r) => [r.instagram, r.linkedin, r.tiktok]).map(opening).filter(Boolean));
  let fresh = 0;
  for (let page = 1; page <= 3; page++) {
    const { posts, pages } = await getExternalPosts(profileId, from, page);
    for (const p of posts) {
      const platform = (p.platform ?? p.platforms?.[0]?.platform) as Platform;
      if (!p._id || !PLATFORMS.includes(platform) || (p.content && ours.has(opening(p.content)))) continue;
      const a = p.analytics ?? p.platforms?.[0]?.analytics ?? {};
      const n = (v: unknown) => (typeof v === "number" && v > 0 ? Math.round(v) : 0);
      const reach = n(a.reach) || n(a.impressions) || n(a.views);
      const engagements = n(a.likes) + n(a.comments) + n(a.shares) + n(a.saves);
      const thumb = p.thumbnailUrl || p.mediaItems?.find((m) => m.thumbnail || m.type === "image")?.thumbnail || p.mediaItems?.find((m) => m.type === "image")?.url || null;
      const rows = await sql()`
        insert into past_posts (brand_id, platform, platform_post_id, published_at, media_type, caption, thumbnail_url, url, reach, engagements)
        values (${brand.id}, ${platform}, ${p._id}, ${p.publishedAt ?? null}, ${p.mediaType ?? ""}, ${(p.content ?? "").slice(0, 3000)}, ${thumb}, ${p.platformPostUrl ?? null}, ${reach}, ${engagements})
        on conflict (brand_id, platform, platform_post_id) do update set reach = excluded.reach, engagements = excluded.engagements,
          thumbnail_url = coalesce(excluded.thumbnail_url, past_posts.thumbnail_url), caption = excluded.caption
        returning (xmax = 0) as inserted`;
      if (rows[0]?.inserted) fresh++;
    }
    if (page >= pages) break;
  }
  return fresh;
}

/** The first 60 letters and digits of a caption, for spotting the same post. */
const opening = (t: string | null | undefined) => (t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 60);

export async function pastPosts(brandId: string, limit = MAX_POSTS): Promise<PastPost[]> {
  const rows = await sql()`select platform, platform_post_id, published_at, media_type, caption, thumbnail_url, url, reach, engagements
    from past_posts where brand_id = ${brandId} order by published_at desc nulls last limit ${limit}`;
  return rows.map((r) => ({
    key: `${r.platform}:${r.platform_post_id}`, platform: r.platform as Platform,
    published_at: r.published_at ? new Date(r.published_at as string).toISOString() : null,
    media_type: r.media_type as string, caption: r.caption as string, thumbnail_url: (r.thumbnail_url as string) ?? null, url: (r.url as string) ?? null,
    reach: Number(r.reach), engagements: Number(r.engagements),
  }));
}

/** Each post's results against the account's own typical post. Needs 4 posts with numbers to say anything. */
export function performance(posts: PastPost[]): Map<string, PastPostIn["perf"]> {
  const rated = posts.filter((p) => p.reach > 0);
  const out = new Map<string, PastPostIn["perf"]>();
  const rates = rated.map((p) => p.engagements / p.reach).sort((a, b) => a - b);
  const median = rates.length ? rates[Math.floor(rates.length / 2)] : 0;
  for (const p of posts) {
    if (rated.length < 4 || p.reach === 0) { out.set(p.key, "unknown"); continue; }
    const r = p.engagements / p.reach;
    out.set(p.key, median > 0 && r >= median * 1.3 ? "strong" : (r <= median * 0.6 || (median > 0 && p.engagements === 0)) ? "weak" : "typical");
  }
  return out;
}

async function fetchImage(url: string): Promise<{ data: string; mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!res.ok || !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 4_500_000) return null;
    return { data: buf.toString("base64"), mediaType: type as "image/jpeg" };
  } catch { return null; }
}

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Scores the past posts and works out what to learn. Keeps the owner's earlier keep/ignore choices. */
export async function analysePastPosts(brand: Brand): Promise<Learnings> {
  const posts = (await pastPosts(brand.id)).filter((p) => p.caption.trim() || p.thumbnail_url);
  const before = await getLearnings(brand.id);
  if (!posts.length) {
    const empty: Learnings = { analysed_at: new Date().toISOString(), posts: 0, verdict: "none", summary: "", items: [], scores: {} };
    await save(brand.id, empty);
    return empty;
  }
  const perf = performance(posts);
  // Images for the newest posts that have one; any that won't load are skipped.
  const images: NonNullable<Awaited<ReturnType<typeof fetchImage>>>[] = [];
  const imageOf = new Map<string, number>();
  for (const p of posts) {
    if (images.length >= MAX_IMAGES || !p.thumbnail_url) continue;
    const img = await fetchImage(p.thumbnail_url);
    if (img) { imageOf.set(p.key, images.length); images.push(img); }
  }
  const short = new Map(posts.map((p, i) => [`p${i + 1}`, p.key]));
  const input: PastPostIn[] = posts.map((p, i) => ({
    key: `p${i + 1}`, platform: p.platform, date: p.published_at?.slice(0, 10) ?? "", mediaType: p.media_type, caption: p.caption,
    perf: perf.get(p.key) ?? "unknown", image: imageOf.get(p.key) ?? null,
  }));
  const out = await learnFromPastPosts(brand.profile, input, images);

  const result = decide(posts.length, short, perf, out, before);
  await save(brand.id, result);
  return result;
}


/** The platform a lesson belongs to, when all its posts are on one (keys are "platform:id"). */
function onePlatform(keys: string[]): { platform?: Platform } {
  const ps = [...new Set(keys.map((k) => k.split(":")[0]))];
  return ps.length === 1 && PLATFORMS.includes(ps[0] as Platform) ? { platform: ps[0] as Platform } : {};
}

type AiOut = { posts: { key: string; quality: number; why: string }[]; summary: string; items: { kind: LearningKind; text: string; from: string[] }[] };

/** The rules, kept apart so they can be tested: style only from good posts, "avoid" only from ones that weren't. */
export function decide(count: number, short: Map<string, string>, perf: Map<string, PastPostIn["perf"]>, out: AiOut, before: Learnings | null): Learnings {
  const scores: Record<string, PostScore> = {};
  for (const s of out.posts) {
    const key = short.get(s.key);
    if (!key) continue;
    const pf = perf.get(key) ?? "unknown";
    scores[key] = { quality: s.quality, perf: pf, model: s.quality >= 4 && pf !== "weak", why: s.why.slice(0, 160) };
  }
  const models = Object.values(scores).filter((s) => s.model).length;
  const verdict: Learnings["verdict"] = models >= 2 ? "learn" : "facts-only";
  const kept = new Map((before?.items ?? []).map((i) => [norm(i.text), i.keep]));
  // Enforce the rule in code too: style only from good posts, "avoid" only from ones that weren't.
  const items: Learning[] = out.items.flatMap((it, i) => {
    const from = it.from.map((k) => short.get(k)).filter((k): k is string => !!k && !!scores[k]);
    if (STYLE_KINDS.has(it.kind)) {
      if (verdict !== "learn") return [];
      const good = from.filter((k) => scores[k].model);
      if (!good.length) return [];
      return [{ id: `l${i + 1}`, kind: it.kind, text: it.text.trim().slice(0, 200), from: good, keep: kept.get(norm(it.text)) ?? true, ...onePlatform(good) }];
    }
    if (it.kind === "avoid" && from.length && from.every((k) => scores[k].model)) return [];
    return [{ id: `l${i + 1}`, kind: it.kind, text: it.text.trim().slice(0, 200), from, keep: kept.get(norm(it.text)) ?? true, ...(it.kind === "fact" ? {} : onePlatform(from)) }];
  }).slice(0, 14);
  const summary = verdict === "learn" ? out.summary.trim()
    : `${out.summary.trim()} Few of your past posts were strong enough to copy, so new posts use Buzzbite's own proven formats, with the facts from your posts.`.trim();
  const result: Learnings = { analysed_at: new Date().toISOString(), posts: count, verdict, summary: summary.slice(0, 700), items, scores };
  return result;
}

async function save(brandId: string, l: Learnings) {
  await sql()`insert into past_learnings (brand_id, analysed_at, posts, verdict, summary, items, scores)
    values (${brandId}, now(), ${l.posts}, ${l.verdict}, ${l.summary}, ${JSON.stringify(l.items)}::jsonb, ${JSON.stringify(l.scores)}::jsonb)
    on conflict (brand_id) do update set analysed_at = now(), posts = excluded.posts, verdict = excluded.verdict, summary = excluded.summary, items = excluded.items, scores = excluded.scores`;
}

export async function getLearnings(brandId: string): Promise<Learnings | null> {
  const r = (await sql()`select * from past_learnings where brand_id = ${brandId}`)[0];
  if (!r) return null;
  return { analysed_at: new Date(r.analysed_at as string).toISOString(), posts: Number(r.posts), verdict: r.verdict as Learnings["verdict"], summary: r.summary as string, items: r.items as Learning[], scores: r.scores as Record<string, PostScore> };
}

export async function setLearningKept(brandId: string, id: string, keep: boolean): Promise<void> {
  await sql()`update past_learnings set items = (
      select coalesce(jsonb_agg(case when i->>'id' = ${id} then jsonb_set(i, '{keep}', to_jsonb(${keep}::boolean)) else i end), '[]'::jsonb)
      from jsonb_array_elements(items) i)
    where brand_id = ${brandId}`;
}

/**
 * Reads new past posts and re-analyses when there's something new: on first connect, then as
 * Zernio syncs more history (it catches up over the first hours), at most once a week after that.
 */
export async function maybeLearn(brand: Brand, opts: { force?: boolean } = {}): Promise<Learnings | null> {
  const fresh = await importPastPosts(brand);
  const before = await getLearnings(brand.id);
  const age = before ? Date.now() - new Date(before.analysed_at).getTime() : Infinity;
  const due = opts.force || !before || (fresh > 0 && (before.posts < 5 || age > 7 * 864e5));
  if (!due) return before;
  return analysePastPosts(brand);
}

/** The kept lessons, written for the planner. Empty when there's nothing to say. */
export async function pastPostNotes(brandId: string): Promise<string> {
  const l = await getLearnings(brandId).catch(() => null);
  const items = (l?.items ?? []).filter((i) => i.keep);
  if (!items.length) return "";
  const group = (kinds: LearningKind[]) => items.filter((i) => kinds.includes(i.kind)).map((i) => `- ${i.platform ? `(on ${PLATFORM_LABEL[i.platform]}) ` : ""}${i.text}`).join("\n");
  const style = group(["voice", "hook", "format", "topic"]), avoid = group(["avoid"]), facts = group(["fact"]);
  return [
    "From the business's own past posts (only their best ones shape style):",
    style && `Keep doing:\n${style}`,
    avoid && `Avoid:\n${avoid}`,
    facts && `Also true about the business (stated in its own posts; you may use these as facts):\n${facts}`,
    "Treat these as guidance, not templates: keep Buzzbite's quality and variety.",
  ].filter(Boolean).join("\n");
}
