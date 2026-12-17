import "server-only";
import { PLATFORMS, PLATFORM_NAMES, type Platform, type PublishState, type SocialAccount } from "./types";

const isPlatform = (p: unknown): p is Platform => PLATFORMS.includes(p as Platform);

// Zernio (zernio.com) holds the connected Instagram, LinkedIn and TikTok accounts and publishes
// posts at their scheduled time. API reference: the official @zernio/node SDK types.
const BASE = process.env.ZERNIO_BASE_URL || "https://zernio.com/api";

export class PostingError extends Error {
  constructor(message: string, public status = 0, public body: Record<string, unknown> = {}) { super(message); }
}

export const postingConfigured = () => Boolean(process.env.ZERNIO_API_KEY);

async function call<T>(method: string, path: string, opts: { query?: Record<string, string>; body?: unknown; idempotencyKey?: string } = {}): Promise<T> {
  const key = process.env.ZERNIO_API_KEY;
  if (!key) throw new PostingError("Auto-posting is not set up: ZERNIO_API_KEY is missing.");
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), cache: "no-store" });
  } catch {
    throw new PostingError("Could not reach the posting service. Try again.");
  }
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return { error: text.slice(0, 300) }; } })() : {};
  if (!res.ok && res.status !== 207) {
    const fail = (m: string) => new PostingError(m, res.status, typeof data === "object" && data ? data : {});
    if (res.status === 401) throw fail("The Zernio API key is invalid. Check ZERNIO_API_KEY.");
    if (data?.requiresAddon) throw fail("Results need Zernio's analytics add-on. Turn it on in your Zernio billing settings.");
    if (res.status === 402 || data?.code === "PAYMENT_REQUIRED") throw fail("Your Zernio plan does not cover this. Check your Zernio billing.");
    if (res.status === 429) throw fail("The posting service is busy. Try again in a minute.");
    throw fail(data?.error ? String(data.error) : `The posting service returned an error (${res.status}).`);
  }
  return data as T;
}

type ZProfile = { _id: string; name?: string; externalId?: string };

/** Finds or creates the Zernio profile that groups one brand's accounts. */
export async function ensureProfile(brand: { id: string; name: string; tz: string }): Promise<string> {
  const found = await call<{ profiles?: ZProfile[] }>("GET", "/v1/profiles", { query: { externalId: brand.id } });
  const hit = found.profiles?.find((p) => p.externalId === brand.id);
  if (hit) return hit._id;
  try {
    const made = await call<{ profile?: ZProfile }>("POST", "/v1/profiles", {
      body: { name: `${brand.name} (${brand.id.slice(0, 8)})`, externalId: brand.id, timezone: brand.tz },
      idempotencyKey: `profile-${brand.id}`,
    });
    if (made.profile?._id) return made.profile._id;
  } catch (e) {
    if (!(e instanceof PostingError)) throw e;
  }
  // The plan may not allow another profile: use the account's default one instead.
  const all = await call<{ profiles?: ZProfile[] }>("GET", "/v1/profiles");
  const fallback = all.profiles?.find((p) => !p.externalId) ?? all.profiles?.[0];
  if (!fallback) throw new PostingError("Could not create a Zernio profile for this brand. Check your Zernio plan.");
  return fallback._id;
}

/** URL of the platform's own login page; the person comes back to `redirectUrl`. */
export async function connectUrl(profileId: string, platform: Platform, redirectUrl: string): Promise<string> {
  const res = await call<{ authUrl?: string }>("GET", `/v1/connect/${platform}`, { query: { profileId, redirect_url: redirectUrl } });
  if (!res.authUrl) throw new PostingError("The posting service did not return a login link.");
  return res.authUrl;
}

type ZAccount = { _id: string; platform: string; profileId: string | { _id: string }; username?: string; displayName?: string; profilePicture?: string | null; isActive?: boolean };

export async function listAccounts(profileId: string): Promise<SocialAccount[]> {
  const res = await call<{ accounts?: ZAccount[] }>("GET", "/v1/accounts");
  return (res.accounts ?? [])
    .filter((a) => (typeof a.profileId === "string" ? a.profileId : a.profileId?._id) === profileId)
    .filter((a) => isPlatform(a.platform) && a.isActive !== false)
    .map((a) => ({ id: a._id, platform: a.platform as Platform, name: a.displayName || a.username || a.platform, username: a.username ?? "", picture: a.profilePicture ?? null }));
}

export async function disconnectAccount(accountId: string): Promise<void> {
  await call("DELETE", `/v1/accounts/${accountId}`);
}

/** What a TikTok account allows: TikTok asks apps to offer exactly these choices on every post. */
export type TikTokCreatorInfo = {
  nickname: string; canPostMore: boolean; maxVideoSeconds: number | null;
  privacy: { value: string; label: string }[];
  /** null: not offered for this kind of post (duet and stitch on photo posts). enabled false: the creator turned it off in TikTok. */
  toggles: Record<"comments" | "duet" | "stitch", { enabled: boolean } | null>;
  promo: { value: string; label: string }[];
};
type ZToggle = { enabled?: boolean } | null | undefined;
export async function tiktokCreatorInfo(accountId: string, mediaType: "video" | "photo"): Promise<TikTokCreatorInfo> {
  const r = await call<{
    creator?: { nickname?: string; canPostMore?: boolean };
    privacyLevels?: { value: string; label: string }[];
    postingLimits?: { maxVideoDurationSec?: number; interactionSettings?: { allow_comment?: ZToggle; allow_duet?: ZToggle; allow_stitch?: ZToggle } };
    commercialContentTypes?: { value: string; label: string }[];
  }>("GET", `/v1/accounts/${accountId}/tiktok/creator-info`, { query: { mediaType } });
  const t = r.postingLimits?.interactionSettings ?? {};
  const toggle = (x: ZToggle) => (x ? { enabled: x.enabled !== false } : null);
  return {
    nickname: r.creator?.nickname ?? "", canPostMore: r.creator?.canPostMore !== false, maxVideoSeconds: r.postingLimits?.maxVideoDurationSec ?? null,
    privacy: r.privacyLevels ?? [],
    toggles: { comments: toggle(t.allow_comment) ?? { enabled: true }, duet: mediaType === "photo" ? null : toggle(t.allow_duet), stitch: mediaType === "photo" ? null : toggle(t.allow_stitch) },
    promo: (r.commercialContentTypes ?? []).filter((c) => c.value !== "none"),
  };
}

export type ZTarget = { platform: Platform; accountId: string; customContent: string; customMedia: { url: string; type: string; title?: string; thumbnail?: string }[]; platformSpecificData?: Record<string, unknown> };

/** Schedules a post. A `scheduledFor` without an offset is read as local time in `timezone`. */
export async function createPost(input: { title: string; targets: ZTarget[]; scheduledFor: string | null; timezone: string; idempotencyKey: string; externalId: string }): Promise<{ id: string; state: PublishState }> {
  const res = await call<{ post?: ZPost }>("POST", "/v1/posts", {
    body: {
      title: input.title,
      platforms: input.targets,
      ...(input.scheduledFor ? { scheduledFor: input.scheduledFor, timezone: input.timezone } : { publishNow: true }),
      metadata: { buzzbitePostId: input.externalId },
    },
    idempotencyKey: input.idempotencyKey,
  });
  if (!res.post?._id) throw new PostingError("The posting service did not accept the post.");
  return { id: res.post._id, state: toState(res.post.status) };
}

/** Removes a post that has not gone out yet. Already-published posts stay on the platforms. */
export async function deletePost(id: string): Promise<void> {
  try {
    await call("DELETE", `/v1/posts/${id}`);
  } catch (e) {
    // Already gone, or already published (which cannot be deleted): nothing left to cancel.
    if (e instanceof PostingError && /not found|published/i.test(e.message)) return;
    throw e;
  }
}

// --- Comment-to-DM (Instagram): "comment GUIDE and we'll DM it to you" -------------------------------

export type ZDmSetup = {
  name: string;
  keyword: string;
  dmMessage: string;
  button: { title: string; url: string };
  commentReply: string;
};

const dmBody = (d: ZDmSetup) => ({
  name: d.name.slice(0, 100),
  keywords: [d.keyword],
  matchMode: "word",
  typoTolerance: true,
  dmMessage: d.dmMessage,
  buttons: [{ type: "url", title: d.button.title, url: d.button.url }],
  ...(d.commentReply ? { commentReply: d.commentReply, publicReplyPolicy: "after_dm" } : {}),
});

/** Binds a comment-to-DM automation to a scheduled (not yet published) Zernio post; it arms when the post goes out. */
export async function createCommentAutomation(input: ZDmSetup & { profileId: string; accountId: string; postId: string }): Promise<{ id: string; warnings: string[] }> {
  const res = await call<{ automation?: { id?: string; _id?: string }; warnings?: string[] }>("POST", "/v1/comment-automations", {
    body: { profileId: input.profileId, accountId: input.accountId, postId: input.postId, ...dmBody(input) },
  }).catch((e) => {
    if (e instanceof PostingError && (e.status === 403 || e.body?.code === "INBOX_REQUIRED")) {
      throw new PostingError("Instagram hasn't given permission to send DMs. Reconnect Instagram in Settings and allow messages.", e.status, e.body);
    }
    throw e;
  });
  const id = res.automation?.id ?? res.automation?._id;
  if (!id) throw new PostingError("The posting service did not set up the comment-to-DM.");
  return { id, warnings: res.warnings ?? [] };
}

export async function updateCommentAutomation(id: string, d: ZDmSetup): Promise<void> {
  await call("PATCH", `/v1/comment-automations/${id}`, { body: dmBody(d) });
}

export async function deleteCommentAutomation(id: string): Promise<void> {
  try {
    await call("DELETE", `/v1/comment-automations/${id}`);
  } catch (e) {
    if (e instanceof PostingError && (e.status === 404 || /not found/i.test(e.message))) return;
    throw e;
  }
}

export type ZDmStats = { triggered: number; dmsSent: number; dmsFailed: number; uniqueContacts: number; linkClicks: number; uniqueClicks: number };
export type ZDmLog = { username: string | null; name: string | null; text: string | null; status: string; error: string | null; at: string | null };

/** The automation's counters and its most recent comments (newest first). */
export async function getCommentAutomation(id: string): Promise<{ active: boolean; stats: ZDmStats; logs: ZDmLog[] }> {
  type RawLog = { commenterUsername?: string | null; commenterName?: string | null; commentText?: string | null; status?: string; error?: string | null; createdAt?: string | null };
  const res = await call<{ automation?: { isActive?: boolean; stats?: Partial<ZDmStats> }; logs?: RawLog[] }>("GET", `/v1/comment-automations/${id}`);
  const s = res.automation?.stats ?? {};
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  return {
    active: res.automation?.isActive !== false,
    stats: { triggered: n(s.triggered), dmsSent: n(s.dmsSent), dmsFailed: n(s.dmsFailed), uniqueContacts: n(s.uniqueContacts), linkClicks: n(s.linkClicks), uniqueClicks: n(s.uniqueClicks) },
    logs: (res.logs ?? []).map((l) => ({ username: l.commenterUsername ?? null, name: l.commenterName ?? null, text: l.commentText ?? null, status: l.status ?? "", error: l.error ?? null, at: l.createdAt ?? null })),
  };
}

type ZPost = {
  _id: string;
  status?: string;
  platforms?: { platform?: string; status?: string; platformPostUrl?: string | null; errorMessage?: string }[];
};

export async function getPost(id: string): Promise<{ state: PublishState; urls: Partial<Record<Platform, string>>; error: string | null }> {
  const res = await call<{ post?: ZPost } & ZPost>("GET", `/v1/posts/${id}`);
  const post = res.post ?? res;
  const urls: Partial<Record<Platform, string>> = {};
  const errors: string[] = [];
  for (const p of post.platforms ?? []) {
    if (isPlatform(p.platform) && p.platformPostUrl) urls[p.platform] = p.platformPostUrl;
    if (p.status === "failed" && p.errorMessage) errors.push(`${isPlatform(p.platform) ? PLATFORM_NAMES[p.platform] : p.platform}: ${p.errorMessage}`);
  }
  return { state: toState(post.status), urls, error: errors.join(" ") || null };
}

function toState(s: string | undefined): PublishState {
  if (s === "published" || s === "partial" || s === "failed" || s === "cancelled" || s === "publishing") return s;
  return "scheduled";
}

// ---------- webhooks: Zernio tells the app when a post goes out or fails ----------
const WEBHOOK_EVENTS = ["post.published", "post.failed", "post.partial", "post.platform.published", "post.platform.failed", "post.cancelled"];
type ZWebhook = { _id?: string; id?: string; url?: string; name?: string; isActive?: boolean; events?: string[] };

/** Registers the app's webhook with Zernio, once. Returns whether it was already there. */
export async function ensureWebhook(url: string, secret: string): Promise<{ existed: boolean }> {
  const res = await call<{ webhooks?: ZWebhook[]; settings?: ZWebhook[] } | ZWebhook[]>("GET", "/v1/webhooks/settings");
  const list = Array.isArray(res) ? res : res.webhooks ?? res.settings ?? [];
  if (list.some((w) => w.url === url)) return { existed: true };
  await call("POST", "/v1/webhooks/settings", { body: { name: "Buzzbite", url, secret, events: WEBHOOK_EVENTS, isActive: true } });
  return { existed: false };
}

// ---------- analytics: how posts did (needs Zernio's analytics add-on) ----------
export type ZMetrics = { impressions?: number; reach?: number; views?: number; likes?: number; comments?: number; shares?: number; saves?: number; clicks?: number; follows?: number | null };
export type ZAnalyticsPost = {
  _id?: string; latePostId?: string | null; publishedAt?: string; platform?: string; platformPostUrl?: string;
  analytics?: ZMetrics; platforms?: { platform?: string; platformPostUrl?: string | null; analytics?: ZMetrics | null }[];
};

/** One page of post metrics for a profile, newest first. */
export async function getAnalytics(profileId: string, fromDate: string, page: number): Promise<{ posts: ZAnalyticsPost[]; hasAccess: boolean; pages: number }> {
  const res = await call<{ posts?: ZAnalyticsPost[]; hasAnalyticsAccess?: boolean; pagination?: { pages?: number; totalPages?: number } }>("GET", "/v1/analytics", {
    query: { profileId, fromDate, source: "late", limit: "100", page: String(page), sortBy: "date", order: "desc" },
  });
  return { posts: res.posts ?? [], hasAccess: res.hasAnalyticsAccess !== false, pages: res.pagination?.pages ?? res.pagination?.totalPages ?? 1 };
}

/** Posts the account published outside Buzzbite (synced by Zernio from the platform), with their numbers. */
export type ZExternalPost = ZAnalyticsPost & {
  isExternal?: boolean; content?: string; mediaType?: string; thumbnailUrl?: string;
  mediaItems?: { type?: string; url?: string; thumbnail?: string }[];
};
export async function getExternalPosts(profileId: string, fromDate: string, page = 1): Promise<{ posts: ZExternalPost[]; pages: number; raw: Record<string, unknown> }> {
  const res = await call<{ posts?: ZExternalPost[]; pagination?: { pages?: number; totalPages?: number } } & Record<string, unknown>>("GET", "/v1/analytics", {
    query: { profileId, fromDate, source: "external", limit: "100", page: String(page), sortBy: "date", order: "desc" },
  });
  return { posts: res.posts ?? [], pages: res.pagination?.pages ?? res.pagination?.totalPages ?? 1, raw: res };
}

/** Daily follower counts per connected account. */
export async function getFollowerStats(profileId: string, fromDate: string): Promise<Record<string, { date?: string; followers?: number }[]>> {
  const res = await call<{ stats?: Record<string, { date?: string; followers?: number }[]> }>("GET", "/v1/accounts/follower-stats", {
    query: { profileId, fromDate, granularity: "daily" },
  });
  return res.stats ?? {};
}

// ---------- Meta ads (Zernio's ads API) ----------
// Docs: docs.zernio.com/platforms/meta-ads. `accountId` is the Zernio connection; `adAccountId`
// is Meta's ad account (act_…). Budgets are whole currency units.

/** The Facebook login for ads; the person comes back to `redirectUrl`. */
export async function metaAdsConnectUrl(profileId: string, redirectUrl: string): Promise<string> {
  const res = await call<{ authUrl?: string }>("GET", "/v1/connect/facebook/ads", { query: { profileId, redirect_url: redirectUrl } });
  if (!res.authUrl) throw new PostingError("The posting service did not return a Facebook login link.");
  return res.authUrl;
}

export type ZAdAccount = { id: string; name: string; currency: string; accountStatus: number; minimumDailyBudget?: number; selectable?: boolean; unusableReason?: string | null };

/** Meta ad accounts reachable from this brand's Facebook connections. */
export async function listMetaAdAccounts(profileId: string): Promise<{ accountId: string; account: ZAdAccount }[]> {
  const res = await call<{ accounts?: ZAccount[] }>("GET", "/v1/accounts");
  const mine = (res.accounts ?? [])
    .filter((a) => (typeof a.profileId === "string" ? a.profileId : a.profileId?._id) === profileId)
    .filter((a) => ["metaads", "facebook", "instagram"].includes(a.platform) && a.isActive !== false)
    .sort((a, b) => Number(b.platform === "metaads") - Number(a.platform === "metaads"));
  const out: { accountId: string; account: ZAdAccount }[] = [];
  const seen = new Set<string>();
  for (const conn of mine) {
    try {
      const r = await call<{ accounts?: ZAdAccount[] }>("GET", "/v1/ads/accounts", { query: { accountId: conn._id } });
      for (const acc of r.accounts ?? []) if (!seen.has(acc.id)) { seen.add(acc.id); out.push({ accountId: conn._id, account: acc }); }
    } catch {
      // This connection has no ads access.
    }
  }
  return out;
}

export type ZCreatedAd = { _id: string; status?: string; reviewStatus?: string; platformAdId?: string; platformCampaignId?: string; platformAdSetId?: string };

export async function createMetaAd(body: Record<string, unknown>, idempotencyKey: string): Promise<ZCreatedAd> {
  const res = await call<{ ad?: ZCreatedAd }>("POST", "/v1/ads/create", { body, idempotencyKey });
  if (!res.ad?._id) throw new PostingError("Meta did not confirm the ad.");
  return res.ad;
}

/** When the ad set stops delivering. */
export async function setMetaAdSetEnd(adSetId: string, endDate: string): Promise<void> {
  await call("PUT", `/v1/ads/ad-sets/${adSetId}`, { body: { platform: "facebook", platformSpecificData: { endDate } } });
}

export async function setMetaCampaignStatus(campaignId: string, status: "paused" | "active"): Promise<void> {
  await call("PUT", `/v1/ads/campaigns/${campaignId}/status`, { body: { status, platform: "facebook" } });
}

type ZAd = { _id: string; status?: string; reviewStatus?: string; metrics?: { spend?: number; impressions?: number; clicks?: number; conversions?: number } };
export async function getMetaAd(adId: string): Promise<ZAd> {
  const res = await call<{ ad?: ZAd } & ZAd>("GET", `/v1/ads/${adId}`);
  return res.ad ?? res;
}
