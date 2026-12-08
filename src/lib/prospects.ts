import "server-only";
import { randomBytes } from "crypto";
import { after } from "next/server";
import { neon } from "@neondatabase/serverless";
import { runAsWorkspace } from "./accounts";
import { TOO_CLOSE, closestLook, draftBrandProfile, planPack, suggestLook, type PackRole, type PostDraft } from "./ai";
import { appUrl } from "./alerts";
import { drawScenes } from "./explainers";
import { createBrand, getBrand, listPostsByStatus, recentLooks, updateBrand } from "./db";
import { sendTo } from "./lifecycle";
import { notifyWorkspace } from "./notify";
import { advance, postingDates, savePost, withSeries } from "./pipeline";
import { getSetting, setSetting } from "./settings";
import { SiteError, describeSite, readWebsite, type SiteImport } from "./siteImport";
import { TEMPLATES, isVideoPost, type Brand, type BrandProfile, type Post, type PostSpec } from "./types";

// Free-post packs: three sample posts for a business that hasn't signed up yet. They're made in
// Buzzbite's own (internal) workspace from the business's website, shown on a private page
// (/p/<token>), and move to the business's own workspace when they sign up from that page.

const sql = () => neon(process.env.DATABASE_URL!);

export type ProspectStatus = "new" | "making" | "ready" | "sent" | "claimed" | "failed";
export type Prospect = {
  id: string; token: string; lead_id: string | null; email: string; name: string; company: string;
  website: string; domain: string; source: string; note: string; brand_id: string | null;
  status: ProspectStatus; error: string | null; created_at: string; making_at: string | null;
  made_at: string | null; sent_at: string | null; viewed_at: string | null; claimed_at: string | null;
  claimed_workspace_id: string | null;
};

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
function toProspect(r: Record<string, unknown>): Prospect {
  return {
    ...(r as unknown as Prospect),
    created_at: iso(r.created_at)!, making_at: iso(r.making_at), made_at: iso(r.made_at), sent_at: iso(r.sent_at),
    viewed_at: iso(r.viewed_at), claimed_at: iso(r.claimed_at),
  };
}

/** Packs made automatically from website sign-ups per day, so a flood of sign-ups can't run up AI costs. */
export const DAILY_AUTO_PACKS = 25;
const AUTO_SEND_KEY = "freePosts.autoSend";

export const packUrl = (token: string) => `${appUrl()}/p/${token}`;

/** "https://www.Example.co.uk/about" → "example.co.uk". */
export function domainOf(website: string): string {
  const w = website.trim().toLowerCase();
  if (!w) return "";
  try {
    return new URL(/^https?:\/\//.test(w) ? w : `https://${w}`).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export async function autoSend(): Promise<boolean> {
  return (await getSetting<boolean>(AUTO_SEND_KEY)) === true;
}
export async function setAutoSend(on: boolean): Promise<void> {
  await setSetting(AUTO_SEND_KEY, on);
}

/** Buzzbite's own workspace, where packs are made until someone claims them. */
async function internalWorkspaceId(): Promise<string> {
  const rows = await sql()`select id from workspaces where plan = 'internal' order by created_at limit 1`;
  if (!rows[0]) throw new Error("There's no internal workspace to make free posts in.");
  return rows[0].id as string;
}

// ---------- reading and writing ----------
export async function listProspects(): Promise<Prospect[]> {
  return (await sql()`select * from prospects order by created_at desc limit 300`).map(toProspect);
}
export async function getProspect(id: string): Promise<Prospect | null> {
  const rows = await sql()`select * from prospects where id = ${id}`;
  return rows[0] ? toProspect(rows[0]) : null;
}
export async function getProspectByToken(token: string): Promise<Prospect | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const rows = await sql()`select * from prospects where token = ${token}`;
  return rows[0] ? toProspect(rows[0]) : null;
}

/**
 * Adds a prospect. One per website: if the website already has one, that one comes back with
 * `existed` set, so the same practice can't ask for (and cost) a second pack.
 */
export async function createProspect(p: { email: string; name?: string; company?: string; website: string; source: string; note?: string; leadId?: string | null }): Promise<{ prospect: Prospect; existed: boolean }> {
  const domain = domainOf(p.website);
  const token = randomBytes(18).toString("base64url");
  const rows = await sql()`insert into prospects (token, lead_id, email, name, company, website, domain, source, note)
    values (${token}, ${p.leadId ?? null}, ${p.email.trim().toLowerCase()}, ${p.name ?? ""}, ${p.company ?? ""}, ${p.website.trim()}, ${domain}, ${p.source}, ${p.note ?? ""})
    on conflict (domain) where domain <> '' do nothing returning *`;
  if (rows[0]) return { prospect: toProspect(rows[0]), existed: false };
  const existing = await sql()`select * from prospects where domain = ${domain}`;
  return { prospect: toProspect(existing[0]), existed: true };
}

/** How many packs were started automatically from website sign-ups in the last 24 hours. */
export async function autoPacksToday(): Promise<number> {
  const rows = await sql()`select count(*)::int as n from prospects where source <> 'admin' and created_at > now() - interval '1 day' and status <> 'new'`;
  return (rows[0]?.n as number) ?? 0;
}

// ---------- making a pack ----------
/** A pack shows the range: a carousel, a still graphic, a photo post and an animated explainer, in a different order each time. */
const PACK_ROLES: PackRole[] = ["graphic", "carousel", "photo", "explainer"];
const shuffled = <T,>(a: T[]): T[] => a.map((v) => [Math.random(), v] as const).sort((x, y) => x[0] - y[0]).map(([, v]) => v);
/** The background job runs inside a 300-second function: stop starting new work well before that. */
const BUDGET_MS = 250_000;

const todayLong = () => new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const daysFromNow = (n: number) => isoDay(new Date(Date.now() + n * 86400_000));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A readable name from the site when the form didn't give one: the home page title, else the domain. */
function siteName(site: SiteImport, domain: string): string {
  const title = site.pages[0]?.title?.split(/\s[|\-–—:]\s/)[0]?.trim();
  if (title && title.length >= 2 && title.length <= 60 && !/^home$/i.test(title)) return title;
  const base = domain.split(".")[0] ?? domain;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/** A big figure about the business itself (years, founding, headcounts) says nothing to its customers. */
const CREDENTIAL = /\b(years?|yrs|decades?|since|established|founded|est\.|experience|clients|customers served|staff|team members|offices|branches)\b/i;

/** Headlines and designs of the latest packs for other businesses, so the next one doesn't repeat them. */
async function otherPacks(brandId: string): Promise<{ template: string; headline: string }[]> {
  const rows = await sql()`select p.spec->>'template' as template, p.spec->>'headline' as headline from posts p
    join prospects pr on pr.brand_id = p.brand_id
    where p.brand_id <> ${brandId} and p.created_at > now() - interval '60 days'
    order by p.created_at desc limit 24`;
  return rows.map((r) => ({ template: String(r.template ?? ""), headline: String(r.headline ?? "") }));
}

const NOT_PHOTO = new Set(["video", "reel", "motion", "carousel", "explainer"]);
/** Why a drafted post doesn't do its job in the pack, or null when it's fine. */
function draftProblem(role: PackRole, d: PostDraft): string | null {
  if (!d.instagram.trim() || !d.linkedin.trim()) return "captions missing";
  const t = d.spec.template;
  if (role === "carousel" && (t !== "carousel" || d.spec.slides.length < 4)) return "carousel needs at least 4 slides";
  if (role === "explainer" && (t !== "explainer" || !d.spec.explainerBrief.trim())) return "not an explainer";
  if (role === "photo" && (!TEMPLATES[t]?.usesPhoto || NOT_PHOTO.has(t) || !d.spec.imagePrompt.trim())) return "not a photo post";
  if (role === "graphic" && (isVideoPost(d.spec as unknown as PostSpec) || t === "carousel")) return "not a still graphic";
  if (d.spec.big?.trim() && CREDENTIAL.test([d.spec.big, d.spec.bigLabel, d.spec.headline, d.spec.sub, d.spec.kicker].join(" "))) return "headline is a credential, not a point for the customer";
  return null;
}

/** Still graphics stay still; nothing in a pack talks. */
const calm = (d: PostDraft): PostDraft => ({ ...d, spec: { ...d.spec, talk: false, animated: d.spec.template === "explainer" ? d.spec.animated : false } });

async function fail(id: string, error: string) {
  await sql()`update prospects set status = 'failed', error = ${error.slice(0, 500)} where id = ${id}`;
}

/**
 * Reads the prospect's website, sets up their brand kit and makes 4 posts (see PACK_ROLES), in the
 * internal workspace. Each draft is checked; a post that's incomplete is written again (twice at most).
 * Takes 2 to 4 minutes. Making again keeps the brand kit (and any edits to it) and replaces the posts.
 * With auto-send on, the pack is emailed as soon as it's ready. With keepExplainer, a remake keeps the
 * explainer it already has (when it came out right) and makes the other three again.
 * A brand whose look shares too many settings with another brand's gets a new look first.
 */
export async function makePack(id: string, opts: { keepExplainer?: boolean } = {}): Promise<void> {
  const t0 = Date.now();
  // Claim the job, so two clicks (or a click and a sign-up) don't make two packs at once.
  const started = await sql()`update prospects set status = 'making', error = null, making_at = now()
    where id = ${id} and status <> 'claimed' and (status <> 'making' or making_at < now() - interval '10 minutes') returning *`;
  if (!started[0]) return;
  const p = toProspect(started[0]);
  let ws: string;
  try { ws = await internalWorkspaceId(); } catch (e) { return fail(id, e instanceof Error ? e.message : String(e)); }
  let brand: Brand;
  let made = 0;
  try {
    brand = await runAsWorkspace(ws, async () => {
      let b = p.brand_id ? await getBrand(p.brand_id) : null;
      if (!b) {
        if (!p.website) throw new SiteError("There's no website to read.");
        const site = await readWebsite(p.website);
        const name = p.company.trim() || siteName(site, p.domain);
        const profile = { ...(await draftBrandProfile(name, describeSite(site), {}, await recentLooks())), name, website: site.url } as BrandProfile;
        b = await createBrand(profile, site.logo ?? undefined);
        await sql()`update prospects set brand_id = ${b.id} where id = ${id}`;
      }
      // Keep a finished explainer when asked to; every other post is made again.
      const kept = opts.keepExplainer
        ? (await sql()`select id, title, publish_on from posts where brand_id = ${b.id} and spec->>'template' = 'explainer'
            and jsonb_array_length(coalesce(spec->'explainer'->'beats', '[]'::jsonb)) > 0 order by created_at desc limit 1`)[0]
        : undefined;
      await sql()`delete from posts where brand_id = ${b.id} and id <> ${kept ? String(kept.id) : "00000000-0000-0000-0000-000000000000"}::uuid`;
      // Two brands with near-identical looks only differ by colour: pick this one a look of its own.
      const others = await recentLooks(b.id);
      const close = closestLook(b.profile.look, others);
      if (close && close.overlap >= TOO_CLOSE) {
        try {
          const look = await suggestLook(b.profile, close.look, others);
          // A kept explainer is drawn in the old video style, so keep that one setting.
          const next = { ...look, video: kept ? b.profile.look.video : look.video };
          b = (await updateBrand(b.id, { profile: { ...b.profile, look: next } })) ?? b;
          console.log(`free posts: new look for ${b.name} (shared ${close.overlap} settings with another brand)`);
        } catch (e) {
          console.error("free posts: could not pick a new look", e);
        }
      }
      b = await withSeries(b);
      const roles = shuffled(PACK_ROLES.filter((r) => !(kept && r === "explainer")));
      const keptDay = kept?.publish_on ? (kept.publish_on instanceof Date ? kept.publish_on.toISOString() : String(kept.publish_on)).slice(0, 10) : null;
      const dates = postingDates(b, daysFromNow(7), daysFromNow(35)).filter((d) => d !== keptDay);
      let todo = roles.map((role, i) => ({ role, date: dates[i] ?? daysFromNow(7 + i * 2) }));
      const titles: string[] = kept ? [String(kept.title)] : [];
      const recent = await otherPacks(b.id);
      for (let attempt = 0; attempt < 3 && todo.length && (attempt === 0 || Date.now() - t0 < 150_000); attempt++) {
        const drafts = await planPack(b.profile, todo, { today: todayLong(), avoid: titles, otherPacks: recent }).catch((e) => {
          console.error("free posts: planning failed", e);
          return [];
        });
        const left: typeof todo = [];
        for (const [i, slot] of todo.entries()) {
          // Match by date; if the dates came back wrong, fall back to the order the slots were asked in.
          const d = drafts.find((x) => x.date === slot.date) ?? drafts[i];
          const problem = d ? draftProblem(slot.role, d) : "missing";
          if (problem) { console.log(`free posts: ${slot.role} redo (${problem})`); left.push(slot); continue; }
          const post = await savePost(b, calm({ ...d!, date: slot.date } as PostDraft), slot.date);
          // An explainer whose script couldn't be written isn't worth showing: write it again.
          if (slot.role === "explainer" && !post.spec.explainer.beats.length) {
            await sql()`delete from posts where id = ${post.id}`;
            left.push(slot);
            continue;
          }
          titles.push(d!.title);
          made++;
        }
        todo = left;
      }
      if (kept) made++;
      if (made < 3) throw new Error(`Only ${made} of ${PACK_ROLES.length} posts came out right. Try again.`);
      // Photos and the explainer's voice are made in the background; wait while there's time.
      while (Date.now() - t0 < BUDGET_MS) {
        if (!(await advance(b)).pending) break;
        await sleep(6000);
      }
      return b;
    });
  } catch (e) {
    console.error("free posts failed", e);
    return fail(id, e instanceof SiteError ? `Couldn't read the website: ${e.message}` : e instanceof Error ? e.message : String(e));
  }
  await sql()`update prospects set status = 'ready', made_at = now() where id = ${id}`;
  const note = made < PACK_ROLES.length ? ` (${made} of ${PACK_ROLES.length} posts: one couldn't be made)` : "";
  await notifyWorkspace(ws, { kind: "review", title: `Free posts ready for ${brand.name}${note}`, body: (await autoSend()) ? "Emailed to them automatically." : "Check them, then send them from Admin → Free posts.", link: "/admin/prospects" });
  if (await autoSend()) await sendPack(id);
}

// ---------- sending and viewing ----------
export async function sendPack(id: string): Promise<{ ok: boolean; error?: string }> {
  const p = await getProspect(id);
  if (!p) return { ok: false, error: "No such prospect." };
  if (p.status !== "ready" && p.status !== "sent") return { ok: false, error: "The posts aren't ready yet." };
  const first = p.name.trim().split(/\s+/)[0] ?? "";
  const who = p.company || p.domain || "your business";
  const ok = await sendTo(p.email, {
    subject: `Your free posts for ${who} are ready`,
    preheader: "Made from your website, in your colours and voice. Have a look.",
    kicker: "Your free posts",
    heading: first ? `${first}, your posts` : "Your posts", accent: "are ready.",
    paras: [
      `We read ${p.domain || "your website"} and made posts in your colours and voice, including a short explainer video: the kind of thing Buzzbite would post for you every week.`,
      "If you like them, schedule them free from the same page. They come with you, ready to approve and post.",
    ],
    button: { label: "See your posts", url: packUrl(p.token) },
    after: ["Something not quite right? Reply and tell us, and we'll fix it."],
  });
  if (!ok) return { ok: false, error: "The email couldn't be sent. Check email in Admin → Settings." };
  await sql()`update prospects set status = 'sent', sent_at = now() where id = ${id} and status in ('ready', 'sent')`;
  return { ok: true };
}

export type Pack = { prospect: Prospect; brand: Brand; posts: Post[] };

/**
 * The pack behind a private link, or null. The first visit is noted (and you're told). Photos still
 * being made are checked on, so a pack sent before they finished fills in.
 */
export async function loadPack(token: string, opts: { countView?: boolean } = {}): Promise<Pack | null> {
  const p = await getProspectByToken(token);
  if (!p?.brand_id || (p.status !== "ready" && p.status !== "sent")) return null;
  const ws = await internalWorkspaceId();
  const out = await runAsWorkspace(ws, async () => {
    const brand = await getBrand(p.brand_id!);
    if (!brand) return null;
    let posts = await listPostsByStatus(brand.id, ["making", "review", "approved", "posted"]);
    if (posts.some((x) => x.status === "making")) {
      await advance(brand).catch(() => undefined);
      posts = await listPostsByStatus(brand.id, ["making", "review", "approved", "posted"]);
    }
    return { prospect: p, brand, posts };
  });
  // Packs made before explainers had drawn scenes: draw them now, in the background, once.
  const bare = out?.posts.filter((x) => x.spec.template === "explainer" && x.spec.explainer.beats.length && !(x.spec.explainerScenes ?? []).some(Boolean)) ?? [];
  for (const post of bare) {
    const key = `scenes.drawing.${post.id}`;
    const since = Number(await getSetting(key).catch(() => null)) || 0;
    if (Date.now() - since < 15 * 60_000) continue;
    await setSetting(key, String(Date.now()));
    const job = () => runAsWorkspace(ws, () => drawScenes(out!.brand, post.id)).catch((e) => console.error("pack scenes failed:", e));
    try { after(job); } catch { void job(); }
  }
  if (out && opts.countView && !p.viewed_at) {
    await sql()`update prospects set viewed_at = now() where id = ${p.id} and viewed_at is null`;
    await notifyWorkspace(ws, { kind: "review", title: `${p.company || p.domain} opened their free posts`, link: "/admin/prospects", dedupe: `prospect-view-${p.id}` });
  }
  return out;
}

/** A pack that can still be claimed at sign-up (made, not yet claimed). */
export async function claimable(token: string): Promise<Prospect | null> {
  const p = await getProspectByToken(token);
  return p?.brand_id && (p.status === "ready" || p.status === "sent") ? p : null;
}

/**
 * Moves the pack's brand and posts into the new workspace and re-dates the posts to its next
 * posting days. Returns the brand id, or null if the pack was already claimed.
 */
export async function claimPack(token: string, workspaceId: string): Promise<string | null> {
  const rows = await sql()`update prospects set status = 'claimed', claimed_at = now(), claimed_workspace_id = ${workspaceId}
    where token = ${token} and status in ('ready', 'sent') and brand_id is not null returning brand_id`;
  const brandId = rows[0]?.brand_id as string | undefined;
  if (!brandId) return null;
  await sql()`update brands set workspace_id = ${workspaceId} where id = ${brandId}`;
  // Buzzbite's own notes about the brand stay behind.
  await sql()`delete from notifications where brand_id = ${brandId}`;
  await sql()`delete from alerts where brand_id = ${brandId}`;
  await runAsWorkspace(workspaceId, async () => {
    const brand = await getBrand(brandId);
    if (!brand) return;
    const posts = await listPostsByStatus(brandId, ["making", "review"]);
    const dates = postingDates(brand, daysFromNow(1), daysFromNow(30));
    for (let i = 0; i < posts.length && i < dates.length; i++) {
      await sql()`update posts set publish_on = ${dates[i]} where id = ${posts[i].id}`;
    }
  });
  return brandId;
}
