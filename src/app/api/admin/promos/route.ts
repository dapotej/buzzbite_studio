import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { handle } from "@/lib/http";
import { PaymentError, createPaystackDiscountPlans, createStripePromo, setStripePromoActive } from "@/lib/payments";
import { getPromo, insertPromo, listPromos, normalizeCode, setPromoActive } from "@/lib/promo";

const Create = z.object({
  code: z.string().trim().min(3).max(40),
  kind: z.enum(["trial", "discount"]),
  trialDays: z.number().int().min(15).max(90).optional(),
  percentOff: z.number().int().min(5).max(90).optional(),
  months: z.number().int().min(1).max(24).nullable().optional(),
  expiresAt: z.iso.date().nullable().optional(),
  maxUses: z.number().int().min(1).max(100000).nullable().optional(),
  note: z.string().trim().max(200).default(""),
});

async function internal() {
  const s = await requireSession();
  return s.workspace.plan === "internal";
}

export const GET = handle(async () => {
  if (!(await internal())) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ promos: await listPromos() });
});

/** Creates a code. A discount also gets its Stripe promotion code and discounted Paystack plans. */
export const POST = handle(async (req: Request) => {
  if (!(await internal())) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const b = Create.parse(await req.json());
  const code = normalizeCode(b.code);
  if (code.length < 3) return NextResponse.json({ error: "Use letters and numbers, at least 3." }, { status: 400 });
  if (await getPromo(code)) return NextResponse.json({ error: "That code already exists." }, { status: 400 });
  if (b.kind === "trial" && !b.trialDays) return NextResponse.json({ error: "How many free days?" }, { status: 400 });
  if (b.kind === "discount" && !b.percentOff) return NextResponse.json({ error: "How much off?" }, { status: 400 });
  const expiresAt = b.expiresAt ? new Date(`${b.expiresAt}T23:59:59Z`).toISOString() : null;
  let stripe: string | null = null;
  let paystack = null;
  try {
    if (b.kind === "discount") {
      stripe = await createStripePromo(code, b.percentOff!, b.months ?? null, { expiresAt, maxUses: b.maxUses ?? null });
      paystack = await createPaystackDiscountPlans(code, b.percentOff!);
    }
  } catch (e) {
    if (e instanceof PaymentError) return NextResponse.json({ error: `The payment provider refused: ${e.message}` }, { status: 502 });
    throw e;
  }
  await insertPromo({
    code, kind: b.kind, trial_days: b.kind === "trial" ? b.trialDays! : null, percent_off: b.kind === "discount" ? b.percentOff! : null,
    months: b.kind === "discount" ? b.months ?? null : null, stripe_promotion_code: stripe, paystack_plans: paystack,
    expires_at: expiresAt, max_uses: b.maxUses ?? null, note: b.note,
  });
  return NextResponse.json({ promos: await listPromos() });
});

const Toggle = z.object({ code: z.string().max(40), active: z.boolean() });

/** Switches a code off (or back on). Codes are never deleted, so sign-ups keep their record. */
export const PATCH = handle(async (req: Request) => {
  if (!(await internal())) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const b = Toggle.parse(await req.json());
  const p = await getPromo(b.code);
  if (!p) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (p.stripe_promotion_code) await setStripePromoActive(p.stripe_promotion_code, b.active).catch((e) => console.error("stripe promo toggle failed", e));
  await setPromoActive(p.code, b.active);
  return NextResponse.json({ promos: await listPromos() });
});
