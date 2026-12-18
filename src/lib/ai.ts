import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { recordClaude } from "./usage";
import { SEASONAL_DESIGNS } from "./seasons";
import { PLATFORMS, type Platform, type TemplateId, AD_GOALS, AdSpecSchema, ExplainerSchema, type Explainer, BrandProfileSchema, LOOK_OPTIONS, LookSchema, PostSpecSchema, TEMPLATES, TEMPLATE_IDS, TrendReportSchema, type AdGoal, type AdSpec, type BrandProfile, type Look, type Post } from "./types";

const MODEL = "claude-opus-5-5";
const client = new Anthropic();

export class AIError extends Error {}

function apiError(e: unknown): never {
  if (e instanceof AIError) throw e;
  if (e instanceof Anthropic.AuthenticationError) throw new AIError("The Claude API key is missing or invalid.");
  if (e instanceof Anthropic.RateLimitError) throw new AIError("Claude is busy. Wait a minute and try again.");
  if (e instanceof Anthropic.APIError) {
    console.error("Claude API error:", e.status, e.message);
    throw new AIError(e.status === 400 ? "Claude couldn't take this request. We've logged it; try again or pick another type of post." : `Claude API error (${e.status}). Try again.`);
  }
  throw e;
}

/**
 * One structured call to Claude, streamed so long answers never time out. Server-side
 * refusal fallbacks retry a policy decline on a fallback model within the same call.
 */
async function structured<T extends z.ZodType>(opts: {
  system: string;
  prompt: string;
  schema: T;
  effort?: "low" | "medium" | "high";
  maxTokens?: number;
  action: string;
  /** Images for Claude to look at, before the prompt: public URLs, or bytes fetched by us. */
  images?: (string | { data: string; mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" })[];
  /** Public PDF URLs for Claude to read, before the prompt. */
  documents?: string[];
}): Promise<z.infer<T>> {
  const format = betaZodOutputFormat(opts.schema);
  const content: Anthropic.Beta.Messages.BetaContentBlockParam[] | string = opts.images?.length || opts.documents?.length
    ? [
        ...(opts.documents ?? []).map((url) => ({ type: "document" as const, source: { type: "url" as const, url } })),
        ...(opts.images ?? []).map((img) => typeof img === "string"
          ? { type: "image" as const, source: { type: "url" as const, url: img } }
          : { type: "image" as const, source: { type: "base64" as const, media_type: img.mediaType, data: img.data } }),
        { type: "text" as const, text: opts.prompt },
      ]
    : opts.prompt;
  // Strict mode compiles the schema into a grammar; a big schema can be refused as too large. Then the
  // same schema is asked for as plain JSON and checked here instead, so the request never fails on it.
  const ask = async (strict: boolean) => {
    const res = await client.beta.messages
      .stream({
        model: MODEL,
        max_tokens: opts.maxTokens ?? 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: strict ? opts.system : `${opts.system}\n\nAnswer with only one JSON object (no other text, no code fences) that matches this JSON schema exactly, with every property present:\n${JSON.stringify(format.schema)}`,
        messages: [{ role: "user", content }],
        output_config: strict
          ? { effort: opts.effort ?? "medium", format: { type: "json_schema", schema: format.schema } }
          : { effort: opts.effort ?? "medium" },
      })
      .finalMessage();
    await recordClaude(opts.action, res.model, res.usage);
    if (res.stop_reason === "refusal") { console.error(`${opts.action}: refused`, JSON.stringify(res.stop_details ?? null)); throw new AIError("Claude declined this request. Try rewording it."); }
    if (res.stop_reason === "max_tokens") { console.error(`${opts.action}: hit max_tokens`, res.usage.output_tokens); throw new AIError("The answer was too long. Try fewer posts at once."); }
    let text = res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
    if (!strict) text = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    try {
      return format.parse(text) as z.infer<T>;
    } catch (err) {
      console.error(`${opts.action}: answer did not match the schema${strict ? "" : " (plain JSON)"}:`, err instanceof Error ? err.message.slice(0, 1500) : err);
      throw new AIError("Claude's answer could not be read. Try again.");
    }
  };
  try {
    if (GRAMMAR_TOO_LARGE.has(opts.action)) return await ask(false);
    try {
      return await ask(true);
    } catch (e) {
      if (!(e instanceof Anthropic.BadRequestError) || !/grammar is too large/i.test(e.message)) throw e;
      console.error(`${opts.action}: schema too large for strict output, using plain JSON`);
      GRAMMAR_TOO_LARGE.add(opts.action);
      return await ask(false);
    }
  } catch (e) {
    apiError(e);
  }
}

/** Calls whose schema the API refused to compile; they go straight to plain JSON for this server's life. */
const GRAMMAR_TOO_LARGE = new Set<string>();

// The look is handled by brandStyle below, so it stays out of the profile Claude reads.
const brandBrief = ({ look: _look, ...b }: BrandProfile) => JSON.stringify(b, null, 2);

/** This brand's own design and headline habits, so its posts don't read or look like anyone else's. */
function brandStyle(b: BrandProfile): string {
  const l = b.look;
  const out = ["This brand's style (follow it; it is what makes the brand's feed its own):"];
  if (l.templates.length) out.push(`- This brand's designs, best first: ${l.templates.join(", ")}. Use only these, plus reel, video, motion and explainer for moving posts. Vary between them.`);
  if (b.series?.length) out.push(`- This brand's signature series (its recurring formats; most posts come from these, each named in the kicker):\n${b.series.map((s) => `  - ${s.name}: ${s.description}`).join("\n")}`);
  if (l.headlines.trim()) out.push(`- Headlines: ${l.headlines.trim()}`);
  out.push(l.emphasis === "none"
    ? "- Never wrap words in *asterisks*: this brand's headlines have no highlighted phrase."
    : "- Highlight a key phrase with *asterisks* only where it earns it, in about half the headlines at most. Vary headline shapes: not every headline is a statement followed by a highlighted twist.");
  if (l.type === "caps") out.push("- Headlines are set in capitals, so keep them especially short.");
  if (l.spacing === "airy") out.push("- The design is calm and spacious: prefer fewer words and quieter headlines.");
  return out.join("\n");
}

const VOICE_RULES = `Writing rules:
- Plain, specific, confident. Short sentences.
- Never invent statistics, client names, prices, quotes or results. Facts about the brand come only from the brand profile; facts about anything else (a film, a match, the news) only from research given with the brief. When unsure, say less.
- No hype words (revolutionary, game-changer, unlock, elevate, seamless), no exclamation marks.
- The brand's own voice do/don't lists win over these rules where they conflict.
- Make it unmistakably this brand's: use its own products, customers, places, words and moments. If another brand could post it by swapping the name, rewrite it.`;

/** The bar for ideas: a post needs an idea people would share, not just a topic. */
const CREATIVE_RULES = `Creative bar (in order of importance):
1. It makes sense. One point, which a stranger scrolling past gets in one read without the caption. If you can't say the point in one plain sentence, it isn't an idea yet. Every word and every field on the design serves that point; designs with fields (ticket, receipt, calendar, forecast, versus, list, timeline) need each field to say something true and relevant, never filler.
2. It's an idea, not a topic. A hook a stranger gets in one second and an angle that makes people comment, share or save: a sharp relatable observation, a playful twist on the moment, a bold opinion people want to argue with, a POV or "when you..." moment, a before/after, a list people save, a surprising truth. Humour and tension beat information. Safe and forgettable is a failed post.
3. The brand shows up naturally. Link the idea to what the brand sells only when the link is obvious the moment you read it; a forced link (comparing a film's reviews to a product feature, a match result to a service) is worse than none. Many of the best posts just join a conversation the brand's audience is already having, in the brand's voice, with the product only in the caption's call to action.

Topical posts (a film, match, trend, news story, holiday):
- About THIS moment. Use what is specific and new to it (this film's villain, story and cast news; this match's rivalry), not older moments from the same series or past years, unless the research shows people are making that link themselves.
- One reference, and the reference IS the point: a line, scene, ritual or meme that everyone following the moment knows, whose meaning fits the point. Don't pile references up, and never use a famous line where its meaning doesn't fit.
- Join the conversation from the audience's side: what this moment means for the brand's customers (their week, their work, their habits), a take on the debate, a poll, a relatable "when you..." moment. Don't turn the moment into a metaphor for the product unless the metaphor is instantly obvious.
- When research is given, build on it: this week's jokes, lines and debates beat anything generic. State only the facts it supports.
- Pictures show the moment as fans live it (the crowd, the queue, the screen in the pub, the group chat), never characters, costumes, masks, logos, stills or kit: those belong to someone. stockQuery searches for that scene, not the brand's usual customer. A graphic design often carries a topical joke better than a photo.
- Moment colours: when the moment is known by its colours (a film's signature colour, a team's kit, a season's palette), fill moment with them; the brand's logo and fonts stay. Evoke the rest with free motifs (light, textures, smoke, a countdown).`;

/** Designs every brand may use for moving posts and carousels, whatever its own set. */
const ALWAYS: TemplateId[] = ["carousel", "reel", "video", "motion", "explainer"];

/**
 * The design guide, listing only the designs this brand uses (plus moving posts and any in season):
 * a list of every design pulls the planner towards ones the brand never uses.
 */
function designGuide(brand: BrandProfile, extra: string[] = []): string {
  const own = brand.look.templates;
  // Seasonal designs are offered by the season notes when they're in season, so they stay described.
  const ids = own.length ? TEMPLATE_IDS.filter((t) => own.includes(t) || ALWAYS.includes(t) || SEASONAL_DESIGNS.has(t) || extra.includes(t)) : TEMPLATE_IDS;
  return `Post designs (template ids):
${ids.map((t) => `- ${t}: ${TEMPLATES[t].guide}`).join("\n")}

${DESIGN_RULES}`;
}

const DESIGN_RULES = `Design rules:
- On-image text is tiny: headlines six words or fewer; the detail goes in the captions.
- Photo templates and video need imagePrompt: a concrete, believable scene in the brand's art direction, composed for a 4:5 portrait frame with calm space for the headline. Never ask for text, logos or signage in the image. Never depict real, identifiable people.
- stockQuery: for photo templates and video, a short search (2-5 words) for a real stock photo of the scene ("founder packing orders", "personal trainer with client", "small team laptop"). Buzzbite uses a real photo when a good one exists and makes an AI photo from imagePrompt otherwise, so always write imagePrompt too. Leave stockQuery empty when the photo shows the brand's own product or is illustrated.
- illustrated: for about one photo post in four, set true to make the picture an illustration in the brand's colours instead of a photo. Use it for ideas a photo can't show well: concepts, metaphors, seasons, feelings, "imagine if" moments. Then write imagePrompt as the illustration's scene (still no text). Keep photos for real places, people at work and the product.
- showsProduct: true when the photo includes the brand's own physical product (its screens, vehicles, packaging); the brand's reference photos are then used to draw it. False for scenes without it.
- When the art direction describes how the brand's product looks or is mounted (its shape, orientation, placement, camera angle), repeat that description word for word in the imagePrompt whenever the product appears. Image models get these details wrong unless they are spelled out.
- animated: set true to post a graphic design (statement, stat, list, chat, poster, quote, versus, note, social) as a short animation where words and shapes move in. Animations get more reach than stills; use them often. False for photo designs, video, carousel, reel and motion.
- video also needs motionPrompt (subtle, realistic camera or subject movement) and 2-3 lines.
- Designs that compare (versus, poll, before/after) put two sides of the SAME thing against each other: myth vs fact, the usual way vs a better way, option A vs option B. Never two unrelated things.
- Fill only the fields the chosen template uses; set unused strings to "" and unused arrays to [].
- theme: the background of graphic designs: light, dark, brand (the main brand colour) or accent (a supporting colour). Photo designs ignore it. Vary it so neighbouring posts look different.`;

const CAPTION_RULES = `Captions:
- linkedin: 60-150 words, hook in the first line, line breaks between ideas, one call to action, at most 3 hashtags at the end.
- instagram: 25-70 words, hook first, one call to action, 5-8 relevant hashtags at the end.
- tiktok: 15-50 words, casual and direct. The first line is a hook under 90 characters that works on its own (TikTok shows it as the title of photo posts). Then one or two short lines and one call to action, then 3-5 hashtags (a mix of broad and niche). No links: they don't work in TikTok captions.`;

const PostDraftSchema = z.object({
  title: z.string().describe("Internal title for the calendar, under 10 words."),
  pillar: z.string().describe("Exactly one of the brand's pillar names."),
  spec: PostSpecSchema,
  linkedin: z.string(),
  instagram: z.string(),
  tiktok: z.string(),
});
export type PostDraft = z.infer<typeof PostDraftSchema> & { useUpload?: string; platforms?: Platform[]; dm?: DmDraft; research?: string };

/** A lead post's comment-to-DM offer as the planner writes it; keyword "" means none. */
export type DmDraft = { keyword: string; message: string; button: string; reply: string };
const dmField = z.object({
  keyword: z.string().describe('One short word people comment to get the freebie, in capitals (e.g. GUIDE, CHECKLIST, PRICES). "" when this post has no comment-to-DM offer.'),
  message: z.string().describe("The DM they get: 1-3 short friendly sentences, starting 'Hi {{first_name}}!', saying what the link gives them. Under 300 characters. \"\" when there's no offer."),
  button: z.string().describe("The DM button's label, at most 20 characters, e.g. 'Get the guide'. \"\" when there's no offer."),
  reply: z.string().describe("A short public reply under their comment, e.g. 'Sent! Check your DMs 📩'. \"\" when there's no offer."),
}).describe("Comment-to-DM offer on Instagram (see Lead posts).");

/** When Instagram is connected: about one post in four invites a comment for a DM with something useful. */
function dmGuide(brand: BrandProfile, connected: Platform[]): string {
  if (!connected.includes("instagram")) return "";
  return `\n\nLead posts (comment-to-DM): about one post in four (at least one in any batch of four or more) invites Instagram followers to comment a keyword, and an automatic DM sends them something useful. Best on carousels (they get the slides as a PDF to keep) and explainers; also posts about a checklist, guide, deadline or price list. ${brand.website ? `For posts other than carousels, the DM links to the brand's website (${brand.website}), so promise what they'll find there and nothing more.` : "For posts other than carousels the DM links to the brand's website, so promise only what they'll find there."}
- Fill dm.keyword (one word, capitals), dm.message, dm.button and dm.reply. The instagram caption must then end with the call to action, e.g. "Comment GUIDE and I'll send you the full checklist 📩", before the hashtags, instead of any other call to action.
- Every other post: dm.keyword "" and the other dm fields "".
- Never promise something the DM can't deliver (no free consultations, discounts or files that don't exist).`;
}

const platformsField = z.array(z.enum(PLATFORMS)).describe("The platforms this post suits, from the connected ones (see Platforms). At least one.");

/** What works on each platform, so each post goes where its format fits. */
function platformGuide(connected: Platform[]): string {
  return `Platforms: each post lists the platforms it suits ("platforms"). A post doesn't have to go everywhere: send it only where its format works.
- tiktok: people watch strangers' videos chosen by interest. Works: reel, explainer, video and talking videos (talk), and carousels that tell a story slide by slide (posted as swipeable photos). Works badly: a single branded graphic with a lot of text (statement, stat, quote, poster, note, list and the like) reads as an ad and gets scrolled past. Hook in the first second; casual and native, not corporate.
- instagram: reels and videos to reach new people, carousels for saves and shares, polished single images and graphics for followers. Every design fits.
- linkedin: professional insight, opinions, numbers and how-tos: statement, stat, list, carousel (posted as a document), quote, chat, explainer, video. Works badly: playful seasonal novelty designs and casual trend posts.
${connected.length ? `Connected: ${connected.join(", ")}. Choose only from these.` : "No accounts are connected yet: choose as if all three were."} Every post goes to at least one; across the batch, each connected platform should get posts on most dates. Leave a platform out only when the format clearly doesn't fit it, and write all three captions anyway.`;
}

/** The owner's own photos and clips that no post uses yet, offered to the planner. */
export type UploadOption = { id: string; kind: "image" | "video"; description: string };
const useUploadField = z.string().describe("The id of one of the owner's uploads this post is built around, or empty. A photo upload needs a photo template; a video upload needs the video template.");
/** What the plan still allows this month. */
export type Allowance = { reelsLeft: number; media: boolean; talksLeft: number; presenter: string | null };
const talkBlock = (a?: Allowance) => !a ? "" : !a.presenter || a.talksLeft <= 0
  ? "\n\nTalking videos: not available this month; always set talk false."
  : `\n\nTalking videos: the brand has an AI presenter (${a.presenter}). Up to ${Math.min(a.talksLeft, 9)} talking video${a.talksLeft === 1 ? "" : "s"} (template reel with talk true) may be used this month, at most one a week: best for a quick tip, answering a common question, or explaining the product or offer. The presenter speaks for the brand, never as a customer.`;
const allowanceBlock = (a?: Allowance, posts = 1) => talkBlock(a) + (!a ? "" : !a.media
  ? "\n\nThis month's photo and video allowance is used up: use only graphic templates (statement, stat, list, chat, poster, quote, versus, note, social, carousel without photos), or the owner's uploads. No photo, video or reel templates."
  : a.reelsLeft <= 0 ? "\n\nNo reels are left on the plan this month: do not use the reel template."
  : a.reelsLeft < posts ? `\n\nAt most ${a.reelsLeft} reel${a.reelsLeft === 1 ? "" : "s"} ${a.reelsLeft === 1 ? "is" : "are"} left on the plan this month.` : "");
const uploadsBlock = (uploads: UploadOption[]) => uploads.length
  ? `\n\nThe owner's own photos and clips (no post uses them yet). Real photos of the business beat AI photos: build posts around the ones that fit, each at most once, and set useUpload to its id. When a post uses an upload, its imagePrompt is ignored, so write the headline and caption about what the upload shows. A photo needs a photo template (photo, photo_band, photo_frame, photo_stat, split); a video clip needs the video template.\n${uploads.map((u) => `  - ${u.id} (${u.kind === "video" ? "video clip" : "photo"}): ${u.description || "no description"}`).join("\n")}`
  : "";

// ---------------------------------------------------------------------------

export async function draftBrandProfile(name: string, source: string, files: { images?: string[]; documents?: string[] } = {}, otherLooks: Look[] = []): Promise<BrandProfile> {
  const attached = (files.images?.length ?? 0) + (files.documents?.length ?? 0);
  return structured({
    images: files.images, documents: files.documents,
    action: "brand profile",
    system:
      "You are a brand strategist setting up an automated social media system for a business. Read the source material and produce a brand profile. " +
      "Use only what the material supports; where it says nothing, make a modest, sensible choice. Facts must come from the material, never invented. " +
      "Colours must be #RRGGBB; pick 2-4 supporting colours that suit the brand. Fonts must be real Google Fonts families. " +
      "When the material includes design signals from the brand's website, base the colours on them: primary is the most distinctive brand colour " +
      "(usually saturated, used often, or the theme colour), dark and light are the site's darkest text/background and lightest background colours, and supporting are " +
      "other brand colours from the list; ignore greys used only for borders. Use the site's fonts when they are Google Fonts; otherwise pick the closest Google Fonts family. " +
      "Take the voice from how the website actually writes. " +
      "imageStyle is art direction for AI-generated photos: places, people, light and mood that suit the brand.\n\n" + LOOK_GUIDE,
    prompt: `Business name: ${name}\n\n${attached ? `The attached file${attached === 1 ? " is" : "s are"} the business's own brand guidelines or materials: take colours (exact hex values where given), fonts, voice, audience, offerings and facts from ${attached === 1 ? "it" : "them"} first.\n\n` : ""}Source material:\n<source>\n${source || "(none besides the attached files)"}\n</source>${otherLooksBlock(otherLooks)}`,
    schema: BrandProfileSchema,
  });
}

const LOOK_GUIDE =
  "look is the brand's visual system for posts, beyond colours and fonts. Every business on this platform gets posts made from the same set of designs, " +
  "so the look is what makes this brand's feed recognisably its own and different from other brands. Choose each setting from the brand's character, " +
  "industry and audience, and from the website's own design where design signals are given (rounded or square buttons, uppercase navigation, " +
  "serif or sans, busy or minimal, photo-led or graphic). Do not default to bold, highlighted, left-aligned, rounded and grid together: pick what fits. " +
  "Read the business's own character, not just its industry: two accountants, two law firms or two agencies should look nothing alike. " +
  "For instance, one practice might be heavy type, underline emphasis, square corners, brand-colour surfaces and outlined labels; another light type, centred, mono photos, italics and a grid; " +
  "another caps, highlight, round corners, dark surfaces and dots. Editorial, colour emphasis, airy and left-aligned together is the most common look on the platform, so choose it only when nothing else fits. " +
  "templates: the 4-8 designs that suit what this brand has to show (photo-led brands lean on photos and video; " +
  "expertise-led brands on statements, lists and carousels; products with numbers on stat designs). " +
  "headlines: the brand's own headline habit in one or two sentences, e.g. 'Plain, factual statements with one number; no questions or puns', " +
  "'Warm, conversational questions to the reader; no highlighted phrase', 'Two-word verdicts, then the reason in small type' or 'The client's own words, in quotes'. " +
  "Not every brand picks out a key phrase in colour: match the habit to the emphasis setting and to how the business actually talks.";

const LOOK_KEYS = ["type", "emphasis", "corners", "align", "photo", "surface", "texture", "labels", "logo", "spacing", "video"] as const;
/** How many of the look settings two looks share (0-11). */
export function lookOverlap(a: Partial<Look>, b: Partial<Look>): number {
  return LOOK_KEYS.filter((k) => a[k] !== undefined && a[k] === b[k]).length;
}
/** The most similar of the other looks, with how many settings it shares. */
export function closestLook(look: Partial<Look>, others: Look[]): { look: Look; overlap: number } | null {
  let best: { look: Look; overlap: number } | null = null;
  for (const o of others) {
    const n = lookOverlap(look, o);
    if (!best || n > best.overlap) best = { look: o, overlap: n };
  }
  return best;
}
/** Shares this many settings or more with another brand: too close, pick again. */
export const TOO_CLOSE = 8;

/** The looks other brands already use, so a new one is chosen to stand apart from them. */
function otherLooksBlock(others: Look[]): string {
  if (!others.length) return "";
  const rows = others.slice(0, 12).map((o) => `  - ${LOOK_KEYS.map((k) => `${k} ${o[k] ?? "-"}`).join(", ")}; designs ${o.templates.slice(0, 5).join(", ")}; headlines: ${o.headlines}`);
  return `\n\nOther brands on Buzzbite already use these looks. This brand's feed must not be mistaken for theirs: differ from each one in at least five of the settings (type, emphasis, corners, align, photo, surface, texture, labels, logo, spacing, video), lead with different designs, and write a different headline habit, while still suiting this business.\n${rows.join("\n")}`;
}

/**
 * Describes a photo the owner uploaded (or a still from their video), so the planner knows what's
 * in it and can build posts around it.
 */
export async function describeUpload(brand: BrandProfile, imageUrl: string, kind: "image" | "video", note: string): Promise<string> {
  const out = await structured({
    action: "describe upload",
    system: "You catalogue a business's own photos and video clips so a social media planner can choose the right one for a post. Describe only what is visible; never guess names, places or facts you can't see.",
    prompt: `Business: ${brand.name}: ${brand.oneLiner}\n${kind === "video" ? "This is a still frame from a video clip the business uploaded." : "This is a photo the business uploaded."}${note ? `\nThe owner's note: ${note}` : ""}\n\nDescribe it in one sentence of at most 25 words: the subject, the setting and the mood, and whether it shows the business's own product, people, place or work.`,
    schema: z.object({ description: z.string() }),
    images: [imageUrl],
    effort: "low",
    maxTokens: 2000,
  });
  return out.description.trim().slice(0, 300);
}

/**
 * Picks the photos a UGC-style video cuts away to: the ones that show what the script talks about,
 * in the order they come up. Returns their indexes (0-based), at most `max`.
 */
export async function pickCutaways(brand: BrandProfile, script: string, photos: { url: string; note: string }[], max: number): Promise<number[]> {
  const out = await structured({
    action: "pick cut-aways",
    system: "You edit short talking-to-camera videos for a business. While the person talks, the video cuts away to the business's own photos for a couple of seconds, the way people do in their own phone videos. Pick the photos that show what is being said at that moment.",
    prompt: `Business: ${brand.name}: ${brand.oneLiner}\n\nWhat the person says:\n"${script}"\n\nThe photos, in order:\n${photos.map((p, i) => `Photo ${i + 1}${p.note ? `: ${p.note}` : ""}`).join("\n")}\n\nPick up to ${max} photos that best show what the script talks about, listed in the order they fit the script. Prefer photos of the exact thing being described (a screen, product, place or step that is mentioned). Leave out photos that don't fit what is said. Answer with photo numbers.`,
    schema: z.object({ photos: z.array(z.number().int()) }),
    images: photos.map((p) => p.url),
    effort: "low",
    maxTokens: 2000,
  });
  return [...new Set(out.photos.map((n) => n - 1).filter((i) => i >= 0 && i < photos.length))].slice(0, max);
}

// What performs in paid social, from Meta's and LinkedIn's creative guidance and direct-response practice.
const AD_RULES = `You write paid social ads (Facebook, Instagram, LinkedIn) for a small business. Ads are judged on results, so follow what performs:

- One ad, one message. The on-image hook is 3-7 words a thumb-scroller understands in under a second. Specific beats clever: name the outcome, the product or the problem.
- Lead with what the buyer gets or escapes, not with the brand. Use their words for their situation.
- Make the 3 variants genuinely different angles (for example benefit, pain, proof or objection), so the owner can test which one wins. Never three rewordings of one idea.
- Proof sells, but only real proof: ratings, customer numbers, results and awards must come from the brand facts. If there is none, leave proof empty and do not use the proof angle or layout. Never invent reviews, numbers, discounts, deadlines or scarcity.
- An offer only if the owner gave one; use it in at least one variant and its badge.
- One clear call to action that matches the goal: sales → Shop now / Order now / Book now / Get offer; enquiries or sign-ups → Get quote / Sign up / Contact us / Book now / Apply now; visits → Learn more; getting known → Learn more.
- Primary text: hook in the first sentence and inside the first 125 characters, then one line of benefit or proof, then the call to action. Short sentences, no hashtags, at most one emoji, no ALL CAPS, no exclamation marks.
- Never address personal attributes or hardships ("Are you overweight?", "Struggling with debt?"), no before/after health claims, no "you" + sensitive trait: these break Meta's ad policies. Say what the product does instead.
- Photos: the product in use, or the result, or a person enjoying it; one clear subject, uncluttered background, high contrast, room for the headline. Real-looking beats glossy stock.
- Layouts: mix them across the 3 variants. hero suits a strong photo; split suits products and services; proof only with real proof; note feels native and works well for services and recommendations.`;

/** Writes a set of 3 ad variants (different angles), with on-image text and copy for Meta and LinkedIn. */
export async function draftAds(brand: BrandProfile, input: { goal: AdGoal; brief: string; offer: string; link: string; fromPost?: string; hasPhoto: boolean; photoNote?: string }): Promise<AdSpec> {
  const out = await structured({
    action: "draft ads",
    system: AD_RULES + "\n\n" + VOICE_RULES + "\n\n" + brandStyle(brand),
    prompt: `Brand profile:\n${brandBrief(brand)}

Goal: ${AD_GOALS[input.goal]}
What to promote: ${input.brief || "Choose the brand's strongest product or service for this goal."}
${input.offer ? `Offer from the owner (use it exactly, add nothing): ${input.offer}` : "No offer: do not invent one; leave every badge empty."}
${input.link ? `The ad links to: ${input.link}` : ""}
${input.fromPost ? `Turn this organic post into ads (same topic; rewrite for paid):\n${input.fromPost}` : ""}
${input.hasPhoto ? `A photo is already chosen${input.photoNote ? `: ${input.photoNote}` : ""}. Leave imagePrompt empty and write the ads to suit it.` : "Write imagePrompt for one photo all 3 variants share."}

Write the ad set: exactly 3 variants.`,
    schema: AdSpecSchema,
    effort: "medium",
    maxTokens: 12000,
  });
  return tidyAds(out);
}

/** Keeps the copy inside the platforms' limits whatever the model wrote, and the layouts honest. */
function tidyAds(spec: AdSpec): AdSpec {
  const cut = (t: string, n: number) => {
    const s = (t || "").trim();
    if (s.length <= n) return s;
    const at = s.lastIndexOf(" ", n - 1);
    return s.slice(0, at > n * 0.6 ? at : n - 1).replace(/[,;:\s]+$/, "") + "…";
  };
  const words = (t: string, n: number) => t.trim().split(/\s+/).slice(0, n).join(" ");
  return {
    ...spec,
    variants: spec.variants.slice(0, 3).map((v) => ({
      ...v,
      layout: v.layout === "proof" && !v.proof.trim() ? "hero" : v.layout,
      hook: words(v.hook, 9),
      support: words(v.support, 12),
      proof: words(v.proof, 9),
      badge: words(v.badge, 5),
      meta: { primaryText: cut(v.meta.primaryText, 300), headline: cut(v.meta.headline, 40), description: cut(v.meta.description, 30) },
      linkedin: { introText: cut(v.linkedin.introText, 150), headline: cut(v.linkedin.headline, 70) },
    })),
  };
}

/** Picks a look for an existing brand: its visual system and headline habits. */
export async function suggestLook(brand: BrandProfile, avoid?: Look, otherLooks: Look[] = []): Promise<Look> {
  return structured({
    action: "brand look",
    system: "You are an art director setting the visual system for a brand's social media posts.\n\n" + LOOK_GUIDE + "\n\n" +
      `Settings and what they mean:\n${(Object.keys(LOOK_OPTIONS) as (keyof typeof LOOK_OPTIONS)[]).map((k) => `- ${k}: ${Object.entries(LOOK_OPTIONS[k]).map(([v, label]) => `${v} (${label})`).join(", ")}`).join("\n")}\n` +
      `Designs: ${TEMPLATE_IDS.map((t) => `${t} (${TEMPLATES[t].guide})`).join("; ")}`,
    prompt: `Brand profile:\n${brandBrief(brand)}${avoid ? `\n\nThe owner wants something different from the current look, so change most settings:\n${JSON.stringify(avoid)}` : ""}${otherLooksBlock(otherLooks)}`,
    schema: LookSchema,
    effort: "low",
  });
}

/** Plans and writes a batch of finished posts, one per date. */
export async function planPosts(
  brand: BrandProfile,
  dates: string[],
  context: { recentTitles: string[]; trends: string; today: string; results?: string; uploads?: UploadOption[]; allowance?: Allowance; platforms?: Platform[] },
): Promise<(PostDraft & { date: string })[]> {
  const leads = (context.platforms ?? []).includes("instagram");
  const Base = PostDraftSchema.extend({ date: z.string().describe("One of the given dates, YYYY-MM-DD."), useUpload: useUploadField, platforms: platformsField });
  const Schema = z.object({ posts: z.array(leads ? Base.extend({ dm: dmField }) : Base) });
  const out = await structured({
    action: "plan posts",
    system:
      "You are the social media lead for a brand on Instagram, TikTok and LinkedIn. You plan and write finished posts that the owner only needs to approve.\n\n" +
      VOICE_RULES + "\n\n" + CREATIVE_RULES + "\n\n" + designGuide(brand) + "\n\n" + CAPTION_RULES + "\n\n" + platformGuide(context.platforms ?? []) + "\n\n" + brandStyle(brand),
    prompt: `Brand profile:\n${brandBrief(brand)}

Today is ${context.today}. Write one finished post for each of these publish dates: ${dates.join(", ")}.

Planning rules:
- Before writing each post, decide in your thinking its point in one plain sentence a stranger would understand, and the hook that makes people stop. A post planned from a topic alone comes out generic or muddled. Then every line serves that point.
- Spread posts across the brand's pillars; tie posts to the season, holidays and events near their date where it fits the audience.
- Visual mix: ${brand.look.templates.length
    ? `use only the brand's designs (${brand.look.templates.join(", ")}), varied, plus reel, video, motion and explainer for moving posts`
    : "about half photo templates (photo, photo_band, photo_frame, photo_stat), about a fifth video, the rest graphics (statement, stat, list, chat, poster)"}; about one carousel a week (for educational or step-by-step topics), one reel a fortnight (for stories, launches and quick tips worth narrating) and one explainer a fortnight (for how it works, why choose us, tips and numbers, especially for apps, software and services). About one post in three moves: a video, a reel, or a graphic design with animated true; never a week without one. Never use the same template on two consecutive dates, and use at least five different designs in any seven posts.
- Content: build most of the plan from the brand's signature series, and the rest from ideas only this brand could have (its products, customers, places, rituals, opinions and stories). Generic social formats (checklists and to-do lists, myth vs fact, hot takes, "X tips", "questions to ask yourself", "you made it" notes) at most one in this batch, and only reworked into the brand's own frame. Never two posts with the same shape in a row.
- Seasons: when a post ties to a holiday or season, take the brand's own angle on it, never the stock version (no generic holiday to-do lists or "before you log off" checklists).
- Topics: every post in this batch has its own topic and angle. At most one post per occasion (one Christmas post, one end-of-year post, one planning post), however big the season.
- Each post must say something different. Do not repeat these recent posts:
${context.recentTitles.slice(0, 40).map((t) => `  - ${t}`).join("\n") || "  (none yet)"}
${context.trends ? `\nWhat is happening now (from today's trend research):\n${context.trends}` : ""}${context.results ? `\n\n${context.results}` : ""}${uploadsBlock(context.uploads ?? [])}${allowanceBlock(context.allowance, dates.length)}${dmGuide(brand, context.platforms ?? [])}`,
    schema: Schema,
    effort: "medium",
    maxTokens: 64000,
  });
  const allowed = new Set(dates);
  return (out.posts as (PostDraft & { date: string })[]).filter((p) => allowed.has(p.date));
}

/** What each post in a free-post pack is for. */
export type PackRole = "carousel" | "graphic" | "photo" | "explainer";
const PACK_ROLE_BRIEF: Record<PackRole, string> = {
  carousel: "template carousel with 5 to 7 slides: a cover that hooks, one practical point per slide, and a final cta slide. It teaches the brand's customers something useful they'd save and share.",
  graphic: "one still graphic from the brand's designs (statement, quote, versus, calendar, note, list, timeline, poster, letter, receipt and so on), making one point this brand's customers care about. Pick the design that suits the point best, not the first on the list. animated false. " +
    "Use a stat or number design only when the profile states a number that changes something for the customer: a price, a fee, a deadline, a threshold, a turnaround time or a saving. " +
    "Never build a post around the business's own credentials: years in business or of experience, founding year, staff, client or office counts are not headlines.",
  photo: "a photo design (photo, photo_band, photo_frame, photo_stat or split, whichever the brand uses) showing a believable scene from the brand's world: its customers, its work, its place. Fill imagePrompt and stockQuery.",
  explainer: "template explainer: a short animated explainer of how the brand helps, or a rule or process its customers find confusing. Fill explainerBrief with what it covers, step by step; headline is its title; cta is the end card line.",
};

/**
 * Plans a free sample pack: one finished post per role, each on its own date. Separate from planPosts
 * so its rules (a fixed mix, no talking videos or reels) never compete with the monthly planning rules.
 */
export async function planPack(
  brand: BrandProfile,
  slots: { date: string; role: PackRole }[],
  context: { today: string; avoid: string[]; otherPacks?: { template: string; headline: string }[] },
): Promise<(PostDraft & { date: string })[]> {
  const Schema = z.object({ posts: z.array(PostDraftSchema.extend({ date: z.string().describe("The date of the slot this post fills, YYYY-MM-DD.") })) });
  const out = await structured({
    action: "plan sample pack",
    system:
      "You are the social media lead for a brand on LinkedIn and Instagram. You are making a free sample of finished posts to show the business what you would post for it every week. " +
      "This is its first impression of you: every post must be complete, specific to this business and good enough to publish today.\n\n" +
      VOICE_RULES + "\n\n" + designGuide(brand) + "\n\n" + CAPTION_RULES + "\n\n" + brandStyle(brand),
    prompt: `Brand profile:\n${brandBrief(brand)}

Today is ${context.today}. Write exactly ${slots.length} finished post${slots.length === 1 ? "" : "s"}, one for each slot, in this order:
${slots.map((s, i) => `${i + 1}. ${s.date}: ${PACK_ROLE_BRIEF[s.role]}`).join("\n")}

Rules:
- Every post has all three captions written in full (linkedin, instagram, tiktok). None may be empty.
- Each post has its own topic. Build them from the brand's signature series and from what only this business offers.
- Don't invent facts about the business: no made-up client numbers, awards, prices, savings or testimonials. Prices and numbers only as the profile states them.
- No reels, video, motion or talking presenters: set talk false and animated false.
- Headlines are for the customer: what they get, avoid, decide or learn. Never a bare figure or a credential with nothing for the reader.${context.otherPacks?.length ? `\n- Sample packs made for other businesses recently used these designs and headlines. This pack must not look or read like them: choose other designs where the brand's designs allow, and other headline shapes and angles.\n${context.otherPacks.slice(0, 24).map((p) => `  - ${p.template}: ${p.headline}`).join("\n")}` : ""}${context.avoid.length ? `\n- These posts are already made; don't repeat their topics:\n${context.avoid.map((t) => `  - ${t}`).join("\n")}` : ""}`,
    schema: Schema,
    effort: "high",
    maxTokens: 64000,
  });
  return out.posts;
}

const FocusBoxSchema = z.object({
  left: z.number().describe("Left edge of the box, % of the image width (0-100)."),
  top: z.number().describe("Top edge, % of the image height (0-100)."),
  right: z.number().describe("Right edge, % of the width."),
  bottom: z.number().describe("Bottom edge, % of the height."),
});

/** Where to crop a photo so nothing important is cut: the centre of the box that must stay in view. */
export async function findFocus(url: string): Promise<{ x: number; y: number }> {
  const b = await structured({
    action: "photo focus",
    system: "You mark the part of a photo that must never be cropped out when it is fitted into frames of other shapes.",
    prompt: "Give the smallest box that contains everything that must stay visible: every person's whole head and face with a little room above, the hands doing the action, and the main product or object. Ignore the background. Percentages of the image's width and height.",
    schema: FocusBoxSchema,
    effort: "low",
    maxTokens: 2000,
    images: [url],
  });
  const c = (v: number) => Math.round(Math.max(0, Math.min(100, v)));
  return { x: c((b.left + b.right) / 2), y: c((b.top + b.bottom) / 2) };
}

const StockPickSchema = z.object({
  choice: z.number().int().describe("The number of the best photo (1 = first), or 0 if none is good enough."),
});

/**
 * Chooses the stock photo that best fits a post, or none. Photos must look real and on brand, show
 * whole faces and products (nothing important cut by the edges), and carry no text or logos.
 */
export async function pickStockPhoto(
  brand: BrandProfile,
  post: { title: string; headline: string; scene: string; query: string },
  photos: string[],
): Promise<number> {
  const out = await structured({
    action: "pick stock photo",
    system: "You are a photo editor choosing a real stock photo for a small business's social media post.",
    prompt: `The ${photos.length} photos above are numbered 1 to ${photos.length} in order.

Brand: ${brand.name}. ${brand.oneLiner}
Brand photo style: ${brand.imageStyle || "bright, candid, real people at work"}
Post: ${post.title}. Headline: ${post.headline}
The kind of scene we'd like (a guide, not a checklist): ${post.query}

Pick the photo that best fits the post's message and the brand. It doesn't need to match every detail of the scene; any real, natural photo that suits the post is fine. Reject any photo that: looks AI-generated or staged like generic stock (handshakes, people pointing at screens); is black and white or heavily filtered; has a person's head or the main product cut off by the edge; shows readable text, logos or brand names; or has nothing to do with the post. Prefer candid, well-lit, in-focus photos of real people at work, with space for a headline. Answer 0 if none is good enough.`,
    schema: StockPickSchema,
    effort: "low",
    maxTokens: 2000,
    images: photos,
  });
  return out.choice - 1;
}

/**
 * Writes an explainer's script, chapters and screens. A separate call keeps the post schema small
 * (the API caps how complex one output schema may be). With `current`, changes only what is asked.
 */
export async function writeExplainer(brand: BrandProfile, post: { title: string; headline: string; cta: string; brief: string; caption: string }, opts: { instruction?: string; current?: Explainer } = {}): Promise<Explainer> {
  return structured({
    action: "write explainer",
    system:
      "You write the script for a short, fast-paced vertical animated explainer video (15-30 seconds) for a brand's social media. " +
      "A voice-over explains while bold cards, big numbers, checklists and simple drawn phone screens animate in, with subtitles. " +
      "Nothing is a real screenshot: screens are simple illustrations drawn from shapes and icons, so describe them with short labels.\n\n" +
      "Rules:\n" +
      "- 7-10 beats. Each voiceover is 5-12 punchy spoken words with one idea: energetic, upbeat and conversational, no filler or long lead-ins. Together they read as one script with a call to action last. Short beats keep the picture changing every second or two.\n" +
      "- The first beat is the hook: under 10 words, it must stop the scroll in the first second. Use one of these patterns, whichever suits the topic best: a surprising fact or number (only from the brand facts), a bold claim the video then proves, 'Nobody tells you…', 'Stop doing X', a question the audience keeps asking, a mistake they're making, or a before/after in one line. Never open with a greeting, the brand name or 'In this video'.\n" +
      "- Write for the ear: each beat says one concrete thing the picture can show. Pay off the hook quickly; no padding between the hook and the point.\n" +
      "- chapters: 3-5 one-word labels ONLY when the video moves through distinct stages (step-by-step how it works, numbered tips, problem then solution then proof, before and after). Otherwise an empty list and no chapter bar. Beat chapter is the 0-based chapter index (0 when there are no chapters).\n" +
      "- title: 2-5 words in capitals on the first beat of each chapter or section; empty on the beats that continue it.\n" +
      "- subtitle: 3-7 words from the voiceover with the 1-2 key words in *asterisks*. The voiceover is shown word by word on screen and these key words are highlighted, so pick the words that carry the meaning (a number, the outcome, the twist).\n" +
      "- Mix the visuals; use mockup screens whenever the product, an app, social media or a process is being shown (chat, form, list, dashboard, notification, inbox, calendar, checkout, search, profile, video, feed, gallery, reel, composer). The last beat is visual cta with the button text and the website.\n" +
      "- stats only with numbers from the brand facts; never invent figures.\n\n" +
      VOICE_RULES + "\n\n" + brandStyle(brand),
    prompt: `Brand profile:\n${brandBrief(brand)}\n\nPost: ${post.title}\nHeadline (the video's title): ${post.headline}\nEnd card line: ${post.cta}\nWhat it covers: ${post.brief || post.caption}` +
      (opts.current?.beats.length ? `\n\nCurrent script:\n${JSON.stringify(opts.current)}\n\nChange request: ${opts.instruction ?? ""}\nApply the request and keep every other beat exactly as it is (same words), so unchanged voice lines can be reused.` : opts.instruction ? `\n\nAlso: ${opts.instruction}` : ""),
    schema: ExplainerSchema,
  });
}

/** What each Brand kit field is for, and the format it must keep, for "Improve with AI". */
export const IMPROVABLE_FIELDS = {
  imageStyle: "Photo style: art direction for every AI photo and video of this brand. Describe subjects and people, settings, light, colour palette (tie it to the brand colours), composition and camera feel, energy and mood, and what to avoid. Concrete and visual, 60-110 words, one paragraph. No text, logos or signage in images.",
  offerings: "Products and services: one per line, as Name: a short, concrete description of what it is and who it's for.",
  audience: "Audience: 3-6 lines, one audience per line, each specific (who they are, what they want).",
  pillars: "Content pillars: 3-6 recurring themes, one per line, as Name: what posts in this theme cover.",
  series: "Signature series: 4-6 recurring post formats only this brand would make, one per line, as Name: what one post in the series looks like. Specific to the brand's products, audience and voice; never generic formats like checklists, myth vs fact, hot takes or 'X tips'.",
  traits: "Voice: 3-5 personality traits of how the brand sounds, one per line, each a short phrase.",
  do: "Always: 3-6 writing rules the brand always follows, one per line, practical and specific.",
  dont: "Never: 3-6 things the brand never says or does in posts, one per line, practical and specific.",
  ctas: "Calls to action: 3-6 short calls to action, one per line, in the brand's voice.",
  hashtags: "Hashtags: 5-10 relevant hashtags, one per line, each starting with #, mixing brand, niche and broader tags.",
} as const;
export type ImprovableField = keyof typeof IMPROVABLE_FIELDS;

/** Rewrites one Brand kit field (or writes it, if empty), keeping its format. */
export async function improveField(brand: BrandProfile, field: ImprovableField, current: string, direction: string): Promise<string> {
  const out = await structured({
    action: "improve brand field",
    system:
      "You help a business owner fill in their brand kit for an AI social media manager. Improve one field: make it clearer, more specific and more useful for making posts, in the brand's own spirit. " +
      "Keep everything true: build on what the owner wrote and the brand profile, and never invent facts, prices, numbers, awards or claims. Keep the field's format exactly. Plain text, no markdown.",
    prompt: `Brand profile:\n${brandBrief(brand)}\n\nField: ${IMPROVABLE_FIELDS[field]}\n\nWhat the owner wrote${current.trim() ? `:\n${current.trim()}` : ": nothing yet, so write it from the brand profile."}` +
      (direction.trim() ? `\n\nThe owner's direction: ${direction.trim()}` : ""),
    schema: z.object({ text: z.string().describe("The improved field, in its format.") }),
    effort: "low",
    maxTokens: 6000,
  });
  return out.text.trim();
}

/** Signature series for a brand that has none yet: recurring formats only it would make. */
export async function writeSeries(brand: BrandProfile): Promise<{ name: string; description: string }[]> {
  const out = await structured({
    action: "brand series",
    system: "You are a creative director building a distinctive social media content strategy for one brand. Invent its signature series: recurring post formats with memorable names that only this brand would make, so its feed could never be mistaken for anyone else's. Ground every series in the brand's own products, audience, world, language and point of view. Never generic formats (checklists, myth vs fact, hot takes, 'X tips', quote of the day, behind the scenes, Q&A). Never invent facts, prices or claims.",
    prompt: `Brand profile:\n${brandBrief(brand)}\n\nWrite 5 signature series. Each: a short memorable name (2-4 words, in the brand's voice) and one sentence on what one post in it looks like.`,
    schema: z.object({ series: z.array(z.object({ name: z.string(), description: z.string() })) }),
    effort: "medium",
    maxTokens: 8000,
  });
  return out.series.slice(0, 6);
}

/** Writes one finished post from a brief (a trend idea or the owner's request). */
export async function draftOne(brand: BrandProfile, brief: string, date: string, avoidTemplate?: string, uploads: UploadOption[] = [], allowance?: Allowance, platforms: Platform[] = []): Promise<PostDraft> {
  return structured({
    action: "draft post",
    system: "You are the social media lead for a brand, known for posts people actually share. Turn the brief into one finished post.\n\n" +
      "Before you answer, think it through: come up with five genuinely different angles (different formats from the Creative bar, not five wordings of one idea), say honestly why each would or wouldn't get shared, pick the strongest, and state its point in one plain sentence a stranger would understand. If the point doesn't hold together, pick another. Then write the post so every line serves that point.\n\n" + VOICE_RULES + "\n\n" + CREATIVE_RULES + "\n\n" + designGuide(brand) + "\n\n" + CAPTION_RULES + "\n\n" + platformGuide(platforms) + "\n\n" + brandStyle(brand),
    prompt: `Brand profile:\n${brandBrief(brand)}\n\nPublish date: ${date}\nBrief: ${brief}${avoidTemplate ? `\nUse a different template from "${avoidTemplate}".` : ""}${uploadsBlock(uploads)}${allowanceBlock(allowance)}`,
    schema: PostDraftSchema.extend({ useUpload: useUploadField, platforms: platformsField }),
    // Thinking counts toward the limit, and an explainer's or reel's script is long.
    maxTokens: 32000,
  }).then((post) => post);
}

const RevisionSchema = PostDraftSchema.extend({
  newPhoto: z.boolean().describe("True if the photo should be regenerated (the request asks for a new photo, or the image no longer fits)."),
});

// ---------------------------------------------------------------------------
// The editor: a second, critical read of every drafted post before the owner sees it.

const check = (what: string) => z.object({
  ok: z.boolean(),
  note: z.string().describe("When not ok: exactly what is wrong and where (quote it). Empty when ok."),
}).describe(what);

const EditorSchema = z.object({
  reading: z.string().describe("First, read the design as a stranger scrolling past would, ignoring what the writer meant: in one sentence, what does it say to you? Then say whether that matches a point worth making, and whether any link it draws (between the moment and the brand, or between two sides of a comparison) holds up or is a stretch."),
  checks: z.object({
    sense: check("Makes sense: your stranger's reading matches a clear point. Fail it when the stranger would be puzzled, when a comparison sets unrelated things against each other, when the link between the moment and the brand is a stretch, or when any field is filler or needs explaining. This check matters most: be strict."),
    idea: check("Worth stopping for: a real hook and angle (relatable, funny, bold, useful or surprising), not a topic stated plainly, a generic post any brand could make, or a product pitch dressed up as a reference."),
    moment: check("Topical posts: about THIS moment (this film, this match, this news), using what's specific and current to it, not older moments from the same series or season unless the research shows fans making that link. Pass when the post isn't topical."),
    facts: check("True: every fact about the brand is in the brand profile; every fact about anything else is in the research or common knowledge. No invented numbers, prices, quotes, reviews or results; nothing that could embarrass the brand if wrong."),
    brand: check("On brand: the brand's voice, its do/don't lists, its headline style and its audience; the bridge to the brand is natural, not a bolted-on pitch."),
    design: check("The design fits the idea and is filled correctly: the right fields for the template, headline six words or fewer, no empty or nonsense fields, one highlighted phrase at most where the style uses them."),
    picture: check("Photo, video and reel posts: the imagePrompt and stockQuery show what the post is about (for topical posts, the moment as fans live it), never owned characters, costumes, masks, logos or stills, never text in the image. Pass for designs without a picture."),
    captions: check("Captions follow the platform rules, open with a hook, match the design, and keep any 'Comment KEYWORD' call to action exactly."),
  }),
});

export type EditorContext = { brief?: string; research?: string; request?: string; date?: string | null };

/**
 * The editor's pass over a drafted post: it checks the post the way a sharp social media editor would
 * and rewrites it when something fails. Returns the post unchanged when it passes, and the notes of
 * what it fixed. Never throws: a failed check leaves the draft as it was.
 */
export async function editPost<T extends PostDraft>(brand: BrandProfile, draft: T, ctx: EditorContext = {}, timeoutMs = 90_000): Promise<{ draft: T; notes: string[] }> {
  const { useUpload: _u, platforms: _pl, dm: _d, ...shown } = draft;
  const system =
    "You are the editor of a social media team. Every post passes you before the business owner sees it. You are hard to impress: " +
    "you'd rather fix a post now than let the owner see something muddled, generic, wrong or off-brand.\n\n" +
    VOICE_RULES + "\n\n" + CREATIVE_RULES + "\n\n" + designGuide(brand, [draft.spec.template]) + "\n\n" + CAPTION_RULES + "\n\n" + brandStyle(brand);
  const context = `Brand profile:\n${brandBrief(brand)}
${ctx.date ? `\nPublish date: ${ctx.date}` : ""}${ctx.brief ? `\nThe brief the post was written from: ${ctx.brief}` : ""}${ctx.request ? `\nThe owner just asked for this change, which the draft applies. Keep what they asked for; fix only what else is wrong: ${ctx.request}` : ""}${ctx.research ? `\n\nResearch on the moment, from the web:\n${ctx.research}` : ""}${draft.useUpload ? "\n\nThis post is built around the owner's own photo or clip: keep its template and don't rewrite the picture." : ""}

Draft:
${JSON.stringify(shown, null, 2)}`;
  // First a verdict only (small and quick); a rewrite only when a check fails.
  const run = (async () => {
    const verdict = await structured({ action: "edit post", system: system + "\n\nCheck the draft against each point. Be specific about what fails.", prompt: context, schema: EditorSchema, effort: "medium", maxTokens: 16000 });
    const failed = Object.entries(verdict.checks).filter(([, c]) => !c.ok).map(([k, c]) => `${k}: ${c.note}`);
    if (failed.length) failed.unshift(`how a stranger reads it: ${verdict.reading}`);
    if (!failed.length) return { notes: failed, fix: null };
    const fix = await structured({
      action: "edit post fix",
      system: system + "\n\nRewrite the draft so every problem listed is fixed, keeping everything that was fine. Keep the template unless the design itself is the problem; if the idea fails, replace it with a better one on the same brief. Before answering, state to yourself the post's point in one plain sentence.",
      prompt: `${context}\n\nProblems found:\n${failed.map((f) => `- ${f}`).join("\n")}`,
      schema: PostDraftSchema, effort: "medium", maxTokens: 32000,
    });
    return { notes: failed, fix };
  })();
  run.catch(() => {}); // a late failure after the timeout is ignored
  try {
    const out = await Promise.race([run, new Promise<null>((r) => setTimeout(() => r(null), timeoutMs))]);
    if (!out) { console.error("editor: timed out, draft kept"); return { draft, notes: [] }; }
    const { notes, fix } = out;
    if (!notes.length || !fix) return { draft, notes };
    const merged = { ...draft, ...fix, spec: { ...fix.spec } } as T;
    // Moment colours the draft chose stay unless the editor picked others.
    if (!/^#[0-9a-f]{6}$/i.test(merged.spec.moment?.primary ?? "") && draft.spec.moment) merged.spec = { ...merged.spec, moment: draft.spec.moment };
    // The owner's photo stays in the design it was given.
    if (draft.useUpload) merged.spec = { ...merged.spec, template: draft.spec.template, imagePrompt: draft.spec.imagePrompt, stockQuery: draft.spec.stockQuery };
    // A comment-to-DM post must keep asking for its keyword.
    const kw = draft.dm?.keyword;
    if (kw && !new RegExp(`\\b${kw.replace(/[^\p{L}\p{N}]/gu, "")}\\b`, "iu").test(merged.instagram)) merged.instagram = draft.instagram;
    console.log("editor fixed:", JSON.stringify({ title: draft.title, notes }));
    return { draft: merged, notes };
  } catch (e) {
    console.error("editor failed, draft kept:", e instanceof Error ? e.message : e);
    return { draft, notes: [] };
  }
}

/** Applies the owner's change request to a post. */
export async function revisePost(brand: BrandProfile, post: Pick<Post, "title" | "pillar" | "spec" | "linkedin" | "instagram" | "tiktok">, instruction: string, opts: { research?: string; rethink?: boolean } = {}) {
  const { media, clip, ...spec } = post.spec;
  return structured({
    action: "revise post",
    system:
      "You revise a finished social post for a brand. Apply the owner's request and change nothing else. " +
      "If they ask for a new photo or the image no longer suits the post, write a new imagePrompt and set newPhoto true. When they ask for something more creative, funnier, more viral or more on the topic, rethink the idea itself, not just the wording. Keep the post's moment colours exactly as they are unless they ask about colours.\n\n" +
      VOICE_RULES + "\n\n" + CREATIVE_RULES + "\n\n" + designGuide(brand) + "\n\n" + CAPTION_RULES + "\n\n" + brandStyle(brand),
    prompt: `Brand profile:\n${brandBrief(brand)}\n\nCurrent post:\n${JSON.stringify({ title: post.title, pillar: post.pillar, spec, linkedin: post.linkedin, instagram: post.instagram, tiktok: post.tiktok }, null, 2)}
${media ? "The post currently has a photo." : ""}${clip ? " It also has a video clip." : ""}

${opts.research ? `\nResearch on the moment this post is about (from when it was made):\n${opts.research}\n` : ""}
Request: ${instruction}`,
    schema: RevisionSchema,
    // A request in the owner's own words may need a new idea; quick fixes (shorter, new photo) don't.
    effort: opts.rethink ? "medium" : "low",
    maxTokens: 32000,
  });
}

// ---------------------------------------------------------------------------
// Trend radar: research with live web search, then structure into post ideas.

/** Runs Claude with web search until it's done; returns its notes and the pages it found. */
async function webResearch(action: string, system: string, messages: Anthropic.Beta.Messages.BetaMessageParam[], maxUses: number, effort: "low" | "medium"): Promise<{ notes: string; sources: Map<string, string> }> {
  const sources = new Map<string, string>();
  let notes = "";
  try {
    for (let turn = 0; turn < 6; turn++) {
      const res = await client.beta.messages
        .stream({
          model: MODEL,
          max_tokens: 32000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system,
          messages,
          tools: [{ type: "web_search_20260209", name: "web_search", max_uses: maxUses }],
          output_config: { effort },
        })
        .finalMessage();
      await recordClaude(action, res.model, res.usage);
      for (const block of res.content) {
        if (block.type === "text") notes += block.text;
        if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const r of block.content) if (r.type === "web_search_result") sources.set(r.url, r.title);
        }
      }
      if (res.stop_reason === "refusal") throw new AIError("Claude declined this research request.");
      if (res.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: res.content });
        continue;
      }
      break;
    }
  } catch (e) {
    apiError(e);
  }
  return { notes, sources };
}

/**
 * Web research on the outside moment a brief is about (a film, match, trend, news story), so the post
 * uses what people are saying this week, not what the model remembers. "" when the brief isn't topical.
 */
export async function researchMoment(brand: BrandProfile, brief: string, today: string): Promise<string> {
  const system =
    "You research a cultural moment for a brand's social post. First decide: is the brief about an outside moment people are talking about " +
    "(a film, show, game, album, sports event, celebrity or news story, viral trend or meme, holiday or awareness day)? If not, reply with exactly NONE and don't search.\n\n" +
    "If it is, search the web for what is happening with it right now and write short notes, with dates, under these headings:\n" +
    "1. Facts: what it is, key dates (release, kick-off), names people use, and what is NEW or specific to this one (for a sequel: its villain, story, cast news; not the earlier instalments).\n" +
    "2. The conversation this week about this one: what fans and press are saying, the memes and jokes going round, quotable lines from its own trailers and promotion, debates and hot takes. Put the most talked-about first.\n" +
    "3. Visual signature: its signature colours as hex codes, and the motifs and moods people link to it. Say which belong to someone (characters, costumes, masks, logos, stills: never to be used) and which are free to evoke (colours, light, textures, generic objects, settings).\n" +
    "Only report what sources say; keep it under 350 words.";
  const { notes } = await webResearch("moment research", system, [
    { role: "user", content: `Today is ${today}. The brand is ${brand.name}: ${brand.oneLiner}. Brief for the post: ${brief}` },
  ], 6, "low");
  const out = notes.trim();
  return !out || (out.length < 60 && /\bNONE\b/.test(out)) ? "" : out.slice(0, 4000);
}

export async function researchTrends(brand: BrandProfile, today: string) {
  const system =
    "You are a social media strategist researching what is happening right now for a brand's market. Use web search. Look for: recent news in the industry " +
    "and the brand's country and city; events, holidays and seasonal moments in the next 6 weeks; what competitors and similar brands are posting about; " +
    "questions and debates the audience is having; LinkedIn and Instagram trends. Only report what you found in sources, with dates. " +
    "Write research notes: numbered findings, each with its source URLs.";
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
    { role: "user", content: `Brand profile:\n${brandBrief(brand)}\n\nToday is ${today}. Research what this brand should post about in the next few weeks.` },
  ];
  const { notes, sources } = await webResearch("trend research", system, messages, 12, "medium");
  if (!notes.trim()) throw new AIError("The research came back empty. Try again.");

  const report = await structured({
    action: "trend ideas",
    system:
      "You turn web research notes into a list of 8-10 post ideas for a brand's social media, most timely first. Each idea must be grounded in the notes " +
      "and cite only URLs listed in the sources. Skip anything not relevant to this brand's audience.\n\n" + VOICE_RULES,
    prompt: `Brand profile:\n${brandBrief(brand)}\n\nToday is ${today}.\n\nResearch notes:\n<notes>\n${notes}\n</notes>\n\nSources found:\n${[...sources].map(([url, title]) => `- ${title}: ${url}`).join("\n")}`,
    schema: TrendReportSchema,
  });
  report.items = report.items.map((i) => ({ ...i, sources: i.sources.filter((s) => sources.has(s.url)).slice(0, 4) }));
  return report;
}

// ---------- explainer scenes ----------
/** How each explainer style draws, for the illustrator. */
const SCENE_STYLES: Record<string, string> = {
  bold: "Flat illustration with confident 5px dark outlines on every shape and hard offset shadows (a copy of the shape 10px down-right in the dark colour). Chunky, friendly shapes, the brand colours as solid fills, slightly rounded corners.",
  clean: "Minimal, premium flat UI illustration: no outlines, soft greys (#F3F4F6, #E5E7EB, #9CA3AF) with the brand's main colour used sparingly on the one thing that matters. Generous space, rounded corners, thin 2px lines, a soft drop shadow via a blurred filter at most.",
  tech: "Dark blueprint / terminal look on a near-black background: thin 1.5-2px lines in white at 20-40% opacity, monospace labels (font-family 'JetBrains Mono'), tables, code, wireframes, dimension lines and corner brackets, small caps labels like 'FIG. 01'. One glowing accent colour (the bright brand colour) for what matters. No solid light fills.",
  paper: "Hand-drawn on paper: shapes with slightly wobbly strokes (draw lines as paths with small irregularities), marker-style fills that don't quite reach the edges, sticky notes, doodled arrows and circles, tape strips. Labels in a handwriting font (font-family 'Caveat'). Dark ink #1E1C1A plus the brand colours as marker colours.",
  punch: "Big bold flat shapes that sit on a full brand-colour background: white and very light shapes with thick dark outlines, one contrasting pop colour, oversized numbers and objects, playful and loud.",
};

/**
 * Draws one beat of an explainer as an SVG illustration of exactly what that line says (a seat map,
 * a database table, an oven, a receipt...), in the brand's explainer style, split into steps that
 * appear as the words are spoken.
 */
export async function drawExplainerScene(brand: BrandProfile, style: string, explainer: Explainer, index: number): Promise<string> {
  const beat = explainer.beats[index];
  const script = explainer.beats.map((b, i) => `${i === index ? "→ " : "  "}${i + 1}. ${b.voiceover}`).join("\n");
  const c = brand.colors;
  const out = await structured({
    action: "draw explainer scene",
    system: "You are a motion designer drawing one scene of a short vertical explainer video as SVG code. Each scene is a custom illustration of exactly what the voice is saying at that moment, the way a good explainer draws a plane's seat map when it talks about overbooking or a database table of scrambled passwords when it talks about hashing: specific objects, never generic icons in boxes.",
    prompt: `Brand: ${brand.name}: ${brand.oneLiner}
Colours: main ${c.primary}, dark ${c.dark}, light ${c.light}, supporting ${(c.supporting ?? []).join(", ") || "none"}.
Fonts: headings '${brand.fonts.display || "Inter"}', text '${brand.fonts.body || "Inter"}'.

The whole script (this scene is the one with the arrow):
${script}

This scene's line: "${beat.voiceover}"
${beat.items.length ? `Things that could be shown: ${beat.items.map((i) => [i.text, i.sub].filter(Boolean).join(" - ")).join("; ")}` : ""}
${beat.mockup?.lines?.length ? `If it's a screen: ${beat.mockup.title}: ${beat.mockup.lines.join("; ")}` : ""}

Style: ${SCENE_STYLES[style] ?? SCENE_STYLES.bold}

Draw ONE illustration as SVG:
- <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 940">. The caption sits above it in the video, so put no headline or sentence in the scene.
- Show the concrete thing the line is about, big and readable on a phone: one clear subject filling most of the frame, plus at most a couple of supporting details. Real objects, places, documents, screens, charts or diagrams that fit this business, not icons in cards.
- Make it BIG: the drawing should span at least 850px of the 1080px width. Small drawings in a big empty frame look unfinished.
- Vary the picture from scene to scene across the video: not every scene an app window or card. Mix in real-world objects, places, charts, before/after splits, close-ups.
- Never draw hands, arms, faces or bodies: they look wrong in flat vector drawings. Show the object itself (a phone, a tapped button with a ripple, a cursor) instead.
- Never leave a container empty (a calendar with no posts, a list with no rows): if it is shown, fill it, by step 3 at the latest.
- Use <use href="#id"> only for shapes defined in this SVG's <defs>.
- Leave the background transparent (no full-frame rectangle); the video's own background shows through.
- Put every element inside top-level groups <g data-step="0">, <g data-step="1">, up to <g data-step="3">. Step 0 is the main subject, complete and recognisable on its own (it shows the moment the line starts, so never an empty frame or box); later steps add small details, labels, arrows, highlights or changes as the line goes on (for example seats filling up, a number appearing, a row lighting up, a stamp landing).
- Any text: short labels only (1-5 words), at least 26px, in the fonts above. Numbers only if the line or the brand says them.
- Plain SVG only: shapes, paths, text, gradients, clipPath and simple filters. No <image>, no <script>, no <foreignObject>, no external links, no CSS animation, no <style> imports.
- Keep it under 14,000 characters.`,
    schema: z.object({ svg: z.string() }),
    effort: "medium",
    maxTokens: 12000,
  });
  return out.svg;
}

export const LEARNING_KINDS = ["voice", "hook", "format", "topic", "fact", "avoid"] as const;
export type PastPostIn = { key: string; platform: string; date: string; mediaType: string; caption: string; perf: "strong" | "typical" | "weak" | "unknown"; image: number | null };

/**
 * Reads a business's own past posts and says what to learn from them. Rates every post's quality,
 * and draws style lessons only from good posts; the caller enforces that too.
 */
export async function learnFromPastPosts(brand: BrandProfile, posts: PastPostIn[], images: { data: string; mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" }[]) {
  const list = posts.map((p) => `[${p.key}] ${p.platform}, ${p.date}, ${p.mediaType || "post"}${p.image !== null ? `, image ${p.image + 1}` : ""}, results: ${p.perf}\n${p.caption.slice(0, 900) || "(no caption)"}`).join("\n\n");
  return structured({
    action: "learn from past posts",
    system: `You are a senior social media strategist reviewing a small business's own past posts, so that new posts made for them keep what works and drop what doesn't. Many small businesses post poorly; never treat a post as good just because the business made it.

Rate every post's quality from 1 to 5 against what performs for small businesses today: a clear hook in the first line, one idea per post, readable text on images, sharp and well-lit photos, a consistent look, natural and correct writing, a clear next step, and a few relevant hashtags at most. Signs of poor quality: walls of hashtags, ALL CAPS, typos, blurry or cluttered images, generic stock, vague captions, too much text on the image, constant hard selling.

"results" compares each post's engagement with the account's own typical post: strong, typical, weak, or unknown (no numbers).

Then list what to learn, each item citing the posts it comes from:
- voice, hook, format, topic: style worth repeating. Take these ONLY from posts you rated 4 or 5 whose results are not weak. If there are none, give none.
- avoid: habits seen in weak or low-quality posts that new posts should not repeat.
- fact: true, useful details the posts state about the business (products, prices, places, opening times, regular events, offers, how they describe customers). Never personal details of private people.
Write each item as one short, specific instruction (under 25 words) a writer can follow, e.g. "Open with a question about the customer's problem" or "Their Saturday market stall is at Borough Market". At most 14 items. Summary: two sentences for the owner, plain and kind, saying how their posts are doing and what Buzzbite will take from them.`,
    prompt: `Business: ${brand.name}: ${brand.oneLiner}\nAudience: ${brand.audience.join("; ")}\n\nThe images above are numbered in order.\n\nPosts:\n\n${list}`,
    schema: z.object({
      posts: z.array(z.object({ key: z.string(), quality: z.number().int().min(1).max(5), why: z.string().describe("under 15 words") })),
      summary: z.string(),
      items: z.array(z.object({ kind: z.enum(LEARNING_KINDS), text: z.string(), from: z.array(z.string()) })),
    }),
    images,
    effort: "medium",
    maxTokens: 12000,
  });
}
