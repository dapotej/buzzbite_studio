import "server-only";
import { neon } from "@neondatabase/serverless";
import { requireSession, type Session } from "./accounts";
import { notifyWorkspace } from "./notify";
import { PLANS, currencyForCountry, isComplimentary, isUnlimited, providerForCountry, spendCeilingUsd } from "./plans";

// Plan limits: posts and AI videos per calendar month, and brands per workspace.
export class LimitError extends Error {
  name = "LimitError";
}

function client() {
  return neon(process.env.DATABASE_URL!);
}
const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };

export type Usage = { posts: number; videos: number; brands: number; reels: number; photos: number; spendUsd: number };

export async function usageFor(workspaceId: string): Promise<Usage> {
  const since = monthStart();
  const [p, v, b, r, ph, c] = await Promise.all([
    client()`select count(*)::int as n from posts where created_at >= ${since} and brand_id in (select id from brands where workspace_id = ${workspaceId})`,
    // A reel's scene clips count as one video: count posts with AI video, plus loose clips.
    client()`select count(distinct coalesce(post_id::text, id::text))::int as n from media where kind = 'video' and source = 'ai' and created_at >= ${since} and brand_id in (select id from brands where workspace_id = ${workspaceId})`,
    client()`select count(*)::int as n from brands where workspace_id = ${workspaceId}`,
    // Reels with at least one scene clip made this month.
    client()`select count(distinct post_id)::int as n from media where kind = 'video' and source = 'ai' and role like 'scene:%' and created_at >= ${since} and brand_id in (select id from brands where workspace_id = ${workspaceId})`,
    // Photos made on demand on the media page (not for a post).
    client()`select count(*)::int as n from media where kind = 'image' and source = 'ai' and post_id is null and created_at >= ${since} and brand_id in (select id from brands where workspace_id = ${workspaceId})`,
    client()`select coalesce(sum(cost_usd), 0)::float as n from usage_events where workspace_id = ${workspaceId} and created_at >= ${since}`,
  ]);
  const n = (rows: Record<string, unknown>[]) => Number(rows[0]?.n ?? 0);
  return { posts: n(p), videos: n(v), brands: n(b), reels: n(r), photos: n(ph), spendUsd: n(c) };
}

/** Why this workspace can't create anything right now, or null when it can. */
export function blockedReason(s: Session): string | null {
  const w = s.workspace;
  if (w.plan === "internal" || w.plan === "free") return null;
  if (w.plan === "trial") {
    if (w.trial_ends_at && new Date(w.trial_ends_at).getTime() < Date.now()) return "Your free trial has ended. Choose a plan in Settings to keep creating posts.";
    return null;
  }
  if (w.plan_status === "canceled") return "Your plan has been cancelled. Choose a plan in Settings to keep creating posts.";
  if (w.plan_status === "past_due") return "Your last payment didn't go through. Update your payment details in Settings to keep creating posts.";
  return null;
}

/** How many more posts can be created this month (throws when none). */
export async function postAllowance(): Promise<number> {
  const s = await requireSession();
  const blocked = blockedReason(s);
  if (blocked) throw new LimitError(blocked);
  const plan = PLANS[s.workspace.plan];
  if (isUnlimited(plan.posts)) return Number.MAX_SAFE_INTEGER;
  const left = plan.posts - (await usageFor(s.workspace.id)).posts;
  if (left <= 0) throw new LimitError(`You've used all ${plan.posts} posts on your ${plan.name} plan this month. Upgrade in Settings for more.`);
  return left;
}

export async function assertVideoAllowed(postId?: string): Promise<void> {
  const s = await requireSession();
  // More clips for a post that already has one this month (a reel's scenes) don't count again.
  if (postId) {
    const since = monthStart();
    const has = await client()`select 1 from media where post_id = ${postId} and kind = 'video' and source = 'ai' and created_at >= ${since} limit 1`;
    if (has.length) return;
  }
  const blocked = blockedReason(s);
  if (blocked) throw new LimitError(blocked);
  const plan = PLANS[s.workspace.plan];
  if (isUnlimited(plan.videos)) return;
  if ((await usageFor(s.workspace.id)).videos >= plan.videos) throw new LimitError(`You've used all ${plan.videos} videos on your ${plan.name} plan this month. Upgrade in Settings for more.`);
}

export async function assertBrandAllowed(): Promise<void> {
  const s = await requireSession();
  const blocked = blockedReason(s);
  if (blocked) throw new LimitError(blocked);
  const plan = PLANS[s.workspace.plan];
  if (isUnlimited(plan.brands)) return;
  if ((await usageFor(s.workspace.id)).brands >= plan.brands) throw new LimitError(`Your ${plan.name} plan includes ${plan.brands} brand${plan.brands === 1 ? "" : "s"}. Upgrade in Settings to add more.`);
}

/** Whether a reel can be made for this post: a reel already started this month doesn't count again. */
export async function assertReelAllowed(postId: string): Promise<void> {
  const s = await requireSession();
  const plan = PLANS[s.workspace.plan];
  if (isUnlimited(plan.reels)) return;
  const has = await client()`select 1 from media where post_id = ${postId} and kind = 'video' and source = 'ai' and role like 'scene:%' and created_at >= ${monthStart()} limit 1`;
  if (has.length) return;
  if ((await usageFor(s.workspace.id)).reels >= plan.reels) {
    throw new LimitError(`You've used ${plan.reels === 1 ? "the 1 reel" : `all ${plan.reels} reels`} on your ${plan.name} plan this month. Choose another design, or upgrade in Settings for more reels.`);
  }
}

/** How many more reels the planner may plan this month. */
export async function reelsLeft(): Promise<number> {
  const s = await requireSession();
  const plan = PLANS[s.workspace.plan];
  if (isUnlimited(plan.reels)) return Number.MAX_SAFE_INTEGER;
  return Math.max(0, plan.reels - (await usageFor(s.workspace.id)).reels);
}

/** Photos made on demand from the media page. */
export async function assertPhotoAllowed(): Promise<void> {
  const s = await requireSession();
  const blocked = blockedReason(s);
  if (blocked) throw new LimitError(blocked);
  const plan = PLANS[s.workspace.plan];
  if (isUnlimited(plan.photos)) return;
  if ((await usageFor(s.workspace.id)).photos >= plan.photos) throw new LimitError(`You've made all ${plan.photos} photos on your ${plan.name} plan this month. Upload your own, or upgrade in Settings for more.`);
}

/** Fair use: a post's finished photo or clip can be made again this many times. */
export const MAX_REMAKES = 3;
export async function assertRemakeAllowed(postId: string): Promise<void> {
  const s = await requireSession();
  if (isComplimentary(s.workspace.plan)) return;
  const [row] = await client()`select remakes from posts where id = ${postId}`;
  if (Number(row?.remakes ?? 0) >= MAX_REMAKES) {
    throw new LimitError(`This post's photo or clip has already been made again ${MAX_REMAKES} times. You can still change its words and design, use one of your own photos, or start a new post.`);
  }
}
export async function countRemake(postId: string): Promise<void> {
  await client()`update posts set remakes = remakes + 1 where id = ${postId}`;
}

/** The workspace's spending ceiling this month in dollars (null when it has none). */
function ceilingFor(s: Session): number | null {
  if (isComplimentary(s.workspace.plan)) return null;
  const country = s.workspace.country ?? null;
  return spendCeilingUsd(PLANS[s.workspace.plan], currencyForCountry(country, providerForCountry(country)));
}

/** Whether this month's AI spending is under the workspace's ceiling. */
export async function underSpendCeiling(): Promise<boolean> {
  const s = await requireSession();
  const ceiling = ceilingFor(s);
  if (ceiling === null) return true;
  return (await usageFor(s.workspace.id)).spendUsd < ceiling;
}

/**
 * The safety net behind every photo, clip, voice-over and music job: once a workspace's AI costs this month
 * reach its ceiling (40% of what it pays), new ones pause until next month and Buzzbite's own team is told.
 */
export async function assertSpendAllowed(): Promise<void> {
  const s = await requireSession();
  const ceiling = ceilingFor(s);
  if (ceiling === null) return;
  const { spendUsd } = await usageFor(s.workspace.id);
  if (spendUsd < ceiling) return;
  const month = monthStart().slice(0, 7);
  await notifyWorkspace(s.workspace.id, {
    kind: "failed", dedupe: `ceiling:${month}`, link: "/settings",
    title: "New photos and videos are paused until next month",
    body: `Your ${PLANS[s.workspace.plan].name} plan's photo and video allowance for this month is used up. Posts with graphics keep coming, and photos and videos start again on the 1st. Upgrade in Settings for more.`,
  });
  const admins = await client()`select id from workspaces where plan = 'internal'`;
  for (const a of admins) {
    await notifyWorkspace(a.id as string, {
      kind: "failed", dedupe: `ceiling:${s.workspace.id}:${month}`, link: "/health",
      title: `Spending ceiling reached: ${s.workspace.name}`,
      body: `${s.workspace.name} (${PLANS[s.workspace.plan].name}, ${s.workspace.country ?? "no country"}) has used $${spendUsd.toFixed(2)} of AI work this month, against a ceiling of $${ceiling.toFixed(2)}. New photos and videos are paused for them until the 1st.`,
    });
  }
  throw new LimitError("This month's photo and video allowance is used up, so new photos and videos are paused until the 1st. Graphic posts still work. Upgrade in Settings for more.");
}
