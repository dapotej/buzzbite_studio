import Link from "next/link";
import { notFound } from "next/navigation";
import { getSession } from "@/lib/accounts";
import { listWorkspaces, monthlyUsd, overview, stageOf } from "@/lib/admin";
import { isComplimentary } from "@/lib/plans";
import { AdminNav } from "./AdminNav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Buzzbite" };

const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const ago = (iso: string | null) => {
  if (!iso) return "never";
  const h = (Date.now() - new Date(iso).getTime()) / 3600_000;
  return h < 1 ? "just now" : h < 24 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`;
};

/** Internal: the business at a glance, and the newest sign-ups. */
export default async function AdminHome() {
  const s = await getSession();
  if (s?.workspace.plan !== "internal") notFound();
  const rows = await listWorkspaces();
  const o = await overview(rows);
  const recent = rows.filter((w) => !isComplimentary(w.plan)).slice(0, 12);
  const tiles: [string, string, string?][] = [
    ["Monthly revenue", usd(o.mrr), `${o.paying} paying${o.pastDue ? `, ${o.pastDue} past due` : ""}`],
    ["On free trial", String(o.trials), `${o.trialsEnded} ended without a plan`],
    ["Trial to paid", o.conversion === null ? "–" : `${Math.round(o.conversion * 100)}%`, "of trials that have ended"],
    ["Sign-ups", String(o.signups7), `this week · ${o.signups30} in 30 days`],
    ["AI cost this month", usd(o.aiMonth), o.mrr ? `${Math.round((o.aiMonth / o.mrr) * 100)}% of revenue` : ""],
    ["People", String(o.users), `in ${o.workspaces} workspaces`],
  ];
  return (
    <main className="wrap stack" style={{ paddingTop: 32, paddingBottom: 48 }}>
      <AdminNav active="/admin" title="Admin" sub="Your customers, revenue and the system behind Buzzbite." />

      <section className="admin-tiles">
        {tiles.map(([label, value, note]) => (
          <div key={label} className="card admin-tile"><span className="small muted">{label}</span><b>{value}</b>{note && <span className="small muted">{note}</span>}</div>
        ))}
      </section>

      <section className="card stack">
        <h2 style={{ margin: 0, fontSize: 18 }}>Paying, by plan</h2>
        <div className="row" style={{ gap: 18, flexWrap: "wrap" }}>
          {o.plans.map((p) => <span key={p.plan}><b>{p.count}</b> <span className="muted">{p.plan}</span></span>)}
          {o.cancelled > 0 && <span><b>{o.cancelled}</b> <span className="muted">cancelled</span></span>}
        </div>
      </section>

      <section className="card stack" style={{ overflowX: "auto" }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Newest sign-ups</h2>
          <Link href="/admin/workspaces" className="small">All customers →</Link>
        </div>
        <table className="health"><thead><tr><th>Workspace</th><th>Owner</th><th>Stage</th><th>Signed up</th><th>Brands</th><th>Accounts</th><th>Posts</th><th>Last seen</th><th>$/mo</th></tr></thead><tbody>
          {recent.map((w) => (
            <tr key={w.id}>
              <td><Link href={`/admin/workspaces/${w.id}`}>{w.name}</Link></td>
              <td>{w.owner_name || "–"}<br /><span className="small muted">{w.owner_email}</span></td>
              <td><span className={`chip stage-${stageOf(w).replace(" ", "-")}`}>{stageOf(w)}</span></td>
              <td>{new Date(w.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</td>
              <td>{w.brands}</td><td>{w.accounts}</td><td>{w.posts_total}</td>
              <td>{ago(w.last_seen)}</td>
              <td>{monthlyUsd(w) ? usd(monthlyUsd(w)) : "–"}</td>
            </tr>
          ))}
          {!recent.length && <tr><td colSpan={9} className="muted">No sign-ups yet.</td></tr>}
        </tbody></table>
      </section>
    </main>
  );
}
