import { Alerts } from "@/components/Alerts";
import { Calendar } from "@/components/Calendar";
import { GettingStarted, type Step } from "@/components/GettingStarted";
import { requireSession } from "@/lib/accounts";
import { listOpenAlerts } from "@/lib/alerts";
import { Shell } from "@/components/Shell";
import { gettingStarted, latestTrendReport, listPostsBetween } from "@/lib/db";
import { iso, loadBrandPage, todayIso } from "@/lib/page";

export const dynamic = "force-dynamic";

export default async function CalendarPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ m?: string; view?: string; welcome?: string }> }) {
  const { id } = await params;
  const { m, view, welcome } = await searchParams;
  const { brand, brands, reviewCount } = await loadBrandPage(id);
  const today = todayIso();
  // Default to the month that still has most of its days ahead: from the 20th on, show next month.
  const t = new Date(today + "T00:00:00Z");
  const defMonth = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + (t.getUTCDate() >= 20 ? 1 : 0), 1));
  const month = /^\d{4}-\d{2}$/.test(m ?? "") ? new Date(m + "-01T00:00:00Z") : defMonth;
  const first = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1));
  const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0));
  const gridStart = new Date(first); gridStart.setUTCDate(first.getUTCDate() - ((first.getUTCDay() + 6) % 7));
  const gridEnd = new Date(last); gridEnd.setUTCDate(last.getUTCDate() + (6 - ((last.getUTCDay() + 6) % 7)));
  const s = await requireSession();
  const [posts, report, alerts, progress] = await Promise.all([
    listPostsBetween(id, iso(gridStart), iso(gridEnd)), latestTrendReport(id), listOpenAlerts(s.workspace.id, id), gettingStarted(id),
  ]);
  const paid = s.workspace.plan !== "trial";
  const steps: Step[] = [
    { id: "posts", done: progress.posts > 0, title: "Plan your first posts", why: "Buzzbite writes and designs two weeks of posts for you.", href: `/setup?brand=${id}&step=6`, action: "Plan posts" },
    { id: "accounts", done: brand.social.accounts.length > 0, title: "Connect Instagram and LinkedIn", why: "Approved posts then go out on their own, on time.", href: `/b/${id}/kit?tab=posting#accounts`, action: "Connect" },
    { id: "approve", done: progress.approved > 0, title: "Approve your first post", why: "Nothing goes out until you approve it. Ask for changes in plain words.", href: `/b/${id}/review`, action: "Review posts" },
    { id: "product", done: brand.settings.references.length > 0, title: "Add photos of your product", why: "AI photos then show your real product, not a lookalike.", href: `/b/${id}/kit?tab=photos`, action: "Add photos" },
    { id: "uploads", done: progress.uploads > 0, title: "Upload your own photos and clips", why: "Real photos of your business make the strongest posts. Buzzbite builds posts around them.", href: `/b/${id}/media`, action: "Upload" },
    { id: "presenter", done: brand.presenters.length > 0, title: "Create a presenter for UGC-style videos", why: "A fictional presenter, or you, talking to their phone in short, creator-style videos.", href: `/b/${id}/kit?tab=presenters`, action: "Create" },
    ...(s.workspace.plan === "internal" || s.workspace.plan === "free" ? [] : [{ id: "plan", done: paid, title: "Choose a plan", why: "Keep everything running after your free trial.", href: "/settings#billing", action: "See plans" }]),
  ];
  const ideas = report ? report.items.map((item, index) => ({ ...item, index, reportId: report.id })).filter((i) => !i.addedPostId) : [];
  return (
    <Shell brand={brand} brands={brands} current="calendar" reviewCount={reviewCount}>
      <Alerts alerts={alerts} />
      <GettingStarted brandId={id} steps={steps} welcome={welcome === "1"} />
      <Calendar
        brand={brand} posts={posts} ideas={ideas} today={today} view={view === "week" ? "week" : "month"}
        monthStart={iso(first)} monthEnd={iso(last)} gridStart={iso(gridStart)} gridEnd={iso(gridEnd)}
      />
    </Shell>
  );
}
