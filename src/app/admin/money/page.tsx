import Link from "next/link";
import { PLANS, SPEND, currencyForCountry, isComplimentary, monthlyBudgetUsd, providerForCountry, withExtraBrands, zernioMonthlyUsd, type PlanId } from "@/lib/plans";
import { costliestPosts, economicsThisMonth } from "@/lib/usage";
import { PageHead, Panel, Stat, usd } from "../_parts/PageHead";

export const metadata = { title: "Money" };

/** What each customer brings in this month, what they cost us, and what's left. */
export default async function Money() {
  const [econ, posts] = await Promise.all([economicsThisMonth(), costliestPosts()]);
  const accounts = econ.reduce((n, c) => n + c.accounts, 0);
  const zernioTotal = zernioMonthlyUsd(accounts);
  const rows = econ.map((c) => {
    const plan = PLANS[c.plan as PlanId] ? withExtraBrands(c.plan as PlanId, c.extra_brands) : undefined;
    const pays = plan && !isComplimentary(c.plan as PlanId) && c.plan !== "trial" ? monthlyBudgetUsd(plan, currencyForCountry(c.country, providerForCountry(c.country))) ?? 0 : 0;
    const budget = plan && !isComplimentary(c.plan as PlanId) ? monthlyBudgetUsd(plan, currencyForCountry(c.country, providerForCountry(c.country))) : null;
    const zernio = accounts ? (c.accounts / accounts) * zernioTotal : 0;
    return { ...c, planName: plan?.name ?? c.plan, pays, share: budget ? c.ai / budget : null, zernio, contribution: pays - c.ai - zernio };
  });
  const revenue = rows.reduce((n, r) => n + r.pays, 0);
  const ai = rows.reduce((n, r) => n + r.ai, 0);
  const margin = revenue - ai - zernioTotal;
  return (
    <>
      <PageHead title="Money" sub="This calendar month. Payment fees and hosting aren't included; photo, video and sound costs are estimates per job." />
      <div className="adm-stats">
        <Stat label="Revenue" value={usd(revenue)} note="what paying customers pay a month" />
        <Stat label="AI cost" value={usd(ai)} note={revenue ? `${Math.round((ai / revenue) * 100)}% of revenue` : "all trials so far"} tone={revenue && ai / revenue > SPEND.extras ? "bad" : undefined} />
        <Stat label="Zernio" value={usd(zernioTotal)} note={`${accounts} connected account${accounts === 1 ? "" : "s"}`} />
        <Stat label="Contribution" value={usd(margin)} note={revenue ? `${Math.round((margin / revenue) * 100)}% margin` : "before revenue"} tone={margin < 0 ? "bad" : "good"} />
      </div>

      <Panel title="Per customer" sub={`AI share is AI cost against what they pay. We're alerted at ${Math.round(SPEND.alert * 100)}%, extras pause at ${Math.round(SPEND.extras * 100)}%, and everything stops for review at ${Math.round(SPEND.stop * 100)}%.`} flush>
        <table className="adm-table">
          <thead><tr><th>Customer</th><th>Plan</th><th className="num">Pays</th><th className="num">AI cost</th><th className="num">AI share</th><th className="num">Zernio</th><th className="num">Contribution</th><th className="num">Made</th><th className="num">Approved</th><th className="num">Published</th><th className="num">Per approved post</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.workspace_id}>
                <td><Link href={`/admin/workspaces/${r.workspace_id}`}><b>{r.workspace}</b></Link>{r.country && <span className="adm-sub"> · {r.country}</span>}</td>
                <td>{r.planName}</td>
                <td className="num">{r.pays ? usd(r.pays) : "–"}</td>
                <td className="num">{usd(r.ai, true)}</td>
                <td className="num">{r.share !== null ? <span className={r.share >= SPEND.extras ? "adm-bad" : r.share >= SPEND.alert ? "adm-warn" : undefined}>{Math.round(r.share * 100)}%</span> : "–"}</td>
                <td className="num">{r.accounts ? usd(r.zernio, true) : "–"}</td>
                <td className="num"><b className={r.contribution < 0 ? "adm-bad" : undefined}>{usd(r.contribution, true)}</b></td>
                <td className="num">{r.made}</td><td className="num">{r.approved}</td><td className="num">{r.published}</td>
                <td className="num">{r.approved ? usd(r.ai / r.approved, true) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Panel title="Most expensive posts" sub="Photos, video and sound, this month." flush>
        <table className="adm-table">
          <thead><tr><th>Post</th><th>Brand</th><th className="num">Jobs</th><th className="num">Cost</th></tr></thead>
          <tbody>
            {posts.map((p) => <tr key={p.id}><td>{p.title}</td><td>{p.brand}</td><td className="num">{p.jobs}</td><td className="num">{usd(p.cost, true)}</td></tr>)}
            {!posts.length && <tr><td colSpan={4} className="adm-empty">Nothing yet this month.</td></tr>}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
