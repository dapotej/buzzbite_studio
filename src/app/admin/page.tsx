import Link from "next/link";
import { health } from "@/lib/system";
import { listWorkspaces, monthlyUsd, overview, signupsBetween, spendByKind, stageOf, trialsEndingSoon } from "@/lib/admin";
import { isComplimentary } from "@/lib/plans";
import { PageHead, Panel, Stat, ago, usd } from "./_parts/PageHead";
import { RangePicker } from "./_parts/RangePicker";
import { rangeOf } from "./_parts/range";

export const metadata = { title: "Overview" };

/** The business at a glance: revenue, the trial funnel, what needs attention and the newest sign-ups. */
export default async function AdminHome({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const range = rangeOf((await searchParams).range, "30d");
  const rows = await listWorkspaces();
  const [o, days, ending, h, kinds] = await Promise.all([overview(rows), signupsBetween(range.from, range.to), trialsEndingSoon(), health(), spendByKind(range.from, range.to)]);
  const aiRange = kinds.reduce((n, k) => n + k.cost, 0);
  const signups = days.reduce((n, d) => n + d.n, 0);
  const inRange = rows.filter((w) => !isComplimentary(w.plan) && new Date(w.created_at) >= range.from && new Date(w.created_at) < range.to);
  const recent = rows.filter((w) => !isComplimentary(w.plan)).slice(0, 8);
  const pastDue = rows.filter((w) => stageOf(w) === "past due");
  const max = Math.max(1, ...days.map((d) => d.n));
  const attention: { text: string; href: string; tone: "bad" | "warn" }[] = [
    ...(h.openAlerts ? [{ text: `${h.openAlerts} open alert${h.openAlerts === 1 ? "" : "s"}`, href: "/admin/ops", tone: "bad" as const }] : []),
    ...(h.stuck.length ? [{ text: `${h.stuck.length} post${h.stuck.length === 1 ? "" : "s"} stuck making media`, href: "/admin/ops", tone: "bad" as const }] : []),
    ...(h.overdue.length ? [{ text: `${h.overdue.length} scheduled post${h.overdue.length === 1 ? "" : "s"} past their date`, href: "/admin/ops", tone: "bad" as const }] : []),
    ...pastDue.map((w) => ({ text: `${w.name}: payment failed`, href: `/admin/workspaces/${w.id}`, tone: "bad" as const })),
    ...ending.map((w) => ({ text: `${w.name}: trial ends ${ago(w.trial_ends_at).replace(" ago", "")}${w.accounts ? "" : " (no accounts connected)"}`.replace(/ends (\d+)/, "ends in $1"), href: `/admin/workspaces/${w.id}`, tone: "warn" as const })),
  ];
  return (
    <>
      <PageHead title="Overview" sub={`${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })} · showing ${range.label.toLowerCase()}`}>
        <RangePicker value={range.key} />
      </PageHead>

      <div className="adm-stats">
        <Stat label="Monthly revenue" value={usd(o.mrr)} note={`${o.paying} paying customer${o.paying === 1 ? "" : "s"}`} />
        <Stat label="On free trial" value={o.trials} note={o.trialsEnded ? `${o.trialsEnded} ended without a plan` : "none ended yet"} tone={o.trialsEnded ? "warn" : undefined} />
        <Stat label="Trial → paid" value={o.conversion === null ? "–" : `${Math.round(o.conversion * 100)}%`} note="of trials that have ended" />
        <Stat label={`AI cost · ${range.label.toLowerCase()}`} value={usd(aiRange, true)} note={`${inRange.length} sign-up${inRange.length === 1 ? "" : "s"} in this range`} />
      </div>

      <div className="adm-grid-2">
        <Panel title="Sign-ups" sub={`${signups} in ${range.label.toLowerCase()} · ${o.signups7} in the last 7 days`}>
          <div className="adm-bars" role="img" aria-label={`Sign-ups per day, ${range.label.toLowerCase()}: ${signups} in all`}>
            {days.map((d) => (
              <div key={d.day} className="adm-bar" title={`${new Date(d.day).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}: ${d.n}`}>
                <div style={{ height: `${(d.n / max) * 100}%` }} />
              </div>
            ))}
          </div>
          <div className="adm-bars-axis"><span>{days[0] ? new Date(days[0].day).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""}</span><span>{range.key === "last-month" ? new Date(range.to.getTime() - 1).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "Today"}</span></div>
        </Panel>

        <Panel title="Needs attention" sub={attention.length ? undefined : "All clear."}>
          {attention.length ? (
            <ul className="adm-list">
              {attention.slice(0, 8).map((a) => <li key={a.text}><span className={`adm-dot ${a.tone}`} /><Link href={a.href}>{a.text}</Link></li>)}
            </ul>
          ) : <p className="adm-empty">Nothing stuck, overdue or failing. Nice.</p>}
        </Panel>
      </div>

      <div className="adm-grid-2">
        <Panel title="Paying customers by plan">
          <div className="adm-plan-split">
            {o.plans.map((p) => <div key={p.plan}><b>{p.count}</b><span>{p.plan}</span></div>)}
            <div><b>{o.cancelled}</b><span>Cancelled</span></div>
          </div>
        </Panel>
        <Panel title="People" sub={`${o.users} people in ${o.workspaces} customer workspaces`}>
          <div className="adm-plan-split">
            <div><b>{o.trials}</b><span>On trial</span></div>
            <div><b>{o.paying}</b><span>Paying</span></div>
            <div><b>{o.trialsEnded}</b><span>Trial ended</span></div>
            <div><b>{o.pastDue}</b><span>Past due</span></div>
          </div>
        </Panel>
      </div>

      <Panel title="Newest sign-ups" action={<Link href="/admin/workspaces" className="adm-link">All customers →</Link>} flush>
        <table className="adm-table">
          <thead><tr><th>Customer</th><th>Stage</th><th>Signed up</th><th>Brands</th><th>Accounts</th><th>Posts</th><th>Last seen</th><th className="num">Pays</th></tr></thead>
          <tbody>
            {recent.map((w) => (
              <tr key={w.id}>
                <td><Link href={`/admin/workspaces/${w.id}`} className="adm-cust"><b>{w.name}</b><span>{w.owner_email ?? "–"}</span></Link></td>
                <td><span className={`adm-pill stage-${stageOf(w).replace(" ", "-")}`}>{stageOf(w)}</span></td>
                <td>{ago(w.created_at)}</td>
                <td>{w.brands}</td><td>{w.accounts}</td><td>{w.posts_total}</td>
                <td>{ago(w.last_seen)}</td>
                <td className="num">{monthlyUsd(w) ? `${usd(monthlyUsd(w))}/mo` : "–"}</td>
              </tr>
            ))}
            {!recent.length && <tr><td colSpan={8} className="adm-empty">No sign-ups yet.</td></tr>}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
