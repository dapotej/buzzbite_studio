import { NextResponse } from "next/server";
import { z } from "zod";
import { draftAds } from "@/lib/ai";
import { createAdSet, getBrand, getMediaRow, getPost, insertMedia, listAdSets } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { assertAdAllowed } from "@/lib/limits";
import { describeFalError } from "@/lib/media";
import { queuePhoto } from "@/lib/pipeline";
import { AD_GOALS, type AdGoal } from "@/lib/types";

export const maxDuration = 120;

const Body = z.object({
  goal: z.enum(Object.keys(AD_GOALS) as [AdGoal, ...AdGoal[]]),
  brief: z.string().trim().max(600).default(""),
  offer: z.string().trim().max(160).default(""),
  link: z.string().trim().max(300).default(""),
  /** Make the ads from this post (its message and photo). */
  postId: z.uuid().optional(),
  /** Use this photo (or a clip's still) from the media library. */
  mediaId: z.uuid().optional(),
});

export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  return NextResponse.json(await listAdSets(id));
});

/** Writes a set of 3 ads and starts its photo when it needs one. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const b = Body.parse(await req.json());
  await assertAdAllowed(); // plan limit: ad sets per month

  let image: string | null = null;
  let video: string | null = null;
  let fromPost: string | undefined;
  let photoNote: string | undefined;
  let postId: string | null = null;
  if (b.postId) {
    const post = await getPost(b.postId);
    if (!post || post.brand_id !== id) return notFound();
    postId = post.id;
    image = post.spec.media?.url ?? post.spec.reel?.scenes[0]?.image ?? null;
    video = post.spec.clip?.url ?? post.spec.reel?.scenes[0]?.clip ?? null;
    fromPost = `${post.spec.headline}${post.spec.sub ? ` / ${post.spec.sub}` : ""}\n${post.instagram || post.linkedin}`.slice(0, 1500);
    photoNote = post.spec.imagePrompt;
  }
  if (b.mediaId) {
    const m = await getMediaRow(b.mediaId);
    if (!m || m.brand_id !== id || m.status !== "ready") return NextResponse.json({ error: "That photo can't be used." }, { status: 400 });
    image = m.kind === "video" ? m.poster_url : m.url;
    video = m.kind === "video" ? m.url : null;
    if (!image) return NextResponse.json({ error: "That clip has no still to use. Choose a photo." }, { status: 400 });
    photoNote = m.description;
  }

  const spec = await draftAds(brand.profile, { goal: b.goal, brief: b.brief, offer: b.offer, link: b.link || brand.profile.website, fromPost, hasPhoto: !!image, photoNote });
  let mediaId: string | null = null;
  let issue: string | null = null;
  if (!image && spec.imagePrompt.trim()) {
    try {
      const job = await queuePhoto(brand, spec.imagePrompt, spec.showsProduct, "4:5");
      const m = await insertMedia({ brand_id: id, post_id: null, role: "ad", kind: "image", status: "pending", source: "ai", url: null, description: spec.imagePrompt.slice(0, 300), fal_endpoint: job.endpoint, fal_request_id: job.requestId });
      mediaId = m.id;
    } catch (e) {
      issue = `The ads are written, but their photo could not be started: ${describeFalError(e)}`;
    }
  }
  const ad = await createAdSet({ brand_id: id, post_id: postId, goal: b.goal, brief: b.brief, offer: b.offer, link: b.link || brand.profile.website, spec, image_url: image, video_url: video, media_id: mediaId });
  return NextResponse.json({ ...ad, issue });
});
