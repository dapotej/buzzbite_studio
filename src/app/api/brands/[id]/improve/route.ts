import { NextResponse } from "next/server";
import { z } from "zod";
import { IMPROVABLE_FIELDS, improveField, type ImprovableField } from "@/lib/ai";
import { getBrand } from "@/lib/db";
import { handle, notFound } from "@/lib/http";

export const maxDuration = 60;

const Body = z.object({
  field: z.enum(Object.keys(IMPROVABLE_FIELDS) as [ImprovableField, ...ImprovableField[]]),
  text: z.string().max(4000).default(""),
  direction: z.string().max(300).default(""),
});

/** "Improve with AI" in the Brand kit: returns a better version of one field (not saved until the owner saves). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const b = Body.parse(await req.json());
  return NextResponse.json({ text: await improveField(brand.profile, b.field, b.text, b.direction) });
});
