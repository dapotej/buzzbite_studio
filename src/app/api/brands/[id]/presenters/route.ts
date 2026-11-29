import { NextResponse } from "next/server";
import { z } from "zod";
import { getBrand, getMediaRow, insertMedia, setPresenters } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { requireSession } from "@/lib/accounts";
import { MediaError, describeFalError, queueClonedVoice, queueImage, queueVoice } from "@/lib/media";
import { VOICES } from "@/lib/types";

export const maxDuration = 60;
const MAX_PRESENTERS = 3;

const blob = z.url().refine((u) => new URL(u).hostname.endsWith(".public.blob.vercel-storage.com"), "Not a Buzzbite upload.");
const Start = z.discriminatedUnion("action", [
  z.object({ action: z.literal("looks"), description: z.string().trim().min(10).max(500) }),
  z.object({ action: z.literal("voice"), voice: z.string().max(40) }),
  z.object({ action: z.literal("clone"), voiceRef: blob }),
]);

const lookPrompt = (d: string, i: number) =>
  `A realistic vertical photo of a fictional person for a brand's social media presenter: ${d}. ` +
  ["Head and shoulders, looking straight at the camera with a warm, natural smile.", "Head and shoulders, relaxed and friendly, as if about to speak to the camera.", "Chest-up, natural confident expression, facing the camera.", "Head and shoulders, approachable and upbeat, looking into the lens."][i % 4] +
  " Soft natural light, simple uncluttered background, realistic smartphone photo quality, natural skin texture, face and mouth fully visible. A fictional person, not resembling any real or famous person. No text, logos or graphics.";

/** Makes four candidate looks from a description, or a sample of a voice. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const b = Start.parse(await req.json());
  try {
    if (b.action === "looks") {
      const items = [];
      for (let i = 0; i < 4; i++) {
        const job = await queueImage(lookPrompt(b.description, i), "9:16");
        items.push(await insertMedia({ brand_id: id, post_id: null, role: "presenter:look", kind: "image", status: "pending", source: "ai", url: null, description: b.description.slice(0, 300), fal_endpoint: job.endpoint, fal_request_id: job.requestId }));
      }
      return NextResponse.json({ items });
    }
    if (b.action === "clone") {
      const job = await queueClonedVoice(`Hi, this is me for ${brand.name}. Here's a quick tip you can use today.`, b.voiceRef);
      const item = await insertMedia({ brand_id: id, post_id: null, role: "presenter:voice", kind: "audio", status: "pending", source: "ai", url: null, description: "Your voice sample", fal_endpoint: job.endpoint, fal_request_id: job.requestId });
      return NextResponse.json({ item });
    }
    if (!VOICES.some((v) => v.id === b.voice)) return NextResponse.json({ error: "Unknown voice." }, { status: 400 });
    const job = await queueVoice(`Hi, I'm the new face of ${brand.name}. Here's a quick tip you can use today.`, b.voice);
    const item = await insertMedia({ brand_id: id, post_id: null, role: "presenter:voice", kind: "audio", status: "pending", source: "ai", url: null, description: `Voice sample: ${b.voice}`, fal_endpoint: job.endpoint, fal_request_id: job.requestId });
    return NextResponse.json({ item });
  } catch (e) {
    if (e instanceof Error && e.name === "LimitError") throw e;
    return NextResponse.json({ error: e instanceof MediaError ? e.message : describeFalError(e) }, { status: 502 });
  }
});

const Save = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ai"), name: z.string().trim().min(1).max(40), description: z.string().trim().min(10).max(500), lookId: z.uuid(), voice: z.string().max(40) }),
  // The account holder as the presenter: their own photos and (optionally) their own voice, with consent.
  z.object({
    kind: z.literal("self"), name: z.string().trim().min(1).max(40), photos: z.array(blob).min(1).max(3), voiceRef: blob.nullable(), voice: z.string().max(40),
    consent: z.literal(true),
  }),
]);

/** Saves a presenter from a chosen look and voice. */
export const PUT = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const b = Save.parse(await req.json());
  const s = await requireSession();
  if (brand.presenters.length >= MAX_PRESENTERS) return NextResponse.json({ error: `A brand can have up to ${MAX_PRESENTERS} presenters. Delete one first.` }, { status: 400 });
  if (!VOICES.some((v) => v.id === b.voice)) return NextResponse.json({ error: "Unknown voice." }, { status: 400 });
  const base = { id: crypto.randomUUID(), name: b.name, voice: b.voice, created_at: new Date().toISOString() };
  let presenter;
  if (b.kind === "self") {
    presenter = { ...base, kind: "self" as const, description: "the account holder, from their own photos", image: b.photos[0], photos: b.photos, voiceRef: b.voiceRef, consent: { by: s.user.email, at: base.created_at } };
  } else {
    const look = await getMediaRow(b.lookId);
    if (!look || look.brand_id !== id || look.status !== "ready" || !look.url) return NextResponse.json({ error: "Choose one of the looks first." }, { status: 400 });
    presenter = { ...base, kind: "ai" as const, description: b.description, image: look.url };
  }
  const presenters = [...brand.presenters, presenter];
  await setPresenters(id, presenters);
  return NextResponse.json({ presenters });
});

const Change = z.object({ presenterId: z.string().max(64), action: z.enum(["main", "delete"]) });

/** Makes a presenter the main one (used for talking videos), or deletes it. */
export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const b = Change.parse(await req.json());
  const one = brand.presenters.find((p) => p.id === b.presenterId);
  if (!one) return notFound();
  const rest = brand.presenters.filter((p) => p.id !== b.presenterId);
  const presenters = b.action === "main" ? [one, ...rest] : rest;
  await setPresenters(id, presenters);
  return NextResponse.json({ presenters });
});
