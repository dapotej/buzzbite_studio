import { NextResponse } from "next/server";
import { requireSession } from "@/lib/accounts";
import { handle } from "@/lib/http";
import { cleanStorage } from "@/lib/storage";

export const maxDuration = 300;

/** Internal: how much Blob storage is used and what can go. POST with {apply:true} deletes it. */
export const POST = handle(async (req: Request) => {
  const s = await requireSession();
  if (s.workspace.plan !== "internal" || s.role !== "owner") return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const { apply } = (await req.json().catch(() => ({}))) as { apply?: boolean };
  try {
    return NextResponse.json(await cleanStorage(!!apply));
  } catch (e) {
    return NextResponse.json({ error: `Vercel Blob refused: ${e instanceof Error ? e.message : e}` }, { status: 502 });
  }
});
