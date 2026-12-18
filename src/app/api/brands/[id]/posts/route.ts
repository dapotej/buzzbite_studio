import { seasonNotes } from "@/lib/seasons";
import { designNotes } from "@/lib/designs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { draftOne, editPost, researchMoment, type PostDraft } from "@/lib/ai";
import { postAllowance } from "@/lib/limits";
import { getBrand, getMediaRow, listPostsBetween } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { emptyDates, planningAllowance, savePost, uploadOptions, withSeries, connectedPlatforms } from "@/lib/pipeline";

export const maxDuration = 300;

const Body = z.object({
  /** Without a date, the next posting day that has no post yet. */
  date: z.iso.date().optional(),
  /** Build the post around this photo or clip from the media library. */
  mediaId: z.uuid().optional(),
  brief: z.string().trim().max(1000).default(""),
  format: z.enum(["any", "photo", "video", "reel", "carousel", "graphic", "talk", "explainer"]).default("any"),
});

/** Creates one finished post for a chosen day, optionally about something specific. */
/** The editor's read of a fresh draft, within what's left of the request's time (it never blocks saving). */
async function edited(brand: Parameters<typeof editPost>[0], draft: PostDraft, started: number, ctx: Parameters<typeof editPost>[2]): Promise<PostDraft> {
  const left = 240_000 - (Date.now() - started);
  if (left < 30_000) return draft;
  return (await editPost(brand, draft, ctx, Math.min(100_000, left))).draft;
}

export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const started = Date.now();
  const { id } = await ctx.params;
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const brandWithSeries = await withSeries(brand);
  let fresh = await designNotes(brand.id);
  const body = Body.parse(await req.json());
  const { brief, format } = body;
  const chosen = body.mediaId ? await getMediaRow(body.mediaId) : null;
  if (body.mediaId && (!chosen || chosen.brand_id !== id || chosen.status !== "ready" || !chosen.url || (chosen.kind !== "image" && chosen.kind !== "video"))) {
    return NextResponse.json({ error: "That photo or clip can't be used for a post." }, { status: 400 });
  }
  const today = new Date().toISOString().slice(0, 10);
  const until = new Date(Date.now() + 60 * 86400_000).toISOString().slice(0, 10);
  const date = body.date ?? (await emptyDates(brand, today, until))[0] ?? today;
  fresh = [fresh, seasonNotes([date], brand.settings.tz)].filter(Boolean).join("\n\n");
  const sameDay = await listPostsBetween(id, date, date);
  const formatNote = format === "photo" ? " Use a photo template." : format === "video" ? " Use the video template." : format === "reel" ? " Use the reel template: 3-4 scenes with voice-over and a music brief." : format === "carousel" ? " Use the carousel template with 5-8 slides." : format === "graphic" ? " Use a graphic template (no photo)."
    : format === "explainer" ? " Make this an explainer (template explainer): fill explainerBrief with what the 15-30 second explainer covers and in what order (its stages, the product or social screens worth showing, numbers from the brand facts, tips); the script is written from it next. Headline is its title; cta is the end card line."
    : format === "talk" ? " Make this a UGC-style talking video: template reel with talk true, exactly 1 scene whose voiceover is a 35-75 word script the brand's AI presenter says to camera (hook first, one idea, call to action last; write it the way people really talk to their phone camera: contractions, short sentences, plain words, straight into it (e.g. 'Okay, so...', 'Quick one.', 'If you run a salon, listen.'), one casual aside at most; no ad slogans, no hashtags, no spelling out web addresses (say the plain name or 'link in bio'), no discount codes unless the brief gives one. The presenter speaks for the brand ('we', or as the brand's presenter), never as a customer: no invented personal experiences, reviews or results.), imagePrompt saying the ordinary real place where someone would film themselves on their phone (a parked car, a kitchen counter, behind the shop counter, at a desk, in the workshop or studio, walking down a street), with everyday clutter, not a studio where the presenter films themselves, and what they show, motionPrompt and caption empty, music empty." : "";
  const ask = (brief || "Choose the best topic for this date from the brand's pillars and the season.") + formatNote +
    (sameDay.length ? ` There is already a post that day: "${sameDay.map((p) => p.title).join('", "')}". Make this one different.` : "");
  await postAllowance(); // plan limit: posts per month
  const allowance = await planningAllowance(brand);
  // A brief about a film, match, trend or news moment: look up what people are saying this week first.
  const research = brief ? await researchMoment(brand.profile, brief, today).catch((e) => { console.error("moment research failed:", e instanceof Error ? e.message : e); return ""; }) : "";
  if (research) fresh = [`Research on this moment, from the web today (${today}):\n${research}`, fresh].filter(Boolean).join("\n\n");
  if (chosen) {
    const note = chosen.kind === "video"
      ? ` Build the post around the owner's own video clip (id ${chosen.id}): use the video template and set useUpload to its id.`
      : ` Build the post around the owner's own photo (id ${chosen.id}): use a photo template and set useUpload to its id.`;
    const first = await draftOne(brandWithSeries.profile, `${ask}${note}${fresh ? `\n\n${fresh}` : ""}`, date, undefined, [{ id: chosen.id, kind: chosen.kind as "image" | "video", description: chosen.description }], allowance, connectedPlatforms(brand));
    const draft = await edited(brandWithSeries.profile, { ...first, useUpload: chosen.id }, started, { brief, research, date });
    const post = await savePost(brand, { ...draft, research: research || undefined }, date, undefined, chosen);
    return NextResponse.json({ id: post.id, date });
  }
  const uploads = await uploadOptions(id);
  const first = await draftOne(brandWithSeries.profile, `${ask}${fresh ? `\n\n${fresh}` : ""}`, date, undefined, uploads.options, allowance, connectedPlatforms(brand));
  const draft = await edited(brandWithSeries.profile, first, started, { brief, research, date });
  const post = await savePost(brand, { ...draft, research: research || undefined }, date, undefined, draft.useUpload ? uploads.byId.get(draft.useUpload) : undefined);
  return NextResponse.json({ id: post.id, date });
});
