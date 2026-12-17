import "server-only";
import { SEASONAL_DESIGNS } from "./seasons";
import { neon } from "@neondatabase/serverless";
import { requireSession } from "./accounts";
import { noteAlert, resolveAlerts } from "./alerts";
import { recordFal } from "./usage";
import { DEFAULT_LOOK, EMPTY_PUBLISHING, friendlyIssue, type Focus, type Brand, type BrandProfile, type BrandSettings, type BrandSocial, type Look, type AdGoal, type AdLaunch, type Presenter, type AdSet, type AdSpec, type Idea, type LibraryItem, type Media, type Post, type PostSpec, type PostStatus, type Publishing, type TrendItem, type TrendReport, type TikTokChoice } from "./types";

function client() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return neon(url);
}

// Every read and write is limited to the signed-in user's workspace.
async function currentWorkspace(): Promise<string> {
  return (await requireSession()).workspace.id;
}

type Row = Record<string, unknown>;
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
const day = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** Fills fields added after a brand was saved, so older rows keep working. */
/**
 * Looks made before the new designs (magazine, polaroid, ticket…) existed get four of them that suit
 * the look, so every brand can use them without anyone editing their Brand kit.
 */
const NEW_DESIGNS = { calm: ["magazine", "polaroid", "timeline", "receipt", "search"], bold: ["sticky", "bigword", "search", "poll", "ticket"] } as const;
const IDEA_DESIGNS = { calm: ["letter", "postcard", "calendar", "newspaper", "gifttag", "venn"], bold: ["nowplaying", "forecast", "venn", "gifttag", "calendar", "postcard"] } as const;
function withNewDesigns(look: BrandProfile["look"]): BrandProfile["look"] {
  const l = withIdeaDesigns(withFirstBatch(look));
  // Seasonal designs are offered only in season, so they never sit in a brand's everyday set.
  return l.templates?.some((t) => SEASONAL_DESIGNS.has(t)) ? { ...l, templates: l.templates.filter((t) => !SEASONAL_DESIGNS.has(t)) } : l;
}
/** The idea-led designs (letter, postcard, forecast…): five that suit the look. */
function withIdeaDesigns(look: BrandProfile["look"]): BrandProfile["look"] {
  const l = look as BrandProfile["look"] & { tv?: number };
  if (!l.templates?.length || (l.tv ?? 0) >= 3 || l.templates.some((t) => [...IDEA_DESIGNS.calm, ...IDEA_DESIGNS.bold].includes(t as never))) return look;
  const pool = l.type === "editorial" || l.type === "light" ? IDEA_DESIGNS.calm : IDEA_DESIGNS.bold;
  const skip = [...(l.name ?? "")].reduce((h, c) => (h * 17 + c.charCodeAt(0)) >>> 0, 3) % pool.length;
  return { ...l, templates: [...l.templates, ...pool.filter((_, i) => i !== skip)], tv: 3 } as BrandProfile["look"];
}
function withFirstBatch(look: BrandProfile["look"]): BrandProfile["look"] {
  const l = look as BrandProfile["look"] & { tv?: number };
  if (!l.templates?.length || (l.tv ?? 0) >= 2 || l.templates.some((t) => (NEW_DESIGNS.calm as readonly string[]).includes(t) || (NEW_DESIGNS.bold as readonly string[]).includes(t))) return look;
  const pool = l.type === "editorial" || l.type === "light" ? NEW_DESIGNS.calm : NEW_DESIGNS.bold;
  const skip = [...(l.name ?? "")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % pool.length;
  return { ...l, templates: [...l.templates, ...pool.filter((_, i) => i !== skip)], tv: 2 } as BrandProfile["look"];
}
function normalizeProfile(p: BrandProfile): BrandProfile {
  return { ...p, series: p.series ?? [], imageStyle: p.imageStyle ?? "", colors: { ...p.colors, supporting: p.colors?.supporting ?? [] }, look: withNewDesigns({ ...DEFAULT_LOOK, ...(p.look ?? {}) }) };
}
function toBrand(r: Row): Brand {
  const s = (r.settings ?? {}) as Partial<BrandSettings>;
  return {
    id: r.id as string,
    name: r.name as string,
    profile: normalizeProfile(r.profile as BrandProfile),
    settings: { days: Array.isArray(s.days) && s.days.length ? s.days : [0, 2, 4], time: s.time || "10:00", timeMode: s.timeMode === "fixed" ? "fixed" : "best", tz: s.tz || "Africa/Lagos", references: Array.isArray(s.references) ? s.references : [], voice: s.voice || "Rachel", photoSource: s.photoSource === "ai" || s.photoSource === "stock" ? s.photoSource : "mix" },
    logo_on_light: (r.logo_on_light as string) ?? null,
    logo_on_dark: (r.logo_on_dark as string) ?? null,
    presenters: Array.isArray(r.presenters) ? (r.presenters as Presenter[]) : [],
    social: { profileId: null, accounts: [], ...((r.social ?? {}) as Partial<BrandSocial>) },
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}
/** Fills fields added after a post was saved, so older posts render and revise safely. */
function normalizeSpec(s: Partial<PostSpec>): PostSpec {
  return {
    talk: !!s.talk, explainer: s.explainer ?? { chapters: [], beats: [] }, explainerBrief: s.explainerBrief ?? "", template: s.template ?? "statement", theme: s.theme ?? "dark", kicker: s.kicker ?? "", headline: s.headline ?? "", quote: s.quote ?? "", sub: s.sub ?? "",
    note: s.note ?? "", big: s.big ?? "", bigLabel: s.bigLabel ?? "", items: s.items ?? [], bubbles: s.bubbles ?? [], lines: s.lines ?? [],
    endline: s.endline ?? "", cta: s.cta ?? "", imagePrompt: s.imagePrompt ?? "", stockQuery: s.stockQuery ?? "", motionPrompt: s.motionPrompt ?? "", showsProduct: s.showsProduct ?? false, illustrated: s.illustrated ?? false,
    slides: s.slides ?? [], scenes: s.scenes ?? [], music: s.music ?? "", animated: s.animated ?? false, reel: s.reel ?? null,
    explainerAudio: s.explainerAudio ?? null, explainerMusic: s.explainerMusic ?? null, explainerScenes: s.explainerScenes ?? null, presenterId: s.presenterId ?? null, triedDesigns: s.triedDesigns ?? [],
    media: s.media ?? null, clip: s.clip ?? null,
  };
}
function toPost(r: Row): Post {
  const status = r.status === "draft" ? "review" : (r.status as PostStatus);
  return {
    id: r.id as string,
    brand_id: r.brand_id as string,
    idea_id: (r.idea_id as string) ?? null,
    publish_on: day(r.publish_on),
    status,
    issue: friendlyIssue((r.issue as string) ?? null),
    title: (r.title as string) ?? "",
    pillar: (r.pillar as string) ?? "",
    spec: normalizeSpec(r.spec as Partial<PostSpec>),
    linkedin: r.linkedin as string,
    instagram: r.instagram as string,
    tiktok: (r.tiktok as string) ?? "",
    publishing: { ...EMPTY_PUBLISHING, ...((r.publishing ?? {}) as Partial<Publishing>) },
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}
function toMedia(r: Row): Media {
  return {
    id: r.id as string,
    brand_id: r.brand_id as string,
    post_id: (r.post_id as string) ?? null,
    role: (r.role as Media["role"]) ?? null,
    kind: r.kind as Media["kind"],
    status: r.status as Media["status"],
    source: r.source as Media["source"],
    url: (r.url as string) ?? null,
    poster_url: (r.poster_url as string) ?? null,
    description: r.description as string,
    error: (r.error as string) ?? null,
    created_at: iso(r.created_at),
  };
}
const toIdea = (r: Row): Idea => ({ ...(r as unknown as Idea), created_at: iso(r.created_at) });

// ---------- brands ----------
export async function listBrands(): Promise<Brand[]> {
  const ws = await currentWorkspace();
  // Free-post packs waiting to be claimed live in Buzzbite's own workspace; they're managed from Admin → Free posts.
  return (await client()`select * from brands where workspace_id = ${ws}
    and not exists (select 1 from prospects p where p.brand_id = brands.id and p.status <> 'claimed') order by created_at`).map(toBrand);
}
/**
 * The looks of the most recently made brands, across all workspaces: only their design settings
 * (no names or content), so a new brand's look can be chosen to stand apart from them.
 */
export async function recentLooks(exceptBrandId: string | null = null, limit = 12): Promise<Look[]> {
  const rows = await client()`select profile->'look' as look from brands
    where profile ? 'look' and (${exceptBrandId}::uuid is null or id <> ${exceptBrandId}::uuid)
    order by created_at desc limit ${limit}`;
  return rows.map((r) => r.look as Look).filter((l) => l && Array.isArray(l.templates));
}
export async function getBrand(id: string): Promise<Brand | null> {
  const ws = await currentWorkspace();
  const rows = await client()`select * from brands where id = ${id} and workspace_id = ${ws}`;
  return rows[0] ? toBrand(rows[0]) : null;
}
export async function createBrand(profile: BrandProfile, logos?: { light: string | null; dark: string | null }): Promise<Brand> {
  const ws = await currentWorkspace();
  const rows = await client()`insert into brands (workspace_id, name, profile, logo_on_light, logo_on_dark)
    values (${ws}, ${profile.name}, ${JSON.stringify(profile)}::jsonb, ${logos?.light ?? null}, ${logos?.dark ?? null}) returning *`;
  return toBrand(rows[0]);
}
export async function updateBrand(
  id: string,
  patch: { profile?: BrandProfile; settings?: BrandSettings; logo_on_light?: string | null; logo_on_dark?: string | null },
): Promise<Brand | null> {
  const cur = await getBrand(id);
  if (!cur) return null;
  const profile = patch.profile ?? cur.profile;
  const settings = patch.settings ?? cur.settings;
  const onLight = patch.logo_on_light !== undefined ? patch.logo_on_light : cur.logo_on_light;
  const onDark = patch.logo_on_dark !== undefined ? patch.logo_on_dark : cur.logo_on_dark;
  const rows = await client()`update brands set name = ${profile.name}, profile = ${JSON.stringify(profile)}::jsonb,
    settings = ${JSON.stringify(settings)}::jsonb, logo_on_light = ${onLight}, logo_on_dark = ${onDark}, updated_at = now()
    where id = ${id} returning *`;
  return toBrand(rows[0]);
}
export async function deleteBrand(id: string): Promise<void> {
  const ws = await currentWorkspace();
  await client()`delete from brands where id = ${id} and workspace_id = ${ws}`;
}

// ---------- posts ----------
export async function listPostsBetween(brandId: string, from: string, to: string): Promise<Post[]> {
  return (await client()`select * from posts where brand_id = ${brandId} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()}) and publish_on between ${from} and ${to} order by publish_on, created_at`).map(toPost);
}
export async function listPostsByStatus(brandId: string, statuses: PostStatus[]): Promise<Post[]> {
  return (await client()`select * from posts where brand_id = ${brandId} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()}) and status = any(${statuses}) order by publish_on nulls last, created_at`).map(toPost);
}
/** Posts with a comment-to-DM set up in Zernio, newest first. */
export async function listDmPosts(brandId: string, limit = 12): Promise<Post[]> {
  return (await client()`select * from posts where brand_id = ${brandId} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()}) and publishing->'dm'->>'automationId' is not null order by publish_on desc nulls last, created_at desc limit ${limit}`).map(toPost);
}
export async function recentPostTitles(brandId: string): Promise<string[]> {
  const rows = (await client()`select title from posts where brand_id = ${brandId} and title <> '' order by created_at desc limit 60`) as { title: string }[];
  return rows.map((r) => r.title);
}
export async function getPost(id: string): Promise<Post | null> {
  const rows = await client()`select * from posts where id = ${id} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
  return rows[0] ? toPost(rows[0]) : null;
}
export async function createPost(p: {
  brand_id: string;
  idea_id?: string | null;
  publish_on: string | null;
  status: PostStatus;
  title: string;
  pillar: string;
  spec: PostSpec;
  linkedin: string;
  instagram: string;
  tiktok?: string;
}): Promise<Post> {
  const rows = await client()`insert into posts (brand_id, idea_id, publish_on, status, title, pillar, spec, linkedin, instagram, tiktok)
    values (${p.brand_id}, ${p.idea_id ?? null}, ${p.publish_on}, ${p.status}, ${p.title}, ${p.pillar}, ${JSON.stringify(p.spec)}::jsonb, ${p.linkedin}, ${p.instagram}, ${p.tiktok ?? ""}) returning *`;
  return toPost(rows[0]);
}
export async function updatePost(
  id: string,
  patch: Partial<Pick<Post, "spec" | "linkedin" | "instagram" | "tiktok" | "status" | "publish_on" | "title" | "pillar" | "issue">>,
): Promise<Post | null> {
  const cur = await getPost(id);
  if (!cur) return null;
  const n = { ...cur, ...patch };
  // The design is only written when the change includes it, so this never undoes a reel part
  // saved by setReelPart since the post was read.
  const hasSpec = patch.spec !== undefined;
  const rows = await client()`update posts set spec = case when ${hasSpec} then ${hasSpec ? JSON.stringify(n.spec) : null}::jsonb else spec end, linkedin = ${n.linkedin}, instagram = ${n.instagram}, tiktok = ${n.tiktok},
    status = ${n.status}, publish_on = ${n.publish_on}, title = ${n.title}, pillar = ${n.pillar}, issue = ${n.issue}, updated_at = now()
    where id = ${id} returning *`;
  const post = toPost(rows[0]);
  if ("issue" in patch && patch.issue !== cur.issue) {
    if (patch.issue) await noteAlert(post, "media", patch.issue);
    else await resolveAlerts(post.id, "media");
  }
  return post;
}
/** Saves auto-posting state without touching updated_at, which keys the post's design. */
export async function setPublishing(id: string, patch: Partial<Publishing>): Promise<Post | null> {
  const cur = await getPost(id);
  if (!cur) return null;
  const next = { ...cur.publishing, ...patch };
  const rows = await client()`update posts set publishing = ${JSON.stringify(next)}::jsonb where id = ${id} returning *`;
  const post = toPost(rows[0]);
  const failed = next.state === "failed" || next.state === "partial";
  if (next.error && (next.error !== cur.publishing.error || next.state !== cur.publishing.state)) await noteAlert(post, failed ? "publish" : "schedule", next.error);
  else if (failed && cur.publishing.state !== next.state) await noteAlert(post, "publish", "The post did not go out on every platform.");
  else if (!next.error && !failed) await resolveAlerts(post.id);
  return post;
}
/** Posts handed to the posting service that have not finished yet. */
/** The TikTok settings the person confirmed most recently for this brand, offered as "same as last time". */
export async function lastTikTokChoice(brandId: string): Promise<TikTokChoice | null> {
  const rows = await client()`select publishing->'tiktok' as t from posts where brand_id = ${brandId}
    and jsonb_typeof(publishing->'tiktok') = 'object' order by updated_at desc limit 1`;
  return (rows[0]?.t as TikTokChoice | undefined) ?? null;
}
export async function listPostsInFlight(brandId: string): Promise<Post[]> {
  return (await client()`select * from posts where brand_id = ${brandId} and publishing->>'zernioId' is not null
    and publishing->>'state' in ('scheduled', 'publishing') order by publish_on`).map(toPost);
}
export async function setBrandSocial(id: string, social: BrandSocial): Promise<void> {
  await client()`update brands set social = ${JSON.stringify(social)}::jsonb where id = ${id}`;
}
export async function setPostsStatus(ids: string[], status: PostStatus): Promise<void> {
  if (ids.length) await client()`update posts set status = ${status}, updated_at = now() where id = any(${ids}) and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
}
export async function deletePost(id: string): Promise<void> {
  await client()`delete from posts where id = ${id} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
}

// ---------- media ----------
export type MediaRow = Media & { fal_endpoint: string | null; fal_request_id: string | null };
export async function listMedia(brandId: string): Promise<Media[]> {
  return (await client()`select * from media where brand_id = ${brandId} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()}) and status <> 'failed' order by created_at desc limit 200`).map(toMedia);
}
export async function listPendingMedia(brandId: string): Promise<MediaRow[]> {
  const rows = await client()`select * from media where brand_id = ${brandId} and status = 'pending' order by created_at`;
  return rows.map((r) => ({ ...toMedia(r), fal_endpoint: (r.fal_endpoint as string) ?? null, fal_request_id: (r.fal_request_id as string) ?? null }));
}
export async function getMediaRow(id: string): Promise<MediaRow | null> {
  const rows = await client()`select * from media where id = ${id} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
  if (!rows[0]) return null;
  return { ...toMedia(rows[0]), fal_endpoint: (rows[0].fal_endpoint as string) ?? null, fal_request_id: (rows[0].fal_request_id as string) ?? null };
}
export async function insertMedia(m: {
  brand_id: string;
  post_id?: string | null;
  role?: Media["role"];
  kind: Media["kind"];
  status: Media["status"];
  source: Media["source"];
  url: string | null;
  description: string;
  fal_endpoint?: string | null;
  fal_request_id?: string | null;
  poster_url?: string | null;
}): Promise<Media> {
  const rows = await client()`insert into media (brand_id, post_id, role, kind, status, source, url, description, fal_endpoint, fal_request_id, poster_url)
    values (${m.brand_id}, ${m.post_id ?? null}, ${m.role ?? null}, ${m.kind}, ${m.status}, ${m.source}, ${m.url}, ${m.description}, ${m.fal_endpoint ?? null}, ${m.fal_request_id ?? null}, ${m.poster_url ?? null}) returning *`;
  return toMedia(rows[0]);
}
export async function setMediaPoster(id: string, posterUrl: string): Promise<void> {
  await client()`update media set poster_url = ${posterUrl} where id = ${id} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
}
export async function setMediaDescription(id: string, description: string): Promise<void> {
  await client()`update media set description = ${description.slice(0, 500)} where id = ${id} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
}

/** Every file a brand's posts use right now (photos, clips, reel parts), to tell used media from old versions. */
export async function mediaInUse(brandId: string): Promise<Map<string, { postId: string; title: string }>> {
  const rows = await client()`select id, title, spec from posts where brand_id = ${brandId} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
  const used = new Map<string, { postId: string; title: string }>();
  for (const r of rows) {
    const s = r.spec as PostSpec & { reel?: { scenes?: { image?: string; clip?: string; voice?: string }[]; music?: string } | null };
    const urls = [s.media?.url, s.clip?.url, ...(s.reel?.scenes ?? []).flatMap((x) => [x.image, x.clip, x.voice]), s.reel?.music];
    for (const u of urls) if (u && !used.has(u)) used.set(u, { postId: r.id as string, title: r.title as string });
  }
  return used;
}

/**
 * The media page: photos and clips (no sound files), each with the post that uses it. An AI file made
 * for a post that now uses another file is an older version.
 */
export async function mediaLibrary(brandId: string): Promise<LibraryItem[]> {
  const [items, used] = await Promise.all([listMedia(brandId), mediaInUse(brandId)]);
  return items
    .filter((m) => (m.kind === "image" || m.kind === "video") && m.role !== "presenter:look")
    .map((m) => {
      const use = (m.url && used.get(m.url)) || null;
      return { ...m, usedBy: use, older: !use && m.source === "ai" && !!m.post_id && m.status === "ready" };
    });
}

/** The brand's own uploads that no post uses yet: what the planner can build posts around. */
export async function unusedUploads(brandId: string): Promise<Media[]> {
  const used = await mediaInUse(brandId);
  const rows = await client()`select * from media where brand_id = ${brandId} and source = 'upload' and status = 'ready' and kind in ('image', 'video') order by created_at desc limit 40`;
  return rows.map(toMedia).filter((m) => m.url && !used.has(m.url));
}
/**
 * Marks a pending photo, clip or sound as finished. Returns false when something else (the browser,
 * a fal webhook, the daily check) already finished it: only the caller that gets true may act on it,
 * so a finished photo never queues its clip twice.
 */
export async function finishMedia(id: string, patch: { status: "ready"; url: string } | { status: "failed"; error: string }): Promise<boolean> {
  if (patch.status === "ready") {
    const rows = await client()`update media set status = 'ready', url = ${patch.url}, error = null where id = ${id} and status = 'pending'
      returning brand_id, post_id, fal_endpoint, role`;
    if (rows[0]) await recordFal(rows[0] as { brand_id: string; post_id: string | null; fal_endpoint: string | null; role: string | null });
    return rows.length > 0;
  }
  const rows = await client()`update media set status = 'failed', error = ${patch.error} where id = ${id} and status = 'pending' returning id`;
  return rows.length > 0;
}

/** Saves one part of a reel (a scene's photo, clip or voice, or the music) without touching the others. */
export async function setReelPart(postId: string, part: { scene: number; key: "image" | "clip" | "voice" } | "music", url: string): Promise<void> {
  const path = part === "music" ? ["reel", "music"] : ["reel", "scenes", String(part.scene), part.key];
  await client()`update posts set spec = jsonb_set(spec, ${path}::text[], to_jsonb(${url}::text), true), updated_at = now()
    where id = ${postId} and spec->'reel' is not null and spec->'reel' <> 'null'::jsonb`;
}
/** Stores an explainer's scene illustrations (without touching the voice lines being saved alongside). */
export async function setExplainerScenes(postId: string, scenes: ({ say: string; svg: string } | null)[]): Promise<void> {
  await client()`update posts set spec = jsonb_set(spec, '{explainerScenes}', ${JSON.stringify(scenes)}::jsonb, true), updated_at = now() where id = ${postId}`;
}
/** Stores one beat's voice line on an explainer (the array is set up when its voices are queued). */
export async function setExplainerAudio(postId: string, beat: number, url: string): Promise<void> {
  await client()`update posts set spec = jsonb_set(spec, ${["explainerAudio", String(beat)]}::text[], to_jsonb(${url}::text), false), updated_at = now()
    where id = ${postId} and jsonb_typeof(spec->'explainerAudio') = 'array'`;
}
/** Stores an explainer's music bed. */
export async function setExplainerMusic(postId: string, url: string): Promise<void> {
  await client()`update posts set spec = jsonb_set(spec, '{explainerMusic}', to_jsonb(${url}::text), true), updated_at = now() where id = ${postId}`;
}
export async function deleteMedia(id: string): Promise<MediaRow | null> {
  const row = await getMediaRow(id);
  if (row) await client()`delete from media where id = ${id}`;
  return row;
}

// ---------- ideas (kept for posts created from older flows) ----------
export async function insertIdea(brandId: string, i: Pick<Idea, "title" | "angle" | "pillar" | "format">): Promise<Idea> {
  const rows = await client()`insert into ideas (brand_id, title, angle, pillar, format) values (${brandId}, ${i.title}, ${i.angle}, ${i.pillar}, ${i.format}) returning *`;
  return toIdea(rows[0]);
}

// ---------- trend radar ----------
const toReport = (r: Row): TrendReport => ({ id: r.id as string, brand_id: r.brand_id as string, summary: r.summary as string, items: r.items as TrendItem[], created_at: iso(r.created_at) });
export async function latestTrendReport(brandId: string): Promise<TrendReport | null> {
  const rows = await client()`select * from trend_reports where brand_id = ${brandId} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()}) order by created_at desc limit 1`;
  return rows[0] ? toReport(rows[0]) : null;
}
export async function getTrendReport(id: string): Promise<TrendReport | null> {
  const rows = await client()`select * from trend_reports where id = ${id} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
  return rows[0] ? toReport(rows[0]) : null;
}
export async function insertTrendReport(brandId: string, summary: string, items: TrendItem[]): Promise<TrendReport> {
  const rows = await client()`insert into trend_reports (brand_id, summary, items) values (${brandId}, ${summary}, ${JSON.stringify(items)}::jsonb) returning *`;
  return toReport(rows[0]);
}
export async function updateTrendItems(id: string, items: TrendItem[]): Promise<void> {
  await client()`update trend_reports set items = ${JSON.stringify(items)}::jsonb where id = ${id}`;
}

// ---------- leads (website sign-ups) ----------
export type Lead = { id: string; kind: string; email: string; name: string; company: string; handle: string; message: string; source: string; created_at: string };
export async function insertLead(l: Omit<Lead, "id" | "created_at">): Promise<string> {
  const rows = await client()`insert into leads (kind, email, name, company, handle, message, source)
    values (${l.kind}, ${l.email}, ${l.name}, ${l.company}, ${l.handle}, ${l.message}, ${l.source}) returning id`;
  return rows[0].id as string;
}
export async function listLeads(): Promise<Lead[]> {
  return (await client()`select * from leads order by created_at desc limit 500`).map((r) => ({ ...(r as Lead), created_at: iso(r.created_at) }));
}
export async function countPendingMedia(postId: string): Promise<number> {
  return Number(((await client()`select count(*)::int as n from media where post_id = ${postId} and status = 'pending'`)[0] as { n: number }).n);
}

// ---------- Ad sets ----------

function toAdSet(r: Record<string, unknown>): AdSet {
  return {
    id: r.id as string, brand_id: r.brand_id as string, post_id: (r.post_id as string) ?? null,
    goal: r.goal as AdGoal, brief: r.brief as string, offer: r.offer as string, link: r.link as string,
    spec: r.spec as AdSpec, image_url: ((r.image_url ?? r.photo_url) as string) ?? null, photo_focus: (r.photo_focus as Focus | null) ?? null, video_url: (r.video_url as string) ?? null, issue: friendlyIssue((r.issue as string) ?? null), launch: (r.launch as AdLaunch) ?? null, media_id: (r.media_id as string) ?? null,
    photo_status: (r.photo_status as AdSet["photo_status"]) ?? (r.image_url ? "ready" : null),
    created_at: new Date(r.created_at as string).toISOString(),
  };
}

export async function createAdSet(a: { brand_id: string; post_id: string | null; goal: AdGoal; brief: string; offer: string; link: string; spec: AdSpec; image_url: string | null; video_url?: string | null; media_id: string | null; issue?: string | null }): Promise<AdSet> {
  const rows = await client()`insert into ad_sets (brand_id, post_id, goal, brief, offer, link, spec, image_url, video_url, media_id, issue)
    values (${a.brand_id}, ${a.post_id}, ${a.goal}, ${a.brief}, ${a.offer}, ${a.link}, ${JSON.stringify(a.spec)}::jsonb, ${a.image_url}, ${a.video_url ?? null}, ${a.media_id}, ${a.issue ?? null}) returning *`;
  return toAdSet(rows[0]);
}

export async function listAdSets(brandId: string): Promise<AdSet[]> {
  const rows = await client()`
    select a.*, m.url as photo_url, m.status as photo_status, (select f.focus from media f where f.brand_id = a.brand_id and f.url = coalesce(a.image_url, m.url) and f.focus is not null limit 1) as photo_focus from ad_sets a left join media m on m.id = a.media_id
    where a.brand_id = ${brandId} and a.brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})
    order by a.created_at desc limit 100`;
  return rows.map(toAdSet);
}

export async function getAdSet(id: string): Promise<AdSet | null> {
  const rows = await client()`
    select a.*, m.url as photo_url, m.status as photo_status, (select f.focus from media f where f.brand_id = a.brand_id and f.url = coalesce(a.image_url, m.url) and f.focus is not null limit 1) as photo_focus from ad_sets a left join media m on m.id = a.media_id
    where a.id = ${id} and a.brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
  return rows[0] ? toAdSet(rows[0]) : null;
}

export async function updateAdSpec(id: string, spec: AdSpec): Promise<void> {
  await client()`update ad_sets set spec = ${JSON.stringify(spec)}::jsonb where id = ${id} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
}

export async function deleteAdSet(id: string): Promise<void> {
  await client()`delete from ad_sets where id = ${id} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
}

export async function setAdLaunch(id: string, launch: AdLaunch | null): Promise<void> {
  await client()`update ad_sets set launch = ${launch ? JSON.stringify(launch) : null}::jsonb where id = ${id} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
}

/**
 * A still for each AI clip, from the photo it was animated from (a video post's photo, or a reel
 * scene's photo). Uploaded clips have their own still (poster_url).
 */
export async function clipStills(brandId: string): Promise<Map<string, string>> {
  const rows = await client()`select spec from posts where brand_id = ${brandId} and brand_id in (select id from brands where workspace_id = ${await currentWorkspace()})`;
  const out = new Map<string, string>();
  for (const r of rows) {
    const s = r.spec as PostSpec & { reel?: { scenes?: { image?: string | null; clip?: string | null }[] } | null };
    if (s.clip?.url && s.media?.url) out.set(s.clip.url, s.media.url);
    for (const sc of s.reel?.scenes ?? []) if (sc.clip && sc.image) out.set(sc.clip, sc.image);
  }
  return out;
}

/** Photos and clips an ad can use: every ready photo, and every clip that has a still. */
export async function adMedia(brandId: string): Promise<LibraryItem[]> {
  const [library, stills] = await Promise.all([mediaLibrary(brandId), clipStills(brandId)]);
  return library
    .filter((m) => m.status === "ready" && !m.older && (m.kind === "image" || m.kind === "video"))
    .map((m) => (m.kind === "video" && !m.poster_url && m.url ? { ...m, poster_url: stills.get(m.url) ?? null } : m))
    .filter((m) => m.kind === "image" || !!m.poster_url);
}

/** The still to use for a library item in an ad: the photo itself, or a clip's still. */
export async function stillFor(m: Media): Promise<string | null> {
  if (m.kind === "image") return m.url;
  if (m.poster_url) return m.poster_url;
  return m.url ? (await clipStills(m.brand_id)).get(m.url) ?? null : null;
}

export async function setPresenters(brandId: string, presenters: Presenter[]): Promise<void> {
  await client()`update brands set presenters = ${JSON.stringify(presenters)}::jsonb, updated_at = now() where id = ${brandId} and workspace_id = ${await currentWorkspace()}`;
}

/** True when the post already has a live (pending or ready) media job in this role. */
/** Whether a job for this part of a post is still running (finished ones from earlier versions don't count). */
export async function hasPendingMedia(postId: string, role: string): Promise<boolean> {
  const rows = await client()`select 1 from media where post_id = ${postId} and role = ${role} and status = 'pending' limit 1`;
  return rows.length > 0;
}

/** What a brand has done so far, for the Getting started checklist. */
export async function gettingStarted(brandId: string): Promise<{ posts: number; approved: number; uploads: number }> {
  const [row] = await client()`
    select (select count(*)::int from posts where brand_id = ${brandId}) as posts,
           (select count(*)::int from posts where brand_id = ${brandId} and status in ('approved', 'posted')) as approved,
           (select count(*)::int from media where brand_id = ${brandId} and source = 'upload') as uploads
    where ${brandId} in (select id from brands where workspace_id = ${await currentWorkspace()})`;
  return { posts: Number(row?.posts ?? 0), approved: Number(row?.approved ?? 0), uploads: Number(row?.uploads ?? 0) };
}

// ---------- admin: content made by customers (internal only: callers check the session is Buzzbite's own) ----------
export type ContentKind = "photo" | "carousel" | "reel" | "explainer" | "ugc" | "video";
export const CONTENT_KINDS: [ContentKind, string][] = [["photo", "Photos and graphics"], ["carousel", "Carousels"], ["reel", "Reels"], ["explainer", "Explainers"], ["ugc", "UGC-style videos"], ["video", "Video clips"]];
export type AdminContent = {
  posts: (Post & { workspace_id: string; workspace: string })[];
  brands: Record<string, Pick<Brand, "id" | "name" | "profile" | "logo_on_light" | "logo_on_dark">>;
  total: number;
};
/** Posts across every workspace (newest first), filtered, with the brands they need to render. */
export async function adminContent(f: { workspace?: string; brand?: string; kind?: string; status?: string; issues?: boolean; page?: number; per?: number }): Promise<AdminContent> {
  const per = Math.min(60, f.per ?? 24), page = Math.max(1, f.page ?? 1);
  const ws = f.workspace || null, brand = f.brand || null, kind = f.kind || null, status = f.status || null, issues = !!f.issues;
  const where = client()`
    (${ws}::uuid is null or b.workspace_id = ${ws}::uuid)
    and (${brand}::uuid is null or p.brand_id = ${brand}::uuid)
    and (${status}::text is null or (case when p.status = 'draft' then 'review' else p.status end) = ${status}::text)
    and (not ${issues}::boolean or coalesce(p.issue, '') <> '' or p.publishing->>'state' = 'failed')
    and (${kind}::text is null or (case
      when p.spec->>'talk' = 'true' then 'ugc'
      when p.spec->>'template' in ('carousel', 'reel', 'explainer', 'video') then p.spec->>'template'
      else 'photo' end) = ${kind}::text)`;
  const [rows, count] = await Promise.all([
    client()`select p.*, b.workspace_id, w.name as workspace from posts p join brands b on b.id = p.brand_id join workspaces w on w.id = b.workspace_id
      where ${where} order by p.created_at desc limit ${per} offset ${(page - 1) * per}`,
    client()`select count(*)::int as n from posts p join brands b on b.id = p.brand_id where ${where}`,
  ]);
  const ids = [...new Set(rows.map((r) => r.brand_id as string))];
  const brandRows = ids.length ? await client()`select * from brands where id = any(${ids}::uuid[])` : [];
  const brands: AdminContent["brands"] = {};
  for (const r of brandRows) { const b = toBrand(r); brands[b.id] = { id: b.id, name: b.name, profile: b.profile, logo_on_light: b.logo_on_light, logo_on_dark: b.logo_on_dark }; }
  return { posts: rows.map((r) => ({ ...toPost(r), workspace_id: r.workspace_id as string, workspace: r.workspace as string })), brands, total: count[0]?.n ?? 0 };
}
/** The brands of a workspace (for the admin content filter). */
export async function adminBrands(workspace: string): Promise<{ id: string; name: string }[]> {
  return (await client()`select id, name from brands where workspace_id = ${workspace}::uuid order by created_at`) as { id: string; name: string }[];
}
