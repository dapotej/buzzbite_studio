import { notFound } from "next/navigation";
import { getSession } from "@/lib/accounts";
import { opsCounts } from "@/lib/admin";
import { AdminSidebar } from "./_parts/AdminSidebar";

export const dynamic = "force-dynamic";
export const metadata = { title: { default: "Admin · Buzzbite", template: "%s · Admin · Buzzbite" } };

/** The admin portal: Buzzbite's own workspace only. */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const s = await getSession();
  if (s?.workspace.plan !== "internal") notFound();
  const counts = await opsCounts();
  return (
    <div className="adm">
      <AdminSidebar user={s.user.name || s.user.email} issues={counts.issues} />
      <div className="adm-main">{children}</div>
    </div>
  );
}
