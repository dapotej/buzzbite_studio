import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { getAdSet, getBrand, setAdLaunch } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import type { AdGoal, AdLaunch, AdVariant } from "@/lib/types";
import { PostingError, createMetaAd, setMetaAdSetEnd } from "@/lib/zernio";

export const maxDuration = 120;

const blob = z.url().refine((u) => new URL(u).hostname.endsWith(".public.blob.vercel-storage.com"), "Not a Buzzbite upload.");
const Body = z.object({
  /** Per variant: the 4:5 feed image and the 9:16 Stories/Reels image, uploaded by the browser. */
  images: z.array(z.object({ feed: blob, story: blob })).min(1).max(3),
  dailyBudget: z.number().int().min(1).max(100000),
  days: z.number().int().min(1).max(90),
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).max(25),
  ageMin: z.number().int().min(18).max(65),
  ageMax: z.number().int().min(18).max(65),
  start: z.boolean(),
  confirmed: z.literal(true),
});

const CTA: Record<AdVariant["cta"], string> = {
  "Shop now": "SHOP_NOW", "Order now": "ORDER_NOW", "Book now": "BOOK_NOW", "Get offer": "GET_OFFER", "Get quote": "GET_QUOTE",
  "Sign up": "SIGN_UP", Subscribe: "SUBSCRIBE", "Apply now": "APPLY_NOW", "Contact us": "CONTACT_US", "Learn more": "LEARN_MORE", Download: "DOWNLOAD",
};
// Website goals optimise for link clicks: sales and leads need the Meta Pixel on the site to optimise for purchases or sign-ups.
const OBJECTIVE: Record<AdGoal, string> = { sales: "traffic", leads: "traffic", traffic: "traffic", awareness: "awareness" };

/** Stories and Reels get the 9:16 image; feeds get the 4:5 one. */
const placements = (feed: string, story: string) => ({
  defaultImageUrl: feed,
  rules: [{ imageUrl: story, placements: { publisherPlatforms: ["facebook", "instagram"], facebookPositions: ["story", "facebook_reels"], instagramPositions: ["story", "reels"] } }],
});

/** Creates the ad set on Meta: one campaign and ad set, one ad per variant, so Meta tests them against each other. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const s = await requireSession();
  if (s.role !== "owner") return NextResponse.json({ error: "Only the workspace owner can spend on ads." }, { status: 403 });
  const ad = await getAdSet(id);
  if (!ad) return notFound();
  if (ad.launch) return NextResponse.json({ error: "These ads are already on Meta." }, { status: 409 });
  const brand = await getBrand(ad.brand_id);
  const meta = brand?.social.ads;
  if (!brand || !meta) return NextResponse.json({ error: "Connect a Meta ad account first." }, { status: 400 });
  const b = Body.parse(await req.json());
  if (b.ageMax < b.ageMin) return NextResponse.json({ error: "The age range is the wrong way round." }, { status: 400 });
  if (b.dailyBudget < meta.minDaily) return NextResponse.json({ error: `Meta's minimum for this ad account is ${meta.minDaily} ${meta.currency} a day.` }, { status: 400 });
  const link = ad.link || brand.profile.website;
  if (!link) return NextResponse.json({ error: "Add the website the ads link to." }, { status: 400 });

  const status = b.start ? "ACTIVE" : "PAUSED";
  const variants = ad.spec.variants.slice(0, b.images.length);
  const creative = (v: AdVariant, i: number, withPlacements: boolean) => ({
    name: `${ad.spec.title} · Ad ${i + 1}`.slice(0, 120),
    headline: v.meta.headline, body: v.meta.primaryText, callToAction: CTA[v.cta], linkUrl: link,
    imageUrl: b.images[i].feed,
    ...(withPlacements ? { placementAssets: placements(b.images[i].feed, b.images[i].story) } : {}),
  });
  let withPlacements = true;
  const base = {
    accountId: meta.accountId, adAccountId: meta.adAccountId, goal: OBJECTIVE[ad.goal],
    budgetAmount: b.dailyBudget, budgetType: "daily", countries: b.countries, ageMin: b.ageMin, ageMax: b.ageMax, status,
  };
  try {
    // The first ad creates the campaign and the ad set. If Meta won't take separate Story images, use the feed image everywhere.
    let first;
    try {
      first = await createMetaAd({ ...base, ...creative(variants[0], 0, true) }, `adset-${ad.id}-v1`);
    } catch (e) {
      if (!(e instanceof PostingError) || e.status !== 400 || !/placement/i.test(e.message)) throw e;
      withPlacements = false;
      first = await createMetaAd({ ...base, ...creative(variants[0], 0, false) }, `adset-${ad.id}-v1-plain`);
    }
    if (!first.platformAdSetId || !first.platformCampaignId) throw new PostingError("Meta did not return the campaign.");
    const ads = [{ variant: 0, adId: first._id, platformAdId: first.platformAdId ?? "" }];
    for (const [i, v] of variants.entries()) {
      if (i === 0) continue;
      const made = await createMetaAd({ accountId: meta.accountId, adAccountId: meta.adAccountId, adSetId: first.platformAdSetId, status, ...creative(v, i, withPlacements) }, `adset-${ad.id}-v${i + 1}`);
      ads.push({ variant: i, adId: made._id, platformAdId: made.platformAdId ?? "" });
    }
    const endDate = new Date(Date.now() + b.days * 86400_000).toISOString();
    await setMetaAdSetEnd(first.platformAdSetId, endDate).catch((e) => console.error("could not set the ad set's end date", e));
    const launch: AdLaunch = {
      platform: "meta", adAccountId: meta.adAccountId, accountId: meta.accountId, currency: meta.currency,
      campaignId: first.platformCampaignId, adSetId: first.platformAdSetId, ads,
      dailyBudget: b.dailyBudget, days: b.days, endDate, countries: b.countries, ageMin: b.ageMin, ageMax: b.ageMax,
      objective: OBJECTIVE[ad.goal], status: b.start ? "active" : "paused", launchedAt: new Date().toISOString(), placementSizes: withPlacements,
    };
    await setAdLaunch(ad.id, launch);
    return NextResponse.json({ launch });
  } catch (e) {
    if (e instanceof PostingError) return NextResponse.json({ error: `Meta didn't accept the ads: ${e.message}` }, { status: 502 });
    throw e;
  }
});
