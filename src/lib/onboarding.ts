import "server-only";
import { neon } from "@neondatabase/serverless";
import { isComplimentary, type PlanId } from "./plans";

// The onboarding funnel: where sign-ups came from and how far each one got.

const sql = () => neon(process.env.DATABASE_URL!);

/** Setup screens, in order. Recorded the first time a workspace reaches each. */
export const SETUP_STEPS = ["setup", "learned", "look", "connect", "days", "first-posts"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export type Step = SetupStep | "asked";

/** Records the first time a workspace reached a step. Never throws: tracking must not break the app. */
export async function noteStep(workspaceId: string, step: Step): Promise<void> {
  await sql()`insert into onboarding_steps (workspace_id, step) values (${workspaceId}, ${step}) on conflict do nothing`.catch((e) => console.error("noteStep", e));
}

/** Turns what the sign-up link carried into a short label: chatgpt-ad, google, linkedin.com… */
export function cleanSource(raw: string): string {
  const s = raw.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[^a-z0-9._\-/]/g, "").slice(0, 40);
  // A visit from a network's own site or app counts the same as its tagged link.
  const host = s.split("/")[0];
  for (const [name, re] of NETWORKS) if (re.test(host)) return name;
  return s;
}
const NETWORKS: [string, RegExp][] = [
  ["instagram", /(^|\.)instagram\.com$/],
  ["tiktok", /(^|\.)tiktok\.com$/],
  ["linkedin", /(^|\.)(linkedin\.com|lnkd\.in)$/],
  ["facebook", /(^|\.)(facebook\.com|fb\.com|fb\.me)$/],
  ["x", /(^|\.)(x\.com|twitter\.com|t\.co)$/],
  ["youtube", /(^|\.)(youtube\.com|youtu\.be)$/],
  ["google", /(^|\.)google\.[a-z.]+$/],
];

export async function setSource(workspaceId: string, source: string): Promise<void> {
  const s = cleanSource(source);
  if (s) await sql()`update workspaces set source = ${s} where id = ${workspaceId} and source = ''`.catch(() => undefined);
}

/** The funnel, in order. Each later step implies the ones before it. */
export const FUNNEL: { key: string; label: string; hint: string }[] = [
  { key: "signed", label: "Signed up", hint: "Made an account" },
  { key: "setup", label: "Opened setup", hint: "Saw “Tell us about the business”" },
  { key: "learned", label: "Business read", hint: "We read their website or description" },
  { key: "look", label: "Your look", hint: "Logo and colours screen" },
  { key: "connect", label: "Connect accounts", hint: "Instagram, LinkedIn, TikTok screen" },
  { key: "days", label: "Posting days", hint: "Picked when to post" },
  { key: "first-posts", label: "First posts screen", hint: "Saw “Your first posts”" },
  { key: "asked", label: "Asked for posts", hint: "Clicked to make their first posts" },
  { key: "ready", label: "Posts ready", hint: "At least one post finished" },
  { key: "approved", label: "Approved a post", hint: "Approved or posted one" },
  { key: "posted", label: "Published", hint: "A post went out" },
  { key: "paying", label: "Paying", hint: "On a paid plan" },
];

export type Signup = {
  id: string; name: string; country: string | null; source: string; created_at: string; plan: PlanId; plan_status: string;
  reached: number;          // index into FUNNEL of the furthest step
  lastAt: string;           // when they reached it
  accounts: number; posts: number;
};

/** Every non-internal workspace that signed up since `from`, with how far it got. */
export async function signups(from: Date | null): Promise<Signup[]> {
  const rows = (await sql()`
    select w.id, w.name, w.country, w.created_at, w.plan, w.plan_status,
      coalesce(nullif(w.source, ''), case when exists (select 1 from prospects pr where pr.claimed_workspace_id = w.id) then 'free-posts' else '' end) as source,
      coalesce((select jsonb_object_agg(o.step, o.at) from onboarding_steps o where o.workspace_id = w.id), '{}'::jsonb) as steps,
      (select min(b.created_at) from brands b where b.workspace_id = w.id) as brand_at,
      (select coalesce(sum(jsonb_array_length(coalesce(b.social->'accounts', '[]'::jsonb))), 0)::int from brands b where b.workspace_id = w.id) as accounts,
      (select count(*)::int from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id) as posts,
      (select min(p.created_at) from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id) as asked_at,
      (select min(p.updated_at) from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id and p.status <> 'making') as ready_at,
      (select min(p.updated_at) from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id and p.status in ('approved', 'posted')) as approved_at,
      (select min(p.updated_at) from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id and p.status = 'posted') as posted_at
    from workspaces w
    where w.created_at >= ${(from ?? new Date(0)).toISOString()}
    order by w.created_at desc`) as {
      id: string; name: string; country: string | null; created_at: string; plan: PlanId; plan_status: string; source: string;
      steps: Record<string, string>; brand_at: string | null; accounts: number; posts: number;
      asked_at: string | null; ready_at: string | null; approved_at: string | null; posted_at: string | null;
    }[];
  return rows.filter((r) => !isComplimentary(r.plan)).map((r) => {
    const at: Record<string, string | null | undefined> = {
      signed: r.created_at, ...r.steps,
      learned: r.steps.learned ?? r.brand_at, asked: r.steps.asked ?? r.asked_at,
      ready: r.ready_at, approved: r.approved_at, posted: r.posted_at,
      paying: r.plan !== "trial" && r.plan_status === "active" ? r.created_at : null,
    };
    let reached = 0;
    FUNNEL.forEach((s, i) => { if (at[s.key]) reached = i; });
    const lastAt = at[FUNNEL[reached].key] ?? r.created_at;
    return { id: r.id, name: r.name, country: r.country, source: r.source, created_at: r.created_at, plan: r.plan, plan_status: r.plan_status,
      reached, lastAt: new Date(lastAt).toISOString(), accounts: r.accounts, posts: r.posts };
  });
}
