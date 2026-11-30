"use client";
import Link from "next/link";
import { useMemo, useState } from "react";

export type CustomerRow = {
  id: string; name: string; owner: string; email: string; stage: string; plan: string; country: string; created: string;
  trialEnds: string | null; renews: string | null; cancelling: boolean; members: number; brands: number; accounts: number;
  postsMonth: number; approved: number; aiMonth: number; monthly: number; lastSeen: string | null; promo: string | null;
};

const STAGES = ["all", "trial", "trial ended", "paying", "past due", "cancelled", "complimentary", "internal"];
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" }) : "–");
const ago = (iso: string | null) => {
  if (!iso) return "never";
  const h = (Date.now() - new Date(iso).getTime()) / 3600_000;
  return h < 1 ? "just now" : h < 24 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`;
};

/** Internal: the customer list, with search and a stage filter. */
export function CustomerTable({ rows }: { rows: CustomerRow[] }) {
  const [q, setQ] = useState("");
  const [stage, setStage] = useState("all");
  const shown = useMemo(() => rows.filter((r) => (stage === "all" || r.stage === stage)
    && (!q.trim() || `${r.name} ${r.owner} ${r.email} ${r.country} ${r.promo ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))), [rows, q, stage]);
  const counts = useMemo(() => Object.fromEntries(STAGES.map((s) => [s, s === "all" ? rows.length : rows.filter((r) => r.stage === s).length])), [rows]);
  return (
    <section className="card stack" style={{ overflowX: "auto" }}>
      <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, country or promo code" aria-label="Search customers" style={{ flex: "1 1 260px", maxWidth: 380 }} />
        <div className="seg" role="group" aria-label="Stage">
          {STAGES.filter((s) => s === "all" || counts[s]).map((s) => (
            <button key={s} type="button" aria-pressed={stage === s} onClick={() => setStage(s)}>{s === "all" ? "All" : s[0].toUpperCase() + s.slice(1)} <span className="muted">{counts[s]}</span></button>
          ))}
        </div>
      </div>
      <table className="health">
        <thead><tr><th>Workspace</th><th>Owner</th><th>Stage</th><th>Signed up</th><th>Trial ends / renews</th><th>Brands</th><th>Accounts</th><th>Posts this month</th><th>Approved</th><th>AI this month</th><th>$/mo</th><th>Last seen</th></tr></thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.id}>
              <td><Link href={`/admin/workspaces/${r.id}`}><b>{r.name}</b></Link>{r.country && <span className="small muted"> · {r.country}</span>}{r.promo && <><br /><span className="small muted">code {r.promo}</span></>}</td>
              <td>{r.owner || "–"}<br /><span className="small muted">{r.email}</span>{r.members > 1 && <span className="small muted"> +{r.members - 1}</span>}</td>
              <td><span className={`chip stage-${r.stage.replace(" ", "-")}`}>{r.stage}</span>{r.stage !== "trial" && r.stage !== "trial ended" && <><br /><span className="small muted">{r.plan}</span></>}</td>
              <td>{day(r.created)}</td>
              <td>{r.stage.startsWith("trial") ? day(r.trialEnds) : r.renews ? `${day(r.renews)}${r.cancelling ? " (ends)" : ""}` : "–"}</td>
              <td>{r.brands}</td><td>{r.accounts}</td><td>{r.postsMonth}</td><td>{r.approved}</td>
              <td>${r.aiMonth.toFixed(2)}</td>
              <td>{r.monthly ? `$${Math.round(r.monthly)}` : "–"}</td>
              <td>{ago(r.lastSeen)}</td>
            </tr>
          ))}
          {!shown.length && <tr><td colSpan={12} className="muted">No customers match.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}
