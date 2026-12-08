import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { AuthShell } from "@/components/AuthShell";
import { PasswordInput } from "@/components/PasswordInput";
import { countries, isCountry } from "@/lib/countries";
import { addMember, createUser, createWorkspace, findUserByEmail, getInvite, getWorkspace, useInvite, type Invite } from "@/lib/accounts";
import { LIMITS, clientIp, limited, noteAttempt, startSession } from "@/lib/security";
import { isDisposableEmail } from "@/lib/disposable";
import { findPromo, promoProblem, redeemPromo } from "@/lib/promo";
import { EMAILS, quietly, sendOnce } from "@/lib/lifecycle";
import { PASSWORD_RULE, hashPassword, passwordOk, verifyPassword } from "@/lib/passwords";
import { claimPack, claimable } from "@/lib/prospects";
import { setSource } from "@/lib/onboarding";

export const dynamic = "force-dynamic";

const signupsOpen = () => process.env.SIGNUPS_OPEN === "true";

async function validInvite(token: string): Promise<Invite | null> {
  if (!token) return null;
  const inv = await getInvite(token);
  return inv && !inv.used_at && new Date(inv.expires_at).getTime() > Date.now() ? inv : null;
}

async function signUp(formData: FormData) {
  "use server";
  const g = (k: string) => String(formData.get(k) ?? "").trim();
  const token = g("invite");
  const promoCode = g("code");
  const claimToken = g("claim");
  const back = (code: string) => redirect(`/signup?invite=${encodeURIComponent(token)}&code=${encodeURIComponent(promoCode)}${claimToken ? `&claim=${encodeURIComponent(claimToken)}` : ""}${g("source") ? `&src=${encodeURIComponent(g("source"))}` : ""}&error=${code}`);
  const invite = await validInvite(token);
  // A free-post pack link lets its business sign up even while sign-ups are invite-only.
  const claim = !invite && claimToken ? await claimable(claimToken) : null;
  if (!invite && !claim && !signupsOpen()) back("invite");
  const email = (invite?.email || g("email")).toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!/^\S+@\S+\.\S+$/.test(email)) back("email");
  if (!invite && isDisposableEmail(email)) back("disposable");
  if (promoCode && promoProblem(await findPromo(promoCode))) back("promo");
  const ip = await clientIp();
  if (!invite && (await limited([[`signup:${ip}`, LIMITS.signupIp]]))) back("many");

  const existing = await findUserByEmail(email);
  let userId: string;
  let conversion = "";
  let next = "/";
  if (existing) {
    // Joining a team with an account you already have: confirm it's you.
    if (invite?.kind !== "team" || !(await verifyPassword(password, existing.password_hash))) back("exists");
    userId = existing!.id;
  } else {
    if (!passwordOk(password)) back("short");
    userId = (await createUser(email, g("name"), await hashPassword(password))).id;
  }

  if (invite?.kind === "team" && invite.workspace_id) {
    await addMember(invite.workspace_id, userId, "member");
  } else {
    const ws = await createWorkspace(g("business") || g("name") || "My workspace", isCountry(g("country")) ? g("country").toUpperCase() : null);
    await addMember(ws.id, userId, "owner");
    await noteAttempt(`signup:${ip}`);
    if (promoCode) await redeemPromo(ws.id, promoCode);
    await setSource(ws.id, claim ? "free-posts" : g("source"));
    await quietly(sendOnce(ws.id, "welcome", EMAILS.welcome(g("name")), userId));
    conversion = `registration_completed,trial_started|${ws.id}`;
    // Signed up from their free posts: the brand kit and posts move into the new workspace.
    if (claim) {
      const brandId = await claimPack(claimToken, ws.id).catch((e) => { console.error("claim failed", e); return null; });
      if (brandId) next = `/setup?brand=${brandId}&step=2`;
    }
  }
  if (invite) await useInvite(invite.token);
  await startSession(userId);
  // Ads measurement: sent from the next page, and only if the visitor accepted marketing cookies.
  if (conversion) (await cookies()).set("bb_conv", conversion, { path: "/", maxAge: 600, sameSite: "lax", secure: true });
  redirect(next);
}

const ERRORS: Record<string, string> = {
  invite: "This invite link has expired or was already used. Ask for a new one.",
  email: "Enter a valid email address.",
  short: `Choose a longer password. ${PASSWORD_RULE}`,
  exists: "There's already an account with that email. Sign in instead, or use your existing password to join this team.",
  disposable: "Please use your real email address: we send your trial updates there.",
  promo: "That promo code isn't valid any more. Remove it, or check it and try again.",
  many: "Too many new accounts from this connection today. Try again tomorrow, or contact us.",
};

export default async function SignUp({ searchParams }: { searchParams: Promise<{ invite?: string; error?: string; code?: string; claim?: string; src?: string; oppref?: string; utm_source?: string }> }) {
  const q = await searchParams;
  const { invite: token = "", error, code = "", claim: claimToken = "" } = q;
  // Where they came from, for the admin's onboarding funnel: the website passes src; an ad
  // click straight to this page carries its own parameters; otherwise the referring site.
  const referrer = (await headers()).get("referer") ?? "";
  const refHost = (() => { try { const h = new URL(referrer).hostname; return /(^|\.)buzzbite\.io$/.test(h) ? "" : h; } catch { return ""; } })();
  const source = q.src || (q.oppref ? "chatgpt-ad" : "") || q.utm_source || refHost;
  const promo = code ? await findPromo(code) : null;
  const promoOk = promo && !promoProblem(promo);
  const invite = await validInvite(token);
  const team = invite?.kind === "team" && invite.workspace_id ? await getWorkspace(invite.workspace_id) : null;
  const claim = !invite && claimToken ? await claimable(claimToken) : null;

  if (!invite && !claim && !signupsOpen()) {
    return (
      <AuthShell title={token ? "This invite link doesn't work" : "Buzzbite is invite-only for now"}
        lede={token ? "It has expired or was already used. Ask the person who sent it for a new one." : "We're opening to a small group first."}>
        <div className="row"><a className="btn btn-ink" href="https://buzzbite.io/#waitlist">Join the waitlist</a><Link className="btn" href="/login">Sign in</Link></div>
      </AuthShell>
    );
  }

  const ipCountry = (await headers()).get("x-vercel-ip-country") ?? "";
  return (
    <AuthShell
      title={team ? `Join ${team.name}` : "Start your free trial"}
      lede={team ? "Create your account to work on this team's social media." : "Set up your brand in minutes. Your first posts are ready to approve today."}
      footer={<>Already have an account? <Link href="/login">Sign in</Link></>}>
      {!team && <ul className="auth-perks"><li>{promoOk && promo.kind === "trial" ? `${promo.trial_days} days free` : "14 days free"}</li><li>No card needed</li><li>Cancel any time</li></ul>}
      {claim && <p className="notice" role="status">Your posts for {claim.company || claim.domain} and your brand kit come with you.</p>}
      {!team && promoOk && <p className="notice" role="status">Code {promo.code} applied: {promo.kind === "trial" ? `a ${promo.trial_days}-day free trial` : `${promo.percent_off}% off ${promo.months ? `your first ${promo.months} month${promo.months === 1 ? "" : "s"}` : "your plan"} when you subscribe`}.</p>}
      <form action={signUp}>
        <input type="hidden" name="invite" value={token} />
        <input type="hidden" name="source" value={source.slice(0, 60)} />
        {claim && <input type="hidden" name="claim" value={claimToken} />}
        <div className="auth-row">
          <label className="field" htmlFor="name">Your name<input id="name" name="name" type="text" autoComplete="name" required autoFocus defaultValue={claim?.name || undefined} /></label>
          {!team && <label className="field" htmlFor="business">Business name<input id="business" name="business" type="text" autoComplete="organization" defaultValue={claim?.company || undefined} /></label>}
        </div>
        <label className="field" htmlFor="email">Work email
          <input id="email" name="email" type="email" autoComplete="email" required defaultValue={invite?.email || claim?.email || ""} readOnly={!!invite?.email} />
        </label>
        <label className="field" htmlFor="password">Password<span className="hint">{PASSWORD_RULE}</span>
          <PasswordInput id="password" name="password" autoComplete="new-password" minLength={10} required />
        </label>
        {!team && (
          <label className="field" htmlFor="country">Country<span className="hint">Sets your currency and how you pay later.</span>
            <select id="country" name="country" defaultValue={isCountry(ipCountry) ? ipCountry.toUpperCase() : ""} required>
              <option value="" disabled>Choose your country</option>
              {countries().map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>
          </label>
        )}
        {!team && (
          <label className="field" htmlFor="code">Promo code<span className="hint">Optional.</span>
            <input id="code" name="code" type="text" defaultValue={code} autoCapitalize="characters" maxLength={40} />
          </label>
        )}
        {error && <p className="error" role="alert">{ERRORS[error] ?? "Something went wrong. Try again."}</p>}
        <button className="btn btn-ink" type="submit">{team ? "Join the team" : "Create my account"}</button>
        <p className="small muted" style={{ margin: 0 }}>By continuing you agree to our <a href="https://buzzbite.io/terms" target="_blank" rel="noopener">Terms of Service</a> and <a href="https://buzzbite.io/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</p>
      </form>
    </AuthShell>
  );
}
