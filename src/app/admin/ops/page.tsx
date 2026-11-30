import Link from "next/link";
import { openAlerts, recentFailures } from "@/lib/admin";
import { health } from "@/lib/system";
import { PageHead, Panel, Stat, ago } from "../_parts/PageHead";
import { RangePicker } from "../_parts/RangePicker";
import { rangeOf } from "../_parts/range";

export const metadata = { title: "Operations" };

/** What's broken or stuck across every customer, newest first. */
export default async function Ops({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const range = rangeOf((await searchParams).range, "7d");
  const [h, alerts, failures] = await Promise.all([health(), openAlerts(), recentFailures(range.from, range.to)]);
  return (
    <>
      <PageHead title="Operations" sub="Problems across every customer. Most fix themselves; these are the ones that didn't.">
        <RangePicker value={range.key} />
      </PageHead>
      <div className="adm-stats">
        <Stat label="Open alerts" value={alerts.length} tone={alerts.length ? "bad" : "good"} note={alerts.length ? "need a look" : "all clear"} />
        <Stat label="Stuck making media" value={h.stuck.length} tone={h.stuck.length ? "bad" : "good"} note="over an hour" />
        <Stat label="Overdue scheduled posts" value={h.overdue.length} tone={h.overdue.length ? "bad" : "good"} note="past their date" />
        <Stat label="Failed generations" value={failures.length} tone={failures.length > 5 ? "warn" : undefined} note={range.label.toLowerCase()} />
      </div>

      <Panel title="Open alerts" flush>
        <table className="adm-table">
          <thead><tr><th>What</th><th>Customer</th><th>Post</th><th>Since</th></tr></thead>
          <tbody>
            {alerts.map((a) => (
              <tr key={a.id}>
                <td><span className="adm-pill stage-past-due">{a.kind}</span> {a.message}</td>
                <td><Link href={`/admin/workspaces/${a.workspace_id}`}>{a.workspace}</Link><span className="adm-sub"> · {a.brand}</span></td>
                <td>{a.post ?? "–"}</td>
                <td>{ago(a.created_at)}</td>
              </tr>
            ))}
            {!alerts.length && <tr><td colSpan={4} className="adm-empty">No open alerts.</td></tr>}
          </tbody>
        </table>
      </Panel>

      <div className="adm-grid-2">
        <Panel title="Stuck making photos or video" sub="Over an hour in 'making'." flush>
          <table className="adm-table">
            <thead><tr><th>Post</th><th>Customer</th><th>Since</th></tr></thead>
            <tbody>
              {h.stuck.map((p) => <tr key={p.id}><td>{p.title}</td><td>{p.workspace}<span className="adm-sub"> · {p.brand}</span></td><td>{ago(p.since)}</td></tr>)}
              {!h.stuck.length && <tr><td colSpan={3} className="adm-empty">None.</td></tr>}
            </tbody>
          </table>
        </Panel>
        <Panel title="Scheduled posts past their date" sub="Booked but never confirmed as published." flush>
          <table className="adm-table">
            <thead><tr><th>Post</th><th>Customer</th><th>Date</th><th>State</th></tr></thead>
            <tbody>
              {h.overdue.map((p) => <tr key={p.id}><td>{p.title}</td><td>{p.workspace}</td><td>{p.publish_on}</td><td>{p.state}</td></tr>)}
              {!h.overdue.length && <tr><td colSpan={4} className="adm-empty">None.</td></tr>}
            </tbody>
          </table>
        </Panel>
      </div>

      <Panel title="Failed generations" sub="Photos, clips and sound that failed in the chosen range. A few are normal (safety filters, provider hiccups); many from one model means trouble." flush>
        <table className="adm-table">
          <thead><tr><th>Type</th><th>Customer</th><th>Model</th><th>Error</th><th>When</th></tr></thead>
          <tbody>
            {failures.map((f) => (
              <tr key={f.id}>
                <td>{f.kind}{f.role ? <span className="adm-sub"> · {f.role}</span> : null}</td>
                <td>{f.workspace}<span className="adm-sub"> · {f.brand}</span></td>
                <td className="adm-mono">{f.fal_endpoint ?? "–"}</td>
                <td className="adm-wrap">{(f.error ?? "").slice(0, 160) || "–"}</td>
                <td>{ago(f.created_at)}</td>
              </tr>
            ))}
            {!failures.length && <tr><td colSpan={5} className="adm-empty">No failures this week.</td></tr>}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
