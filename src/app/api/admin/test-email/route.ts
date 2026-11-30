import { NextResponse } from "next/server";
import { requireSession } from "@/lib/accounts";
import { emailProvider, sendEmailDetailed } from "@/lib/email";
import { handle } from "@/lib/http";
import { COMEBACK_CODE, EMAILS, renderEmail, unsubscribeUrl, type Email } from "@/lib/lifecycle";
import { PLANS, currencyForCountry, formatPrice, providerForCountry } from "@/lib/plans";

/** Internal: sends a test email (or a sample of a lifecycle email) to the signed-in owner. */
export const POST = handle(async (req: Request) => {
  const s = await requireSession();
  if (s.workspace.plan !== "internal" || s.role !== "owner") return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const { template } = (await req.json().catch(() => ({}))) as { template?: string };
  if (template) {
    const soon = new Date(Date.now() + 3 * 86400_000).toISOString();
    const price = formatPrice(PLANS.starter, currencyForCountry(s.workspace.country, providerForCountry(s.workspace.country)));
    const samples: Record<string, () => Email> = {
      welcome: () => EMAILS.welcome(s.user.name), finishSetup: () => EMAILS.finishSetup(), connectAccounts: () => EMAILS.connectAccounts("example"),
      postsReady: () => EMAILS.postsReady("example", 6), firstWeek: () => EMAILS.firstWeek(null, 9), trialEndsSoon: () => EMAILS.trialEndsSoon(3, soon, price),
      trialEnded: () => EMAILS.trialEnded(), comeback: () => EMAILS.comeback(COMEBACK_CODE), planStarted: () => EMAILS.planStarted("growth"),
      planChanged: () => EMAILS.planChanged("agency"), planCancelled: () => EMAILS.planCancelled(soon),
      teamInvite: () => EMAILS.teamInvite(s.user.name || "A teammate", s.workspace.name, "https://app.buzzbite.io/signup"),
    };
    const make = samples[template];
    if (!make) return NextResponse.json({ error: "Unknown email." }, { status: 400 });
    const e = make();
    const { html, text } = renderEmail(e, e.nudge ? unsubscribeUrl(s.user.id) : undefined);
    const r = await sendEmailDetailed(s.user.email, `[Sample] ${e.subject}`, text, html);
    return r.ok ? NextResponse.json({ ok: true, to: s.user.email }) : NextResponse.json({ error: r.error }, { status: 502 });
  }
  const r = await sendEmailDetailed(s.user.email, "Buzzbite test email",
    `This is a test from Buzzbite. Email is working: notification digests, failed-post alerts and password reset links will reach you.\n\nSent with ${emailProvider() === "zoho" ? "Zoho" : "Resend"}.`);
  return r.ok ? NextResponse.json({ ok: true, to: s.user.email }) : NextResponse.json({ error: r.error }, { status: 502 });
});
