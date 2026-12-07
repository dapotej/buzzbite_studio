import "server-only";
import { neon } from "@neondatabase/serverless";
import { requireSession, type Session } from "./accounts";
import { notifyWorkspace } from "./notify";
import { PLANS, SPEND, currencyForCountry, formatExtraBrandPrice, isComplimentary, isUnlimited, monthlyBudgetUsd, providerForCountry, withExtraBrands } from "./plans";

// Plan limits: posts and AI videos per calendar month, and brands per workspace.
export class LimitError extends Error {
  name = "LimitError";
}

function client() {
  return neon(process.env.DATABASE_URL!);
}
const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };

/** The workspace's plan, with any extra Agency brands added to its limits and price. */
export const planOf = (s: Session) => withExtraBrands(s.workspace.plan, s.workspace.billing.extraBrands ?? 0);

export type Usage = { posts: number; videos: number; brands: number; reels: number; photos: number; ads: number; talks: number; spendUsd: number };

export async function usageFor(workspaceId: string): Promise<Usage> {
  const since = monthStart();
  const [p, v, b, r, ph, c, a, t] = await Promise.all([
    client()`select count(*)::int as n from posts where created_at >= ${since} and brand_id in (select id from brands where workspace_id = ${workspaceId})`,
    // A reel's scene clips count as one video: count posts with AI video, plus loose clips.
    client()`select count(distinct coalesce(post_id::text, id::text))::int as n from media where kind = 'video' and source = 'ai' and coalesce(fal_endpoint, '') not like 'heygen%' and created_at >= ${since} and brand_id in (select id from brands where workspace_id = ${workspaceId})`,
    client()`select count(*)::int as n from brands where workspace_id = ${workspaceId}`,
    // Reels with at least one scene clip made this month.
    client()`select count(distinct post_id)::int as n from media where kind = 'video' and source = 'ai' and role like 'scene:%' and coalesce(fal_endpoint, '') not like 'heygen%' and created_at >= ${since} and brand_id in (select id from brands where workspace_id = ${workspaceId})`,
    // Photos made on demand on the media page (not for a post).
    client()`select count(*)::int as n from media where kind = 'image' and source = 'ai' and post_id is null and coalesce(role, '') <> 'ad' and coalesce(role, '') not like 'presenter%' and created_at >= ${since} and brand_id in (select id from brands where workspace_id = ${workspaceId})`,
    client()`select coalesce(sum(cost_usd), 0)::float as n from usage_events where workspace_id = ${workspaceId} and created_at >= ${since}`,
    client()`select count(*)::int as n from ad_sets where created_at >= ${since} and brand_id in (select id from brands where workspace_id = ${workspaceId})`,
    // Talking videos started this month (one per post).
    client()`select count(distinct post_id)::int as n from media where kind = 'video' and source = 'ai' and fal_endpoint like 'heygen%' and created_at >= ${since} and brand_id in (select id from brands where workspace_id = ${workspaceId})`,
  ]);
  const n = (rows: Record<string, unknown>[]) => Number(rows[0]?.n ?? 0);
  return { posts: n(p), videos: n(v), brands: n(b), reels: n(r), photos: n(ph), ads: n(a), talks: n(t), spendUsd: n(c) };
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
  const plan = planOf(s);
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
  const plan = planOf(s);
  if (isUnlimited(plan.videos)) return;
  if ((await usageFor(s.workspace.id)).videos >= plan.videos) throw new LimitError(`You've used all ${plan.videos} videos on your ${plan.name} plan this month. Upgrade in Settings for more.`);
}

export async function assertBrandAllowed(): Promise<void> {
  const s = await requireSession();
  const blocked = blockedReason(s);
  if (blocked) throw new LimitError(blocked);
  const plan = planOf(s);
  if (isUnlimited(plan.brands)) return;
  if ((await usageFor(s.workspace.id)).brands >= plan.brands) {
    if (s.workspace.plan === "agency") {
      const country = s.workspace.country ?? null;
      throw new LimitError(`Your Agency plan has ${plan.brands} brands. Add another in Settings → Plan and billing for ${formatExtraBrandPrice(currencyForCountry(country, providerForCountry(country)))} a month.`);
    }
    throw new LimitError(`Your ${plan.name} plan includes ${plan.brands} brand${plan.brands === 1 ? "" : "s"}. Upgrade in Settings to add more.`);
  }
}

/** Whether a reel can be made for this post: a reel already started this month doesn't count again. */
export async function assertReelAllowed(postId: string): Promise<void> {
  const s = await requireSession();
  const plan = planOf(s);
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
  const plan = planOf(s);
  if (isUnlimited(plan.reels)) return Number.MAX_SAFE_INTEGER;
  return Math.max(0, plan.reels - (await usageFor(s.workspace.id)).reels);
}

/** Photos made on demand from the media page. */
export async function assertPhotoAllowed(): Promise<void> {
  const s = await requireSession();
  const blocked = blockedReason(s);
  if (blocked) throw new LimitError(blocked);
  const plan = planOf(s);
  if (isUnlimited(plan.photos)) return;
  await assertExtrasAllowed();
  if ((await usageFor(s.workspace.id)).photos >= plan.photos) throw new LimitError(`You've made all ${plan.photos} photos on your ${plan.name} plan this month. Upload your own, or upgrade in Settings for more.`);
}

/** Fair use: a post's finished photo or clip can be made again this many times. */
export const MAX_REMAKES = 3;
export async function assertRemakeAllowed(postId: string): Promise<void> {
  const s = await requireSession();
  if (isComplimentary(s.workspace.plan)) return;
  await assertExtrasAllowed();
  const [row] = await client()`select remakes from posts where id = ${postId}`;
  if (Number(row?.remakes ?? 0) >= MAX_REMAKES) {
    throw new LimitError(`This post's photo or clip has already been made again ${MAX_REMAKES} times. You can still change its words and design, use one of your own photos, or start a new post.`);
  }
}
export async function countRemake(postId: string): Promise<void> {
  await client()`update posts set remakes = remakes + 1 where id = ${postId}`;
}

/** What the workspace pays a month in dollars, which the spending thresholds are measured against. */
function budgetFor(s: Session): number | null {
  if (isComplimentary(s.workspace.plan)) return null;
  const country = s.workspace.country ?? null;
  return monthlyBudgetUsd(planOf(s), currencyForCountry(country, providerForCountry(country)));
}

/** Tells Buzzbite's own team (the internal workspace) once a month per workspace and threshold. */
async function alertTeam(s: Session, level: string, title: string, body: string): Promise<void> {
  const month = monthStart().slice(0, 7);
  const admins = await client()`select id from workspaces where plan = 'internal'`;
  for (const a of admins) {
    await notifyWorkspace(a.id as string, { kind: "failed", dedupe: `spend-${level}:${s.workspace.id}:${month}`, link: "/admin/money", title, body });
  }
}

const money = (n: number) => `$${n.toFixed(2)}`;

/** Whether new photos and videos can still be made for planned posts this month (under the hard stop). */
export async function underSpendCeiling(): Promise<boolean> {
  const s = await requireSession();
  const budget = budgetFor(s);
  if (budget === null) return true;
  return (await usageFor(s.workspace.id)).spendUsd < budget * SPEND.stop;
}

/**
 * Runs before every photo, clip, voice-over and music job. The customer never sees it in normal use:
 * at 25% of what they pay we're alerted; only at 75% (a fault or abuse, far past what the plan's
 * allowances can use) does new work stop, and we review the account.
 */
export async function assertSpendAllowed(): Promise<void> {
  const s = await requireSession();
  const budget = budgetFor(s);
  if (budget === null) return;
  const { spendUsd } = await usageFor(s.workspace.id);
  const plan = planOf(s);
  const who = `${s.workspace.name} (${plan.name}, ${s.workspace.country ?? "no country"})`;
  if (spendUsd >= budget * SPEND.stop) {
    await alertTeam(s, "stop", `Generation stopped for review: ${s.workspace.name}`,
      `${who} has used ${money(spendUsd)} of AI work this month, ${Math.round((spendUsd / budget) * 100)}% of the ${money(budget)} they pay. New photos and videos are stopped until someone reviews the account.`);
    await notifyWorkspace(s.workspace.id, {
      kind: "failed", dedupe: `spend-stop:${monthStart().slice(0, 7)}`, link: "/settings",
      title: "New photos and videos are paused while we check your account",
      body: "Your account has made far more photos and videos than usual this month, so we've paused new ones while we take a look. Graphic posts keep coming. We'll be in touch shortly.",
    });
    throw new LimitError("New photos and videos are paused while we check your account. Graphic posts still work, and we'll be in touch shortly.");
  }
  if (spendUsd >= budget * SPEND.alert) {
    await alertTeam(s, "alert", `High AI usage: ${s.workspace.name}`,
      `${who} has used ${money(spendUsd)} of AI work this month, ${Math.round((spendUsd / budget) * 100)}% of the ${money(budget)} they pay. Nothing is limited yet; extras pause at ${Math.round(SPEND.extras * 100)}%.`);
  }
}

/** Optional extras (re-makes, photos and clips made on demand) pause at 35% of what the workspace pays. */
export async function assertExtrasAllowed(): Promise<void> {
  const s = await requireSession();
  const budget = budgetFor(s);
  if (budget === null) return;
  const { spendUsd } = await usageFor(s.workspace.id);
  if (spendUsd < budget * SPEND.extras) return;
  await alertTeam(s, "extras", `Extras paused: ${s.workspace.name}`,
    `${s.workspace.name} reached ${money(spendUsd)} of AI work this month (${Math.round((spendUsd / budget) * 100)}% of ${money(budget)}). Re-makes and photos made on demand are paused; planned posts are still made.`);
  throw new LimitError("You've used this month's allowance for extra photos and re-makes. Your planned posts are still made as usual, and extras come back on the 1st. Upgrade in Settings for more.");
}

/** Ad sets per month (each is 3 ad variants). */
export async function assertAdAllowed(): Promise<void> {
  const s = await requireSession();
  const blocked = blockedReason(s);
  if (blocked) throw new LimitError(blocked);
  const plan = planOf(s);
  if (isUnlimited(plan.ads)) return;
  if ((await usageFor(s.workspace.id)).ads >= plan.ads) {
    throw new LimitError(`You've made all ${plan.ads} ad set${plan.ads === 1 ? "" : "s"} on your ${plan.name} plan this month. Upgrade in Settings for more.`);
  }
}

/** Talking videos per month; making one again for the same post this month doesn't count twice. */
export async function assertTalkAllowed(postId: string): Promise<void> {
  const s = await requireSession();
  const blocked = blockedReason(s);
  if (blocked) throw new LimitError(blocked);
  const plan = planOf(s);
  if (isUnlimited(plan.talks)) return;
  const has = await client()`select 1 from media where post_id = ${postId} and fal_endpoint like 'heygen%' and created_at >= ${monthStart()} limit 1`;
  if (has.length) return;
  if ((await usageFor(s.workspace.id)).talks >= plan.talks) {
    throw new LimitError(`You've used ${plan.talks === 1 ? "the 1 UGC-style video" : `all ${plan.talks} UGC-style videos`} on your ${plan.name} plan this month. Choose another design, or upgrade in Settings for more.`);
  }
}

export async function talksLeft(): Promise<number> {
  const s = await requireSession();
  const plan = planOf(s);
  if (isUnlimited(plan.talks)) return Number.MAX_SAFE_INTEGER;
  return Math.max(0, plan.talks - (await usageFor(s.workspace.id)).talks);
}
