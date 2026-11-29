import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { handle } from "@/lib/http";
import { redeemPromo } from "@/lib/promo";

const Body = z.object({ code: z.string().trim().min(2).max(40) });

/** Applies a promo code to the workspace (owners). */
export const POST = handle(async (req: Request) => {
  const s = await requireSession();
  if (s.role !== "owner") return NextResponse.json({ error: "Only the workspace owner can add a promo code." }, { status: 403 });
  const { code } = Body.parse(await req.json());
  const r = await redeemPromo(s.workspace.id, code);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
  const p = r.promo;
  return NextResponse.json({
    ok: true,
    message: p.kind === "trial"
      ? `Code ${p.code} applied: your free trial now runs ${p.trial_days} days from when you signed up.`
      : `Code ${p.code} applied: ${p.percent_off}% off ${p.months ? `your first ${p.months} month${p.months === 1 ? "" : "s"}` : "your plan"} when you choose a plan below.`,
  });
});
