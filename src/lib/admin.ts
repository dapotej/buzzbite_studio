import "server-only";
import { neon } from "@neondatabase/serverless";
import { PLANS, currencyForCountry, isComplimentary, monthlyBudgetUsd, providerForCountry, withExtraBrands, type PlanId } from "./plans";

// The admin portal's reads: every workspace, its people, plan, usage and money. Internal only:
// callers check that the signed-in workspace is Buzzbite's own.

const sql = () => neon(process.env.DATABASE_URL!);

export type WorkspaceRow = {
  id: string; name: string; plan: PlanId; plan_status: string; country: string | null; created_at: string; trial_ends_at: string | null;
  billing: { provider?: string; currentPeriodEnd?: string; cancelAtPeriodEnd?: boolean; extraBrands?: number; customerId?: string; subscriptionId?: string };
  promo: string | null; owner_name: string | null; owner_email: string | null; members: number; brands: number; accounts: number;
  posts_month: number; posts_total: number; approved_total: number; ai_month: number; last_seen: string | null;
};

export async function listWorkspaces(): Promise<WorkspaceRow[]> {
  return (await sql()`
    select w.id, w.name, w.plan, w.plan_status, w.country, w.created_at, w.trial_ends_at, w.billing, w.promo,
      (select u.name from workspace_members m join users u on u.id = m.user_id where m.workspace_id = w.id and m.role = 'owner' order by m.created_at limit 1) as owner_name,
      (select u.email from workspace_members m join users u on u.id = m.user_id where m.workspace_id = w.id and m.role = 'owner' order by m.created_at limit 1) as owner_email,
      (select count(*)::int from workspace_members m where m.workspace_id = w.id) as members,
      (select count(*)::int from brands b where b.workspace_id = w.id) as brands,
      (select coalesce(sum(jsonb_array_length(coalesce(b.social->'accounts', '[]'::jsonb))), 0)::int from brands b where b.workspace_id = w.id) as accounts,
      (select count(*)::int from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id and p.created_at >= date_trunc('month', now())) as posts_month,
      (select count(*)::int from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id) as posts_total,
      (select count(*)::int from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id and p.status in ('approved', 'posted')) as approved_total,
      (select coalesce(sum(cost_usd), 0)::float from usage_events e where e.workspace_id = w.id and e.created_at >= date_trunc('month', now())) as ai_month,
      (select max(u.last_seen_at) from workspace_members m join users u on u.id = m.user_id where m.workspace_id = w.id) as last_seen
    from workspaces w order by w.created_at desc`) as WorkspaceRow[];
}

/** What a paying workspace brings in each month, in US dollars (0 for trials and complimentary). */
export function monthlyUsd(w: Pick<WorkspaceRow, "plan" | "plan_status" | "country" | "billing">): number {
  if (isComplimentary(w.plan) || w.plan === "trial" || w.plan_status === "canceled") return 0;
  const plan = withExtraBrands(w.plan, w.billing.extraBrands ?? 0);
  return monthlyBudgetUsd(plan, currencyForCountry(w.country, (w.billing.provider as "stripe" | "paystack") ?? providerForCountry(w.country))) ?? 0;
}

export type Stage = "trial" | "trial ended" | "paying" | "past due" | "cancelled" | "complimentary" | "internal";
export function stageOf(w: Pick<WorkspaceRow, "plan" | "plan_status" | "trial_ends_at">): Stage {
  if (w.plan === "internal") return "internal";
  if (isComplimentary(w.plan)) return "complimentary";
  if (w.plan === "trial") return w.trial_ends_at && new Date(w.trial_ends_at) < new Date() ? "trial ended" : "trial";
  if (w.plan_status === "past_due") return "past due";
  if (w.plan_status === "canceled") return "cancelled";
  return "paying";
}

export async function overview(rows: WorkspaceRow[]) {
  const since = (days: number) => rows.filter((w) => !isComplimentary(w.plan) && Date.now() - new Date(w.created_at).getTime() < days * 86400_000).length;
  const by = (s: Stage) => rows.filter((w) => stageOf(w) === s).length;
  const paying = rows.filter((w) => stageOf(w) === "paying" || stageOf(w) === "past due");
  const mrr = paying.reduce((n, w) => n + monthlyUsd(w), 0);
  const endedOrPaid = by("trial ended") + paying.length + by("cancelled");
  const plans = (["starter", "growth", "agency"] as PlanId[]).map((p) => ({ plan: PLANS[p].name, count: paying.filter((w) => w.plan === p).length }));
  const aiMonth = rows.reduce((n, w) => n + Number(w.ai_month), 0);
  const [{ users }] = (await sql()`select count(*)::int as users from users`) as { users: number }[];
  return {
    users, workspaces: rows.filter((w) => !isComplimentary(w.plan)).length, signups7: since(7), signups30: since(30),
    trials: by("trial"), trialsEnded: by("trial ended"), paying: paying.length, pastDue: by("past due"), cancelled: by("cancelled"),
    conversion: endedOrPaid ? (paying.length + by("cancelled")) / endedOrPaid : null, mrr, plans, aiMonth,
  };
}

export async function workspaceDetail(id: string) {
  const db = sql();
  const [members, brands, emails, posts, usage] = await Promise.all([
    db`select u.id, u.name, u.email, m.role, m.created_at, u.last_seen_at, u.emails_off from workspace_members m join users u on u.id = m.user_id where m.workspace_id = ${id} order by m.role desc, m.created_at`,
    db`select b.id, b.name, b.created_at, nullif(trim(b.profile->>'website'), '') as website, coalesce(b.social->'accounts', '[]'::jsonb) as accounts,
         (select count(*)::int from posts p where p.brand_id = b.id) as posts,
         (select count(*)::int from posts p where p.brand_id = b.id and p.status = 'posted') as posted
       from brands b where b.workspace_id = ${id} order by b.created_at`,
    db`select key, sent_at from email_log where workspace_id = ${id} order by sent_at desc limit 30`,
    db`select p.id, p.title, p.status, p.publish_on, p.spec->>'template' as template, p.created_at, b.name as brand
       from posts p join brands b on b.id = p.brand_id where b.workspace_id = ${id} order by p.created_at desc limit 15`,
    db`select coalesce(nullif(action, ''), provider) as kind, count(*)::int as n, coalesce(sum(cost_usd), 0)::float as cost from usage_events
       where workspace_id = ${id} and created_at >= date_trunc('month', now()) group by 1 order by cost desc`,
  ]);
  return { members, brands, emails, posts, usage } as {
    members: { id: string; name: string; email: string; role: string; created_at: string; last_seen_at: string | null; emails_off: boolean }[];
    brands: { id: string; name: string; created_at: string; website: string | null; accounts: { platform: string; username?: string; name?: string }[]; posts: number; posted: number }[];
    emails: { key: string; sent_at: string }[];
    posts: { id: string; title: string; status: string; publish_on: string | null; template: string; created_at: string; brand: string }[];
    usage: { kind: string; n: number; cost: number }[];
  };
}

/** Admin actions on a workspace. */
export async function extendTrial(id: string, days: number): Promise<void> {
  await sql()`update workspaces set trial_ends_at = greatest(coalesce(trial_ends_at, now()), now()) + make_interval(days => ${days}), plan_status = 'trialing'
    where id = ${id} and plan = 'trial'`;
}
export async function setComplimentary(id: string, on: boolean): Promise<void> {
  if (on) await sql()`update workspaces set plan = 'free', plan_status = 'active' where id = ${id} and plan not in ('internal')`;
  else await sql()`update workspaces set plan = 'trial', plan_status = 'trialing', trial_ends_at = greatest(coalesce(trial_ends_at, now()), now() + interval '7 days') where id = ${id} and plan = 'free'`;
}

// ---------- Operations ----------
export async function opsCounts(): Promise<{ issues: number }> {
  const [r] = (await sql()`select
    (select count(*)::int from alerts where resolved_at is null) +
    (select count(*)::int from posts where status = 'making' and updated_at < now() - interval '1 hour') +
    (select count(*)::int from posts where publishing->>'state' in ('scheduled', 'publishing') and publish_on < current_date) +
    (select count(*)::int from workspaces where plan_status = 'past_due') as issues`) as { issues: number }[];
  return { issues: Number(r?.issues ?? 0) };
}

export async function openAlerts() {
  return (await sql()`select a.id, a.kind, a.message, a.created_at, b.name as brand, w.name as workspace, w.id as workspace_id, p.title as post
    from alerts a join brands b on b.id = a.brand_id join workspaces w on w.id = a.workspace_id left join posts p on p.id = a.post_id
    where a.resolved_at is null order by a.created_at desc limit 100`) as { id: string; kind: string; message: string; created_at: string; brand: string; workspace: string; workspace_id: string; post: string | null }[];
}

export async function recentFailures(from: Date, to: Date) {
  return (await sql()`select m.id, m.kind, m.role, m.error, m.fal_endpoint, m.created_at, b.name as brand, w.name as workspace
    from media m join brands b on b.id = m.brand_id join workspaces w on w.id = b.workspace_id
    where m.status = 'failed' and m.created_at >= ${from.toISOString()} and m.created_at < ${to.toISOString()} order by m.created_at desc limit 100`) as { id: string; kind: string; role: string | null; error: string | null; fal_endpoint: string | null; created_at: string; brand: string; workspace: string }[];
}

/** Sign-ups per day for the last `days` days (oldest first), not counting complimentary ones. */
export async function signupsByDay(days = 30): Promise<{ day: string; n: number }[]> {
  const rows = (await sql()`select to_char(d, 'YYYY-MM-DD') as day,
      (select count(*)::int from workspaces w where w.plan not in ('internal', 'free') and w.created_at >= d and w.created_at < d + interval '1 day') as n
    from generate_series(current_date - (${days - 1})::int, current_date, interval '1 day') d order by d`) as { day: string; n: number }[];
  return rows.map((r) => ({ day: r.day, n: Number(r.n) }));
}

export async function trialsEndingSoon() {
  return (await sql()`select w.id, w.name, w.trial_ends_at,
      (select count(*)::int from brands b where b.workspace_id = w.id) as brands,
      (select coalesce(sum(jsonb_array_length(coalesce(b.social->'accounts', '[]'::jsonb))), 0)::int from brands b where b.workspace_id = w.id) as accounts
    from workspaces w where w.plan = 'trial' and w.trial_ends_at between now() and now() + interval '4 days' order by w.trial_ends_at`) as { id: string; name: string; trial_ends_at: string; brands: number; accounts: number }[];
}

// ---------- Emails ----------
export async function emailStats() {
  return (await sql()`select regexp_replace(key, ':.*$', '') as email, count(*)::int as sent, max(sent_at) as last_sent,
      count(*) filter (where sent_at > now() - interval '30 days')::int as last30
    from email_log group by 1 order by sent desc`) as { email: string; sent: number; last_sent: string; last30: number }[];
}
export async function unsubscribedCount(): Promise<number> {
  const [r] = (await sql()`select count(*)::int as n from users where emails_off`) as { n: number }[];
  return Number(r?.n ?? 0);
}

// ---------- Money over a date range ----------
export type Economics = {
  workspace_id: string; workspace: string; plan: string; country: string | null; extra_brands: number; plan_status: string; billing: WorkspaceRow["billing"];
  ai: number; claude: number; media: number; accounts: number; made: number; approved: number; published: number;
};

/** Per workspace between two dates: AI cost (Claude and photo/video/sound) and the posts made, approved and published. */
export async function economicsBetween(from: Date, to: Date): Promise<Economics[]> {
  const f = from.toISOString(), t = to.toISOString();
  return (await sql()`
    select w.id as workspace_id, w.name as workspace, w.plan, w.plan_status, w.billing, w.country, coalesce((w.billing->>'extraBrands')::int, 0) as extra_brands,
      (select coalesce(sum(cost_usd), 0)::float from usage_events u where u.workspace_id = w.id and u.created_at >= ${f} and u.created_at < ${t}) as ai,
      (select coalesce(sum(cost_usd), 0)::float from usage_events u where u.workspace_id = w.id and u.provider = 'anthropic' and u.created_at >= ${f} and u.created_at < ${t}) as claude,
      (select coalesce(sum(cost_usd), 0)::float from usage_events u where u.workspace_id = w.id and u.provider <> 'anthropic' and u.created_at >= ${f} and u.created_at < ${t}) as media,
      (select coalesce(sum(jsonb_array_length(coalesce(b.social->'accounts', '[]'::jsonb))), 0)::int from brands b where b.workspace_id = w.id) as accounts,
      (select count(*)::int from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id and p.created_at >= ${f} and p.created_at < ${t}) as made,
      (select count(*)::int from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id and p.created_at >= ${f} and p.created_at < ${t} and p.status in ('approved', 'posted')) as approved,
      (select count(*)::int from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id and p.created_at >= ${f} and p.created_at < ${t} and p.status = 'posted') as published
    from workspaces w order by ai desc`) as Economics[];
}

/** Where the AI money went between two dates, by what it was for. */
export async function spendByKind(from: Date, to: Date): Promise<{ kind: string; provider: string; jobs: number; cost: number }[]> {
  return ((await sql()`select coalesce(nullif(action, ''), model) as kind, provider, count(*)::int as jobs, coalesce(sum(cost_usd), 0)::float as cost
    from usage_events where created_at >= ${from.toISOString()} and created_at < ${to.toISOString()}
    group by 1, 2 order by cost desc limit 30`) as { kind: string; provider: string; jobs: number; cost: number }[]).map((r) => ({ ...r, cost: Number(r.cost) }));
}

export async function costliestPostsBetween(from: Date, to: Date, limit = 10) {
  return (await sql()`select p.id, p.title, b.name as brand, w.name as workspace, sum(u.cost_usd)::float as cost, count(*)::int as jobs
    from usage_events u join posts p on p.id = u.post_id join brands b on b.id = p.brand_id join workspaces w on w.id = b.workspace_id
    where u.created_at >= ${from.toISOString()} and u.created_at < ${to.toISOString()} group by p.id, b.name, w.name order by cost desc limit ${limit}`) as { id: string; title: string; brand: string; workspace: string; cost: number; jobs: number }[];
}

/** Sign-ups per day between two dates (oldest first), not counting complimentary ones; at most 120 bars. */
export async function signupsBetween(from: Date, to: Date): Promise<{ day: string; n: number }[]> {
  const days = Math.min(120, Math.max(1, Math.ceil((to.getTime() - from.getTime()) / 86400_000)));
  const start = new Date(Math.max(from.getTime(), to.getTime() - days * 86400_000)).toISOString().slice(0, 10);
  const rows = (await sql()`select to_char(d, 'YYYY-MM-DD') as day,
      (select count(*)::int from workspaces w where w.plan not in ('internal', 'free') and w.created_at >= d and w.created_at < d + interval '1 day') as n
    from generate_series(${start}::date, ${to.toISOString().slice(0, 10)}::date, interval '1 day') d order by d`) as { day: string; n: number }[];
  return rows.map((r) => ({ day: r.day, n: Number(r.n) }));
}

export type ConnectionRow = {
  workspace_id: string; workspace: string; plan: string; plan_status: string; trial_ends_at: string | null;
  accounts: number; ads: number; group: "paying" | "trial" | "lapsed" | "ours";
};

/** Connected accounts right now (each costs a Zernio fee), by who they belong to. */
export async function connectionsNow(): Promise<ConnectionRow[]> {
  const rows = (await sql()`
    select w.id as workspace_id, w.name as workspace, w.plan, w.plan_status, w.trial_ends_at,
      coalesce(sum(jsonb_array_length(coalesce(b.social->'accounts', '[]'::jsonb))), 0)::int as accounts,
      count(*) filter (where jsonb_typeof(b.social->'ads') = 'object'
        and not exists (select 1 from jsonb_array_elements(coalesce(b.social->'accounts', '[]'::jsonb)) a where a->>'id' = b.social->'ads'->>'accountId'))::int as ads
    from workspaces w join brands b on b.workspace_id = w.id
    group by w.id
    having coalesce(sum(jsonb_array_length(coalesce(b.social->'accounts', '[]'::jsonb))), 0) > 0 or count(*) filter (where jsonb_typeof(b.social->'ads') = 'object') > 0
    order by 6 desc`) as Omit<ConnectionRow, "group">[];
  return rows.map((r) => ({
    ...r, accounts: Number(r.accounts), ads: Number(r.ads),
    group: r.plan === "internal" || r.plan === "free" ? "ours"
      : r.plan === "trial" ? (r.trial_ends_at && new Date(r.trial_ends_at).getTime() < Date.now() ? "lapsed" : "trial")
      : r.plan_status === "canceled" || r.plan_status === "past_due" ? "lapsed" : "paying",
  }));
}
