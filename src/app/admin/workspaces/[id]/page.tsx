import Link from "next/link";
import { notFound } from "next/navigation";
import { getSession, getWorkspace } from "@/lib/accounts";
import { monthlyUsd, stageOf, workspaceDetail } from "@/lib/admin";
import { PLANS, withExtraBrands } from "@/lib/plans";
import { AdminNav } from "../../AdminNav";
import { WorkspaceActions } from "./WorkspaceActions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Customer · Admin · Buzzbite" };

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");

/** Internal: one customer: people, brands, plan, usage, emails and recent posts. */
export default async function Customer({ params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (s?.workspace.plan !== "internal") notFound();
  const { id } = await params;
  const w = await getWorkspace(id);
  if (!w) notFound();
  const d = await workspaceDetail(id);
  const stage = stageOf(w);
  const plan = withExtraBrands(w.plan, w.billing.extraBrands ?? 0);
  const aiMonth = d.usage.reduce((n, u) => n + Number(u.cost), 0);
  const facts: [string, string][] = [
    ["Stage", stage],
    ["Plan", `${PLANS[w.plan]?.name ?? w.plan}${w.billing.extraBrands ? ` + ${w.billing.extraBrands} extra brand${w.billing.extraBrands === 1 ? "" : "s"}` : ""}`],
    [stage.startsWith("trial") ? "Trial ends" : "Renews", stage.startsWith("trial") ? day(w.trial_ends_at) : `${day(w.billing.currentPeriodEnd)}${w.billing.cancelAtPeriodEnd ? " (cancelled: ends then)" : ""}`],
    ["Pays", monthlyUsd({ plan: w.plan, plan_status: w.plan_status, country: w.country, billing: w.billing }) ? `$${Math.round(monthlyUsd({ plan: w.plan, plan_status: w.plan_status, country: w.country, billing: w.billing }))}/mo via ${w.billing.provider ?? "–"}` : "–"],
    ["AI cost this month", `$${aiMonth.toFixed(2)}`],
    ["Country", w.country ?? "–"],
    ["Signed up", day(w.created_at)],
    ["Promo code", w.promo ?? "–"],
  ];
  return (
    <main className="wrap stack" style={{ paddingTop: 32, paddingBottom: 48 }}>
      <AdminNav active="/admin/workspaces" title={w.name} sub={`${d.members.length} ${d.members.length === 1 ? "person" : "people"} · ${d.brands.length} brand${d.brands.length === 1 ? "" : "s"}`} />
      <p className="small"><Link href="/admin/workspaces">← All customers</Link></p>

      <section className="admin-tiles">
        {facts.map(([k, v]) => <div key={k} className="card admin-tile"><span className="small muted">{k}</span><b style={{ fontSize: 17 }}>{v}</b></div>)}
      </section>

      <WorkspaceActions id={w.id} plan={w.plan} />

      <section className="card stack" style={{ overflowX: "auto" }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>People</h2>
        <table className="health"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Joined</th><th>Last seen</th><th>Tips emails</th></tr></thead><tbody>
          {d.members.map((m) => <tr key={m.id}><td>{m.name || "–"}</td><td><a href={`mailto:${m.email}`}>{m.email}</a></td><td>{m.role}</td><td>{day(m.created_at)}</td><td>{day(m.last_seen_at)}</td><td>{m.emails_off ? "Unsubscribed" : "On"}</td></tr>)}
        </tbody></table>
      </section>

      <section className="card stack" style={{ overflowX: "auto" }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Brands</h2>
        <table className="health"><thead><tr><th>Brand</th><th>Connected</th><th>Posts</th><th>Published</th><th>Created</th></tr></thead><tbody>
          {d.brands.map((b) => <tr key={b.id}><td>{b.name}</td><td>{b.accounts.length ? b.accounts.map((a) => `${a.platform}${a.username ? ` @${a.username}` : ""}`).join(", ") : "none"}</td><td>{b.posts}</td><td>{b.posted}</td><td>{day(b.created_at)}</td></tr>)}
          {!d.brands.length && <tr><td colSpan={5} className="muted">No brand set up yet.</td></tr>}
        </tbody></table>
      </section>

      <div className="admin-two">
        <section className="card stack" style={{ overflowX: "auto" }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Usage this month</h2>
          <p className="small muted" style={{ margin: 0 }}>Allowance: {plan.posts} posts, {plan.videos} videos, {plan.photos} photos, {plan.talks} talking videos, {plan.ads} ad sets.</p>
          <table className="health"><thead><tr><th>What</th><th>Jobs</th><th>Cost</th></tr></thead><tbody>
            {d.usage.map((u) => <tr key={u.kind}><td>{u.kind}</td><td>{u.n}</td><td>${Number(u.cost).toFixed(2)}</td></tr>)}
            {!d.usage.length && <tr><td colSpan={3} className="muted">Nothing yet this month.</td></tr>}
          </tbody></table>
        </section>
        <section className="card stack" style={{ overflowX: "auto" }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Emails sent</h2>
          <table className="health"><thead><tr><th>Email</th><th>Sent</th></tr></thead><tbody>
            {d.emails.map((e) => <tr key={e.key}><td>{e.key}</td><td>{day(e.sent_at)}</td></tr>)}
            {!d.emails.length && <tr><td colSpan={2} className="muted">None yet.</td></tr>}
          </tbody></table>
        </section>
      </div>

      <section className="card stack" style={{ overflowX: "auto" }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Recent posts</h2>
        <table className="health"><thead><tr><th>Post</th><th>Brand</th><th>Type</th><th>Status</th><th>Date</th></tr></thead><tbody>
          {d.posts.map((p) => <tr key={p.id}><td>{p.title}</td><td>{p.brand}</td><td>{p.template}</td><td>{p.status}</td><td>{day(p.publish_on)}</td></tr>)}
          {!d.posts.length && <tr><td colSpan={5} className="muted">No posts yet.</td></tr>}
        </tbody></table>
      </section>
    </main>
  );
}
