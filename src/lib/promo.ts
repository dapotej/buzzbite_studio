import "server-only";
import { neon } from "@neondatabase/serverless";
import { TRIAL_DAYS, type PaidPlanId } from "./plans";

// Promo codes: "trial" codes give extra free days (any country, no payment provider involved);
// "discount" codes take a % off, through a Stripe promotion code for card payments and
// discounted Paystack plans for naira.

const sql = () => neon(process.env.DATABASE_URL!);

export type Promo = {
  code: string; kind: "trial" | "discount"; trial_days: number | null; percent_off: number | null; months: number | null;
  stripe_promotion_code: string | null; paystack_plans: Partial<Record<PaidPlanId, string>> | null;
  expires_at: string | null; max_uses: number | null; uses: number; active: boolean; note: string; created_at: string;
};
export type PromoStats = Promo & { signups: number; paying: number };

export const normalizeCode = (c: string) => c.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 40);

export async function getPromo(code: string): Promise<Promo | null> {
  const c = normalizeCode(code);
  if (!c) return null;
  const rows = await sql()`select * from promo_codes where code = ${c}`;
  return (rows[0] as Promo) ?? null;
}

/**
 * A code from Buzzbite's list, or one made straight in the Stripe dashboard (% off), which is added
 * to the list on first use, with discounted naira plans so it works for Paystack too.
 */
export async function findPromo(code: string): Promise<Promo | null> {
  const known = await getPromo(code);
  const c = normalizeCode(code);
  if (known || c.length < 3) return known;
  try {
    const { findStripePromo, createPaystackDiscountPlans } = await import("./payments");
    const s = await findStripePromo(c);
    if (!s) return null;
    const paystack = await createPaystackDiscountPlans(c, s.percentOff).catch(() => null);
    await insertPromo({ code: c, kind: "discount", trial_days: null, percent_off: s.percentOff, months: s.months, stripe_promotion_code: s.id, paystack_plans: paystack, expires_at: s.expiresAt, max_uses: s.maxUses, note: "Made in Stripe" });
    return getPromo(c);
  } catch (e) {
    console.error("stripe promo lookup failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Why a code can't be used, or null when it can. */
export function promoProblem(p: Promo | null): string | null {
  if (!p || !p.active) return "That promo code doesn't exist.";
  if (p.expires_at && new Date(p.expires_at).getTime() < Date.now()) return "That promo code has expired.";
  if (p.max_uses !== null && p.uses >= p.max_uses) return "That promo code has been fully used.";
  return null;
}

/**
 * Applies a code to a workspace. Trial codes lengthen the free trial (from sign-up), only while it is
 * still a trial; discount codes are remembered and applied when the owner chooses a plan.
 */
export async function redeemPromo(workspaceId: string, code: string): Promise<{ ok: true; promo: Promo } | { ok: false; error: string }> {
  const p = await findPromo(code);
  const problem = promoProblem(p);
  if (problem || !p) return { ok: false, error: problem ?? "That promo code doesn't exist." };
  const [ws] = await sql()`select plan, created_at, promo from workspaces where id = ${workspaceId}`;
  if (!ws) return { ok: false, error: "Workspace not found." };
  if (ws.promo === p.code) return { ok: true, promo: p };
  if (p.kind === "trial") {
    if (ws.plan !== "trial") return { ok: false, error: "Free-trial codes only work during a trial." };
    const days = Math.max(TRIAL_DAYS, p.trial_days ?? TRIAL_DAYS);
    await sql()`update workspaces set trial_ends_at = greatest(trial_ends_at, created_at + make_interval(days => ${days})) where id = ${workspaceId}`;
  }
  await sql()`update workspaces set promo = ${p.code}, promo_at = now() where id = ${workspaceId}`;
  await sql()`update promo_codes set uses = uses + 1 where code = ${p.code}`;
  return { ok: true, promo: p };
}

export async function listPromos(): Promise<PromoStats[]> {
  return (await sql()`
    select p.*,
      (select count(*)::int from workspaces w where w.promo = p.code) as signups,
      (select count(*)::int from workspaces w where w.promo = p.code and w.plan in ('starter', 'growth', 'agency') and w.plan_status = 'active') as paying
    from promo_codes p order by p.created_at desc`) as PromoStats[];
}

export async function insertPromo(p: Omit<Promo, "uses" | "active" | "created_at">): Promise<void> {
  await sql()`insert into promo_codes (code, kind, trial_days, percent_off, months, stripe_promotion_code, paystack_plans, expires_at, max_uses, note)
    values (${p.code}, ${p.kind}, ${p.trial_days}, ${p.percent_off}, ${p.months}, ${p.stripe_promotion_code}, ${p.paystack_plans ? JSON.stringify(p.paystack_plans) : null}::jsonb, ${p.expires_at}, ${p.max_uses}, ${p.note})`;
}

export async function setPromoActive(code: string, active: boolean): Promise<void> {
  await sql()`update promo_codes set active = ${active} where code = ${code}`;
}
