import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { findWorkspaceByBilling, getWorkspace, setWorkspacePlan, type Workspace } from "./accounts";
import { notifyWorkspace } from "./notify";
import { EXTRA_BRAND, PLANS, isComplimentary, providerForCountry, type PaidPlanId, type PlanStatus } from "./plans";
import { getPromo, promoProblem } from "./promo";
import { getSetting } from "./settings";
import { EMAILS, quietly, sendOnce } from "./lifecycle";

// Stripe (cards, USD) and Paystack (NGN), called over their REST APIs. Each stays
// switched off until its keys are set in the environment.
export class PaymentError extends Error {}

// ---------- Stripe set-up: sandbox from env vars, live from the database ----------
// With a live key (sk_live_/rk_live_), the price ids, portal and webhook secret come from the
// live set-up saved by System health → "Set up live Stripe"; card payments stay off until it has run.
export type StripeLive = { prices: Record<PaidPlanId | "extra", string>; portal: string; webhookId: string; webhookSecret: string; at: string };
export const STRIPE_LIVE_KEY = "stripe_live";
let live: StripeLive | null = null;
let liveLoadedAt = 0;
export const stripeLiveKey = () => /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY ?? "");
/** Loads the live set-up (cached for a minute). Call before reading prices or checking signatures. */
export async function loadStripeConfig(force = false): Promise<StripeLive | null> {
  if (!stripeLiveKey()) return (live = null);
  if (force || Date.now() - liveLoadedAt > 60_000) { live = await getSetting<StripeLive>(STRIPE_LIVE_KEY); liveLoadedAt = Date.now(); }
  return live;
}
export const stripeReady = () => Boolean(process.env.STRIPE_SECRET_KEY && (stripeLiveKey()
  ? live?.prices.starter && live.webhookSecret
  : process.env.STRIPE_WEBHOOK_SECRET && process.env.STRIPE_PRICE_STARTER));
/**
 * How this workspace pays: a workspace already paying keeps its provider; otherwise its country
 * decides (Paystack in naira for Nigeria, Stripe in USD elsewhere), falling back to Stripe while
 * Paystack isn't set up.
 */
export function paymentProviderFor(ws: Workspace, ipCountry?: string | null): "stripe" | "paystack" {
  if (ws.billing.provider && ws.billing.subscriptionId && ws.plan_status !== "canceled") return ws.billing.provider;
  const wanted = providerForCountry(ws.country ?? ipCountry);
  return wanted === "paystack" && !paystackReady() ? "stripe" : wanted;
}

export const paystackReady = () => Boolean(process.env.PAYSTACK_SECRET_KEY && process.env.PAYSTACK_PLAN_STARTER);

const stripePrice = (plan: PaidPlanId) => (stripeLiveKey() ? live?.prices[plan] : process.env[`STRIPE_PRICE_${plan.toUpperCase()}`]);
const paystackPlan = (plan: PaidPlanId) => process.env[`PAYSTACK_PLAN_${plan.toUpperCase()}`];
const planFromStripePrice = (price: string | undefined): PaidPlanId | null =>
  (["starter", "growth", "agency"] as PaidPlanId[]).find((p) => stripePrice(p) === price) ?? null;
const isPaidPlan = (p: unknown): p is PaidPlanId => p === "starter" || p === "growth" || p === "agency";
const EXTRA_PRICE = () => (stripeLiveKey() ? live?.prices.extra : process.env.STRIPE_PRICE_EXTRA_BRAND);
const EXTRA_PLAN = () => process.env.PAYSTACK_PLAN_EXTRA_BRAND;
type StripeItem = { id: string; quantity?: number; price?: { id?: string } };
/** The plan a Stripe subscription is for: its plan item, whichever position it is in. */
const planOfSubscription = (sub: Record<string, any>): PaidPlanId | null =>
  ((sub.items?.data ?? []) as StripeItem[]).map((i) => planFromStripePrice(i.price?.id)).find(Boolean) ?? null;
/** How many extra brands a Stripe subscription pays for. */
const extraBrandsOf = (sub: Record<string, any>): number =>
  ((sub.items?.data ?? []) as StripeItem[]).filter((i) => i.price?.id && i.price.id === EXTRA_PRICE()).reduce((n, i) => n + (i.quantity ?? 1), 0);

// ---------- Stripe ----------
// Hosted Checkout (subscription mode) to subscribe, the Customer Portal to switch plans, update
// the card or cancel, and webhooks to keep the workspace in step. One Stripe customer and at
// most one subscription per workspace.
async function stripe<T>(path: string, form: Record<string, string> | null, opts: { idempotencyKey?: string; method?: "DELETE" } = {}): Promise<T> {
  await loadStripeConfig();
  const headers: Record<string, string> = { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` };
  if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  const res = await fetch(`https://api.stripe.com/v1${path}`, { method: opts.method ?? (form ? "POST" : "GET"), headers, body: form ? new URLSearchParams(form).toString() : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new PaymentError(data?.error?.message ?? `Stripe error (${res.status}).`);
  return data as T;
}

/** The workspace's Stripe customer, created once and reused for every checkout. */
async function stripeCustomer(ws: Workspace, email: string): Promise<string> {
  // The same field holds a Paystack customer code for naira workspaces; only reuse a Stripe id.
  if (ws.billing.customerId?.startsWith("cus_")) return ws.billing.customerId;
  const c = await stripe<{ id: string }>("/customers", { email, name: ws.name, "metadata[workspace_id]": ws.id }, { idempotencyKey: `customer-${ws.id}` });
  await setWorkspacePlan(ws.id, { billing: { customerId: c.id } });
  return c.id;
}

/** True when the workspace already pays by card: plan changes then go through the portal. */
const hasStripeSubscription = (ws: Workspace) => ws.billing.provider === "stripe" && !!ws.billing.subscriptionId && ws.plan_status !== "canceled";

/**
 * Stripe's tax category for Buzzbite: software as a service, business use. Stripe Managed Payments
 * (Stripe as merchant of record, handling sales tax and VAT) needs one on every product.
 */
const SAAS_TAX_CODE = "txcd_10103001";

/** Gives a price's product the SaaS tax category, for products made before it was set. */
async function ensureTaxCode(price: string) {
  const p = await stripe<{ product: string }>(`/prices/${price}`, null);
  await stripe(`/products/${p.product}`, { tax_code: SAAS_TAX_CODE });
}

export async function stripeCheckout(ws: Workspace, plan: PaidPlanId, email: string, origin: string, currency: "usd" | "gbp" = "usd"): Promise<string> {
  await loadStripeConfig();
  const price = stripePrice(plan);
  if (!stripeReady() || !price) throw new PaymentError("Card payments aren't switched on yet.");
  // Already subscribed: switch plans in the portal instead of starting a second subscription.
  if (hasStripeSubscription(ws)) return stripePortal(ws, origin, true);
  const customer = await stripeCustomer(ws, email);
  const promo = ws.promo ? await getPromo(ws.promo) : null;
  const discount = promo?.kind === "discount" && promo.stripe_promotion_code && !promoProblem(promo) ? promo.stripe_promotion_code : null;
  const form: Record<string, string> = {
    mode: "subscription",
    customer,
    // Each plan's price holds US dollars and pounds; charge in the workspace's currency.
    currency,
    "line_items[0][price]": price, "line_items[0][quantity]": "1",
    success_url: `${origin}/settings?billing=success#billing`, cancel_url: `${origin}/settings#billing`,
    client_reference_id: ws.id, "metadata[workspace_id]": ws.id, "metadata[plan]": plan,
    "subscription_data[metadata][workspace_id]": ws.id, "subscription_data[metadata][plan]": plan,
    "subscription_data[billing_mode][type]": "flexible",
    // A code the workspace already has is applied; otherwise the customer can type one in.
    ...(discount ? { "discounts[0][promotion_code]": discount } : { allow_promotion_codes: "true" }),
    "customer_update[name]": "auto", "customer_update[address]": "auto",
  };
  try {
    return (await stripe<{ url: string }>("/checkout/sessions", form)).url;
  } catch (e) {
    // Products set up before Managed Payments have no tax category: add it once and try again.
    if (!(e instanceof PaymentError) || !/tax code/i.test(e.message)) throw e;
    await ensureTaxCode(price);
    return (await stripe<{ url: string }>("/checkout/sessions", form)).url;
  }
}

export async function stripePortal(ws: Workspace, origin: string, toPlans = false): Promise<string> {
  await loadStripeConfig();
  if (!ws.billing.customerId) throw new PaymentError("No card subscription to manage.");
  const form: Record<string, string> = { customer: ws.billing.customerId, return_url: `${origin}/settings#billing` };
  const portal = stripeLiveKey() ? live?.portal : process.env.STRIPE_PORTAL_CONFIG;
  if (portal) form.configuration = portal;
  // Straight to "change plan" when the owner picked another plan in Buzzbite.
  if (toPlans && (ws.billing.extraBrands ?? 0) > 0) {
    throw new PaymentError("Remove your extra brands first (Settings → Plan and billing), then change plan.");
  }
  if (toPlans && ws.billing.subscriptionId) Object.assign(form, { "flow_data[type]": "subscription_update", "flow_data[subscription_update][subscription]": ws.billing.subscriptionId });
  return (await stripe<{ url: string }>("/billing_portal/sessions", form)).url;
}

/** Checks the Stripe-Signature header (t=…,v1=…) against the raw body. */
export async function verifyStripeSignature(raw: string, header: string | null): Promise<boolean> {
  await loadStripeConfig();
  const secrets = [live?.webhookSecret, process.env.STRIPE_WEBHOOK_SECRET].filter((x): x is string => !!x);
  return secrets.some((secret) => signedWith(secret, raw, header));
}
function signedWith(secret: string, raw: string, header: string | null): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${raw}`).digest();
  return header.split(",").filter((kv) => kv.startsWith("v1=")).some((kv) => {
    const sig = Buffer.from(kv.slice(3), "hex");
    return sig.length === expected.length && timingSafeEqual(sig, expected);
  });
}

const stripeStatus = (s: string): PlanStatus => (s === "active" || s === "trialing" ? "active" : s === "past_due" || s === "unpaid" ? "past_due" : "canceled");

type StripeEvent = { id?: string; type: string; created?: number; livemode?: boolean; data: { object: Record<string, any> } };

/** Newer API versions keep the period end on the subscription item; older ones on the subscription. */
function periodEnd(sub: Record<string, any>): string | undefined {
  const t = sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end;
  return t ? new Date(t * 1000).toISOString() : undefined;
}

async function workspaceFor(o: Record<string, any>, subscriptionId?: string): Promise<Workspace | null> {
  const wsId = o.metadata?.workspace_id ?? o.subscription_details?.metadata?.workspace_id ?? o.parent?.subscription_details?.metadata?.workspace_id;
  return (wsId && (await getWorkspace(wsId)))
    || (subscriptionId ? await findWorkspaceByBilling("subscriptionId", subscriptionId) : null)
    || (o.customer ? await findWorkspaceByBilling("customerId", o.customer) : null);
}

export async function handleStripeEvent(e: StripeEvent): Promise<void> {
  await loadStripeConfig();
  // With a live key, sandbox events (still sent by the sandbox webhook) must not touch real workspaces.
  if (stripeLiveKey() && e.livemode === false) return;
  const o = e.data.object;
  if (e.type === "checkout.session.completed") {
    const wsId = o.metadata?.workspace_id ?? o.client_reference_id;
    const plan = o.metadata?.plan;
    const target = wsId ? await getWorkspace(wsId) : null;
    if (!wsId || !isPaidPlan(plan) || !target || isComplimentary(target.plan)) return;
    await setWorkspacePlan(wsId, { plan, plan_status: "active", billing: { provider: "stripe", customerId: o.customer, subscriptionId: o.subscription, cancelAtPeriodEnd: false } });
    await quietly(sendOnce(wsId, `plan-started:${o.subscription}`, EMAILS.planStarted(plan)));
    return;
  }
  if (e.type === "customer.subscription.created" || e.type === "customer.subscription.updated" || e.type === "customer.subscription.deleted") {
    const ws = await workspaceFor(o, o.id);
    if (!ws || isComplimentary(ws.plan)) return; // complimentary workspaces are never changed by billing
    // Events can arrive out of order: never let an older one undo a newer change.
    if (e.created && ws.billing.lastEventAt && e.created < ws.billing.lastEventAt) return;
    // Another subscription than the workspace's current one (e.g. an old cancelled one): ignore.
    if (ws.billing.subscriptionId && ws.billing.subscriptionId !== o.id && e.type === "customer.subscription.deleted") return;
    const plan = planOfSubscription(o) ?? (isPaidPlan(o.metadata?.plan) ? o.metadata.plan : null);
    const cancelling = Boolean(o.cancel_at_period_end || o.cancel_at);
    if (e.type === "customer.subscription.updated" && plan && isPaidPlan(ws.plan) && plan !== ws.plan && ws.plan_status === "active")
      await quietly(sendOnce(ws.id, `plan-changed:${o.id}:${e.id ?? plan}`, EMAILS.planChanged(plan)));
    if (e.type === "customer.subscription.updated" && cancelling && !ws.billing.cancelAtPeriodEnd)
      await quietly(sendOnce(ws.id, `plan-cancel:${o.id}:${periodEnd(o) ?? ""}`, EMAILS.planCancelled(periodEnd(o) ?? null)));
    await setWorkspacePlan(ws.id, {
      ...(plan ? { plan } : {}),
      plan_status: e.type === "customer.subscription.deleted" ? "canceled" : stripeStatus(o.status),
      billing: {
        provider: "stripe", subscriptionId: o.id, customerId: o.customer, currentPeriodEnd: periodEnd(o),
        cancelAtPeriodEnd: Boolean(o.cancel_at_period_end || o.cancel_at), ...(e.created ? { lastEventAt: e.created } : {}),
        extraBrands: e.type === "customer.subscription.deleted" ? 0 : extraBrandsOf(o),
      },
    });
    return;
  }
  if (e.type === "invoice.paid" || e.type === "invoice.payment_failed") {
    const subId = o.subscription ?? o.parent?.subscription_details?.subscription;
    if (!subId) return;
    const ws = await workspaceFor(o, subId);
    if (!ws || isComplimentary(ws.plan) || ws.billing.subscriptionId !== subId) return;
    if (e.type === "invoice.paid") {
      if (ws.plan_status === "past_due") await setWorkspacePlan(ws.id, { plan_status: "active" });
      return;
    }
    await setWorkspacePlan(ws.id, { plan_status: "past_due" });
    await notifyWorkspace(ws.id, {
      kind: "failed", dedupe: `payment-failed:${o.id}`,
      title: "Your Buzzbite payment didn't go through",
      body: "Update your card in Settings → Plan and billing. Stripe will try again over the next few days; posting stops if it can't be paid.",
      link: "/settings#billing",
    });
  }
}

// ---------- Paystack ----------
async function paystack<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://api.paystack.co${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.status === false) throw new PaymentError(data?.message ?? `Paystack error (${res.status}).`);
  return data.data as T;
}

export async function paystackCheckout(ws: Workspace, plan: PaidPlanId, email: string, origin: string): Promise<string> {
  const code = paystackPlan(plan);
  if (!paystackReady() || !code) throw new PaymentError("Naira payments aren't switched on yet.");
  // Paystack can't switch a running subscription to another plan, and a second checkout would bill twice.
  if (ws.billing.provider === "paystack" && ws.billing.subscriptionId && ws.plan_status !== "canceled") {
    throw new PaymentError(`You're on ${PLANS[ws.plan]?.name ?? "a plan"} already. To change plans, cancel it in Manage billing, then choose the new plan here.`);
  }
  if (plan !== "agency" && (ws.billing.extraSubs?.length ?? 0) > 0) throw new PaymentError("Remove your extra brands first (Settings → Plan and billing), then change plan.");
  // A discount code maps to its own, cheaper naira plan.
  const promo = ws.promo ? await getPromo(ws.promo) : null;
  const discounted = promo?.kind === "discount" && !promoProblem(promo) ? promo.paystack_plans?.[plan] : undefined;
  const pct = discounted ? promo!.percent_off ?? 0 : 0;
  const amount = Math.round((PLANS[plan].ngn ?? 0) * (1 - pct / 100)) * 100; // kobo; the plan's own amount is what's charged
  const d = await paystack<{ authorization_url: string }>("POST", "/transaction/initialize", {
    email, amount, plan: discounted ?? code, callback_url: `${origin}/settings?billing=paystack`, metadata: { workspace_id: ws.id, plan },
  });
  return d.authorization_url;
}

export async function paystackManageLink(ws: Workspace): Promise<string> {
  if (!ws.billing.subscriptionId) throw new PaymentError("No naira subscription to manage.");
  return (await paystack<{ link: string }>("GET", `/subscription/${ws.billing.subscriptionId}/manage/link`)).link;
}

/** After Paystack sends the customer back: confirm the payment straight away rather than wait for the webhook. */
export async function paystackConfirm(reference: string, workspaceId: string): Promise<boolean> {
  if (!paystackReady() || !/^[\w-]{4,100}$/.test(reference)) return false;
  const d = await paystack<{ status: string; metadata?: { workspace_id?: string; plan?: string }; customer?: { customer_code?: string } }>("GET", `/transaction/verify/${reference}`);
  if (d.status === "success" && d.metadata?.workspace_id === workspaceId && (d.metadata as { addon?: string }).addon === "extra_brand") return true; // the webhook records it
  if (d.status !== "success" || d.metadata?.workspace_id !== workspaceId || !isPaidPlan(d.metadata?.plan)) return false;
  const ws = await getWorkspace(workspaceId);
  const switching = ws?.billing.provider !== "paystack";
  await setWorkspacePlan(workspaceId, { plan: d.metadata.plan, plan_status: "active", billing: { provider: "paystack", customerId: d.customer?.customer_code, ...(switching ? { subscriptionId: undefined, emailToken: undefined } : {}) } });
  return true;
}

/** Paystack signs the raw body with HMAC-SHA512 using the secret key. */
export function verifyPaystackSignature(raw: string, header: string | null): boolean {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret || !header) return false;
  const expected = createHmac("sha512", secret).update(raw).digest();
  const sig = Buffer.from(header, "hex");
  return sig.length === expected.length && timingSafeEqual(sig, expected);
}

type PaystackEvent = { event: string; data: Record<string, any> };

export async function handlePaystackEvent(e: PaystackEvent): Promise<void> {
  const d = e.data;
  const customer = d.customer?.customer_code as string | undefined;
  if (e.event === "charge.success") {
    const wsId = d.metadata?.workspace_id;
    const plan = d.metadata?.plan;
    const target = wsId ? await getWorkspace(wsId) : null;
    if (target && isComplimentary(target.plan)) return;
    if (wsId && isPaidPlan(plan) && target) {
      const upgrade = isPaidPlan(target.plan) && target.plan_status === "active" && target.plan !== plan;
      await setWorkspacePlan(wsId, { plan, plan_status: "active", billing: { provider: "paystack", customerId: customer, subscriptionId: undefined, emailToken: undefined } });
      await quietly(sendOnce(wsId, `plan-${upgrade ? "changed" : "started"}:paystack:${d.reference ?? plan}`, upgrade ? EMAILS.planChanged(plan) : EMAILS.planStarted(plan)));
    } else if (customer) {
      // A renewal: no metadata, found by customer.
      const ws = await findWorkspaceByBilling("customerId", customer);
      if (ws && !isComplimentary(ws.plan)) await setWorkspacePlan(ws.id, { plan_status: "active" });
    }
    return;
  }
  const ws = (d.subscription_code && (await findWorkspaceByBilling("subscriptionId", d.subscription_code))) || (customer && (await findWorkspaceByBilling("customerId", customer)));
  if (!ws || isComplimentary(ws.plan)) return;
  // Extra-brand add-ons are their own subscriptions: they never change the main plan.
  const extraCode = EXTRA_PLAN();
  const isExtra = !!extraCode && (d.plan?.plan_code === extraCode || (ws.billing.extraSubs ?? []).some((x: { code: string }) => x.code === d.subscription_code));
  if (isExtra && (e.event === "subscription.create" || e.event === "subscription.disable" || e.event === "subscription.not_renew")) {
    const subs = (ws.billing.extraSubs ?? []).filter((x: { code: string }) => x.code !== d.subscription_code);
    if (e.event === "subscription.create") subs.push({ code: d.subscription_code, token: d.email_token });
    await setWorkspacePlan(ws.id, { billing: { extraSubs: subs, extraBrands: subs.length } });
    return;
  }
  if (e.event === "subscription.create") {
    await setWorkspacePlan(ws.id, { billing: { provider: "paystack", subscriptionId: d.subscription_code, emailToken: d.email_token, currentPeriodEnd: d.next_payment_date } });
  } else if (e.event === "invoice.payment_failed") {
    await setWorkspacePlan(ws.id, { plan_status: "past_due" });
    await notifyWorkspace(ws.id, {
      kind: "failed", dedupe: `payment-failed:${d.invoice_code ?? d.subscription?.subscription_code ?? Date.now()}`,
      title: "Your Buzzbite payment didn't go through",
      body: "Update your card in Settings → Plan and billing (Manage billing). Posting stops if it can't be paid.",
      link: "/settings#billing",
    });
  } else if (e.event === "subscription.not_renew") {
    await quietly(sendOnce(ws.id, `plan-cancel:paystack:${d.subscription_code}`, EMAILS.planCancelled(d.next_payment_date ?? ws.billing.currentPeriodEnd ?? null)));
  } else if (e.event === "subscription.disable") {
    await setWorkspacePlan(ws.id, { plan_status: "canceled" });
  }
}

// ---------- Extra brands (Agency) ----------

/** Card: changes the quantity of the extra-brand item on the subscription (prorated). */
async function stripeSetExtraBrands(ws: Workspace, count: number): Promise<void> {
  const price = EXTRA_PRICE();
  if (!price || !ws.billing.subscriptionId) throw new PaymentError("Extra brands aren't switched on yet.");
  const sub = await stripe<Record<string, any>>(`/subscriptions/${ws.billing.subscriptionId}`, null);
  const item = ((sub.items?.data ?? []) as StripeItem[]).find((i) => i.price?.id === price);
  const prorate = { proration_behavior: "create_prorations" };
  if (item && count === 0) await stripe(`/subscription_items/${item.id}`, null, { method: "DELETE" });
  else if (item) await stripe(`/subscription_items/${item.id}`, { quantity: String(count), ...prorate });
  else if (count > 0) {
    await ensureTaxCode(price).catch(() => {});
    await stripe("/subscription_items", { subscription: ws.billing.subscriptionId, price, quantity: String(count), ...prorate });
  }
  await setWorkspacePlan(ws.id, { billing: { extraBrands: count } });
}

/**
 * Adds one extra brand. Card workspaces are charged on their subscription straight away (prorated);
 * naira workspaces go to Paystack to start a monthly add-on, so this returns a checkout URL.
 */
export async function addExtraBrand(ws: Workspace, email: string, origin: string): Promise<{ url?: string }> {
  await loadStripeConfig();
  if (ws.plan !== "agency" || ws.plan_status !== "active") throw new PaymentError("Extra brands are part of the Agency plan.");
  if (ws.billing.provider === "paystack") {
    const code = EXTRA_PLAN();
    if (!code) throw new PaymentError("Extra brands aren't switched on yet.");
    const d = await paystack<{ authorization_url: string }>("POST", "/transaction/initialize", {
      email, amount: EXTRA_BRAND.ngn * 100, plan: code, callback_url: `${origin}/settings?billing=paystack#billing`,
      metadata: { workspace_id: ws.id, addon: "extra_brand" },
    });
    return { url: d.authorization_url };
  }
  await stripeSetExtraBrands(ws, (ws.billing.extraBrands ?? 0) + 1);
  return {};
}

/** Removes one extra brand: from the next bill (Paystack) or prorated (card). */
export async function removeExtraBrand(ws: Workspace): Promise<void> {
  await loadStripeConfig();
  const have = ws.billing.extraBrands ?? 0;
  if (have <= 0) throw new PaymentError("There are no extra brands to remove.");
  if (ws.billing.provider === "paystack") {
    const subs = [...(ws.billing.extraSubs ?? [])];
    const last = subs.pop();
    if (!last?.token) throw new PaymentError("Cancel the extra brand in Manage billing.");
    await paystack("POST", "/subscription/disable", { code: last.code, token: last.token });
    await setWorkspacePlan(ws.id, { billing: { extraSubs: subs, extraBrands: subs.length } });
    return;
  }
  await stripeSetExtraBrands(ws, have - 1);
}

// ---------- Promo codes on the providers ----------

/** A Stripe coupon (% off, for `months` or for as long as they subscribe) and the customer-facing code. */
export async function createStripePromo(code: string, percentOff: number, months: number | null, opts: { expiresAt?: string | null; maxUses?: number | null }): Promise<string | null> {
  await loadStripeConfig();
  if (!process.env.STRIPE_SECRET_KEY) return null;
  const products: string[] = [];
  for (const plan of ["starter", "growth", "agency"] as PaidPlanId[]) {
    const price = stripePrice(plan);
    if (price) products.push((await stripe<{ product: string }>(`/prices/${price}`, null)).product);
  }
  const coupon = await stripe<{ id: string }>("/coupons", {
    percent_off: String(percentOff), name: `${code}: ${percentOff}% off`,
    ...(months ? { duration: "repeating", duration_in_months: String(months) } : { duration: "forever" }),
    ...Object.fromEntries(products.map((p, i) => [`applies_to[products][${i}]`, p])),
  });
  const limits = {
    code,
    ...(opts.maxUses ? { max_redemptions: String(opts.maxUses) } : {}),
    ...(opts.expiresAt ? { expires_at: String(Math.floor(new Date(opts.expiresAt).getTime() / 1000)) } : {}),
  };
  // Newer Stripe API versions take the coupon as promotion[coupon]; older ones as coupon.
  try {
    return (await stripe<{ id: string }>("/promotion_codes", { "promotion[type]": "coupon", "promotion[coupon]": coupon.id, ...limits })).id;
  } catch (e) {
    if (!(e instanceof PaymentError) || !/promotion/i.test(e.message)) throw e;
    return (await stripe<{ id: string }>("/promotion_codes", { coupon: coupon.id, ...limits })).id;
  }
}

/** Discounted naira plans for a % off code (Paystack has no coupons: each discount is its own plan). */
export async function createPaystackDiscountPlans(code: string, percentOff: number): Promise<Partial<Record<PaidPlanId, string>> | null> {
  if (!process.env.PAYSTACK_SECRET_KEY) return null;
  const out: Partial<Record<PaidPlanId, string>> = {};
  for (const plan of ["starter", "growth", "agency"] as PaidPlanId[]) {
    const ngn = PLANS[plan].ngn;
    if (!ngn) continue;
    const made = await paystack<{ plan_code: string }>("POST", "/plan", {
      name: `Buzzbite ${PLANS[plan].name} (${code}, ${percentOff}% off)`, amount: Math.round(ngn * (1 - percentOff / 100)) * 100, interval: "monthly", currency: "NGN",
    });
    out[plan] = made.plan_code;
  }
  return out;
}

type StripeCoupon = { id: string; percent_off: number | null; duration: "once" | "repeating" | "forever"; duration_in_months: number | null; valid: boolean };
type StripePromoCode = { id: string; code: string; active: boolean; expires_at: number | null; max_redemptions: number | null; coupon?: StripeCoupon | string; promotion?: { coupon?: StripeCoupon | string } };

/**
 * A % off code made straight in the Stripe dashboard, found by its code so Buzzbite can use it too
 * (sign-up, Settings and naira plans). Null if Stripe has no such active % off code.
 */
export async function findStripePromo(code: string): Promise<{ id: string; percentOff: number; months: number | null; expiresAt: string | null; maxUses: number | null } | null> {
  await loadStripeConfig();
  if (!process.env.STRIPE_SECRET_KEY) return null;
  const list = await stripe<{ data: StripePromoCode[] }>(`/promotion_codes?active=true&limit=10&code=${encodeURIComponent(code)}`, null);
  const pc = list.data.find((p) => p.code.toUpperCase() === code.toUpperCase());
  if (!pc) return null;
  let coupon = pc.coupon ?? pc.promotion?.coupon;
  if (typeof coupon === "string") coupon = await stripe<StripeCoupon>(`/coupons/${coupon}`, null);
  if (!coupon?.valid || !coupon.percent_off) return null;
  return {
    id: pc.id, percentOff: Math.round(coupon.percent_off),
    months: coupon.duration === "forever" ? null : coupon.duration === "once" ? 1 : coupon.duration_in_months,
    expiresAt: pc.expires_at ? new Date(pc.expires_at * 1000).toISOString() : null, maxUses: pc.max_redemptions,
  };
}

export async function setStripePromoActive(id: string, active: boolean): Promise<void> {
  if (process.env.STRIPE_SECRET_KEY) await stripe(`/promotion_codes/${id}`, { active: String(active) });
}

// ---------- Going live ----------
const APP_URL = "https://app.buzzbite.io";
const WEBHOOK_EVENTS = ["checkout.session.completed", "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted", "invoice.paid", "invoice.payment_failed"];
const metaFields = (meta: Record<string, string>) => Object.fromEntries(Object.entries(meta).map(([k, v]) => [`metadata[${k}]`, v]));

/**
 * Sets Buzzbite up in the live Stripe account the live key belongs to: products and monthly prices
 * (USD, with GBP), the customer portal and the webhook. Safe to run again: it reuses what is
 * there, makes a new price only when an amount changed, and replaces the webhook. Then it clears
 * sandbox customer ids from workspaces and recreates % off promo codes in live mode.
 */
export async function setupLiveStripe(): Promise<string[]> {
  if (!stripeLiveKey()) throw new PaymentError("STRIPE_SECRET_KEY in Vercel is still a test key. Replace it with the live secret key (sk_live_…), redeploy, then run this again.");
  const { setSetting } = await import("./settings");
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(process.env.DATABASE_URL!);
  const log: string[] = [];
  const prev = await loadStripeConfig(true);

  const product = async (id: string, name: string, description: string, meta: Record<string, string>) => {
    const fields = { name, description, tax_code: SAAS_TAX_CODE, ...metaFields(meta) };
    try { await stripe(`/products/${id}`, fields); } catch { await stripe("/products", { id, ...fields }); log.push(`Created product ${name}`); }
    return id;
  };
  type PriceRow = { id: string; unit_amount: number; currency_options?: Record<string, { unit_amount: number }> };
  const price = async (lookup: string, productId: string, usd: number, gbp: number, meta: Record<string, string>) => {
    const found = await stripe<{ data: PriceRow[] }>(`/prices?active=true&expand[]=data.currency_options&lookup_keys[]=${lookup}`, null);
    const cur = found.data[0];
    if (cur && cur.unit_amount === usd * 100 && cur.currency_options?.gbp?.unit_amount === gbp * 100) return cur.id;
    const made = await stripe<{ id: string }>("/prices", {
      product: productId, currency: "usd", unit_amount: String(usd * 100), "currency_options[gbp][unit_amount]": String(gbp * 100),
      "recurring[interval]": "month", lookup_key: lookup, transfer_lookup_key: "true", ...metaFields(meta),
    });
    if (cur) await stripe(`/prices/${cur.id}`, { active: "false" });
    log.push(`${cur ? "Updated" : "Created"} price ${lookup}: $${usd} / £${gbp} a month`);
    return made.id;
  };

  const prices = {} as StripeLive["prices"];
  for (const plan of ["starter", "growth", "agency"] as PaidPlanId[]) {
    const p = PLANS[plan];
    const id = await product(`buzzbite_${plan}`, `Buzzbite ${p.name}`, `${p.features.slice(0, 4).join(", ")}.`, { plan });
    prices[plan] = await price(`buzzbite_${plan}_monthly`, id, p.usd ?? 0, p.gbp ?? 0, { plan });
  }
  const extraId = await product("buzzbite_extra_brand", "Buzzbite extra brand", `One more brand on the Agency plan, with ${EXTRA_BRAND.posts} posts, ${EXTRA_BRAND.videos} videos and ${EXTRA_BRAND.reels} reel a month.`, { addon: "extra_brand" });
  prices.extra = await price("buzzbite_extra_brand_monthly", extraId, EXTRA_BRAND.usd, EXTRA_BRAND.gbp, { addon: "extra_brand" });

  // Customer portal: switch between the three plans, update card and details, cancel at period end.
  const portalForm: Record<string, string> = {
    "business_profile[headline]": "Manage your Buzzbite plan", "business_profile[privacy_policy_url]": "https://buzzbite.io/privacy", "business_profile[terms_of_service_url]": "https://buzzbite.io/terms",
    default_return_url: `${APP_URL}/settings#billing`, "metadata[app]": "buzzbite",
    "features[customer_update][enabled]": "true", "features[invoice_history][enabled]": "true", "features[payment_method_update][enabled]": "true",
    "features[subscription_cancel][enabled]": "true", "features[subscription_cancel][mode]": "at_period_end", "features[subscription_cancel][proration_behavior]": "none",
    "features[subscription_cancel][cancellation_reason][enabled]": "true",
    "features[subscription_update][enabled]": "true", "features[subscription_update][proration_behavior]": "create_prorations",
    "features[subscription_update][default_allowed_updates][0]": "price",
  };
  ["email", "address", "name", "tax_id"].forEach((u, i) => (portalForm[`features[customer_update][allowed_updates][${i}]`] = u));
  ["too_expensive", "missing_features", "switched_service", "unused", "low_quality", "other"].forEach((o, i) => (portalForm[`features[subscription_cancel][cancellation_reason][options][${i}]`] = o));
  (["starter", "growth", "agency"] as PaidPlanId[]).forEach((plan, i) => {
    portalForm[`features[subscription_update][products][${i}][product]`] = `buzzbite_${plan}`;
    portalForm[`features[subscription_update][products][${i}][prices][0]`] = prices[plan];
  });
  let portal = prev?.portal ?? "";
  try {
    if (!portal) throw new Error("none");
    await stripe(`/billing_portal/configurations/${portal}`, portalForm);
  } catch {
    portal = (await stripe<{ id: string }>("/billing_portal/configurations", portalForm)).id;
    log.push("Created the customer portal");
  }

  // Webhook: its signing secret is only given when an endpoint is created, so replace ours.
  const url = `${APP_URL}/api/public/billing/stripe`;
  const hooks = await stripe<{ data: { id: string; url: string }[] }>("/webhook_endpoints?limit=100", null);
  for (const h of hooks.data.filter((x) => x.url === url)) await stripe(`/webhook_endpoints/${h.id}`, null, { method: "DELETE" });
  const hook = await stripe<{ id: string; secret: string }>("/webhook_endpoints", {
    url, description: "Buzzbite app: subscriptions and invoices",
    ...Object.fromEntries(WEBHOOK_EVENTS.map((e, i) => [`enabled_events[${i}]`, e])),
  });
  log.push("Created the payment webhook");

  const saved: StripeLive = { prices, portal, webhookId: hook.id, webhookSecret: hook.secret, at: new Date().toISOString() };
  await setSetting(STRIPE_LIVE_KEY, saved);
  await loadStripeConfig(true);

  // Sandbox customers don't exist in live: forget their ids so a live checkout makes new ones.
  const stale = await sql`select id, name, plan, plan_status, billing from workspaces where billing->>'customerId' like 'cus_%'`;
  for (const w of stale) {
    const b = w.billing as { customerId?: string; provider?: string };
    const exists = await stripe(`/customers/${b.customerId}`, null).then(() => true, () => false);
    if (exists) continue;
    if (b.provider === "stripe") await sql`update workspaces set billing = billing - 'customerId' - 'subscriptionId' where id = ${w.id}`;
    else await sql`update workspaces set billing = billing - 'customerId' where id = ${w.id}`;
    log.push(`Cleared sandbox card details from "${w.name}"${b.provider === "stripe" && w.plan_status === "active" ? ` (still on ${w.plan}: it was paid for in the sandbox, so check it)` : ""}`);
  }

  // % off codes: make their live promotion codes.
  const promos = await sql`select code, percent_off, months, expires_at, max_uses from promo_codes where kind = 'discount' and active`;
  for (const p of promos) {
    try {
      const id = await createStripePromo(String(p.code), Number(p.percent_off), p.months == null ? null : Number(p.months), {
        expiresAt: p.expires_at ? new Date(p.expires_at as string).toISOString().slice(0, 10) : null,
        maxUses: p.max_uses == null ? null : Number(p.max_uses),
      });
      await sql`update promo_codes set stripe_promotion_code = ${id} where code = ${p.code}`;
      log.push(`Promo code ${p.code} now works on live cards`);
    } catch (e) {
      log.push(`Promo code ${p.code} could not be made in live: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return log;
}

/** What the System health page shows about card payments. */
export async function stripeStatusSummary(): Promise<{ mode: "off" | "test" | "live"; liveSetUpAt: string | null }> {
  if (!process.env.STRIPE_SECRET_KEY) return { mode: "off", liveSetUpAt: null };
  if (!stripeLiveKey()) return { mode: "test", liveSetUpAt: null };
  return { mode: "live", liveSetUpAt: (await loadStripeConfig(true))?.at ?? null };
}
