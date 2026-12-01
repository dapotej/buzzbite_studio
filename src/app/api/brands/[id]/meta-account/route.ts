import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { connectionLimits } from "@/lib/connections";
import { getBrand, setBrandSocial } from "@/lib/db";

const TRIAL_ADS = "Publishing ads from Buzzbite comes with a paid plan. During your free trial you can make ads and download them to run yourself.";
import { handle, notFound } from "@/lib/http";
import { ensureProfile, listMetaAdAccounts, metaAdsConnectUrl, postingConfigured } from "@/lib/zernio";

/** The brand's Meta ad account, and the ad accounts it could use. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const s = await requireSession();
  const brand = await getBrand(id);
  if (!brand) return notFound();
  if (!postingConfigured()) return NextResponse.json({ configured: false, connected: null, choices: [] });
  if (!connectionLimits(s.workspace).ads) return NextResponse.json({ configured: true, allowed: false, connected: null, choices: [] });
  const choices = brand.social.profileId ? await listMetaAdAccounts(brand.social.profileId) : [];
  return NextResponse.json({
    configured: true,
    connected: brand.social.ads ?? null,
    choices: choices.map((c) => ({
      accountId: c.accountId, adAccountId: c.account.id, name: c.account.name, currency: c.account.currency,
      minDaily: c.account.minimumDailyBudget ?? 1, usable: c.account.selectable !== false && c.account.accountStatus === 1,
      why: c.account.unusableReason ?? (c.account.accountStatus !== 1 ? "This ad account is disabled or unsettled in Meta." : null),
    })),
  });
});

const Connect = z.object({ back: z.string().startsWith("/b/").max(300) });

/** The Facebook login for ads; it comes back to the page the owner started from. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const s = await requireSession();
  if (s.role !== "owner") return NextResponse.json({ error: "Only the workspace owner can connect an ad account." }, { status: 403 });
  if (!connectionLimits(s.workspace).ads) return NextResponse.json({ error: TRIAL_ADS, upgrade: true }, { status: 403 });
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const { back } = Connect.parse(await req.json());
  let profileId = brand.social.profileId;
  if (!profileId) {
    profileId = await ensureProfile({ id: brand.id, name: brand.name, tz: brand.settings.tz });
    await setBrandSocial(id, { ...brand.social, profileId });
  }
  const url = new URL(back, req.url);
  url.searchParams.set("meta", "connected");
  return NextResponse.json({ url: await metaAdsConnectUrl(profileId, url.toString()) });
});

const Choose = z.object({ accountId: z.string().min(1).max(64), adAccountId: z.string().regex(/^act_\d+$/) });

/** Picks the ad account this brand's ads run from. */
export const PUT = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const s = await requireSession();
  if (s.role !== "owner") return NextResponse.json({ error: "Only the workspace owner can choose the ad account." }, { status: 403 });
  if (!connectionLimits(s.workspace).ads) return NextResponse.json({ error: TRIAL_ADS, upgrade: true }, { status: 403 });
  const brand = await getBrand(id);
  if (!brand?.social.profileId) return notFound();
  const pick = Choose.parse(await req.json());
  const found = (await listMetaAdAccounts(brand.social.profileId)).find((c) => c.accountId === pick.accountId && c.account.id === pick.adAccountId);
  if (!found) return NextResponse.json({ error: "That ad account isn't connected." }, { status: 400 });
  const ads = { accountId: found.accountId, adAccountId: found.account.id, name: found.account.name, currency: found.account.currency, minDaily: found.account.minimumDailyBudget ?? 1 };
  await setBrandSocial(id, { ...brand.social, ads });
  return NextResponse.json({ connected: ads });
});

/** Stops using the ad account for this brand (ads already running keep running in Meta). */
export const DELETE = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const s = await requireSession();
  if (s.role !== "owner") return NextResponse.json({ error: "Only the workspace owner can change this." }, { status: 403 });
  const brand = await getBrand(id);
  if (!brand) return notFound();
  await setBrandSocial(id, { ...brand.social, ads: null });
  return NextResponse.json({ connected: null });
});
