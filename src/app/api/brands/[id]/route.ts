import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteBrand, getBrand, updateBrand } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { BrandProfileSchema } from "@/lib/types";

const DataUrl = z.string().max(1_500_000).regex(/^data:image\/(png|jpeg|webp|svg\+xml);base64,/).nullable();
const Settings = z.object({ days: z.array(z.number().int().min(0).max(6)).min(1).max(7), time: z.string().regex(/^\d{2}:\d{2}$/), timeMode: z.enum(["best", "fixed"]).default("best"), photoSource: z.enum(["mix", "ai", "stock"]).default("mix"),
  tz: z.string().refine((t) => { try { new Intl.DateTimeFormat("en", { timeZone: t }); return true; } catch { return false; } }, "Unknown time zone.").default("Africa/Lagos"),
  references: z.array(z.object({
    url: z.url().refine((u) => new URL(u).hostname.endsWith(".public.blob.vercel-storage.com"), "Not a Buzzbite upload."),
    note: z.string().max(600),
  })).max(4).default([]),
  voice: z.string().max(40).default("Rachel") });
const Body = z.object({ profile: BrandProfileSchema.optional(), settings: Settings.optional(), logo_on_light: DataUrl.optional(), logo_on_dark: DataUrl.optional() });

export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const brand = await getBrand(id);
  return brand ? NextResponse.json(brand) : notFound();
});

export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const brand = await updateBrand(id, Body.parse(await req.json()));
  return brand ? NextResponse.json({ ok: true }) : notFound();
});

export const DELETE = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  await deleteBrand(id);
  return NextResponse.json({ ok: true });
});
