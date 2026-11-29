import { NextResponse } from "next/server";
import { deleteAdSet, getAdSet, updateAdSpec } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { AdSpecSchema } from "@/lib/types";

export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const ad = await getAdSet(id);
  return ad ? NextResponse.json(ad) : notFound();
});

/** Saves the owner's edits to the ad text. */
export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!(await getAdSet(id))) return notFound();
  const { spec } = (await req.json()) as { spec: unknown };
  await updateAdSpec(id, AdSpecSchema.parse(spec));
  return NextResponse.json(await getAdSet(id));
});

export const DELETE = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  await deleteAdSet(id);
  return NextResponse.json({ ok: true });
});
