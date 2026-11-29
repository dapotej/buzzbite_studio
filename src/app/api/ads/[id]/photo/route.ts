import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdSet, getBrand, getMediaRow, insertMedia } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { assertExtrasAllowed } from "@/lib/limits";
import { describeFalError } from "@/lib/media";
import { queuePhoto } from "@/lib/pipeline";
import { neon } from "@neondatabase/serverless";

export const maxDuration = 60;

const Body = z.object({ mediaId: z.uuid().optional() });

/** A new photo for the ads: one from the library, or a fresh AI photo (an extra). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const ad = await getAdSet(id);
  if (!ad) return notFound();
  const brand = await getBrand(ad.brand_id);
  if (!brand) return notFound();
  const { mediaId } = Body.parse(await req.json().catch(() => ({})));
  const sql = neon(process.env.DATABASE_URL!);
  if (mediaId) {
    const m = await getMediaRow(mediaId);
    const url = m && m.brand_id === ad.brand_id && m.status === "ready" ? (m.kind === "video" ? m.poster_url : m.url) : null;
    if (!url) return NextResponse.json({ error: "That photo can't be used." }, { status: 400 });
    await sql`update ad_sets set image_url = ${url}, video_url = ${m!.kind === "video" ? m!.url : null}, media_id = null, issue = null where id = ${id}`;
    return NextResponse.json(await getAdSet(id));
  }
  await assertExtrasAllowed();
  const prompt = ad.spec.imagePrompt.trim() || `${ad.spec.variants[0]?.hook.replace(/\*/g, "") ?? ad.spec.title}: the product or service in use, in the brand's art direction`;
  try {
    const job = await queuePhoto(brand, prompt, ad.spec.showsProduct, "4:5");
    const m = await insertMedia({ brand_id: ad.brand_id, post_id: null, role: "ad", kind: "image", status: "pending", source: "ai", url: null, description: prompt.slice(0, 300), fal_endpoint: job.endpoint, fal_request_id: job.requestId });
    await sql`update ad_sets set image_url = null, video_url = null, media_id = ${m.id}, issue = null where id = ${id}`;
    return NextResponse.json(await getAdSet(id));
  } catch (e) {
    const issue = describeFalError(e);
    await sql`update ad_sets set issue = ${issue} where id = ${id}`;
    return NextResponse.json({ error: issue }, { status: 502 });
  }
});
