import Link from "next/link";
import { Wordmark } from "@/components/Logo";
import { SetupWizard } from "@/components/SetupWizard";
import { requireSession } from "@/lib/accounts";
import { getBrand, listBrands } from "@/lib/db";

export const dynamic = "force-dynamic";

/** New brand setup. ?brand=…&step=… resumes it (connecting an account leaves the page and comes back). */
export default async function SetupPage({ searchParams }: { searchParams: Promise<{ brand?: string; step?: string }> }) {
  const q = await searchParams;
  const [s, brands] = await Promise.all([requireSession(), listBrands()]);
  const resume = q.brand && /^[0-9a-f-]{36}$/.test(q.brand) ? await getBrand(q.brand) : null;
  const others = brands.filter((b) => b.id !== resume?.id);
  return (
    <main className="main">
      <div className="wrap narrow" style={{ gap: 26 }}>
        <div className="row">
          <Link href="/" className="logo" style={{ padding: 0 }}><Wordmark height={22} /></Link>
          <span className="spacer" />
          {(resume || others.length > 0) && <Link className="btn btn-ghost" href={`/b/${resume?.id ?? others[0].id}`}>{resume ? "Finish later" : "Cancel"}</Link>}
        </div>
        <SetupWizard workspaceId={s.workspace.id} initialBrand={resume} initialStep={Number(q.step) || 2} />
      </div>
    </main>
  );
}
