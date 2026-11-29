import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { getAdSet, setAdLaunch } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import type { AdResult } from "@/lib/types";
import { PostingError, getMetaAd, setMetaCampaignStatus } from "@/lib/zernio";

/** How each ad is doing on Meta: review, spend, impressions, clicks. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const ad = await getAdSet(id);
  if (!ad?.launch) return notFound();
  const results: AdResult[] = [];
  for (const a of ad.launch.ads) {
    try {
      const z = await getMetaAd(a.adId);
      const m = z.metrics ?? {};
      results.push({ variant: a.variant, status: z.status ?? "", review: z.reviewStatus ?? "", spend: Number(m.spend ?? 0), impressions: Number(m.impressions ?? 0), clicks: Number(m.clicks ?? 0), conversions: Number(m.conversions ?? 0) });
    } catch (e) {
      results.push({ variant: a.variant, status: "unknown", review: e instanceof PostingError ? e.message : "", spend: 0, impressions: 0, clicks: 0, conversions: 0 });
    }
  }
  return NextResponse.json({ launch: ad.launch, results });
});

const Body = z.object({ action: z.enum(["pause", "start"]) });

/** Switches the whole campaign on or off. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const s = await requireSession();
  if (s.role !== "owner") return NextResponse.json({ error: "Only the workspace owner can switch ads on or off." }, { status: 403 });
  const ad = await getAdSet(id);
  if (!ad?.launch) return notFound();
  const { action } = Body.parse(await req.json());
  const status = action === "start" ? "active" : "paused";
  try {
    await setMetaCampaignStatus(ad.launch.campaignId, status);
  } catch (e) {
    if (e instanceof PostingError) return NextResponse.json({ error: e.message }, { status: 502 });
    throw e;
  }
  const launch = { ...ad.launch, status } as const;
  await setAdLaunch(ad.id, launch);
  return NextResponse.json({ launch });
});
