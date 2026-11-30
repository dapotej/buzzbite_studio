import { NextResponse } from "next/server";
import { requireSession } from "@/lib/accounts";
import { handle } from "@/lib/http";
import { PaymentError, setupLiveStripe } from "@/lib/payments";

export const maxDuration = 120;

/** Internal: sets Buzzbite up in the live Stripe account (System health → Card payments). */
export const POST = handle(async () => {
  const s = await requireSession();
  if (s.workspace.plan !== "internal") return NextResponse.json({ error: "Not found." }, { status: 404 });
  try {
    return NextResponse.json({ log: await setupLiveStripe() });
  } catch (e) {
    if (e instanceof PaymentError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
});
