import Link from "next/link";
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
      <p className="small"><Link href="/health">← System health</Link></p>
      <div className="head"><div>
        <h1 className="title">Model lab: talking videos</h1>
        <p className="sub">Find fal.ai&rsquo;s talking-face models, then run one presenter photo and one voice line through the ones you tick, to compare lip-sync, realism, speed and price.</p>
      </div></div>
      <Lab initial={await listRuns()} voices={(await listBrands()).flatMap((b) => b.presenters.filter((p) => p.voiceRef).map((p) => ({ label: `${p.name} (${b.name})`, url: p.voiceRef! })))} />
    </main>
  );
}
