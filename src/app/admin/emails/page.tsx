import { emailStats, unsubscribedCount } from "@/lib/admin";
import { emailConfigured, emailProvider } from "@/lib/email";
import { PageHead, Panel, Stat, ago } from "../_parts/PageHead";
import { TestEmail } from "../_parts/TestEmail";

export const metadata = { title: "Emails" };

const NAMES: Record<string, string> = {
  welcome: "Welcome", "finish-setup": "Finish set-up", "connect-accounts": "Connect accounts", "posts-ready": "Posts ready",
  "first-week": "First week", "trial-3-days": "Trial ends in 3 days", "trial-1-day": "Trial ends tomorrow", "trial-ended": "Trial ended",
  "comeback-20": "Come back, 20% off", "plan-started": "Plan started", "plan-changed": "Plan changed", "plan-cancel": "Plan cancelled",
};

/** The lifecycle emails: how many of each went out, and samples to check them. */
export default async function Emails() {
  const [stats, unsub] = await Promise.all([emailStats(), unsubscribedCount()]);
  const total30 = stats.reduce((n, s) => n + s.last30, 0);
  return (
    <>
      <PageHead title="Emails" sub="Welcome, onboarding nudges, trial reminders and billing emails. Each goes to a workspace once." />
      <div className="adm-stats">
        <Stat label="Sending" value={emailConfigured() ? (emailProvider() === "zoho" ? "Zoho" : "Resend") : "Off"} tone={emailConfigured() ? "good" : "bad"} note={emailConfigured() ? "connected" : "set ZOHO_SEND_TOKEN in Vercel"} />
        <Stat label="Sent, last 30 days" value={total30} />
        <Stat label="Unsubscribed from tips" value={unsub} note="still get account and billing emails" />
      </div>
      <Panel title="Send yourself a sample" sub="Goes to your own address, through the real sending set-up. Check it lands in the inbox, not spam.">
        <TestEmail />
      </Panel>
      <Panel title="What's gone out" flush>
        <table className="adm-table">
          <thead><tr><th>Email</th><th className="num">Last 30 days</th><th className="num">All time</th><th>Last sent</th></tr></thead>
          <tbody>
            {stats.map((s) => <tr key={s.email}><td>{NAMES[s.email] ?? s.email}</td><td className="num">{s.last30}</td><td className="num">{s.sent}</td><td>{ago(s.last_sent)}</td></tr>)}
            {!stats.length && <tr><td colSpan={4} className="adm-empty">None sent yet.</td></tr>}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
