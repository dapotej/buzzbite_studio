import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { handle } from "@/lib/http";
import { usageFor } from "@/lib/limits";
import { PaymentError, addExtraBrand, removeExtraBrand } from "@/lib/payments";
import { PLANS } from "@/lib/plans";

const Body = z.object({ action: z.enum(["add", "remove"]) });

/** Agency: adds or removes one paid brand beyond the 3 included. Owners only. */
export const POST = handle(async (req: Request) => {
  const s = await requireSession();
  if (s.role !== "owner") return NextResponse.json({ error: "Only the workspace owner can change billing." }, { status: 403 });
  const { action } = Body.parse(await req.json());
  try {
    if (action === "add") return NextResponse.json({ ok: true, ...(await addExtraBrand(s.workspace, s.user.email, new URL(req.url).origin)) });
    const extra = s.workspace.billing.extraBrands ?? 0;
    const { brands } = await usageFor(s.workspace.id);
    if (brands > PLANS.agency.brands + extra - 1) {
      return NextResponse.json({ error: `You have ${brands} brands. Delete one first, then remove the extra brand.` }, { status: 400 });
    }
    await removeExtraBrand(s.workspace);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof PaymentError) return NextResponse.json({ error: e.message }, { status: 502 });
    throw e;
  }
});
