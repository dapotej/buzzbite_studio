import "server-only";
import { cleanStorage } from "./storage";
import { neon } from "@neondatabase/serverless";
import { runAsWorkspace } from "./accounts";
import { signValue } from "./auth";
import { getBrand, getPost } from "./db";
import { advance } from "./pipeline";
import { schedulePost, syncBrand, syncPost } from "./publish";
import { getSetting, setSetting } from "./settings";
import { sendDigests, notify, notifyWorkspace } from "./notify";
import { disconnectAccount } from "./zernio";
import { runLifecycle } from "./lifecycle";
import { syncResults } from "./results";
import { maybeLearn } from "./pastPosts";

// Work that runs with no one signed in: fal and Zernio webhooks, and the daily check.
// Lookups here cross workspaces, so each piece of work then runs inside its own workspace.

function client() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return neon(url);
}
/** The secret Zernio signs webhooks with. Derived from AUTH_SECRET, so there is nothing extra to store. */
export const zernioWebhookSecret = () => signValue("zernio-webhook");

type Owner = { brand_id: string; workspace_id: string };

export async function ownerOfFalRequest(requestId: string): Promise<Owner | null> {
  const rows = await client()`select m.brand_id, b.workspace_id from media m join brands b on b.id = m.brand_id where m.fal_request_id = ${requestId} limit 1`;
  return (rows[0] as Owner) ?? null;
}

export async function ownerOfPost(postId: string): Promise<(Owner & { post_id: string }) | null> {
  const rows = await client()`select p.id as post_id, p.brand_id, b.workspace_id from posts p join brands b on b.id = p.brand_id where p.id = ${postId} limit 1`;
  return (rows[0] as Owner & { post_id: string }) ?? null;
}

export async function ownerOfZernioPost(zernioId: string): Promise<(Owner & { post_id: string }) | null> {
  const rows = await client()`select p.id as post_id, p.brand_id, b.workspace_id from posts p join brands b on b.id = p.brand_id where p.publishing->>'zernioId' = ${zernioId} limit 1`;
  return (rows[0] as Owner & { post_id: string }) ?? null;
}

/** Moves a brand's finished photos and clips on to review. */
export async function advanceBrand(o: Owner): Promise<{ pending: number }> {
  return runAsWorkspace(o.workspace_id, async () => {
    const brand = await getBrand(o.brand_id);
    return brand ? advance(brand) : { pending: 0 };
  });
}

/** Reads one post's result from the posting service. */
export async function syncOne(o: Owner & { post_id: string }): Promise<void> {
  await runAsWorkspace(o.workspace_id, async () => {
    const post = await getPost(o.post_id);
    if (post) await syncPost(post);
  });
}

/** The daily safety net: anything a webhook missed is picked up here. */
/**
 * Books every scheduled post again with Zernio, so it fetches the post's current files. Needed once
 * after files moved to R2: Zernio keeps the file address it was given at booking time.
 */
export async function rebookScheduled(): Promise<{ rebooked: number; problems: string[] }> {
  const rows = (await client()`
    select p.id, b.id as brand_id, b.workspace_id from posts p join brands b on b.id = p.brand_id
    where p.status = 'approved' and p.publishing->>'zernioId' is not null and p.publishing->>'state' = 'scheduled'`) as (Owner & { id: string })[];
  let rebooked = 0;
  const problems: string[] = [];
  for (const r of rows) {
    await runAsWorkspace(r.workspace_id, async () => {
      const [brand, post] = await Promise.all([getBrand(r.brand_id), getPost(r.id)]);
      if (!brand || !post) return;
      const after = await schedulePost(brand, post, { sameFiles: true });
      if (after.publishing.error || after.publishing.state !== "scheduled") problems.push(`${post.title}: ${after.publishing.error ?? "not scheduled"}`);
      else rebooked++;
    }).catch((e) => problems.push(`${r.id}: ${e instanceof Error ? e.message : e}`));
  }
  console.log(`rebook: ${rebooked} rebooked, ${problems.length} problems`, problems);
  return { rebooked, problems };
}

export async function dailyCheck(): Promise<{ brands: number; pending: number; synced: number; failed: number }> {
  const rows = (await client()`
    select distinct b.id as brand_id, b.workspace_id from brands b
    where exists (select 1 from media m where m.brand_id = b.id and m.status = 'pending')
       or exists (select 1 from posts p where p.brand_id = b.id and p.publishing->>'zernioId' is not null and p.publishing->>'state' in ('scheduled', 'publishing'))
  `) as Owner[];
  let pending = 0, synced = 0, failed = 0;
  for (const o of rows) {
    try {
      pending += (await advanceBrand(o)).pending;
      synced += await runAsWorkspace(o.workspace_id, () => syncBrand(o.brand_id));
    } catch (e) {
      failed++;
      console.error("daily check failed for brand", o.brand_id, e);
    }
  }
  // Once, after the move to R2: re-book scheduled posts so Zernio fetches the R2 files.
  if (!(await getSetting("rebooked_after_r2"))) {
    await rebookScheduled().then(() => setSetting("rebooked_after_r2", new Date().toISOString())).catch((e) => console.error("rebook failed:", e));
  }
  // Keep media storage small: drop lab tests, files already posted and files nothing uses.
  await cleanStorage(true).then((r) => console.log(`storage: removed ${r.deleted ?? 0} of ${r.files} files${r.error ? ` (${r.error})` : ""}`)).catch((e) => console.error("storage clean-up failed:", e));
  // Tomorrow is a posting day with nothing approved: say so while there's still time.
  const brands = (await client()`select id, name, settings, social from brands where jsonb_array_length(coalesce(social->'accounts', '[]'::jsonb)) > 0`) as { id: string; name: string; settings: { days?: number[]; tz?: string }; social: unknown }[];
  for (const b of brands) {
    const tz = b.settings.tz || "Africa/Lagos";
    const tomorrow = new Date(Date.now() + 86400_000).toLocaleDateString("sv-SE", { timeZone: tz });
    const weekday = (new Date(tomorrow + "T00:00:00Z").getUTCDay() + 6) % 7;
    if (!(b.settings.days ?? [0, 2, 4]).includes(weekday)) continue;
    const posts = (await client()`select status from posts where brand_id = ${b.id} and publish_on = ${tomorrow}`) as { status: string }[];
    if (posts.some((p) => p.status === "approved" || p.status === "posted")) continue;
    const waiting = posts.some((p) => p.status === "review" || p.status === "making");
    await notify(b.id, {
      kind: "gap", dedupe: `gap:${b.id}:${tomorrow}`,
      title: waiting ? "Tomorrow's post is waiting for your approval" : "Nothing planned for tomorrow",
      body: waiting ? "Approve it today so it goes out on time." : "Tomorrow is a posting day with no post. Create one, or fill the calendar.",
      link: waiting ? `/b/${b.id}/review` : `/b/${b.id}`,
    });
  }
  // Approved posts whose files were never made (no Buzzbite tab open since): ask for a visit before their date.
  const stuck = (await client()`select brand_id, count(*)::int as n from posts where status = 'approved'
    and publishing->>'state' = 'preparing' and coalesce(publishing->>'error', '') = '' and publish_on <= current_date + 2
    group by brand_id`) as { brand_id: string; n: number }[];
  for (const s of stuck) {
    await notify(s.brand_id, {
      kind: "gap", dedupe: `prep:${s.brand_id}:${new Date().toISOString().slice(0, 10)}`,
      title: s.n === 1 ? "An approved post isn't ready to go out yet" : `${s.n} approved posts aren't ready to go out yet`,
      body: "Open Buzzbite for a minute (in Chrome or Safari) to finish getting them ready, and they'll be scheduled.",
      link: `/b/${s.brand_id}`,
    });
  }
  await sendDigests();

  // Results: read the latest numbers for every brand with connected accounts.
  const social = (await client()`select id as brand_id, workspace_id from brands where social->>'profileId' is not null`) as Owner[];
  for (const o of social) {
    try {
      await runAsWorkspace(o.workspace_id, async () => {
        const brand = await getBrand(o.brand_id);
        if (brand) await syncResults(brand, { force: true });
        // Their posts from before Buzzbite: Zernio keeps syncing history, so check for more.
        if (brand) await maybeLearn(brand).catch((e) => console.error("past posts failed for brand", o.brand_id, e));
      });
    } catch (e) {
      console.error("results sync failed for brand", o.brand_id, e);
    }
  }
  // Jobs that fal never finished: after a day, give up so the post can be retried.
  await client()`
    with stale as (update media set status = 'failed', error = 'The generation did not finish. Try again.'
      where status = 'pending' and created_at < now() - interval '1 day' returning post_id)
    update posts set status = 'review', issue = 'A photo or clip did not finish. Use "Try again" to make it again.', updated_at = now()
    where id in (select post_id from stale) and status = 'making'`;
  await lapsedAccounts().catch((e) => console.error("lapsed account cleanup failed", e));
  await runLifecycle().catch((e) => console.error("lifecycle emails failed", e));
  return { brands: rows.length, pending, synced, failed };
}

export type Health = {
  stuck: { id: string; title: string; brand: string; workspace: string; since: string }[];
  overdue: { id: string; title: string; brand: string; workspace: string; publish_on: string; state: string }[];
  failedMedia7d: number;
  openAlerts: number;
};

/** For the internal team: what needs a look across every workspace. */
export async function health(): Promise<Health> {
  const sql = client();
  const [stuck, overdue, failed, alerts] = await Promise.all([
    sql`select p.id, p.title, b.name as brand, w.name as workspace, p.updated_at as since from posts p join brands b on b.id = p.brand_id join workspaces w on w.id = b.workspace_id
        where p.status = 'making' and p.updated_at < now() - interval '1 hour' order by p.updated_at limit 50`,
    sql`select p.id, p.title, b.name as brand, w.name as workspace, p.publish_on, p.publishing->>'state' as state from posts p join brands b on b.id = p.brand_id join workspaces w on w.id = b.workspace_id
        where p.publishing->>'state' in ('scheduled', 'publishing') and p.publish_on < current_date order by p.publish_on limit 50`,
    sql`select count(*)::int as n from media where status = 'failed' and created_at > now() - interval '7 days'`,
    sql`select count(*)::int as n from alerts where resolved_at is null`,
  ]);
  const d = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
  return {
    stuck: stuck.map((r) => ({ id: r.id as string, title: r.title as string, brand: r.brand as string, workspace: r.workspace as string, since: d(r.since) })),
    overdue: overdue.map((r) => ({ id: r.id as string, title: r.title as string, brand: r.brand as string, workspace: r.workspace as string, publish_on: d(r.publish_on).slice(0, 10), state: r.state as string })),
    failedMedia7d: Number((failed[0] as { n: number }).n),
    openAlerts: Number((alerts[0] as { n: number }).n),
  };
}

const GRACE_DAYS = 7;

/**
 * Connected social accounts cost us every month (Zernio charges per account), so a workspace whose
 * trial ended without a plan, or whose plan was cancelled, is warned and then, after a week's grace,
 * its accounts are disconnected. Choosing a plan any time before then keeps them; reconnecting later
 * takes a minute.
 */
export async function lapsedAccounts(): Promise<{ warned: number; disconnected: number }> {
  const rows = (await client()`
    select w.id, w.name, coalesce(w.trial_ends_at, now()) as ended, w.plan, w.plan_status, w.billing
    from workspaces w
    where w.plan not in ('internal', 'free')
      and ((w.plan = 'trial' and w.trial_ends_at < now()) or w.plan_status in ('canceled', 'past_due'))
      and exists (select 1 from brands b where b.workspace_id = w.id
        and (jsonb_array_length(coalesce(b.social->'accounts', '[]'::jsonb)) > 0 or jsonb_typeof(b.social->'ads') = 'object'))
  `) as { id: string; name: string; ended: string; plan: string; plan_status: string; billing: { currentPeriodEnd?: string } }[];
  let warned = 0, disconnected = 0;
  for (const w of rows) {
    // A cancelled card plan stays active until the end of the period it paid for. A plan whose
    // payments keep failing is treated the same from the end of the last paid period.
    if (w.plan_status === "past_due" && !w.billing?.currentPeriodEnd) continue;
    const ended = new Date(w.plan === "trial" ? w.ended : w.billing?.currentPeriodEnd ?? w.ended);
    if (ended.getTime() > Date.now()) continue;
    const cutoff = new Date(ended.getTime() + GRACE_DAYS * 86400_000);
    const why = w.plan === "trial" ? "Your free trial has ended" : w.plan_status === "past_due" ? "Your payment hasn't gone through" : "Your plan has ended";
    if (Date.now() < cutoff.getTime()) {
      await notifyWorkspace(w.id, {
        kind: "failed", dedupe: `lapse-warn:${ended.toISOString().slice(0, 10)}`, link: "/settings#billing",
        title: `${why}: your accounts will be disconnected on ${cutoff.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`,
        body: `Choose a plan before then to keep Instagram and LinkedIn connected and your posts going out. After that date we disconnect them; you can reconnect any time.`,
      });
      warned++;
      continue;
    }
    const brands = (await client()`select id, social from brands where workspace_id = ${w.id}`) as { id: string; social: { profileId?: string | null; accounts?: { id: string }[]; ads?: { accountId: string } | null } }[];
    for (const b of brands) {
      // Social accounts, and the Facebook connection the brand's ads run from (unless it's one of them).
      const ids = new Set([...(b.social?.accounts ?? []).map((a) => a.id), ...(b.social?.ads?.accountId ? [b.social.ads.accountId] : [])]);
      for (const id of ids) {
        try { await disconnectAccount(id); } catch (e) { console.error("could not disconnect", id, e); }
      }
      await client()`update brands set social = ${JSON.stringify({ ...b.social, accounts: [], ads: null })}::jsonb where id = ${b.id}`;
    }
    await notifyWorkspace(w.id, {
      kind: "failed", dedupe: `lapse-off:${ended.toISOString().slice(0, 10)}`, link: "/settings#billing",
      title: "We've disconnected your social accounts",
      body: `${why}, so Instagram, LinkedIn and your Meta ad account are no longer connected and nothing will be posted. Choose a plan and reconnect them in the Brand kit whenever you're ready: your brand, posts and photos are all still here.`,
    });
    disconnected++;
  }
  return { warned, disconnected };
}
