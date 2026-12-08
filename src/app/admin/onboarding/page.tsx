import Link from "next/link";
import { notFound } from "next/navigation";
import { getSession } from "@/lib/accounts";
import { FUNNEL, signups, type Signup } from "@/lib/onboarding";
import { PageHead, Panel, Stat } from "../_parts/PageHead";

export const dynamic = "force-dynamic";
export const metadata = { title: "Onboarding" };

const PERIODS: [string, string, number | null][] = [["7", "Last 7 days", 7], ["30", "Last 30 days", 30], ["90", "Last 90 days", 90], ["all", "All time", null]];
const TRACKED_FROM = "8 Dec 2026";

const sourceLabel = (s: string) =>
  ({ "": "Direct or unknown", "chatgpt-ad": "ChatGPT ad", "free-posts": "Free posts pack", "chatgpt.com": "ChatGPT (not the ad)",
    instagram: "Instagram", tiktok: "TikTok", linkedin: "LinkedIn", facebook: "Facebook", x: "X (Twitter)", youtube: "YouTube", google: "Google", email: "Email" } as Record<string, string>)[s] ?? s;

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "–");

function counts(list: Signup[]) {
  const reached = FUNNEL.map((_, i) => list.filter((s) => s.reached >= i).length);
  const stopped = FUNNEL.map((_, i) => list.filter((s) => s.reached === i).length);
  return { reached, stopped };
}

/** Internal: how far sign-ups get through setup, where they stop, and where they came from. */
export default async function Onboarding({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if ((await getSession())?.workspace.plan !== "internal") notFound();
  const q = await searchParams;
  const period = PERIODS.find(([k]) => k === q.days) ?? PERIODS[1];
  const all = await signups(period[2] ? new Date(Date.now() - period[2] * 864e5) : null);
  const sources = [...new Set(all.map((s) => s.source))].sort((a, b) => all.filter((s) => s.source === b).length - all.filter((s) => s.source === a).length);
  const source = q.src !== undefined && sources.includes(q.src) ? q.src : undefined;
  const list = source === undefined ? all : all.filter((s) => s.source === source);
  const { reached, stopped } = counts(list);
  const total = reached[0];
  // The step that loses the most people (the last step can't lose anyone).
  const worst = stopped.slice(0, -1).reduce((w, n, i) => (n > stopped[w] ? i : w), 0);
  const madePosts = FUNNEL.findIndex((f) => f.key === "ready");
  const approved = FUNNEL.findIndex((f) => f.key === "approved");

  return (
    <>
      <PageHead title="Onboarding" sub="How far people get after signing up, where they stop, and where they came from." />

      <section className="adm-panel">
        <form className="adm-panel-head adm-filters adm-content-filters" method="get" action="/admin/onboarding">
          <select name="days" defaultValue={period[0]} aria-label="Period">
            {PERIODS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <select name="src" defaultValue={source ?? "*"} aria-label="Source">
            <option value="*">All sources</option>
            {sources.map((s) => <option key={s} value={s}>{sourceLabel(s)}</option>)}
          </select>
          <button type="submit" className="adm-btn">Show</button>
        </form>
      </section>

      <div className="adm-stats">
        <Stat label="Signed up" value={total} />
        <Stat label="Made posts" value={reached[madePosts]} note={pct(reached[madePosts], total)} />
        <Stat label="Approved a post" value={reached[approved]} note={pct(reached[approved], total)} />
        <Stat label="Biggest drop" value={total ? FUNNEL[worst + 1].label : "–"} note={total ? `${stopped[worst]} stopped just before it` : undefined} tone={total ? "bad" : undefined} />
      </div>

      <Panel title="Funnel" sub={`Each bar counts people who got at least that far. Setup screens are recorded from ${TRACKED_FROM}: earlier sign-ups skip from “Business read” to “Asked for posts”.`}>
        <ol className="adm-funnel">
          {FUNNEL.map((f, i) => (
            <li key={f.key} className={i === worst + 1 && total && stopped[worst] ? "worst" : undefined}>
              <span className="adm-funnel-label"><b>{f.label}</b><small>{f.hint}</small></span>
              <span className="adm-funnel-bar"><i style={{ width: total ? `${(reached[i] / total) * 100}%` : 0 }} /></span>
              <span className="adm-funnel-n"><b>{reached[i]}</b> {pct(reached[i], total)}</span>
              <span className="adm-funnel-lost">{i > 0 && stopped[i - 1] ? `−${stopped[i - 1]}` : ""}</span>
            </li>
          ))}
        </ol>
      </Panel>

      <Panel title="Where they came from" flush sub="From the link they signed up through. Visitors who decline cookies are only tracked from the page they landed on.">
        <table className="adm-table"><thead><tr><th>Source</th><th>Signed up</th><th>Business read</th><th>Made posts</th><th>Approved</th><th>Paying</th></tr></thead><tbody>
          {sources.map((s) => {
            const c = counts(all.filter((x) => x.source === s)).reached;
            const learned = FUNNEL.findIndex((f) => f.key === "learned");
            return <tr key={s || "none"}><td><Link href={`/admin/onboarding?days=${period[0]}&src=${encodeURIComponent(s)}`}>{sourceLabel(s)}</Link></td><td>{c[0]}</td>
              <td>{c[learned]} <span className="adm-note">{pct(c[learned], c[0])}</span></td><td>{c[madePosts]} <span className="adm-note">{pct(c[madePosts], c[0])}</span></td>
              <td>{c[approved]}</td><td>{c[FUNNEL.length - 1]}</td></tr>;
          })}
          {!sources.length && <tr><td colSpan={6} className="adm-empty">No sign-ups in this period.</td></tr>}
        </tbody></table>
      </Panel>

      <Panel title="Sign-ups" flush sub="Newest first, with the furthest step each one reached.">
        <table className="adm-table"><thead><tr><th>Signed up</th><th>Customer</th><th>Country</th><th>Source</th><th>Got to</th><th>When</th><th>Posts</th></tr></thead><tbody>
          {list.map((s) => (
            <tr key={s.id}>
              <td>{when(s.created_at)}</td>
              <td><Link href={`/admin/workspaces/${s.id}`}>{s.name}</Link></td>
              <td>{s.country ?? "–"}</td>
              <td>{sourceLabel(s.source)}</td>
              <td><span className={`adm-pill ${s.reached >= approved ? "stage-paying" : s.reached >= madePosts ? "stage-trial" : "stage-trial-ended"}`}>{FUNNEL[s.reached].label}</span></td>
              <td>{s.reached ? when(s.lastAt) : "–"}</td>
              <td>{s.posts}</td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={7} className="adm-empty">No sign-ups in this period.</td></tr>}
        </tbody></table>
      </Panel>
    </>
  );
}
