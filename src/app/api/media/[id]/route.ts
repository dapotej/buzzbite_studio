import { del } from "@vercel/blob";
import { NextResponse } from "next/server";
import { after } from "next/server";
import { z } from "zod";
import { describeUpload } from "@/lib/ai";
import { deleteMedia, finishMedia, getBrand, getMediaRow, mediaInUse, setMediaDescription, setMediaPoster } from "@/lib/db";
import { advance } from "@/lib/pipeline";
import { handle, notFound } from "@/lib/http";
import { checkJob } from "@/lib/media";

export const maxDuration = 60;

// Returns the item; while a generation is pending, asks fal.ai whether it has finished.
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const row = await getMediaRow(id);
  if (!row) return notFound();
  // Photos and clips made for a post go through the pipeline, which also updates the post.
  if (row.status === "pending" && row.post_id) {
    const brand = await getBrand(row.brand_id);
    if (brand) await advance(brand);
    return NextResponse.json(await getMediaRow(id));
  }
  if (row.status === "pending" && row.fal_endpoint && row.fal_request_id) {
    const out = await checkJob(row.fal_endpoint, row.fal_request_id, row.kind, row.brand_id, { vertical: row.role === "presenter:look" });
    if (out.state === "done") await finishMedia(id, { status: "ready", url: out.url });
    if (out.state === "failed") await finishMedia(id, { status: "failed", error: out.error });
    if (out.state !== "pending") return NextResponse.json(await getMediaRow(id));
  }
  return NextResponse.json(row);
});

export const DELETE = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const found = await getMediaRow(id);
  if (!found) return notFound();
  const use = found.url ? (await mediaInUse(found.brand_id)).get(found.url) : undefined;
  if (use) return NextResponse.json({ error: `This is used in the post "${use.title}". Change that post's photo first.` }, { status: 409 });
  const row = await deleteMedia(id);
  if (row?.url) await del(row.url).catch(() => undefined);
  if (row?.poster_url) await del(row.poster_url).catch(() => undefined);
  return NextResponse.json({ ok: true });
});

/** Adds the cover still the browser took from an uploaded clip, then has Claude describe the clip from it. */
export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const row = await getMediaRow(id);
  if (!row || row.kind !== "video" || row.source !== "upload") return notFound();
  const { poster_url } = z.object({
    poster_url: z.url().refine((u) => new URL(u).hostname.endsWith(".public.blob.vercel-storage.com"), "Not a Buzzbite upload."),
  }).parse(await req.json());
  await setMediaPoster(id, poster_url);
  const brand = await getBrand(row.brand_id);
  if (brand) {
    after(async () => {
      try {
        await setMediaDescription(id, await describeUpload(brand.profile, poster_url, "video", row.description));
      } catch (e) {
        console.error("describe clip failed:", e instanceof Error ? e.message : e);
      }
    });
  }
  return NextResponse.json({ ok: true });
});
