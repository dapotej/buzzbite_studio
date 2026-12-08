"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

const ICON: Record<string, string> = {
  overview: "M3 13h8V3H3z M13 21h8v-8h-8z M13 3v6h8V3z M3 21h8v-4H3z",
  onboarding: "M3 4h18l-7 8v6l-4 2v-8z",
  content: "M3 3h18v18H3z M3 15l5-5 4 4 3-3 6 6 M15 8h.01",
  customers: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21c0-4 3-6 7-6s7 2 7 6 M17 11a3 3 0 1 0 0-6 M22 21c0-3-2-5-5-5.5",
  money: "M12 2v20 M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6",
  ops: "M22 12h-4l-3 9L9 3l-3 9H2",
  promos: "M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z M7 7h.01",
  emails: "M3 5h18v14H3z M3 6l9 7 9-7",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  free: "M20 12v9H4v-9 M2 7h20v5H2z M12 21V7 M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z",
  lab: "M9 3h6 M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3",
};

const GROUPS: { label: string; items: [string, string, keyof typeof ICON][] }[] = [
  { label: "Business", items: [["/admin", "Overview", "overview"], ["/admin/workspaces", "Customers", "customers"], ["/admin/onboarding", "Onboarding", "onboarding"], ["/admin/content", "Content", "content"], ["/admin/money", "Money", "money"]] },
  { label: "Run", items: [["/admin/ops", "Operations", "ops"], ["/admin/prospects", "Free posts", "free"], ["/admin/promos", "Promo codes", "promos"], ["/admin/emails", "Emails", "emails"]] },
  { label: "System", items: [["/admin/settings", "Settings", "settings"], ["/admin/lab", "Model lab", "lab"]] },
];

/** The admin portal's sidebar (a top bar with a menu on phones). */
export function AdminSidebar({ user, issues }: { user: string; issues: number }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const active = (href: string) => (href === "/admin" ? path === "/admin" : path.startsWith(href));
  return (
    <aside className={`adm-side${open ? " open" : ""}`}>
      <div className="adm-brand">
        <Link href="/admin" className="adm-logo"><img src="/wordmark-white.png?v=2" alt="Buzzbite" width="104" height="20" /><span>Admin</span></Link>
        <button type="button" className="adm-menu" aria-expanded={open} aria-label="Menu" onClick={() => setOpen(!open)}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </div>
      <nav className="adm-nav" aria-label="Admin">
        {GROUPS.map((g) => (
          <div key={g.label} className="adm-group">
            <span className="adm-group-label">{g.label}</span>
            {g.items.map(([href, label, icon]) => (
              <Link key={href} href={href} aria-current={active(href) ? "page" : undefined} onClick={() => setOpen(false)}>
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d={ICON[icon]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                <span>{label}</span>
                {icon === "ops" && issues > 0 && <b className="adm-badge">{issues}</b>}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="adm-foot">
        <span title={user}>{user}</span>
        <Link href="/">Back to the app →</Link>
      </div>
    </aside>
  );
}
