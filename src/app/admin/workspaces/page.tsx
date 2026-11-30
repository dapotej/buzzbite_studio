import { notFound } from "next/navigation";
import { getSession } from "@/lib/accounts";
import { listWorkspaces, monthlyUsd, stageOf } from "@/lib/admin";
import { PLANS } from "@/lib/plans";
import { AdminNav } from "../AdminNav";
import { CustomerTable, type CustomerRow } from "./CustomerTable";

export const dynamic = "force-dynamic";
export const metadata = { title: "Customers · Admin · Buzzbite" };

/** Internal: every workspace, searchable and filterable. */
export default async function Customers() {
  const s = await getSession();
  if (s?.workspace.plan !== "internal") notFound();
  const rows: CustomerRow[] = (await listWorkspaces()).map((w) => ({
    id: w.id, name: w.name, owner: w.owner_name ?? "", email: w.owner_email ?? "", stage: stageOf(w), plan: PLANS[w.plan]?.name ?? w.plan,
    country: w.country ?? "", created: w.created_at, trialEnds: w.trial_ends_at, renews: w.billing.currentPeriodEnd ?? null, cancelling: !!w.billing.cancelAtPeriodEnd,
    members: w.members, brands: w.brands, accounts: w.accounts, postsMonth: w.posts_month, approved: w.approved_total,
    aiMonth: Number(w.ai_month), monthly: monthlyUsd(w), lastSeen: w.last_seen, promo: w.promo,
  }));
  return (
    <main className="wrap stack" style={{ paddingTop: 32, paddingBottom: 48 }}>
      <AdminNav active="/admin/workspaces" title="Customers" sub={`${rows.length} workspaces`} />
      <CustomerTable rows={rows} />
    </main>
  );
}
