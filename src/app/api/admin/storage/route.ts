import { NextResponse } from "next/server";
import { requireSession } from "@/lib/accounts";
import { testR2 } from "@/lib/files";
import { handle } from "@/lib/http";
import { cleanStorage, moveToR2 } from "@/lib/storage";
import { rebookScheduled } from "@/lib/system";
import { setSetting } from "@/lib/settings";

export const maxDuration = 300;

/** Internal: storage use and clean-up, the R2 check, and moving old files to R2. */
export const POST = handle(async (req: Request) => {
  const s = await requireSession();
  if (s.workspace.plan !== "internal" || s.role !== "owner") return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const { action, apply } = (await req.json().catch(() => ({}))) as { action?: "test" | "move" | "check" | "rebook"; apply?: boolean };
  try {
    if (action === "test") return NextResponse.json(await testR2());
    if (action === "rebook") {
      const r = await rebookScheduled();
      await setSetting("rebooked_after_r2", new Date().toISOString());
      return NextResponse.json(r);
    }
    if (action === "move") return NextResponse.json(await moveToR2());
    return NextResponse.json(await cleanStorage(!!apply));
  } catch (e) {
    console.error("storage action failed:", action, e);
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
});
