import { NextResponse } from "next/server";
import { z } from "zod";
import { getBrand } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { PostingError, tiktokCreatorInfo } from "@/lib/zernio";

const Query = z.object({ media: z.enum(["video", "photo"]) });

/** What the brand's TikTok account allows for a post: TikTok asks apps to offer exactly these choices. */
export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { media } = Query.parse(Object.fromEntries(new URL(req.url).searchParams));
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const account = brand.social.accounts.find((a) => a.platform === "tiktok");
  if (!account) return NextResponse.json({ error: "Connect TikTok in the Brand kit first." }, { status: 400 });
  try {
    return NextResponse.json({ account: { name: account.name, username: account.username }, ...(await tiktokCreatorInfo(account.id, media)) });
  } catch (e) {
    const msg = e instanceof PostingError ? e.message : "Could not reach TikTok.";
    return NextResponse.json({ error: `Couldn't load your TikTok settings. ${msg}` }, { status: 502 });
  }
});
