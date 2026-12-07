import { NextResponse } from "next/server";
import { z } from "zod";
import { getBrand, getPost, setPublishing, updatePost } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { LimitError, assertRemakeAllowed, countRemake } from "@/lib/limits";
import { unschedulePost } from "@/lib/publish";
import { presenterFor, startReelMedia } from "@/lib/reels";

export const maxDuration = 60;

const Body = z.object({ presenterId: z.string().min(1).max(100) });

/** Picks the avatar for a UGC-style video and remakes it with them (new frame, voice and clip). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { presenterId } = Body.parse(await req.json());
  const post = await getPost(id);
  if (!post) return notFound();
  const brand = await getBrand(post.brand_id);
  if (!brand) return notFound();
  if (!post.spec.talk) return NextResponse.json({ error: "Only UGC-style videos have an avatar." }, { status: 400 });
  if (!brand.presenters.some((x) => x.id === presenterId)) return NextResponse.json({ error: "That avatar isn't in the Brand kit any more." }, { status: 400 });
  if (post.status === "making") return NextResponse.json({ error: "Wait until this video is finished, then pick another avatar." }, { status: 409 });
  if (presenterFor(brand, post.spec)?.id === presenterId) return NextResponse.json(post);

  // Replacing a finished video is a re-make (fair-use limit).
  if (post.spec.reel?.scenes[0]?.clip) {
    try {
      await assertRemakeAllowed(id);
    } catch (e) {
      if (e instanceof LimitError) return NextResponse.json({ error: e.message }, { status: 429 });
      throw e;
    }
    await countRemake(id);
  }
  // A changed post needs approving again, and TikTok's consent again, before it goes out.
  if (post.status === "approved") { await unschedulePost(post); post.status = "review"; }
  if (post.publishing.tiktok) await setPublishing(id, { tiktok: null });
  const updated = await updatePost(id, { status: post.status, spec: { ...post.spec, presenterId } });
  // The frame and voice belong to the old avatar, so startReelMedia makes them again.
  return NextResponse.json(await startReelMedia(brand, updated!, post.spec));
});
