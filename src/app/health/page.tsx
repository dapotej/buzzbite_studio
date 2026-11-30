import Link from "next/link";
import { notFound } from "next/navigation";
import { getSession } from "@/lib/accounts";
import { emailConfigured } from "@/lib/email";
import { PLANS, SPEND, currencyForCountry, isComplimentary, monthlyBudgetUsd, providerForCountry, withExtraBrands, zernioMonthlyUsd, type PlanId } from "@/lib/plans";
import { health } from "@/lib/system";
import { costliestPosts, economicsThisMonth } from "@/lib/usage";
import { postingConfigured } from "@/lib/zernio";
import { ConnectWebhooks } from "./ConnectWebhooks";
import { TestEmail } from "./TestEmail";
import { PromoCodes } from "./PromoCodes";
import { StripeLive } from "./StripeLive";
import { stripeStatusSummary } from "@/lib/payments";
import { listPromos } from "@/lib/promo";

export const dynamic = "force-dynamic";
export const metadata = { title: "System health · Buzzbite" };

const when = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });

/** Internal: what needs a look across every workspace. */
export default async function HealthPage() {
  const s = await getSession();
  if (s?.workspace.plan !== "internal") notFound();
  const [h, econ, posts, promos, cards] = await Promise.all([health(), economicsThisMonth(), costliestPosts(), listPromos(), stripeStatusSummary()]);
  const usd = (n: number) => `${n < 0 ? "–" : ""}$${Math.abs(n).toFixed(2)}`;
  const totalAccounts = econ.reduce((n, c) => n + c.accounts, 0);
  const zernioTotal = zernioMonthlyUsd(totalAccounts);
  const checks: [string, boolean, string][] = [
    ["Photos and video finish with no tab open", process.env.VERCEL_ENV === "production", "fal.ai calls the app back when a job finishes (production only)."],
    ["Daily safety check", Boolean(process.env.CRON_SECRET), "Set CRON_SECRET in Vercel. Vercel then runs the check every morning."],
    ["Auto-posting", postingConfigured(), "Set ZERNIO_API_KEY in Vercel."],
    ["Email (digests, failed posts, password resets)", emailConfigured(), "Set ZOHO_SEND_TOKEN and EMAIL_FROM in Vercel (or RESEND_API_KEY)."],
  ];
  return (
    <main className="wrap stack" style={{ paddingTop: 32, paddingBottom: 48 }}>
      <p className="small"><Link href="/">← Back to Buzzbite</Link></p>
      <div className="head"><div>
        <h1 className="title">System health</h1>
        <p className="sub">{h.openAlerts} open alerts · {h.failedMedia7d} failed generations in the last 7 days</p>
        <p className="small"><Link href="/health/lab">Model lab: compare talking-video models →</Link></p>
      </div></div>

      <section className="card stack">
        <h2 style={{ margin: 0, fontSize: 18 }}>Set-up</h2>
        <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
          {checks.map(([label, ok, fix]) => (
            <li key={label}><b>{ok ? "On" : "Off"}</b> · {label}{ok ? "" : <span className="muted">. {fix}</span>}</li>
          ))}
        </ul>
        {postingConfigured() && <ConnectWebhooks />}
        {emailConfigured() && <TestEmail />}
      </section>

      <StripeLive mode={cards.mode} liveSetUpAt={cards.liveSetUpAt} />

      <PromoCodes initial={promos} />

      <section className="card stack" style={{ overflowX: "auto" }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Profit per workspace this month</h2>
        <p className="small muted" style={{ margin: 0 }}>
          Contribution = what they pay (in dollars) minus AI cost and their share of Zernio ({totalAccounts} connected accounts in all, {usd(zernioTotal)} a month).
          Payment fees and hosting are not included. Claude costs come from token counts; photo, video and sound costs are estimates per job.
          AI share: we&rsquo;re alerted at {Math.round(SPEND.alert * 100)}%, extras pause at {Math.round(SPEND.extras * 100)}%, and everything stops for review at {Math.round(SPEND.stop * 100)}%.
        </p>
        <table className="health"><thead><tr>
          <th>Workspace</th><th>Plan</th><th>Pays</th><th>AI cost</th><th>AI share</th><th>Zernio</th><th>Contribution</th>
          <th>Posts made</th><th>Approved</th><th>Published</th><th>Per approved post</th><th>Per published post</th>
        </tr></thead><tbody>
          {econ.map((c) => {
            const plan = PLANS[c.plan as PlanId] ? withExtraBrands(c.plan as PlanId, c.extra_brands) : undefined;
            const budget = plan && !isComplimentary(c.plan as PlanId) ? monthlyBudgetUsd(plan, currencyForCountry(c.country, providerForCountry(c.country))) : null;
            const zernio = totalAccounts ? (c.accounts / totalAccounts) * zernioTotal : 0;
            const share = budget ? c.ai / budget : null;
            return (
              <tr key={c.workspace_id}>
                <td>{c.workspace}</td><td>{plan?.name ?? c.plan}{c.country ? ` · ${c.country}` : ""}</td>
                <td>{budget !== null && c.plan !== "trial" ? usd(budget) : "–"}</td>
                <td>{usd(c.ai)}</td>
                <td style={share !== null && share >= SPEND.alert ? { color: "var(--danger, #c0392b)", fontWeight: 700 } : undefined}>{share !== null ? `${Math.round(share * 100)}%` : "–"}</td>
                <td>{c.accounts ? `${usd(zernio)} (${c.accounts})` : "–"}</td>
                <td><b>{budget !== null && c.plan !== "trial" ? usd(budget - c.ai - zernio) : usd(-c.ai - zernio)}</b></td>
                <td>{c.made}</td><td>{c.approved}</td><td>{c.published}</td>
                <td>{c.approved ? usd(c.ai / c.approved) : "–"}</td>
                <td>{c.published ? usd(c.ai / c.published) : "–"}</td>
              </tr>
            );
          })}
        </tbody></table>
        {posts.length > 0 && (<>
          <h3 style={{ margin: "8px 0 0", fontSize: 15 }}>Most expensive posts (photos, video and sound)</h3>
          <table className="health"><thead><tr><th>Post</th><th>Brand</th><th>Jobs</th><th>Cost</th></tr></thead><tbody>
            {posts.map((p) => <tr key={p.id}><td>{p.title}</td><td>{p.brand}</td><td>{p.jobs}</td><td>{usd(p.cost)}</td></tr>)}
          </tbody></table>
        </>)}
      </section>

      <PromoCodes initial={promos} />

      <section className="card stack" style={{ overflowX: "auto" }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Stuck making photos or video (over an hour)</h2>
        {h.stuck.length === 0 ? <p className="muted" style={{ margin: 0 }}>None.</p> : (
          <table className="health"><thead><tr><th>Post</th><th>Brand</th><th>Workspace</th><th>Since</th></tr></thead><tbody>
            {h.stuck.map((p) => <tr key={p.id}><td>{p.title}</td><td>{p.brand}</td><td>{p.workspace}</td><td>{when(p.since)}</td></tr>)}
          </tbody></table>
        )}
      </section>

      <PromoCodes initial={promos} />

      <section className="card stack" style={{ overflowX: "auto" }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Scheduled posts past their date</h2>
        {h.overdue.length === 0 ? <p className="muted" style={{ margin: 0 }}>None.</p> : (
          <table className="health"><thead><tr><th>Post</th><th>Brand</th><th>Workspace</th><th>Date</th><th>State</th></tr></thead><tbody>
            {h.overdue.map((p) => <tr key={p.id}><td>{p.title}</td><td>{p.brand}</td><td>{p.workspace}</td><td>{p.publish_on}</td><td>{p.state}</td></tr>)}
          </tbody></table>
        )}
      </section>
    </main>
  );
}
