// Plans and their monthly limits. Prices are shown on the billing page; the amounts
// charged come from the Stripe prices (USD, with a GBP option) and Paystack plans (NGN)
// set in the environment.
export type PlanId = "internal" | "free" | "trial" | "starter" | "growth" | "agency";
export type PaidPlanId = "starter" | "growth" | "agency";
export type PlanStatus = "trialing" | "active" | "past_due" | "canceled";

export type Plan = {
  name: string;
  /** Monthly price in US dollars, pounds and naira; null for plans that are not sold. */
  usd: number | null;
  gbp: number | null;
  ngn: number | null;
  brands: number;
  posts: number;   // new posts created per calendar month, across the workspace
  videos: number;  // AI video clips per calendar month (a reel counts once)
  reels: number;   // reels per calendar month (also counted as videos)
  photos: number;  // photos made on demand on the media page per calendar month
  ads: number;     // ad sets (3 ad variants each) per calendar month
  talks: number;   // talking videos (AI presenter) per calendar month
  /** What spending thresholds are measured against, in US dollars; null means what the plan costs. */
  budgetUsd: number | null;
  blurb: string;
  features: string[];
};

const UNLIMITED = 1_000_000;

export const PLANS: Record<PlanId, Plan> = {
  internal: { name: "Internal", usd: null, gbp: null, ngn: null, brands: UNLIMITED, posts: UNLIMITED, videos: UNLIMITED, reels: UNLIMITED, photos: UNLIMITED, ads: UNLIMITED, talks: UNLIMITED, budgetUsd: null, blurb: "Buzzbite's own workspace.", features: [] },
  free: { name: "Complimentary", usd: null, gbp: null, ngn: null, brands: UNLIMITED, posts: UNLIMITED, videos: UNLIMITED, reels: UNLIMITED, photos: UNLIMITED, ads: UNLIMITED, talks: UNLIMITED, budgetUsd: null, blurb: "No limits, never billed.", features: [] },
  trial: { name: "Free trial", usd: null, gbp: null, ngn: null, brands: 1, posts: 12, videos: 4, reels: 1, photos: 5, ads: 1, talks: 1, budgetUsd: 14, blurb: "14 days to try Buzzbite with one brand and one connected social account.", features: [] },
  starter: {
    name: "Starter", usd: 49, gbp: 39, ngn: 45_000, brands: 1, posts: 12, videos: 4, reels: 1, photos: 20, ads: 2, talks: 1, budgetUsd: null,
    blurb: "For a business that posts a few times a week.",
    features: ["1 brand", "12 posts a month", "4 videos a month, 1 a reel", "Instagram and LinkedIn", "Photos, graphics and carousels", "2 ad sets a month (6 ads)", "1 UGC-style video a month"],
  },
  growth: {
    name: "Growth", usd: 99, gbp: 79, ngn: 75_000, brands: 1, posts: 30, videos: 12, reels: 3, photos: 50, ads: 8, talks: 4, budgetUsd: null,
    blurb: "Daily posting, with more video.",
    features: ["1 brand", "30 posts a month", "12 videos a month, up to 3 reels", "Every platform as it's added", "Weekly trend ideas", "8 ad sets a month (24 ads)", "4 UGC-style videos a month"],
  },
  agency: {
    name: "Agency", usd: 249, gbp: 199, ngn: 250_000, brands: 3, posts: 150, videos: 40, reels: 8, photos: 200, ads: 30, talks: 12, budgetUsd: null,
    blurb: "For freelancers and agencies running several brands.",
    features: ["3 brands, add more any time", "150 posts a month", "40 videos a month, up to 8 reels", "30 ad sets a month (90 ads)", "12 UGC-style videos a month", "Team members", "Everything in Growth"],
  },
};

// Dollar value of the other currencies, for the spending ceiling. Override when the rates move.
const NGN_PER_USD = Number(process.env.NGN_PER_USD) || 1550;
const USD_PER_GBP = Number(process.env.USD_PER_GBP) || 1.27;
/**
 * AI spending thresholds, as a share of what the workspace pays each month. Included posts are always
 * made below the hard stop; only optional extras (re-makes, photos made on demand) pause earlier.
 */
export const SPEND = { alert: 0.25, extras: 0.35, stop: 0.75 } as const;

/** What a workspace on this plan pays a month, in US dollars (the trial's notional budget); null = no limits. */
export function monthlyBudgetUsd(plan: Plan, currency: Currency): number | null {
  if (plan.budgetUsd !== null) return plan.budgetUsd;
  if (plan.usd === null) return null;
  return currency === "ngn" && plan.ngn ? plan.ngn / NGN_PER_USD : currency === "gbp" && plan.gbp ? plan.gbp * USD_PER_GBP : plan.usd;
}

/**
 * Zernio's price for connected social accounts across all of Buzzbite: the first 2 free, 3-10 at $6,
 * 11-100 at $3, then $1 each (graduated, per month).
 */
export function zernioMonthlyUsd(accounts: number): number {
  const tiers: [number, number][] = [[2, 0], [10, 6], [100, 3], [Infinity, 1]];
  let cost = 0, prev = 0;
  for (const [upTo, price] of tiers) {
    if (accounts <= prev) break;
    cost += (Math.min(accounts, upTo) - prev) * price;
    prev = upTo;
  }
  return cost;
}

/**
 * Agency can add brands beyond the 3 included, each a monthly add-on that also adds to the shared
 * monthly allowances.
 */
export const EXTRA_BRAND = { usd: 45, gbp: 35, ngn: 50_000, posts: 30, videos: 8, reels: 1, photos: 40, ads: 6, talks: 2 } as const;
export const formatExtraBrandPrice = (currency: Currency): string =>
  currency === "ngn" ? `₦${EXTRA_BRAND.ngn.toLocaleString("en-NG")}` : currency === "gbp" ? `£${EXTRA_BRAND.gbp}` : `$${EXTRA_BRAND.usd}`;

/** The plan's limits with any extra brands added (Agency only). */
export function withExtraBrands(planId: PlanId, extraBrands = 0): Plan {
  const plan = PLANS[planId];
  const n = planId === "agency" ? Math.max(0, extraBrands) : 0;
  if (!n) return plan;
  return {
    ...plan,
    brands: plan.brands + n, posts: plan.posts + n * EXTRA_BRAND.posts, videos: plan.videos + n * EXTRA_BRAND.videos,
    reels: plan.reels + n * EXTRA_BRAND.reels, photos: plan.photos + n * EXTRA_BRAND.photos, ads: plan.ads + n * EXTRA_BRAND.ads, talks: plan.talks + n * EXTRA_BRAND.talks,
    usd: (plan.usd ?? 0) + n * EXTRA_BRAND.usd, gbp: (plan.gbp ?? 0) + n * EXTRA_BRAND.gbp, ngn: (plan.ngn ?? 0) + n * EXTRA_BRAND.ngn,
  };
}

export const PAID_PLANS: PaidPlanId[] = ["starter", "growth", "agency"];
export const TRIAL_DAYS = 14;
export const isUnlimited = (n: number) => n >= UNLIMITED;
/** Plans that are never billed: Buzzbite's own admin workspace, and complimentary workspaces. */
export const isComplimentary = (p: PlanId) => p === "internal" || p === "free";

// How a workspace pays depends on its country: Paystack (naira) where it's set up, Stripe elsewhere.
export const PAYSTACK_COUNTRIES = (process.env.PAYSTACK_COUNTRIES || "NG").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
export const providerForCountry = (country: string | null | undefined): "stripe" | "paystack" =>
  country && PAYSTACK_COUNTRIES.includes(country.toUpperCase()) ? "paystack" : "stripe";

// Pounds for the UK and the Crown Dependencies (every Stripe plan also has a GBP price); dollars elsewhere.
export const GBP_COUNTRIES = ["GB", "IM", "JE", "GG"];
export type Currency = "usd" | "gbp" | "ngn";
export const currencyForCountry = (country: string | null | undefined, provider: "stripe" | "paystack"): Currency =>
  provider === "paystack" ? "ngn" : country && GBP_COUNTRIES.includes(country.toUpperCase()) ? "gbp" : "usd";
export const formatPrice = (plan: Plan, currency: Currency): string =>
  currency === "ngn" ? `₦${(plan.ngn ?? 0).toLocaleString("en-NG")}` : currency === "gbp" ? `£${plan.gbp}` : `$${plan.usd}`;
