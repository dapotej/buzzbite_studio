import { getSession } from "@/lib/accounts";
import { emailStats, unsubscribedCount } from "@/lib/admin";
import { emailConfigured, emailProvider } from "@/lib/email";
import { renderEmail, sampleEmails } from "@/lib/lifecycle";
import { PLANS, currencyForCountry, formatPrice, providerForCountry } from "@/lib/plans";
import { EmailGallery, type GalleryItem } from "../_parts/EmailGallery";
import { PageHead, Stat } from "../_parts/PageHead";

export const metadata = { title: "Emails" };

// email_log keys → the gallery's sample keys, to show how many of each went out.
const LOGGED: Record<string, string> = {
  welcome: "welcome", "finish-setup": "finishSetup", "connect-accounts": "connectAccounts", "posts-ready": "postsReady", "first-week": "firstWeek",
  "trial-3-days": "trialEndsSoon", "trial-1-day": "trialEndsTomorrow", "trial-ended": "trialEnded", "comeback-20": "comeback",
  "plan-started": "planStarted", "plan-changed": "planChanged", "plan-cancel": "planCancelled",
};

/** Every email Buzzbite sends, previewed with example content, and how many of each went out. */
export default async function Emails() {
  const s = (await getSession())!;
  const [stats, unsub] = await Promise.all([emailStats(), unsubscribedCount()]);
  const sent = new Map<string, number>();
  for (const st of stats) if (LOGGED[st.email]) sent.set(LOGGED[st.email], (sent.get(LOGGED[st.email]) ?? 0) + st.sent);
  const price = formatPrice(PLANS.starter, currencyForCountry(s.workspace.country, providerForCountry(s.workspace.country)));
  const items: GalleryItem[] = sampleEmails({ name: s.user.name, workspace: "Beamer Coffee", price }).map((x) => ({
    key: x.key, name: x.name, when: x.when, group: x.group, subject: x.email.subject, preheader: x.email.preheader,
    html: renderEmail(x.email, x.email.nudge ? "https://app.buzzbite.io/api/public/unsubscribe" : undefined).html, sent: sent.get(x.key) ?? 0,
  }));
  const total30 = stats.reduce((n, st) => n + st.last30, 0);
  return (
    <>
      <PageHead title="Emails" sub="Every email Buzzbite sends, with example content. Onboarding and trial emails go to each workspace once." />
      <div className="adm-stats">
        <Stat label="Sending" value={emailConfigured() ? (emailProvider() === "zoho" ? "Zoho" : "Resend") : "Off"} tone={emailConfigured() ? "good" : "bad"} note={emailConfigured() ? "connected" : "set ZOHO_SEND_TOKEN in Vercel"} />
        <Stat label="Lifecycle emails, last 30 days" value={total30} />
        <Stat label="Templates" value={items.length} note="all in the Buzzbite design" />
        <Stat label="Unsubscribed from tips" value={unsub} note="still get account and billing emails" />
      </div>
      <EmailGallery items={items} />
    </>
  );
}
