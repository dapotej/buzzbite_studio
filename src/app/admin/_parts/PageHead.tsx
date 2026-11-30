/** The heading of an admin page. */
export function PageHead({ title, sub, children }: { title: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="adm-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="adm-head-actions">{children}</div>}
    </header>
  );
}

/** A number card. `tone` colours the small note. */
export function Stat({ label, value, note, tone }: { label: string; value: React.ReactNode; note?: React.ReactNode; tone?: "good" | "bad" | "warn" }) {
  return (
    <div className="adm-stat">
      <span className="adm-stat-label">{label}</span>
      <b className="adm-stat-value">{value}</b>
      {note && <span className={`adm-stat-note${tone ? ` ${tone}` : ""}`}>{note}</span>}
    </div>
  );
}

/** A panel with a title. */
export function Panel({ title, sub, action, children, flush }: { title: string; sub?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; flush?: boolean }) {
  return (
    <section className="adm-panel">
      <div className="adm-panel-head">
        <div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
        {action}
      </div>
      <div className={flush ? "adm-panel-body flush" : "adm-panel-body"}>{children}</div>
    </section>
  );
}

export const usd = (n: number, cents = false) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`;
export const ago = (iso: string | null) => {
  if (!iso) return "never";
  const h = (Date.now() - new Date(iso).getTime()) / 3600_000;
  return h < 1 ? "just now" : h < 24 ? `${Math.round(h)}h ago` : h < 24 * 60 ? `${Math.round(h / 24)}d ago` : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" });
};
export const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");
