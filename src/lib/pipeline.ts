import "server-only";
import { ensureFocus } from "./focus";
import { findStockPhoto, wantsStock } from "./stock";
import { designInSeason, seasonNotes } from "./seasons";
import { editPost, planPosts, writeExplainer, writeSeries, type DmDraft, type PostDraft, type UploadOption } from "./ai";
import {
  createPost, unusedUploads, finishMedia, getPost, insertMedia, latestTrendReport, listPendingMedia, listPostsBetween, recentPostTitles, updatePost, updateBrand, setPublishing,
} from "./db";
import { castingFor } from "./casting";
import { checkJob, describeFalError, queueImage, queueReferenceImage, queueVideo } from "./media";
import { advanceReelMedia, startReelMedia } from "./reels";
import { advanceExplainerMedia, startExplainerMedia } from "./explainers";
import { notify } from "./notify";
import { LimitError, assertRemakeAllowed, countRemake, reelsLeft, talksLeft, underSpendCeiling } from "./limits";
import { performanceNotes } from "./results";
import { pastPostNotes } from "./pastPosts";
import { designNotes } from "./designs";
import { DM_BUTTON_MAX, DM_MESSAGE_MAX, PLATFORMS, TEMPLATES, cleanKeyword, type Brand, type DmOffer, type Media, type Platform, type Post, type PostSpec } from "./types";

/** What the plan still allows this month, so the planner doesn't plan posts that would be held back. */
export async function planningAllowance(brand?: Brand): Promise<{ reelsLeft: number; media: boolean; talksLeft: number; presenter: string | null }> {
  const p = brand?.presenters[0];
  return { reelsLeft: await reelsLeft(), media: await underSpendCeiling(), talksLeft: p ? await talksLeft() : 0, presenter: p ? `${p.name}: ${p.description}` : null };
}

/** The owner's unused uploads, as the planner sees them. */
export async function uploadOptions(brandId: string): Promise<{ options: UploadOption[]; byId: Map<string, Media> }> {
  const uploads = await unusedUploads(brandId);
  return {
    options: uploads.slice(0, 25).map((m) => ({ id: m.id, kind: m.kind as "image" | "video", description: m.description })),
    byId: new Map(uploads.map((m) => [m.id, m])),
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Posting dates between from and to (inclusive) on the brand's chosen weekdays. */
export function postingDates(brand: Brand, from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(from + "T00:00:00Z"); iso(d) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    if (brand.settings.days.includes((d.getUTCDay() + 6) % 7)) out.push(iso(d));
  }
  return out;
}

/** Dates in the range that still need a post. */
export async function emptyDates(brand: Brand, from: string, to: string): Promise<string[]> {
  const taken = new Set((await listPostsBetween(brand.id, from, to)).map((p) => p.publish_on));
  return postingDates(brand, from, to).filter((d) => !taken.has(d));
}

const todayLong = () => new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/**
 * A brand needs its signature series before posts are planned (they're what make its feed its own).
 * Brands made before series existed, or whose owner cleared them, get them written now and saved.
 */
export async function withSeries(brand: Brand): Promise<Brand> {
  if (brand.profile.series?.length) return brand;
  try {
    const series = await writeSeries(brand.profile);
    return (await updateBrand(brand.id, { profile: { ...brand.profile, series } })) ?? brand;
  } catch (e) {
    console.error("could not write signature series", e);
    return brand;
  }
}

/** Plans and saves posts for up to `limit` empty dates. Returns how many were made and how many remain. */
export async function fillDates(brandIn: Brand, from: string, to: string, limit = 7): Promise<{ made: number; remaining: number }> {
  const started = Date.now();
  const brand = await withSeries(brandIn);
  const empty = await emptyDates(brand, from, to);
  const batch = empty.slice(0, limit);
  if (!batch.length) return { made: 0, remaining: 0 };
  const trends = await latestTrendReport(brand.id);
  const uploads = await uploadOptions(brand.id);
  const drafts = await planPosts(brand.profile, batch, {
    uploads: uploads.options,
    allowance: await planningAllowance(brand),
    recentTitles: await recentPostTitles(brand.id),
    trends: trends ? `${trends.summary}\n${trends.items.slice(0, 8).map((i) => `- ${i.title}: ${i.whyNow}`).join("\n")}` : "",
    today: todayLong(),
    platforms: connectedPlatforms(brand),
    results: [await performanceNotes(brand.id), await pastPostNotes(brand.id), await designNotes(brand.id), seasonNotes(batch, brand.settings.tz)].filter(Boolean).join("\n\n"),
  });
  // The editor reads every draft at once, in the time left (saving and explainer scripts still need ~90s).
  const left = 200_000 - (Date.now() - started);
  if (left > 40_000) {
    const reviewed = await Promise.all(drafts.map((d) => editPost(brand.profile, d, { date: d.date }, Math.min(90_000, left))));
    reviewed.forEach((r, i) => { drafts[i] = r.draft; });
  }
  const taken = new Set<string>();
  for (const d of drafts) {
    const pick = d.useUpload && !taken.has(d.useUpload) ? uploads.byId.get(d.useUpload) : undefined;
    if (pick) taken.add(pick.id);
    await savePost(brand, d, d.date, undefined, pick);
  }
  if (drafts.length) await notify(brand.id, { kind: "review", title: `${drafts.length} new post${drafts.length === 1 ? "" : "s"} to review`, body: `Planned for ${drafts.map((d) => d.date).sort()[0]} onwards. Photos and videos are being made now.`, link: `/b/${brand.id}/review` });
  return { made: drafts.length, remaining: Math.max(0, empty.length - drafts.length) };
}

/**
 * Saves a drafted post and starts making its photo (and video) if the design needs one. With `upload`
 * (the owner's own photo or clip), the post uses it instead: a photo fills a photo design, and a clip
 * becomes a video post with its still as the cover.
 */
export async function savePost(brand: Brand, draft: PostDraft, date: string | null, ideaId?: string, upload?: Media): Promise<Post> {
  const { useUpload: _ignored, ...clean } = draft;
  void _ignored;
  let spec: PostSpec = { ...clean.spec, explainer: { chapters: [], beats: [] }, media: null, clip: null };
  if (!designInSeason(spec.template, date, brand.settings.tz)) spec = { ...spec, template: spec.items.length >= 3 ? "list" : "statement" };
  if (spec.template === "explainer") {
    try {
      spec.explainer = await writeExplainer(brand.profile, { title: clean.title, headline: spec.headline, cta: spec.cta, brief: spec.explainerBrief, caption: clean.instagram });
    } catch (e) {
      console.error("explainer script failed:", e instanceof Error ? e.message : e);
    }
  }
  if (upload?.url) {
    if (upload.kind === "video") {
      spec = {
        ...spec, template: "video",
        clip: { id: upload.id, url: upload.url, kind: "video" },
        media: upload.poster_url ? { id: upload.id, url: upload.poster_url, kind: "image", focus: await ensureFocus(upload.id, upload.poster_url) } : null,
      };
    } else if (upload.kind === "image") {
      const photoTemplate = TEMPLATES[spec.template]?.usesPhoto && spec.template !== "video" && spec.template !== "reel";
      spec = { ...spec, template: photoTemplate ? spec.template : "photo", media: { id: upload.id, url: upload.url, kind: "image", focus: await ensureFocus(upload.id, upload.url) } };
    }
  }
  let post = await createPost({
    brand_id: brand.id, idea_id: ideaId ?? null, publish_on: date, status: "review",
    title: clean.title, pillar: clean.pillar, spec, linkedin: clean.linkedin, instagram: clean.instagram, tiktok: clean.tiktok,
  });
  // The platforms the planner chose for this post's format. Unset means all; a choice that leaves out
  // every connected account is ignored so the post still goes somewhere.
  const picked = [...new Set((clean.platforms ?? []).filter((p) => PLATFORMS.includes(p)))];
  const connected = connectedPlatforms(brand);
  if (picked.length && picked.length < PLATFORMS.length && (!connected.length || picked.some((p) => connected.includes(p)))) {
    post = (await setPublishing(post.id, { targets: picked })) ?? post;
  }
  if (clean.research) post = (await setPublishing(post.id, { research: clean.research })) ?? post;
  const dm = dmOffer(brand, spec, clean.dm, picked);
  if (dm) post = (await setPublishing(post.id, { dm })) ?? post;
  // An uploaded clip without a cover still is complete: it needs nothing made.
  if (spec.clip) return (await updatePost(post.id, { status: "review", issue: null }))!;
  return startMedia(brand, post);
}

/** The planner's comment-to-DM offer as a post's setting, when it made one that can be delivered. */
function dmOffer(brand: Brand, spec: PostSpec, draft: DmDraft | undefined, picked: Platform[]): DmOffer | null {
  const keyword = cleanKeyword(draft?.keyword ?? "");
  if (!draft || keyword.length < 3 || !draft.message.trim()) return null;
  if (picked.length && !picked.includes("instagram")) return null;
  const freebie = spec.template === "carousel" ? "pdf" : "link";
  const link = brand.profile.website?.trim() ?? "";
  if (freebie === "link" && !link) return null;
  return {
    on: true, keyword, freebie, link,
    message: draft.message.trim().slice(0, DM_MESSAGE_MAX),
    button: (draft.button.trim() || (freebie === "pdf" ? "Get the PDF" : "Open the link")).slice(0, DM_BUTTON_MAX),
    reply: draft.reply.trim(),
  };
}

/** The platforms the brand has an account connected on. */
export function connectedPlatforms(brand: Brand): Platform[] {
  return [...new Set(brand.social.accounts.map((a) => a.platform))];
}

/** Queues a photo in the brand's art direction, drawn from the product reference photos when it shows the product. */
/** Designs crop photos to other shapes, so keep what matters well inside the frame. */
const SAFE_FRAMING = "Keep every person's whole head and face and the main product well inside the frame, near the centre, with clear space around them; nothing important touching or cut by the edges.";

/** The illustration style for a brand: drawn from its look, in its own colours. */
export function illustrationStyle(brand: Brand): string {
  const c = brand.profile.colors;
  const hexes = [c.primary, ...c.supporting, c.dark, c.light].filter((x) => /^#[0-9a-f]{6}$/i.test(x ?? "")).slice(0, 5).join(", ");
  const bold = ["heavy", "caps"].includes(brand.profile.look?.type ?? "");
  const kind = bold
    ? "a bold flat vector illustration with thick confident outlines, simple shapes, playful proportions and flat colour fills"
    : "a textured editorial illustration with soft grain, gentle shapes, hand-drawn edges and a warm, considered feel";
  return `Make this ${kind}, not a photograph. Use a limited palette built on the brand's colours${hexes ? ` (${hexes})` : ""}.`;
}

export async function queuePhoto(brand: Brand, imagePrompt: string, showsProduct: boolean, aspect: "4:5" | "9:16", illustrated = false) {
  if (illustrated) {
    const frame = aspect === "9:16" ? "Vertical 9:16 frame." : "Portrait 4:5 frame with calm space for a headline.";
    return queueImage(`${illustrationStyle(brand)} Scene: ${imagePrompt.trim()}${castingFor(imagePrompt, brand.settings.tz)} ${frame} ${SAFE_FRAMING} No text, letters, logos or signage.`, aspect);
  }
  const style = brand.profile.imageStyle || "natural, modern, premium photography";
  const refs = brand.settings.references;
  const cast = castingFor(imagePrompt, brand.settings.tz);
  const frame = aspect === "9:16" ? "Vertical 9:16 frame for a phone screen, with calm space at the bottom for subtitles." : "Portrait 4:5 frame with calm space for a headline.";
  if (showsProduct && refs.length) {
    return queueReferenceImage(
      `Create a new photograph: ${imagePrompt.trim()}${cast}\n\n` +
      `The attached photo${refs.length > 1 ? "s show" : " shows"} the brand's real product. Draw the product exactly as it appears there: same shape, size, number, position and orientation. ` +
      `Copy only the product; the scene, place, people and light come from the description above.\n` +
      refs.map((r, i) => (r.note.trim() ? `Reference ${i + 1}: ${r.note.trim()}\n` : "")).join("") +
      `Art direction: ${style}\nNo readable text, letters, logos or brand names anywhere in the image. ${frame} ${SAFE_FRAMING}`,
      refs.map((r) => r.url),
      aspect,
    );
  }
  return queueImage(`${imagePrompt.trim()}${cast} Art direction: ${style}. ${frame} ${SAFE_FRAMING} No text, letters, logos or signage.`, aspect);
}

/** Queues the photo a post needs (or a reel's scenes). Posts that need no photo go straight to review. */
export async function startMedia(brand: Brand, post: Post, previous?: PostSpec): Promise<Post> {
  if (post.spec.template === "reel") return startReelMedia(brand, post, previous);
  if (post.spec.template === "explainer") return startExplainerMedia(brand, post, previous);
  const t = TEMPLATES[post.spec.template];
  if (!t?.usesPhoto || post.spec.media || !post.spec.imagePrompt.trim()) {
    return (await updatePost(post.id, { status: "review", issue: null }))!;
  }
  // Real photo first, when the brand allows it and Unsplash has one that fits.
  const tryStock = wantsStock(brand, post.spec);
  console.log(`photo for ${post.id}: ${tryStock ? "trying Unsplash" : `AI (source ${brand.settings.photoSource}, key ${process.env.UNSPLASH_ACCESS_KEY ? "set" : "missing"}, query "${post.spec.stockQuery}")`}`);
  if (tryStock) {
    try {
      const stock = await findStockPhoto(brand, post.spec, post.title, post.id);
      if (stock) {
        const focus = await ensureFocus(stock.id, stock.url);
        const spec: PostSpec = { ...post.spec, media: { id: stock.id, url: stock.url, kind: "image", focus, credit: stock.credit } };
        if (post.spec.template !== "video") return (await updatePost(post.id, { spec, status: "review", issue: null }))!;
        const job = await queueVideo(post.spec.motionPrompt || "Slow, subtle camera push-in. Natural movement.", stock.url);
        await insertMedia({
          brand_id: brand.id, post_id: post.id, role: "video", kind: "video", status: "pending", source: "ai", url: null,
          description: `${stock.description} (animated)`, fal_endpoint: job.endpoint, fal_request_id: job.requestId,
        });
        return (await updatePost(post.id, { spec, status: "making", issue: null }))!;
      }
    } catch (e) {
      console.error("stock photo failed:", e instanceof Error ? e.message : e);
    }
    if (brand.settings.photoSource === "stock") {
      return (await updatePost(post.id, { status: "review", issue: "No real photo fitted this post. Try a different photo, upload your own, or allow AI photos in Brand kit → Photos." }))!;
    }
  }
  try {
    const job = await queuePhoto(brand, post.spec.imagePrompt, post.spec.showsProduct, "4:5", post.spec.illustrated);
    await insertMedia({
      brand_id: brand.id, post_id: post.id, role: "image", kind: "image", status: "pending", source: "ai", url: null,
      description: post.spec.imagePrompt.slice(0, 300), fal_endpoint: job.endpoint, fal_request_id: job.requestId,
    });
    return (await updatePost(post.id, { status: "making", issue: null }))!;
  } catch (e) {
    const issue = describeFalError(e);
    console.error("image queue failed:", issue, JSON.stringify((e as { body?: unknown }).body ?? null));
    return (await updatePost(post.id, { status: "review", issue }))!;
  }
}

/** Checks every pending photo and clip for the brand and moves finished posts on. */
export async function advance(brand: Brand): Promise<{ pending: number }> {
  const pending = await listPendingMedia(brand.id);
  let still = 0;
  for (const m of pending) {
    if (!m.fal_endpoint || !m.fal_request_id) continue;
    const out = await checkJob(m.fal_endpoint, m.fal_request_id, m.kind, brand.id, { vertical: (m.role?.startsWith("scene:") || m.role === "presenter:look") ?? false }).catch((e) => ({ state: "failed" as const, error: String(e) }));
    if (out.state === "pending") { still++; continue; }
    // Only the checker that finishes the job acts on it; another one running at the same time stops here.
    const claimed = out.state === "failed"
      ? await finishMedia(m.id, { status: "failed", error: out.error })
      : await finishMedia(m.id, { status: "ready", url: out.url });
    // A finished photo for a post or an ad: find where to crop it so faces and products stay in view.
    const focus = claimed && out.state !== "failed" && m.kind === "image" && (m.role === "image" || !m.post_id) ? await ensureFocus(m.id, out.url) : null;
    if (!claimed || !m.post_id) continue;
    const post = await getPost(m.post_id);
    if (!post) continue;
    if (m.role?.startsWith("scene:") || m.role === "music") {
      await advanceReelMedia(brand, post, m.role, out);
      continue;
    }
    if (m.role?.startsWith("beat:") || m.role === "explainer:music") {
      await advanceExplainerMedia(post, m.role, out);
      continue;
    }

    if (m.role === "image") {
      if (out.state === "failed") {
        await updatePost(post.id, { status: "review", issue: `The photo could not be made: ${out.error}` });
        continue;
      }
      const spec: PostSpec = { ...post.spec, media: { id: m.id, url: out.url, kind: "image", focus } };
      if (post.spec.template === "video" && !post.spec.clip) {
        try {
          const job = await queueVideo(post.spec.motionPrompt || "Slow, subtle camera push-in. Natural movement.", out.url);
          await insertMedia({
            brand_id: brand.id, post_id: post.id, role: "video", kind: "video", status: "pending", source: "ai", url: null,
            description: `${m.description} (animated)`, fal_endpoint: job.endpoint, fal_request_id: job.requestId,
          });
          await updatePost(post.id, { spec });
          still++;
          continue;
        } catch (e) {
          const issue = `The photo is ready but the video could not be started. ${describeFalError(e)}`;
          console.error("video queue failed:", issue);
          await updatePost(post.id, { spec, status: "review", issue });
          continue;
        }
      }
      await updatePost(post.id, { spec, status: post.status === "making" ? "review" : post.status, issue: null });
    } else if (m.role === "video") {
      const failed = out.state === "failed";
      const spec: PostSpec = failed ? post.spec : { ...post.spec, clip: { id: m.id, url: out.url, kind: "video" } };
      await updatePost(post.id, { spec, status: post.status === "making" ? "review" : post.status, issue: failed ? `The video could not be made: ${out.error}` : null });
    }
  }
  return { pending: still };
}

/** Tries again to make the photo, or the video clip, a post is missing. */
export async function retryMedia(brand: Brand, post: Post): Promise<Post> {
  if (post.spec.template === "reel") return startReelMedia(brand, post, post.spec);
  if (post.spec.template === "explainer") return startExplainerMedia(brand, post, post.spec);
  if (post.spec.template === "video" && post.spec.media?.url && !post.spec.clip) {
    try {
      const job = await queueVideo(post.spec.motionPrompt || "Slow, subtle camera push-in with natural movement in the scene.", post.spec.media.url);
      await insertMedia({ brand_id: brand.id, post_id: post.id, role: "video", kind: "video", status: "pending", source: "ai", url: null, description: "Animated photo", fal_endpoint: job.endpoint, fal_request_id: job.requestId });
      return (await updatePost(post.id, { status: "making", issue: null }))!;
    } catch (e) {
      return (await updatePost(post.id, { issue: `The video could not be started. ${describeFalError(e)}` }))!;
    }
  }
  // Replacing a finished photo is a re-make (fair-use limit); filling in a missing one is not.
  if (post.spec.media?.url) {
    try {
      await assertRemakeAllowed(post.id);
    } catch (e) {
      if (e instanceof LimitError) return (await updatePost(post.id, { issue: e.message }))!;
      throw e;
    }
    await countRemake(post.id);
  }
  const fresh = await updatePost(post.id, { spec: { ...post.spec, media: null, clip: null }, issue: null });
  return startMedia(brand, fresh!);
}
