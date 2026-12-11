import { NextResponse } from "next/server";
import { z } from "zod";
import { getBrand } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { getLearnings, maybeLearn, pastPosts, setLearningKept } from "@/lib/pastPosts";

// Reading the past posts and asking Claude about them takes up to a minute.
export const maxDuration = 300;

/** What Buzzbite learned from the brand's own past posts, and the posts it looked at. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!(await getBrand(id))) return notFound();
  const [learnings, posts] = await Promise.all([getLearnings(id), pastPosts(id)]);
  return NextResponse.json({ learnings, posts });
});

/** Reads the past posts again now (the daily job does this too). */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const brand = await getBrand(id);
  if (!brand) return notFound();
  if (!brand.social.accounts.length) return NextResponse.json({ error: "Connect an account first." }, { status: 400 });
  const last = await getLearnings(id);
  if (last && Date.now() - new Date(last.analysed_at).getTime() < 10 * 60_000) return NextResponse.json({ error: "Read a few minutes ago. Try again later." }, { status: 429 });
  const learnings = await maybeLearn(brand, { force: true });
  return NextResponse.json({ learnings, posts: await pastPosts(id) });
});

const Patch = z.object({ item: z.string().max(10), keep: z.boolean() });

/** Keep or ignore one lesson. */
export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!(await getBrand(id))) return notFound();
  const { item, keep } = Patch.parse(await req.json());
  await setLearningKept(id, item, keep);
  return NextResponse.json({ ok: true });
});
