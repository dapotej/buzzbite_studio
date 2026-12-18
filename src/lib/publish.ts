import "server-only";
import { getBrand, listDmPosts, listPostsInFlight, setPublishing, updatePost } from "./db";
import { notify } from "./notify";
import { postingTime } from "./timing";
import { DM_BUTTON_MAX, DM_MESSAGE_MAX, PLATFORMS, PLATFORM_NAMES, designKey, type Brand, type DmOffer, type Platform, type Post, type PublishFile } from "./types";
import { PostingError, createCommentAutomation, getCommentAutomation, type ZDmLog, type ZDmStats, createPost, deleteCommentAutomation, deletePost, getPost, postingConfigured, updateCommentAutomation, type ZDmSetup, type ZTarget } from "./zernio";

/** The current wall-clock time in a time zone, as "YYYY-MM-DDTHH:MM". */
function localNow(tz: string): string {
  return new Date().toLocaleString("sv-SE", { timeZone: tz, hour12: false }).replace(" ", "T").slice(0, 16);
}

/** Platforms chosen for this post (or all) that have a connected account. */
export function chosenTargets(brand: Brand, post: Post): Platform[] {
  const connected = new Set(brand.social.accounts.map((a) => a.platform));
  return (post.publishing.targets ?? [...PLATFORMS]).filter((p) => connected.has(p));
}

/**
 * Platforms this post goes to. TikTok only once the person has confirmed its TikTok settings
 * (TikTok requires that for every post), so approving without them still posts everywhere else.
 */
export function postTargets(brand: Brand, post: Post): Platform[] {
  return chosenTargets(brand, post).filter((p) => p !== "tiktok" || !!post.publishing.tiktok);
}

/** The files a platform posts: TikTok uses the Instagram ones on posts made before TikTok was added. */
export function filesFor(files: Partial<Record<Platform, PublishFile[]>>, platform: Platform): PublishFile[] {
  return files[platform] ?? (platform === "tiktok" ? files.instagram ?? [] : []);
}

/** The caption a platform posts with. TikTok falls back to the Instagram caption on older posts. */
export function captionFor(post: Post, platform: Platform): string {
  if (platform === "tiktok") return post.tiktok.trim() || post.instagram;
  return platform === "instagram" ? post.instagram : post.linkedin;
}

const message = (e: unknown) => (e instanceof PostingError ? e.message : "Something went wrong while scheduling. Try again.");

/**
 * Hands an approved post to the posting service for its date and the brand's posting time.
 * Any earlier booking of the post is cancelled first. Problems are saved on the post, never thrown.
 */
export async function schedulePost(brand: Brand, post: Post, opts: { now?: boolean; sameFiles?: boolean } = {}): Promise<Post> {
  if (!postingConfigured() || post.status !== "approved") return post;
  const targets = postTargets(brand, post);
  const save = async (patch: Parameters<typeof setPublishing>[1]) => (await setPublishing(post.id, patch)) ?? post;
  if (!targets.length) {
    // Only TikTok chosen, and its settings not confirmed yet.
    if (chosenTargets(brand, post).includes("tiktok")) return save({ error: "Choose this post's TikTok settings and tick the box to schedule it.", state: null });
    return post;
  }

  const files = post.publishing.files;
  // sameFiles: re-sending the exact files already approved (e.g. after they moved storage), so skip the check.
  if (!files || (!opts.sameFiles && post.publishing.filesKey !== designKey(post.spec, brand.updated_at))) {
    // Its image or video is made in the browser (any open Buzzbite page picks it up), then it's scheduled.
    if (opts.now) return save({ error: "This post's files aren't ready yet. Wait a moment and try again.", state: "preparing" });
    return save({ error: null, state: "preparing" });
  }
  if (!post.publish_on && !opts.now) return save({ error: "Give the post a date to schedule it.", state: null });
  const when = opts.now ? null : `${post.publish_on}T${(await postingTime(brand, post.id, post.publish_on!, targets, localNow(brand.settings.tz))).time}`;
  if (when && when <= localNow(brand.settings.tz)) {
    return save({ error: "This post's date and time have passed. Move it to another day, or post it now.", state: null });
  }

  try {
    if (post.publishing.zernioId && post.publishing.state !== "published" && post.publishing.state !== "partial") {
      await deletePost(post.publishing.zernioId);
    }
    const zTargets: ZTarget[] = targets.map((platform) => {
      const account = brand.social.accounts.find((a) => a.platform === platform)!;
      const media = filesFor(files, platform);
      const doc = media.find((m) => m.type === "document");
      const cover = media.find((m) => m.type === "video" && m.cover)?.cover;
      if (platform === "tiktok") return tiktokTarget(post, account.id, media);
      return {
        platform, accountId: account.id,
        customContent: withDisclosure(post, captionFor(post, platform)),
        customMedia: media.map((m) => ({ url: m.url, type: m.type, ...(m.title ? { title: m.title } : {}), ...(m.type === "video" && m.cover && platform !== "instagram" ? { thumbnail: m.cover } : {}) })),
        ...(platform === "linkedin" && doc ? { platformSpecificData: { documentTitle: doc.title ?? post.title } } : {}),
        // Instagram takes a Reel's cover separately: without it, the grid shows the first frame.
        ...(platform === "instagram" && cover ? { platformSpecificData: { instagramThumbnail: cover } } : {}),
      };
    });
    const made = await createPost({
      title: post.title, targets: zTargets, scheduledFor: when ? `${when}:00` : null, timezone: brand.settings.tz,
      idempotencyKey: crypto.randomUUID(), externalId: post.id,
    });
    let saved = await save({ zernioId: made.id, state: made.state, error: null, urls: {}, scheduledFor: when });
    // A comment-to-DM offer is bound to this booking; a failure there never stops the post going out.
    saved = await bindDm(brand, saved, targets, { rebind: true });
    // "Post now" publishes straight away: pick up the result.
    return opts.now ? await syncPost(saved) : saved;
  } catch (e) {
    return save({ zernioId: null, state: null, error: message(e), scheduledFor: null });
  }
}

/** Cancels a post that has not gone out yet. */
export async function unschedulePost(post: Post): Promise<void> {
  const p = post.publishing;
  if (!p.zernioId || p.state === "published" || p.state === "partial") {
    // Not booked yet (still getting ready): just stop it being prepared.
    if (p.error || p.state === "preparing") await setPublishing(post.id, { error: null, ...(p.state === "preparing" ? { state: null } : {}) });
    if (!p.zernioId) await dropDm(post);
    return;
  }
  try {
    await deletePost(p.zernioId);
  } catch {
    // If the cancel fails the booking may still stand; say so rather than hiding it.
    await setPublishing(post.id, { error: "Could not cancel the scheduled post. Delete it in Zernio to stop it going out." });
    return;
  }
  await setPublishing(post.id, { zernioId: null, state: null, error: null, scheduledFor: null });
  await dropDm(post);
}

/** What Zernio needs for a post's comment-to-DM, or why it can't be set up. */
function dmSetup(post: Post): ZDmSetup | string {
  const dm = post.publishing.dm!;
  const pdf = dm.freebie === "pdf" ? post.publishing.files?.linkedin?.find((f) => f.type === "document")?.url : null;
  const url = dm.freebie === "pdf" ? pdf : dm.link.trim();
  if (!url) return dm.freebie === "pdf" ? "The PDF of the slides isn't ready." : "Add the link the DM sends.";
  if (!/^https?:\/\//i.test(url)) return "The DM's link must start with https://";
  if (!dm.keyword || !dm.message.trim()) return "Add the keyword and the DM text.";
  return {
    name: `${post.title} (${dm.keyword})`,
    keyword: dm.keyword,
    dmMessage: dm.message.trim().slice(0, DM_MESSAGE_MAX),
    button: { title: (dm.button.trim() || "Open").slice(0, DM_BUTTON_MAX), url },
    commentReply: dm.reply.trim(),
  };
}

/**
 * Puts a post's comment-to-DM in step with its settings: set up (bound to its Zernio post), changed, or
 * removed. rebind: the post was just booked again, so any older automation belongs to the old booking.
 */
export async function bindDm(brand: Brand, post: Post, targets = postTargets(brand, post), opts: { rebind?: boolean } = {}): Promise<Post> {
  const dm = post.publishing.dm;
  if (!dm) return post;
  const p = post.publishing;
  const save = async (patch: Partial<DmOffer>) => ((await setPublishing(post.id, { dm: { ...dm, ...patch } })) ?? post);
  const live = p.state === "published" || p.state === "partial";
  const wanted = dm.on && targets.includes("instagram") && Boolean(p.zernioId);
  try {
    if (dm.automationId && (!wanted || (opts.rebind && !live))) {
      await deleteCommentAutomation(dm.automationId);
      if (!wanted) return save({ automationId: null, error: null });
      dm.automationId = null;
    }
    if (!wanted) return dm.error ? save({ error: null }) : post;
    const setup = dmSetup(post);
    if (typeof setup === "string") return save({ automationId: null, error: setup });
    if (dm.automationId) {
      await updateCommentAutomation(dm.automationId, setup);
      return save({ error: null });
    }
    if (live) return save({ error: "The post is already live: comment-to-DM can only be set up before it goes out." });
    const account = brand.social.accounts.find((a) => a.platform === "instagram");
    if (!account || !brand.social.profileId) return save({ error: "Connect Instagram to use comment-to-DM." });
    const made = await createCommentAutomation({ ...setup, profileId: brand.social.profileId, accountId: account.id, postId: p.zernioId! });
    return save({ automationId: made.id, error: null });
  } catch (e) {
    return save({ error: message(e).replace(/scheduling/, "setting up comment-to-DM") });
  }
}

/** Removes a post's comment-to-DM (the post was cancelled or deleted). */
export async function dropDm(post: Post): Promise<void> {
  const dm = post.publishing.dm;
  if (!dm?.automationId) return;
  try {
    await deleteCommentAutomation(dm.automationId);
    await setPublishing(post.id, { dm: { ...dm, automationId: null } });
  } catch {
    // Left in Zernio: it only answers comments on this post, which never went out.
  }
}

/** Reads the post's result from the posting service; marks it posted once it is live. */
export async function syncPost(post: Post): Promise<Post> {
  const id = post.publishing.zernioId;
  if (!id) return post;
  try {
    const r = await getPost(id);
    // The platform couldn't read the file itself: a retry must make fresh files, not re-send these.
    const badMedia = r.state === "failed" && /process\w* (this post's )?media|new upload|media (is )?(invalid|corrupt)/i.test(r.error ?? "");
    let next = (await setPublishing(post.id, { state: r.state, urls: r.urls, error: r.error, ...(badMedia ? { filesKey: null } : {}) })) ?? post;
    if ((r.state === "published" || r.state === "partial") && post.status !== "posted") next = (await updatePost(post.id, { status: "posted" })) ?? next;
    if (r.state !== post.publishing.state) {
      const where = (Object.keys(r.urls) as Platform[]).map((p) => PLATFORM_NAMES[p]).join(" and ");
      const link = `/b/${post.brand_id}/review?post=${post.id}`;
      if (r.state === "published") await notify(post.brand_id, { postId: post.id, kind: "posted", title: `Posted: ${post.title}`, body: where ? `Live on ${where}.` : "", link: Object.values(r.urls)[0] ?? link, dedupe: `posted:${post.id}` });
      else if (r.state === "partial") await notify(post.brand_id, { postId: post.id, kind: "failed", title: `Only partly posted: ${post.title}`, body: r.error ?? "", link, dedupe: `partial:${post.id}` });
      else if (r.state === "failed") await notify(post.brand_id, { postId: post.id, kind: "failed", title: `Didn't go out: ${post.title}`, body: r.error ?? "", link, dedupe: `failed:${post.id}:${post.publishing.zernioId}` });
    }
    return next;
  } catch {
    return post;
  }
}

/** Checks every post that is due, so the calendar shows what went out. */
export async function syncBrand(brandId: string): Promise<number> {
  const brand = await getBrand(brandId);
  if (!brand || !postingConfigured()) return 0;
  const now = localNow(brand.settings.tz);
  const due = (await listPostsInFlight(brandId)).filter((p) => !p.publishing.scheduledFor || p.publishing.scheduledFor <= now).slice(0, 10);
  let changed = 0;
  for (const p of due) {
    const next = await syncPost(p);
    if (next.publishing.state !== p.publishing.state) changed++;
  }
  return changed;
}

/** Talking videos use an AI presenter: the caption always says so (platform rules and honesty). */
function withDisclosure(post: Post, caption: string): string {
  if (!post.spec.talk || /made with ai|ai presenter|ai-generated/i.test(caption)) return caption;
  return `${caption}\n\nThis video was made with AI.`;
}

/**
 * A TikTok entry: one video, or the images as a photo post. TikTok requires the person's own
 * choices (privacy, comments, duet, stitch, promotion) and their consent on every post.
 */
function tiktokTarget(post: Post, accountId: string, media: PublishFile[]): ZTarget {
  const c = post.publishing.tiktok!;
  const video = media.find((m) => m.type === "video");
  const images = media.filter((m) => m.type === "image");
  const caption = withDisclosure(post, captionFor(post, "tiktok"));
  const promo = c.promo === "none" ? {} : { commercialContentType: c.promo };
  const common = { privacy_level: c.privacy, allow_comment: c.comments, content_preview_confirmed: true, express_consent_given: true, ...promo };
  if (video) {
    return {
      platform: "tiktok", accountId, customContent: caption,
      customMedia: [{ url: video.url, type: "video" }],
      platformSpecificData: { tiktokSettings: {
        ...common, allow_duet: c.duet, allow_stitch: c.stitch,
        ...(video.cover ? { video_cover_image_url: video.cover } : {}),
        // Talking videos use an AI presenter: TikTok has its own label for that.
        ...(post.spec.talk ? { video_made_with_ai: true } : {}),
      } },
    };
  }
  // Photo posts: the first line is the title (90 characters), the whole caption is the description.
  const title = caption.split("\n").find((l) => l.trim())?.replace(/#\S+/g, "").trim().slice(0, 90) || post.title.slice(0, 90);
  return {
    platform: "tiktok", accountId, customContent: title,
    customMedia: images.slice(0, 35).map((m) => ({ url: m.url, type: "image" })),
    platformSpecificData: { tiktokSettings: { ...common, media_type: "photo", photo_cover_index: 0, description: caption.slice(0, 4000), auto_add_music: true } },
  };
}


export type DmLead = { post: Post; stats: ZDmStats | null; logs: ZDmLog[]; error: string | null };

/** How each comment-to-DM post is doing: comments, DMs sent, link clicks and who commented. */
export async function dmLeads(brandId: string): Promise<DmLead[]> {
  if (!postingConfigured()) return [];
  const posts = await listDmPosts(brandId);
  return Promise.all(posts.map(async (post) => {
    try {
      const r = await getCommentAutomation(post.publishing.dm!.automationId!);
      return { post, stats: r.stats, logs: r.logs, error: null };
    } catch (e) {
      return { post, stats: null, logs: [], error: message(e) };
    }
  }));
}