import Link from "next/link";
import { connectionsNow, costliestPostsBetween, economicsBetween, monthlyUsd, spendByKind } from "@/lib/admin";
import { PLANS, SPEND, currencyForCountry, isComplimentary, monthlyBudgetUsd, providerForCountry, withExtraBrands, zernioMonthlyUsd, type PlanId } from "@/lib/plans";
import { PageHead, Panel, Stat, usd } from "../_parts/PageHead";
import { RangePicker } from "../_parts/RangePicker";
import { rangeOf } from "../_parts/range";

export const metadata = { title: "Money" };

/** What came in, what it cost us (by customer and by what it was for), and what's left, for a date range. */
export default async function Money({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const range = rangeOf((await searchParams).range, "month");
  const [econ, kinds, posts, conns] = await Promise.all([economicsBetween(range.from, range.to), spendByKind(range.from, range.to), costliestPostsBetween(range.from, range.to), connectionsNow()]);
  // Zernio right now: every connected account, and what it costs a month, split by who it's for.
  const connTotal = conns.reduce((n, c) => n + c.accounts + c.ads, 0);
  const zernioNow = zernioMonthlyUsd(connTotal);
  const GROUPS = { paying: "Paying customers", trial: "Free trials", lapsed: "Not paying (trial ended, cancelled or payment failing)", ours: "Buzzbite and complimentary" } as const;
  const byGroup = (Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((g) => {
    const n = conns.filter((c) => c.group === g).reduce((s, c) => s + c.accounts + c.ads, 0);
    return { g, label: GROUPS[g], n, cost: connTotal ? (n / connTotal) * zernioNow : 0 };
  });
  const lapsed = conns.filter((c) => c.group === "lapsed");
  // Plan prices and Zernio are monthly: spread over the range's length.
  const months = range.days / 30.44;
  const accounts = econ.reduce((n, c) => n + c.accounts, 0);
  const zernioTotal = zernioMonthlyUsd(accounts) * months;
  const rows = econ.map((c) => {
    const plan = PLANS[c.plan as PlanId] ? withExtraBrands(c.plan as PlanId, c.extra_brands) : undefined;
    const pays = monthlyUsd({ plan: c.plan as PlanId, plan_status: c.plan_status, country: c.country, billing: c.billing }) * months;
    const budget = plan && !isComplimentary(c.plan as PlanId) ? (monthlyBudgetUsd(plan, currencyForCountry(c.country, providerForCountry(c.country))) ?? 0) * months : null;
    const zernio = accounts ? (c.accounts / accounts) * zernioTotal : 0;
    return { ...c, planName: plan?.name ?? c.plan, pays, share: budget ? c.ai / budget : null, zernio, contribution: pays - c.ai - zernio };
  }).filter((r) => r.ai > 0 || r.pays > 0 || r.made > 0);
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
  const revenue = sum((r) => r.pays), ai = sum((r) => r.ai), claude = sum((r) => r.claude), media = sum((r) => r.media);
  const spent = ai + zernioTotal;
  const margin = revenue - spent;
  const made = sum((r) => r.made), approved = sum((r) => r.approved), published = sum((r) => r.published);
  return (
    <>
      <PageHead title="Money" sub={`${range.label}. Revenue comes from plan prices (spread over the range); payment fees and hosting aren't included. Photo, video and sound costs are estimates per job.`}>
        <RangePicker value={range.key} />
      </PageHead>
      <div className="adm-stats">
        <Stat label="Revenue" value={usd(revenue)} note="from paying customers' plans" />
        <Stat label="Total spent" value={usd(spent, true)} note={`AI ${usd(ai, true)} · Zernio ${usd(zernioTotal, true)}`} tone={revenue && spent > revenue * 0.5 ? "bad" : undefined} />
        <Stat label="AI cost" value={usd(ai, true)} note={`Claude ${usd(claude, true)} · media ${usd(media, true)}`} />
        <Stat label="Contribution" value={usd(margin, true)} note={revenue ? `${Math.round((margin / revenue) * 100)}% margin` : "no revenue in this range"} tone={margin < 0 ? "bad" : "good"} />
      </div>

      <Panel title="Connected accounts (Zernio, right now)" sub={`${connTotal} connected account${connTotal === 1 ? "" : "s"}, about ${usd(zernioNow, true)} a month. Trials get 1 social account and no ad account; accounts are disconnected 7 days after a trial or plan ends.`} flush>
        <table className="adm-table">
          <thead><tr><th>Who</th><th className="num">Accounts</th><th className="num">About a month</th></tr></thead>
          <tbody>
            {byGroup.map((r) => (
              <tr key={r.g}><td>{r.label}</td><td className="num">{r.n}</td><td className="num"><span className={r.g === "lapsed" && r.n ? "adm-bad" : undefined}>{r.n ? usd(r.cost, true) : "–"}</span></td></tr>
            ))}
            {lapsed.map((c) => (
              <tr key={c.workspace_id}><td className="adm-sub">↳ <Link href={`/admin/workspaces/${c.workspace_id}`}>{c.workspace}</Link> · {c.plan === "trial" ? "trial ended" : c.plan_status === "past_due" ? "payment failing" : "cancelled"}</td><td className="num">{c.accounts + c.ads}</td><td className="num">–</td></tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Panel title="Per customer" sub={`AI share is AI cost against what they pay. We're alerted at ${Math.round(SPEND.alert * 100)}%, extras pause at ${Math.round(SPEND.extras * 100)}%, and everything stops for review at ${Math.round(SPEND.stop * 100)}%.`} flush>
        <table className="adm-table">
          <thead><tr><th>Customer</th><th>Plan</th><th className="num">Pays</th><th className="num">Claude</th><th className="num">Media</th><th className="num">AI total</th><th className="num">AI share</th><th className="num">Zernio</th><th className="num">Contribution</th><th className="num">Made</th><th className="num">Approved</th><th className="num">Published</th><th className="num">Per approved</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.workspace_id}>
                <td><Link href={`/admin/workspaces/${r.workspace_id}`}><b>{r.workspace}</b></Link>{r.country && <span className="adm-sub"> · {r.country}</span>}</td>
                <td>{r.planName}</td>
                <td className="num">{r.pays ? usd(r.pays) : "–"}</td>
                <td className="num">{usd(r.claude, true)}</td>
                <td className="num">{usd(r.media, true)}</td>
                <td className="num"><b>{usd(r.ai, true)}</b></td>
                <td className="num">{r.share !== null ? <span className={r.share >= SPEND.extras ? "adm-bad" : r.share >= SPEND.alert ? "adm-warn" : undefined}>{Math.round(r.share * 100)}%</span> : "–"}</td>
                <td className="num">{r.accounts ? usd(r.zernio, true) : "–"}</td>
                <td className="num"><b className={r.contribution < 0 ? "adm-bad" : undefined}>{usd(r.contribution, true)}</b></td>
                <td className="num">{r.made}</td><td className="num">{r.approved}</td><td className="num">{r.published}</td>
                <td className="num">{r.approved ? usd(r.ai / r.approved, true) : "–"}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={13} className="adm-empty">Nothing in this range.</td></tr>}
          </tbody>
          {rows.length > 0 && (
            <tfoot><tr>
              <td><b>Total</b></td><td />
              <td className="num"><b>{usd(revenue)}</b></td>
              <td className="num"><b>{usd(claude, true)}</b></td>
              <td className="num"><b>{usd(media, true)}</b></td>
              <td className="num"><b>{usd(ai, true)}</b></td>
              <td className="num">{revenue ? `${Math.round((ai / revenue) * 100)}%` : "–"}</td>
              <td className="num"><b>{usd(zernioTotal, true)}</b></td>
              <td className="num"><b className={margin < 0 ? "adm-bad" : undefined}>{usd(margin, true)}</b></td>
              <td className="num"><b>{made}</b></td><td className="num"><b>{approved}</b></td><td className="num"><b>{published}</b></td>
              <td className="num">{approved ? usd(ai / approved, true) : "–"}</td>
            </tr></tfoot>
          )}
        </table>
      </Panel>

      <div className="adm-grid-2">
        <Panel title="Where the AI money went" sub="By what it was for." flush>
          <table className="adm-table">
            <thead><tr><th>For</th><th>Service</th><th className="num">Jobs</th><th className="num">Cost</th></tr></thead>
            <tbody>
              {kinds.map((k) => <tr key={`${k.kind}-${k.provider}`}><td>{k.kind}</td><td>{k.provider === "anthropic" ? "Claude" : k.provider}</td><td className="num">{k.jobs}</td><td className="num">{usd(k.cost, true)}</td></tr>)}
              {!kinds.length && <tr><td colSpan={4} className="adm-empty">Nothing in this range.</td></tr>}
            </tbody>
            {kinds.length > 0 && <tfoot><tr><td><b>Total</b></td><td /><td className="num"><b>{kinds.reduce((n, k) => n + k.jobs, 0)}</b></td><td className="num"><b>{usd(kinds.reduce((n, k) => n + k.cost, 0), true)}</b></td></tr></tfoot>}
          </table>
        </Panel>
        <Panel title="Most expensive posts" sub="Photos, video and sound." flush>
          <table className="adm-table">
            <thead><tr><th>Post</th><th>Customer</th><th className="num">Jobs</th><th className="num">Cost</th></tr></thead>
            <tbody>
              {posts.map((p) => <tr key={p.id}><td>{p.title}</td><td>{p.workspace}</td><td className="num">{p.jobs}</td><td className="num">{usd(Number(p.cost), true)}</td></tr>)}
              {!posts.length && <tr><td colSpan={4} className="adm-empty">Nothing in this range.</td></tr>}
            </tbody>
          </table>
        </Panel>
      </div>
    </>
  );
}
