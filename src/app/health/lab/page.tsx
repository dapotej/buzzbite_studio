import Link from "next/link";
import { AdminNav } from "../../admin/AdminNav";
import { notFound } from "next/navigation";
import { getSession } from "@/lib/accounts";
import { listBrands } from "@/lib/db";
import { listRuns } from "@/lib/lab";
import { Lab } from "./Lab";

export const dynamic = "force-dynamic";
export const metadata = { title: "Model lab · Buzzbite" };

/** Internal: compare fal.ai talking-face models for selfie-style presenter videos. */
export default async function LabPage() {
  const s = await getSession();
  if (s?.workspace.plan !== "internal") notFound();
  return (
    <main className="wrap stack" style={{ paddingTop: 32, paddingBottom: 48 }}>
      <AdminNav active="/health/lab" title="Model lab" sub="Find fal.ai’s talking-face models, then run one presenter photo and one voice line through the ones you tick, to compare lip-sync, realism, speed and price." />
      <Lab initial={await listRuns()} voices={(await listBrands()).flatMap((b) => b.presenters.filter((p) => p.voiceRef).map((p) => ({ label: `${p.name} (${b.name})`, url: p.voiceRef! })))} />
    </main>
  );
}
