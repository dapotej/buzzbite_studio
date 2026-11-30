import "server-only";
import { createHmac } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { appUrl } from "./alerts";
import { emailConfigured, sendEmailDetailed } from "./email";
import { PLANS, currencyForCountry, formatPrice, providerForCountry, type PlanId } from "./plans";

// Lifecycle emails: welcome, onboarding nudges, trial reminders, billing confirmations and invites,
// in one branded template. Every send is logged per workspace and key, so none goes out twice.
// "Nudges" (tips and reminders) carry an unsubscribe link; account and billing emails always send.

const sql = () => neon(process.env.DATABASE_URL!);
// Brand (matches buzzbite.io): near-black ink, purple, violet, lime buttons, lilac-white paper.
const INK = "#0C0A14";
const TEXT = "#17122A";
const MID = "#4A4366";
const DIM = "#8E84AE";
const PURPLE = "#5B26CF";
const VIOLET = "#A88BF0";
const LIME = "#D6FF4F";
const LILAC = "#DED4F5";
const PAPER = "#F7F5FF";
const LINE = "#E4DEF5";
const WORDMARK = "https://buzzbite.io/assets/wordmark-white.png";
const DISPLAY = "'Bricolage Grotesque','Arial Black',Helvetica,Arial,sans-serif";
const BODY = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
export const COMEBACK_CODE = "COMEBACK20";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type Email = {
  subject: string; preheader: string;
  /** Small pill above the headline, e.g. "Welcome". */
  kicker: string;
  /** The headline; `accent` is its second part, shown in violet (as on the website). */
  heading: string; accent?: string;
  paras: string[];
  /** A checklist (e.g. what a plan includes). */
  checks?: string[];
  /** Numbered steps, each with a bold title. */
  steps?: { title: string; text: string }[];
  /** One standout fact: a date, a code, a plan. */
  highlight?: { label: string; value: string };
  button?: { label: string; url: string };
  after?: string[];
  nudge?: boolean;
};

// ---------- template ----------
/** Bold markup in copy: **text**. Everything else is escaped. */
const md = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, `<strong style="color:${TEXT};font-weight:700">$1</strong>`);

export function renderEmail(e: Email, unsubscribeUrl?: string): { html: string; text: string } {
  const p = (s: string) => `<p style="margin:0 0 16px;font-family:${BODY};font-size:16px;line-height:1.6;color:${MID}">${md(s)}</p>`;
  const steps = e.steps?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 20px">${e.steps.map((st, i) => `
        <tr><td valign="top" width="44" style="padding:0 0 14px">
          <div style="width:32px;height:32px;border-radius:16px;background:${LILAC};color:${PURPLE};font-family:${DISPLAY};font-weight:800;font-size:16px;line-height:32px;text-align:center">${i + 1}</div>
        </td><td valign="top" style="padding:4px 0 14px;font-family:${BODY};font-size:16px;line-height:1.55;color:${MID}">
          <strong style="color:${TEXT}">${esc(st.title)}</strong>${st.text ? `<br>${md(st.text)}` : ""}
        </td></tr>`).join("")}</table>`
    : "";
  const checks = e.checks?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px">${e.checks.map((c) => `
        <tr><td valign="top" width="36" style="padding:0 0 10px"><div style="width:24px;height:24px;border-radius:12px;background:${LIME};color:${INK};font-family:${BODY};font-weight:700;font-size:13px;line-height:24px;text-align:center">&#10003;</div></td>
        <td valign="top" style="padding:2px 0 10px;font-family:${BODY};font-size:16px;line-height:1.5;color:${TEXT};font-weight:600">${esc(c)}</td></tr>`).join("")}</table>`
    : "";
  const highlight = e.highlight
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px"><tr><td style="background:${PAPER};border:1px solid ${LINE};border-radius:14px;padding:16px 18px">
        <div style="font-family:${BODY};font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${DIM};font-weight:600">${esc(e.highlight.label)}</div>
        <div style="font-family:${DISPLAY};font-size:24px;font-weight:800;color:${PURPLE};margin-top:4px;letter-spacing:-.01em">${esc(e.highlight.value)}</div>
      </td></tr></table>`
    : "";
  const button = e.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 24px"><tr><td style="border-radius:999px;background:${LIME}">
        <a href="${esc(e.button.url)}" style="display:inline-block;padding:15px 28px;font-family:${BODY};font-size:16px;font-weight:700;color:${INK};text-decoration:none;border-radius:999px">${esc(e.button.label)} &rarr;</a>
      </td></tr></table>`
    : "";
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,800&family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<title>${esc(e.subject)}</title></head>
<body style="margin:0;padding:0;background:${PAPER}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;color:${PAPER}">${esc(e.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER}"><tr><td align="center" style="padding:24px 12px 32px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">
    <tr><td style="background:${INK};border-radius:22px 22px 0 0;padding:28px 30px 34px">
      <img src="${WORDMARK}" width="132" alt="Buzzbite" style="display:block;height:auto;border:0;margin:0 0 30px">
      <span style="display:inline-block;border:1px solid #3A2C66;border-radius:999px;padding:5px 12px;font-family:${BODY};font-size:13px;font-weight:600;color:#ffffff">
        <span style="display:inline-block;width:7px;height:7px;border-radius:4px;background:${LIME};margin-right:7px;vertical-align:1px"></span>${esc(e.kicker)}</span>
      <h1 style="margin:18px 0 0;font-family:${DISPLAY};font-size:34px;line-height:1.05;letter-spacing:-.03em;font-weight:800;color:#ffffff">${esc(e.heading)}${e.accent ? ` <span style="color:${VIOLET}">${esc(e.accent)}</span>` : ""}</h1>
    </td></tr>
    <tr><td style="background:#ffffff;border-radius:0 0 22px 22px;padding:30px 30px 26px;border:1px solid ${LINE};border-top:0">
      ${e.paras.map(p).join("")}${checks}${steps}${highlight}${button}${(e.after ?? []).map(p).join("")}
      <p style="margin:6px 0 0;font-family:${BODY};font-size:16px;line-height:1.6;color:${TEXT};font-weight:600">The Buzzbite team</p>
    </td></tr>
    <tr><td style="padding:20px 8px 0;font-family:${BODY};font-size:12px;line-height:1.7;color:${DIM}">
      <strong style="color:${MID}">Buzzbite</strong> · Your social media. Taken care of. · <a href="https://buzzbite.io" style="color:${PURPLE};text-decoration:none">buzzbite.io</a><br>
      Questions? Just reply to this email.${unsubscribeUrl ? ` · <a href="${esc(unsubscribeUrl)}" style="color:${DIM}">Unsubscribe from tips and reminders</a>` : ""}
    </td></tr>
  </table>
</td></tr></table></body></html>`;
  const plain = (x: string) => x.replace(/\*\*(.+?)\*\*/g, "$1");
  const text = [`${e.heading}${e.accent ? ` ${e.accent}` : ""}`, "", ...e.paras.map(plain).flatMap((x) => [x, ""]),
    ...(e.steps ?? []).flatMap((st, i) => [`${i + 1}. ${st.title}${st.text ? `: ${plain(st.text)}` : ""}`, ""]),
    ...(e.checks ?? []).map((c) => `- ${c}`), ...(e.checks?.length ? [""] : []),
    ...(e.highlight ? [`${e.highlight.label}: ${e.highlight.value}`, ""] : []),
    ...(e.button ? [`${e.button.label}: ${e.button.url}`, ""] : []), ...(e.after ?? []).map(plain).flatMap((x) => [x, ""]),
    "The Buzzbite team", "", "Buzzbite · https://buzzbite.io", ...(unsubscribeUrl ? [`Unsubscribe from tips and reminders: ${unsubscribeUrl}`] : [])].join("\n");
  return { html, text };
}

// ---------- the emails ----------
const app = (path = "/") => `${appUrl()}${path}`;
const planName = (p: PlanId) => PLANS[p]?.name ?? p;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

export const EMAILS = {
  welcome: (name: string): Email => ({
    subject: "Welcome to Buzzbite", preheader: "Three steps and your social media runs itself.",
    kicker: "Welcome to Buzzbite", heading: `Hi${name ? ` ${name.split(" ")[0]}` : ""}, your social media is about to get easy.`, accent: "All you do is approve.",
    paras: ["Buzzbite plans your month, makes on-brand posts and publishes them for you. Here's how to get the most from your 14-day free trial:"],
    steps: [
      { title: "Set up your brand", text: "Add your website, or upload your brand guidelines. Buzzbite learns your voice, colours and what you sell." },
      { title: "Connect Instagram and LinkedIn", text: "Approved posts then go out on their own, at the right time." },
      { title: "Approve your first posts", text: "Want a change? Just ask in plain words, like \"make it shorter\"." },
    ],
    button: { label: "Set up my brand", url: app("/setup") },
    after: ["It takes about five minutes. Stuck? Reply to this email and we'll help."],
  }),
  finishSetup: (): Email => ({
    subject: "Your brand kit is waiting", preheader: "Five minutes, then Buzzbite does the rest.", nudge: true,
    kicker: "Finish setting up", heading: "Your posts are one step away.", accent: "Set up your brand.",
    paras: [
      "Your trial has started, but your brand isn't set up yet, so there's nothing to post.",
      "Add your website, or upload your brand guidelines if you don't have one. Buzzbite picks up your voice, colours and offers, and plans your first month.",
    ],
    button: { label: "Finish my brand", url: app("/setup") },
  }),
  connectAccounts: (brandId: string): Email => ({
    subject: "Connect your accounts so posts go out", preheader: "Approved posts publish themselves once you connect.", nudge: true,
    kicker: "One step left", heading: "Connect your accounts.", accent: "Then posts go out on their own.",
    paras: [
      "Your brand is set up and Buzzbite is making posts. Connect Instagram and LinkedIn, and every post you approve is published at the right time.",
      "It takes a minute, and you can disconnect any time.",
    ],
    button: { label: "Connect my accounts", url: app(`/b/${brandId}/kit?tab=posting`) },
  }),
  postsReady: (brandId: string, n: number): Email => ({
    subject: `${n} post${n === 1 ? " is" : "s are"} ready for you`, preheader: "Approve them, or ask for changes in plain words.", nudge: true,
    kicker: "Ready to review", heading: `${n} post${n === 1 ? "" : "s"}, written and designed.`, accent: "Have a look.",
    paras: [
      "Approve the ones you like and they're scheduled. Want something different? Just say so, like \"use a photo of our shop\", and it's redone.",
    ],
    button: { label: "Review my posts", url: app(`/b/${brandId}/review`) },
  }),
  firstWeek: (brandId: string | null, made: number): Email => ({
    subject: "Your first week with Buzzbite", preheader: "Try a reel or an explainer next.", nudge: true,
    kicker: "One week in", heading: made ? `${made} post${made === 1 ? "" : "s"} made.` : "A week into your trial.", accent: "Here's what to try next.",
    paras: ["A few things people love:"],
    steps: [
      { title: "Reels and explainers", text: "Short videos with a voice-over get the most reach. Pick \"Explainer\" when you create a post." },
      { title: "Trend ideas", text: "Trend radar finds what your industry is talking about this week, ready to turn into posts." },
      { title: "Your own photos", text: "Upload photos and clips, and Buzzbite builds posts around them." },
    ],
    button: { label: "Open Buzzbite", url: app(brandId ? `/b/${brandId}` : "/") },
  }),
  trialEndsSoon: (daysLeft: number, endsAt: string, price: string): Email => ({
    subject: daysLeft <= 1 ? "Your Buzzbite trial ends tomorrow" : `Your Buzzbite trial ends in ${daysLeft} days`,
    preheader: "Pick a plan to keep your posts going out.",
    kicker: "Your free trial", heading: daysLeft <= 1 ? "Your trial ends tomorrow." : `${daysLeft} days left on your trial.`, accent: "Keep your posts going.",
    paras: [
      "Pick a plan before it ends and nothing changes: your brand, posts and connected accounts all stay as they are.",
      `Plans start at **${price} a month**. Cancel any time.`,
    ],
    highlight: { label: "Trial ends", value: day(endsAt) },
    button: { label: "Choose my plan", url: app("/settings#billing") },
    after: ["Not sure which plan fits? Reply and tell us how often you post, and we'll point you to the right one."],
  }),
  trialEnded: (): Email => ({
    subject: "Your Buzzbite trial has ended", preheader: "Your posts and brand are saved. Pick a plan to carry on.",
    kicker: "Trial ended", heading: "Thanks for trying Buzzbite.", accent: "Everything is saved.",
    paras: [
      "New posts are paused for now, but your brand, posts and media are all kept.",
      "Pick a plan and you're straight back where you left off.",
    ],
    button: { label: "Choose a plan", url: app("/settings#billing") },
  }),
  comeback: (code: string): Email => ({
    subject: "20% off Buzzbite, if you'd like to come back", preheader: `Use ${code} for 20% off your first 3 months.`, nudge: true,
    kicker: "A little welcome back", heading: "Your brand is still here.", accent: "Come back for 20% off.",
    paras: ["Everything you set up is saved and ready to start posting again. Use this code when you pick a plan for **20% off your first 3 months**."],
    highlight: { label: "Your code", value: code },
    button: { label: "Pick a plan with 20% off", url: app(`/settings?code=${code}#billing`) },
    after: ["If something didn't work for you, we'd love to hear it. Just reply."],
  }),
  planStarted: (plan: PlanId): Email => ({
    subject: `You're on Buzzbite ${planName(plan)}`, preheader: "Thanks for subscribing. Here's what's included.",
    kicker: "Plan active", heading: `Welcome to ${planName(plan)}.`, accent: "Thanks for subscribing.",
    paras: ["Your plan is active and your posts keep going out as planned. What's included:"],
    checks: (PLANS[plan]?.features ?? []).slice(0, 5),
    after: ["Your receipt comes separately from our payment provider. Change plan, update your card or cancel any time in Settings."],
    button: { label: "Open Buzzbite", url: app("/") },
  }),
  planChanged: (plan: PlanId): Email => ({
    subject: `Your plan is now ${planName(plan)}`, preheader: "Your new limits apply straight away.",
    kicker: "Plan changed", heading: `You're now on ${planName(plan)}.`, accent: "New limits apply now.",
    paras: ["Your new monthly allowance applies straight away. What's included:"],
    checks: (PLANS[plan]?.features ?? []).slice(0, 5),
    button: { label: "See my plan", url: app("/settings#billing") },
  }),
  planCancelled: (endsAt: string | null): Email => ({
    subject: "Your Buzzbite plan is cancelled", preheader: endsAt ? `It stays active until ${day(endsAt)}.` : "Sorry to see you go.",
    kicker: "Plan cancelled", heading: "Sorry to see you go.", accent: endsAt ? "You're covered until then." : undefined,
    paras: [
      endsAt ? "Posts keep going out until your plan ends. After that, new posts stop, and your accounts are disconnected a week later." : "Your plan won't renew.",
      "Changed your mind? Restart it any time with one click.",
    ],
    ...(endsAt ? { highlight: { label: "Active until", value: day(endsAt) } } : {}),
    button: { label: "Manage my plan", url: app("/settings#billing") },
    after: ["If something wasn't right, reply and tell us. We read every message."],
  }),
  teamInvite: (inviter: string, workspace: string, url: string): Email => ({
    subject: `${inviter} invited you to ${workspace} on Buzzbite`, preheader: "Join the team to review and approve posts.",
    kicker: "You're invited", heading: `Join ${workspace}`, accent: "on Buzzbite.",
    paras: [`**${inviter}** invited you to help run social media for **${workspace}**: review posts, ask for changes and approve them.`],
    button: { label: "Accept the invite", url },
    after: ["The link works once and expires in 14 days."],
  }),
} satisfies Record<string, (...a: never[]) => Email>;

// ---------- sending ----------
const unsubscribeToken = (userId: string) => createHmac("sha256", process.env.AUTH_SECRET ?? "").update(`unsubscribe:${userId}`).digest("hex").slice(0, 32);
export const unsubscribeUrl = (userId: string) => app(`/api/public/unsubscribe?u=${userId}&t=${unsubscribeToken(userId)}`);
export const validUnsubscribe = (userId: string, token: string) => !!userId && token === unsubscribeToken(userId);

/** Sends an email to one address (no log): invites go to people without an account yet. */
export async function sendTo(email: string, e: Email): Promise<boolean> {
  if (!emailConfigured()) return false;
  const { html, text } = renderEmail(e);
  return (await sendEmailDetailed(email, e.subject, text, html)).ok;
}

/**
 * Sends a workspace email to its owners, once per `key`. Nudges skip owners who unsubscribed.
 * If nothing could be sent, the log entry is removed so the next run tries again.
 */
export async function sendOnce(workspaceId: string, key: string, e: Email, onlyUserId?: string): Promise<boolean> {
  if (!emailConfigured()) return false;
  const claimed = await sql()`insert into email_log (workspace_id, key) values (${workspaceId}, ${key}) on conflict do nothing returning key`;
  if (!claimed.length) return false;
  const all = (await sql()`select u.id, u.email, u.emails_off from workspace_members m join users u on u.id = m.user_id
    where m.workspace_id = ${workspaceId} and m.role = 'owner'`) as { id: string; email: string; emails_off: boolean }[];
  const owners = all.filter((o) => (!e.nudge || !o.emails_off) && (!onlyUserId || o.id === onlyUserId));
  let sent = 0;
  for (const o of owners) {
    const { html, text } = renderEmail(e, e.nudge ? unsubscribeUrl(o.id) : undefined);
    if ((await sendEmailDetailed(o.email, e.subject, text, html)).ok) sent++;
  }
  if (!sent) await sql()`delete from email_log where workspace_id = ${workspaceId} and key = ${key}`;
  return sent > 0;
}

/** Never lets an email problem break the action that triggered it. */
export const quietly = (p: Promise<unknown>) => p.catch((e) => console.error("lifecycle email failed", e));

// ---------- the daily sequence ----------
type TrialRow = { id: string; country: string | null; created_at: string; trial_ends_at: string | null; brands: number; first_brand: string | null; accounts: number; review: number; approved: number; made: number };

/** Run once a day: onboarding nudges, trial reminders and the come-back offer. */
export async function runLifecycle(): Promise<number> {
  if (!emailConfigured()) return 0;
  const rows = (await sql()`
    select w.id, w.country, w.created_at, w.trial_ends_at,
      (select count(*)::int from brands b where b.workspace_id = w.id) as brands,
      (select b.id from brands b where b.workspace_id = w.id order by b.created_at limit 1) as first_brand,
      (select coalesce(sum(jsonb_array_length(coalesce(b.social->'accounts', '[]'::jsonb))), 0)::int from brands b where b.workspace_id = w.id) as accounts,
      (select count(*)::int from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id and p.status = 'review') as review,
      (select count(*)::int from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id and p.status in ('approved', 'posted')) as approved,
      (select count(*)::int from posts p join brands b on b.id = p.brand_id where b.workspace_id = w.id) as made
    from workspaces w
    where w.plan = 'trial' and w.created_at > now() - interval '40 days'`) as TrialRow[];
  let sent = 0;
  const DAY = 86400_000;
  for (const w of rows) {
    try {
      const age = (Date.now() - new Date(w.created_at).getTime()) / DAY;
      const ends = w.trial_ends_at ? new Date(w.trial_ends_at).getTime() : null;
      const left = ends ? (ends - Date.now()) / DAY : null;
      const price = formatPrice(PLANS.starter, currencyForCountry(w.country, providerForCountry(w.country)));
      const go = async (key: string, e: Email) => { if (await sendOnce(w.id, key, e)) sent++; };
      if (w.brands === 0 && age >= 1 && age < 5) await go("finish-setup", EMAILS.finishSetup());
      else if (w.first_brand && w.accounts === 0 && age >= 2 && age < 7) await go("connect-accounts", EMAILS.connectAccounts(w.first_brand));
      if (w.first_brand && w.review > 0 && w.approved === 0 && age >= 3 && age < 9) await go("posts-ready", EMAILS.postsReady(w.first_brand, w.review));
      if (age >= 7 && age < 10 && (left == null || left > 3)) await go("first-week", EMAILS.firstWeek(w.first_brand, w.made));
      if (left != null && w.trial_ends_at) {
        if (left > 1.5 && left <= 3.5) await go("trial-3-days", EMAILS.trialEndsSoon(Math.round(left), w.trial_ends_at, price));
        else if (left > 0 && left <= 1.5) await go("trial-1-day", EMAILS.trialEndsSoon(1, w.trial_ends_at, price));
        // With connected accounts, the "accounts will be disconnected" warning covers this.
        else if (left <= 0 && left > -3 && w.accounts === 0) await go("trial-ended", EMAILS.trialEnded());
        else if (left <= -7 && left > -14) {
          await ensureComebackCode();
          await go("comeback-20", EMAILS.comeback(COMEBACK_CODE));
        }
      }
    } catch (e) {
      console.error("lifecycle emails failed for workspace", w.id, e);
    }
  }
  return sent;
}

/** The 20% off code in the come-back email: made on first use, with its card and naira versions. */
async function ensureComebackCode(): Promise<void> {
  const { getPromo, insertPromo } = await import("./promo");
  if (await getPromo(COMEBACK_CODE)) return;
  const { createPaystackDiscountPlans, createStripePromo } = await import("./payments");
  const stripe = await createStripePromo(COMEBACK_CODE, 20, 3, {}).catch((e) => { console.error("comeback code (cards) failed", e); return null; });
  const paystack = await createPaystackDiscountPlans(COMEBACK_CODE, 20).catch((e) => { console.error("comeback code (naira) failed", e); return null; });
  await insertPromo({ code: COMEBACK_CODE, kind: "discount", trial_days: null, percent_off: 20, months: 3, stripe_promotion_code: stripe, paystack_plans: paystack, expires_at: null, max_uses: null, note: "Day-21 come-back email: 20% off the first 3 months" });
}
