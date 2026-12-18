import { designInSeason, seasonalDesignsFor } from "@/lib/seasons";
import { NextResponse } from "next/server";
import { z } from "zod";
import { editPost, revisePost, writeExplainer } from "@/lib/ai";
import { getBrand, getPost, insertMedia, setPublishing, updatePost } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { LimitError, assertRemakeAllowed, countRemake } from "@/lib/limits";
import { describeFalError, queueVideo } from "@/lib/media";
import { startMedia } from "@/lib/pipeline";
import { unschedulePost } from "@/lib/publish";
import { TEMPLATES, TEMPLATE_IDS, type PostSpec, type TemplateId } from "@/lib/types";
import { pickFreshDesign } from "@/lib/designs";

export const maxDuration = 300;

const QUICK: Record<string, string> = {
  new_photo: "Use a different photo: write a fresh imagePrompt for a new scene that fits the post, a fresh stockQuery for it (unless the photo shows the product or is illustrated), and set newPhoto true.",
  shorter: "Make every caption about half as long. Keep the hook and the call to action.",
  different_design: "Redesign this post with a different template that suits the message. Keep the message the same.",
  make_reel: "Turn this into a reel (template reel): 3-4 scenes, each with a vertical imagePrompt, a motionPrompt, a short on-screen caption and a voice-over line (6-14 words), reading as one script with a hook first and a call to action last; plus a music brief. Keep the topic and the headline as the reel's title.",
  make_talk: "Turn this into a UGC-style talking video (template reel with talk true): exactly 1 scene whose voiceover is a 35-75 word script the brand's AI presenter says to camera (hook first, one idea, call to action last; write it the way people really talk to their phone camera: contractions, short sentences, plain words, straight into it (e.g. 'Okay, so...', 'Quick one.', 'If you run a salon, listen.'), one casual aside at most; no ad slogans, no hashtags, no spelling out web addresses (say the plain name or 'link in bio'), no discount codes unless the brief gives one. The presenter speaks for the brand ('we', or as the brand's presenter), never as a customer: no invented personal experiences, reviews or results.), imagePrompt describing the ordinary real place where someone would film themselves on their phone (a parked car, a kitchen counter, behind the shop counter, at a desk, in the workshop or studio, walking down a street), with everyday clutter, not a studio where the presenter films themselves, and what they show, motionPrompt and caption empty, music empty. Keep the topic and the headline.",
  make_explainer: "Turn this into an explainer (template explainer). fill explainerBrief with what the 15-30 second explainer covers and in what order (its stages, the product or social screens worth showing, numbers from the brand facts, tips); the script is written from it next. Headline is its title; cta is the end card line. Keep the topic.",
  make_carousel: "Turn this into a carousel (template carousel) of 5-8 slides: a cover, the key points expanded one per slide, and a closing cta slide. Keep the topic. If the post has a photo, keep it for the cover and set newPhoto false.",
};
const Body = z.object({ instruction: z.string().trim().max(1000).optional(), action: z.enum(["new_photo", "shorter", "different_design", "make_video", "make_carousel", "make_reel", "make_talk", "make_explainer"]).optional() });

export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { instruction, action } = Body.parse(await req.json());
  const post = await getPost(id);
  if (!post) return notFound();
  const brand = await getBrand(post.brand_id);
  if (!brand) return notFound();
  // A changed post needs approving again before it goes out.
  if (post.status === "approved") {
    await unschedulePost(post);
    await updatePost(id, { status: "review" });
    post.status = "review";
  }
  // TikTok's consent covers the post as it was shown: a changed post needs it again.
  if (post.publishing.tiktok) await setPublishing(id, { tiktok: null });

  // Asking for a new photo when the post has one is a re-make: check before writing anything.
  if (action === "new_photo" && (post.spec.media?.url || post.spec.reel)) await assertRemakeAllowed(id);

  // Turning a photo post into a video needs no rewrite: animate the photo it already has.
  if (action === "make_video") {
    if (post.spec.clip?.url) await assertRemakeAllowed(id);
    const lines = post.spec.lines.length ? post.spec.lines : [post.spec.headline];
    if (post.spec.media?.url) {
      try {
        const job = await queueVideo(post.spec.motionPrompt || "Slow, subtle camera push-in with natural movement in the scene.", post.spec.media.url);
        await insertMedia({ brand_id: brand.id, post_id: post.id, role: "video", kind: "video", status: "pending", source: "ai", url: null, description: "Animated photo", fal_endpoint: job.endpoint, fal_request_id: job.requestId });
        if (post.spec.clip?.url) await countRemake(id);
        return NextResponse.json(await updatePost(id, { status: "making", issue: null, spec: { ...post.spec, template: "video", lines, clip: null } }));
      } catch (e) {
        return NextResponse.json(await updatePost(id, { issue: `The video could not be started. ${describeFalError(e)}` }));
      }
    }
    const next = await updatePost(id, { spec: { ...post.spec, template: "video", lines, imagePrompt: post.spec.imagePrompt || `A scene that fits: ${post.title}` } });
    return NextResponse.json(await startMedia(brand, next!));
  }

  // "Different design": Buzzbite picks the next design from the brand's set, one this post hasn't
  // been shown in yet, instead of leaving it to the AI (which drifts back to its favourites).
  let design: TemplateId | null = null;
  let tried: string[] = post.spec.triedDesigns ?? [];
  if (action === "different_design") {
    const moving = new Set<TemplateId>(["reel", "explainer", "video", "motion", "carousel"]);
    const tz = brand.settings.tz;
    const fits = (t: TemplateId) => !moving.has(t) && (!TEMPLATES[t].usesPhoto || !!post.spec.media?.url) && designInSeason(t, post.publish_on, tz);
    // Seasonal designs (Christmas, Valentine's...) join every brand's set while they're in season for its audience.
    const seasonal = seasonalDesignsFor([post.publish_on ?? new Date().toISOString().slice(0, 10)], tz);
    const own = [...new Set([...brand.profile.look.templates, ...seasonal])].filter(fits);
    const pool = own.length >= 3 ? own : TEMPLATE_IDS.filter(fits);
    const seen = new Set([...tried, post.spec.template]);
    let fresh = pool.filter((t) => !seen.has(t));
    if (!fresh.length) { tried = []; fresh = pool.filter((t) => t !== post.spec.template); }
    design = await pickFreshDesign(brand.id, fresh);
  }
  const ask = design
    ? `Redesign this post as the "${TEMPLATES[design].name}" design (template ${design}). ${TEMPLATES[design].guide} Keep the topic and what the post is saying, but reimagine it for this design: don't carry over the old structure (a list can become a letter, a forecast, a single bold line or a story). Be inventive and specific to the brand. Rewrite the captions to match. Keep the photo (newPhoto false).`
    : action ? QUICK[action] : instruction;
  if (!ask || ask.length < 3) return NextResponse.json({ error: "Say what to change." }, { status: 400 });
  const research = post.publishing.research ?? undefined;
  // The owner's own words, or a new design, can need a new idea: think harder, then let the editor check it.
  const rethink = Boolean(design || (instruction && !action));
  let r = await revisePost(brand.profile, post, ask, { research, rethink });
  if (design) r.spec.template = design;
  if (rethink) {
    const { draft } = await editPost(brand.profile, r, { request: design ? `a new design: ${TEMPLATES[design].name}` : instruction, research, date: post.publish_on }, 80_000);
    r = { ...draft, newPhoto: r.newPhoto };
    if (design) r.spec.template = design;
  }
  let keepMedia = !r.newPhoto && TEMPLATES[r.spec.template].usesPhoto;
  // Throwing away a finished photo, or remaking a reel's scenes, is a re-make. Past the limit, the
  // words and design still change and the post keeps the photo it has.
  const replacesPhoto = !!post.spec.media?.url && !keepMedia && TEMPLATES[r.spec.template].usesPhoto;
  const remakesReel = post.spec.template === "reel" && r.spec.template === "reel" && !!post.spec.reel &&
    r.spec.scenes.some((s, i) => post.spec.scenes[i]?.imagePrompt !== s.imagePrompt || post.spec.scenes[i]?.motionPrompt !== s.motionPrompt);
  let limitNote: string | null = null;
  if (replacesPhoto || remakesReel) {
    try {
      await assertRemakeAllowed(id);
      await countRemake(id);
    } catch (e) {
      if (!(e instanceof LimitError)) throw e;
      limitNote = e.message;
      if (replacesPhoto) keepMedia = true;
      if (remakesReel) r.spec.scenes = r.spec.scenes.map((s, i) => post.spec.scenes[i] ? { ...s, imagePrompt: post.spec.scenes[i].imagePrompt, motionPrompt: post.spec.scenes[i].motionPrompt } : s);
    }
  }
  // An explainer's script is written in its own step: fresh when the post becomes one, and on a
  // free-text change request (changing only what is asked, so unchanged voice lines are kept).
  const wasExplainer = post.spec.template === "explainer" && post.spec.explainer.beats.length > 0;
  let explainer = r.spec.template === "explainer" && wasExplainer ? post.spec.explainer : { chapters: [], beats: [] };
  if (r.spec.template === "explainer" && (!wasExplainer || (instruction && !action))) {
    try {
      explainer = await writeExplainer(brand.profile, { title: r.title, headline: r.spec.headline, cta: r.spec.cta, brief: r.spec.explainerBrief, caption: r.instagram }, wasExplainer ? { instruction, current: post.spec.explainer } : {});
    } catch (e) {
      if (!wasExplainer) throw e;
    }
  }
  const updated = await updatePost(id, {
    title: r.title, pillar: r.pillar, linkedin: r.linkedin, instagram: r.instagram, tiktok: r.tiktok,
    spec: { ...r.spec, explainer, media: keepMedia ? post.spec.media : null, clip: keepMedia && r.spec.template === "video" ? post.spec.clip : null, reel: r.spec.template === "reel" ? post.spec.reel ?? null : null, triedDesigns: design ? [...tried, post.spec.template, design].filter((t, i, a) => a.indexOf(t) === i).slice(-12) : post.spec.triedDesigns ?? [], explainerAudio: r.spec.template === "explainer" ? post.spec.explainerAudio ?? null : null, explainerScenes: r.spec.template === "explainer" ? post.spec.explainerScenes ?? null : null, presenterId: post.spec.presenterId ?? null, moment: keptMoment(post.spec.moment, r.spec.moment) },
  });
  // A new photo (or a photo design that has none yet) starts generating now.
  // A revised reel keeps the scenes, voices and music that didn't change.
  const started = await startMedia(brand, updated!, post.spec.template === "reel" || post.spec.template === "explainer" ? post.spec : undefined);
  return NextResponse.json(limitNote && !started.issue ? await updatePost(id, { issue: limitNote }) : started);
});

/** A revision keeps the post's moment colours (and whether they're switched off) unless it picks new ones. */
function keptMoment(before: PostSpec["moment"], after: PostSpec["moment"]): PostSpec["moment"] {
  const fresh = after && /^#[0-9a-f]{6}$/i.test(after.primary) ? after : null;
  if (!fresh) return before;
  return before?.off ? { ...fresh, off: true } : fresh;
}
