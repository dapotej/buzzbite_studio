import { NextResponse } from "next/server";
import { z } from "zod";
import { deletePost, getBrand, getPost, setPublishing, updatePost } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { bindDm, dropDm, schedulePost, unschedulePost } from "@/lib/publish";
import { DM_BUTTON_MAX, DM_MESSAGE_MAX, PLATFORMS, StoredPostSpecSchema, TIKTOK_PRIVACY, cleanKeyword } from "@/lib/types";

/** A post's comment-to-DM offer (Instagram). null removes it. */
const Dm = z.object({
  on: z.boolean(),
  keyword: z.string().max(40).transform(cleanKeyword),
  message: z.string().max(DM_MESSAGE_MAX),
  button: z.string().max(DM_BUTTON_MAX),
  freebie: z.enum(["pdf", "link"]),
  link: z.string().max(1000),
  reply: z.string().max(500),
}).refine((d) => !d.on || d.keyword.length >= 2, "Give the comment-to-DM a keyword.")
  .refine((d) => !d.on || d.message.trim().length > 0, "Write the DM people get.")
  .refine((d) => !d.on || d.freebie === "pdf" || /^https?:\/\/\S+\.\S+/i.test(d.link.trim()), "Add the link the DM sends, starting with https://");

/** The TikTok choices the person made for this post, with their consent (TikTok requires both). */
const TikTok = z.object({
  privacy: z.enum(TIKTOK_PRIVACY),
  comments: z.boolean(), duet: z.boolean(), stitch: z.boolean(),
  promo: z.enum(["none", "brand_organic", "brand_content"]),
  consent: z.literal(true),
}).refine((t) => !(t.promo === "brand_content" && t.privacy === "SELF_ONLY"), "A paid partnership can't be posted as private.");

const Body = z.object({
  spec: StoredPostSpecSchema.optional(),
  linkedin: z.string().max(3000).optional(),
  instagram: z.string().max(2200).optional(),
  tiktok: z.string().max(2200).optional(),
  /** null clears the TikTok settings (TikTok is then skipped until they are chosen again). */
  tiktokSettings: TikTok.nullable().optional(),
  status: z.enum(["review", "approved", "posted"]).optional(),
  publish_on: z.iso.date().nullable().optional(),
  /** Platforms to post to; null for every connected account. */
  targets: z.array(z.enum(PLATFORMS)).min(1).nullable().optional(),
  dm: Dm.nullable().optional(),
});

export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { targets, tiktokSettings, dm, ...body } = Body.parse(await req.json());
  const before = await getPost(id);
  if (!before) return notFound();
  const brand = await getBrand(before.brand_id);
  if (!brand) return notFound();

  // A new design needs a fresh look before it goes out.
  if (body.spec && before.status === "approved" && body.status === undefined) body.status = "review";
  // Only settings (targets, TikTok, comment-to-DM): leave the post row alone, so a photo or video
  // still being made can't have its status written back over.
  const touchesPost = Object.values(body).some((v) => v !== undefined);
  let post = touchesPost ? (await updatePost(id, body))! : before;
  if (targets !== undefined) post = (await setPublishing(id, { targets }))!;
  if (dm !== undefined) {
    // Keep the link to its Zernio automation; bindDm below changes or removes it.
    const was = post.publishing.dm;
    if (!dm && was?.automationId) await dropDm(post);
    post = (await setPublishing(id, { dm: dm ? { ...dm, automationId: was?.automationId ?? null, error: null } : null }))!;
  }
  if (tiktokSettings !== undefined) {
    const { consent: _c, ...choice } = tiktokSettings ?? { consent: true };
    post = (await setPublishing(id, { tiktok: tiktokSettings ? { ...(choice as Omit<NonNullable<typeof tiktokSettings>, "consent">), confirmedAt: new Date().toISOString() } : null }))!;
  } else if (body.spec && post.publishing.tiktok) {
    // TikTok's consent covers the post as it was shown: a new design needs it again.
    post = (await setPublishing(id, { tiktok: null }))!;
  }

  if (post.status !== "approved") {
    if (before.status === "approved") await unschedulePost(before);
  } else {
    const changed = before.status !== "approved" || targets !== undefined || body.publish_on !== undefined
      || body.linkedin !== undefined || body.instagram !== undefined || body.tiktok !== undefined || tiktokSettings !== undefined || !post.publishing.zernioId;
    if (changed) post = await schedulePost(brand, post);
    else if (dm !== undefined) post = await bindDm(brand, post);
  }
  return NextResponse.json((await getPost(id)) ?? post);
});

export const DELETE = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const post = await getPost(id);
  if (post) await unschedulePost(post);
  await deletePost(id);
  return NextResponse.json({ ok: true });
});
