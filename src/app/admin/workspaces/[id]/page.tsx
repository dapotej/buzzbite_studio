import Link from "next/link";
import { notFound } from "next/navigation";
import { getWorkspace } from "@/lib/accounts";
import { monthlyUsd, stageOf, workspaceDetail } from "@/lib/admin";
import { PLANS, withExtraBrands } from "@/lib/plans";
import { PageHead, Panel, Stat } from "../../_parts/PageHead";
import { ContentGallery } from "../../_parts/ContentGallery";
import { adminContent } from "@/lib/db";
import { WorkspaceActions } from "./WorkspaceActions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Customer" };

const siteHref = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u}`);
const siteLabel = (u: string) => u.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");

/** Internal: one customer: people, brands, plan, usage, emails and recent posts. */
export default async function Customer({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const w = await getWorkspace(id);
  if (!w) notFound();
  const [d, content] = await Promise.all([workspaceDetail(id), adminContent({ workspace: id, per: 12 })]);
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
    <>
      <p className="adm-crumb"><Link href="/admin/workspaces">Customers</Link> / {w.name}</p>
      <PageHead title={w.name} sub={`${d.members.length} ${d.members.length === 1 ? "person" : "people"} · ${d.brands.length} brand${d.brands.length === 1 ? "" : "s"}`} />

      <div className="adm-stats adm-facts">
        {facts.map(([k, v]) => <Stat key={k} label={k} value={v} />)}
      </div>

      <WorkspaceActions id={w.id} plan={w.plan} />

      <Panel title="People" flush>
        <table className="adm-table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Joined</th><th>Last seen</th><th>Tips emails</th></tr></thead><tbody>
          {d.members.map((m) => <tr key={m.id}><td>{m.name || "–"}</td><td><a href={`mailto:${m.email}`}>{m.email}</a></td><td>{m.role}</td><td>{day(m.created_at)}</td><td>{day(m.last_seen_at)}</td><td>{m.emails_off ? "Unsubscribed" : "On"}</td></tr>)}
        </tbody></table>
      </Panel>

      <Panel title="Brands" flush>
        <table className="adm-table"><thead><tr><th>Brand</th><th>Website</th><th>Connected</th><th>Posts</th><th>Published</th><th>Created</th></tr></thead><tbody>
          {d.brands.map((b) => <tr key={b.id}><td>{b.name}</td><td>{b.website ? <a href={siteHref(b.website)} target="_blank" rel="noopener noreferrer">{siteLabel(b.website)}</a> : "–"}</td><td>{b.accounts.length ? b.accounts.map((a) => `${a.platform}${a.username ? ` @${a.username}` : ""}`).join(", ") : "none"}</td><td>{b.posts}</td><td>{b.posted}</td><td>{day(b.created_at)}</td></tr>)}
          {!d.brands.length && <tr><td colSpan={6} className="adm-empty">No brand set up yet.</td></tr>}
        </tbody></table>
      </Panel>

      <div className="adm-grid-2">
        <Panel title="Usage this month" flush>
          <p className="adm-note">Allowance: {plan.posts} posts, {plan.videos} videos, {plan.photos} photos, {plan.talks} UGC-style videos, {plan.ads} ad sets.</p>
          <table className="adm-table"><thead><tr><th>What</th><th>Jobs</th><th>Cost</th></tr></thead><tbody>
            {d.usage.map((u) => <tr key={u.kind}><td>{u.kind}</td><td>{u.n}</td><td>${Number(u.cost).toFixed(2)}</td></tr>)}
            {!d.usage.length && <tr><td colSpan={3} className="adm-empty">Nothing yet this month.</td></tr>}
          </tbody></table>
        </Panel>
        <Panel title="Emails sent" flush>
          <table className="adm-table"><thead><tr><th>Email</th><th>Sent</th></tr></thead><tbody>
            {d.emails.map((e) => <tr key={e.key}><td>{e.key}</td><td>{day(e.sent_at)}</td></tr>)}
            {!d.emails.length && <tr><td colSpan={2} className="adm-empty">None yet.</td></tr>}
          </tbody></table>
        </Panel>
      </div>

      <Panel title="Content" sub={`${content.total} post${content.total === 1 ? "" : "s"} · the newest 12 · view only`} action={content.total ? <Link href={`/admin/content?w=${w.id}`} className="adm-link">All their content →</Link> : undefined}>
        <ContentGallery posts={content.posts} brands={content.brands} showCustomer={false} />
      </Panel>
    </>
  );
}
