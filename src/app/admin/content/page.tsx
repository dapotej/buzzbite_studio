import Link from "next/link";
import { notFound } from "next/navigation";
import { getSession } from "@/lib/accounts";
import { listWorkspaces } from "@/lib/admin";
import { CONTENT_KINDS, adminBrands, adminContent } from "@/lib/db";
import { PageHead } from "../_parts/PageHead";
import { ContentGallery } from "../_parts/ContentGallery";

export const dynamic = "force-dynamic";
export const metadata = { title: "Content" };

const PER = 24;
const STATUSES: [string, string][] = [["making", "Being made"], ["review", "To review"], ["approved", "Approved"], ["posted", "Posted"]];
const uuid = (s: string | undefined) => (s && /^[0-9a-f-]{36}$/i.test(s) ? s : undefined);

/** Internal: everything customers have made, newest first, view only. */
export default async function Content({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if ((await getSession())?.workspace.plan !== "internal") notFound();
  const q = await searchParams;
  const f = {
    workspace: uuid(q.w), brand: uuid(q.b),
    kind: CONTENT_KINDS.some(([k]) => k === q.kind) ? q.kind : undefined,
    status: STATUSES.some(([s]) => s === q.status) ? q.status : undefined,
    issues: q.issues === "1",
    page: Math.max(1, parseInt(q.page ?? "1", 10) || 1),
  };
  const [data, workspaces, brands] = await Promise.all([
    adminContent({ ...f, per: PER }),
    listWorkspaces(),
    f.workspace ? adminBrands(f.workspace) : Promise.resolve([]),
  ]);
  const pages = Math.max(1, Math.ceil(data.total / PER));
  const link = (page: number) => {
    const p = new URLSearchParams();
    if (f.workspace) p.set("w", f.workspace);
    if (f.brand) p.set("b", f.brand);
    if (f.kind) p.set("kind", f.kind);
    if (f.status) p.set("status", f.status);
    if (f.issues) p.set("issues", "1");
    if (page > 1) p.set("page", String(page));
    const s = p.toString();
    return `/admin/content${s ? `?${s}` : ""}`;
  };
  return (
    <>
      <PageHead title="Content" sub={`${data.total} post${data.total === 1 ? "" : "s"} made by customers · view only`} />
      <section className="adm-panel">
        <form className="adm-panel-head adm-filters adm-content-filters" method="get" action="/admin/content">
          <select name="w" defaultValue={f.workspace ?? ""} aria-label="Customer">
            <option value="">All customers</option>
            {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          {f.workspace && brands.length > 1 && (
            <select name="b" defaultValue={f.brand ?? ""} aria-label="Brand">
              <option value="">All brands</option>
              {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <select name="kind" defaultValue={f.kind ?? ""} aria-label="Type">
            <option value="">All types</option>
            {CONTENT_KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <select name="status" defaultValue={f.status ?? ""} aria-label="Status">
            <option value="">Any status</option>
            {STATUSES.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
          </select>
          <label className="adm-check"><input type="checkbox" name="issues" value="1" defaultChecked={f.issues} /> Only problems</label>
          <button type="submit" className="adm-btn">Show</button>
          {(f.workspace || f.kind || f.status || f.issues) && <Link href="/admin/content" className="adm-link">Clear</Link>}
        </form>
        <div className="adm-panel-body">
          <ContentGallery posts={data.posts} brands={data.brands} showCustomer={!f.workspace} />
          {pages > 1 && (
            <nav className="adm-pager" aria-label="Pages">
              {f.page > 1 ? <Link href={link(f.page - 1)} className="adm-btn">← Newer</Link> : <span />}
              <span className="adm-note">Page {f.page} of {pages}</span>
              {f.page < pages ? <Link href={link(f.page + 1)} className="adm-btn">Older →</Link> : <span />}
            </nav>
          )}
        </div>
      </section>
    </>
  );
}
