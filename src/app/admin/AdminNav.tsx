import Link from "next/link";

const TABS = [["/admin", "Overview"], ["/admin/workspaces", "Customers"], ["/health", "System"], ["/health/lab", "Model lab"]] as const;

/** Tabs across the admin portal (internal only). */
export function AdminNav({ active, title, sub }: { active: string; title: string; sub?: string }) {
  return (
    <>
      <p className="small"><Link href="/">← Back to Buzzbite</Link></p>
      <div className="head"><div>
        <h1 className="title">{title}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div></div>
      <nav className="seg admin-tabs" aria-label="Admin">
        {TABS.map(([href, label]) => <Link key={href} href={href} aria-current={active === href ? "page" : undefined}>{label}</Link>)}
      </nav>
    </>
  );
}
