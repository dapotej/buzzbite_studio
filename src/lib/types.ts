import { z } from "zod";

export const TEMPLATE_IDS = [
  "photo", "photo_band", "photo_frame", "photo_stat", "video",
  "statement", "stat", "list", "chat", "poster", "motion", "carousel", "reel",
  "quote", "split", "versus", "note", "social", "explainer",
  "magazine", "polaroid", "ticket", "receipt", "sticky", "bigword", "timeline", "search", "poll",
  "letter", "gifttag", "tree", "postcard", "nowplaying", "calendar", "forecast", "venn", "newspaper",
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

/**
 * How a brand's posts look, beyond colours and fonts, so two brands never share a style.
 * Every post design reads these: type, emphasis, corners, alignment, photo treatment and so on.
 */
export const LOOK_OPTIONS = {
  type: { heavy: "Heavy and tight", editorial: "Editorial: lighter, more air", caps: "All caps", light: "Light and large" },
  emphasis: { classic: "Colour on dark, highlighter on light", color: "Key words in colour", highlight: "Highlighter block", underline: "Thick underline", italic: "Italics", none: "No emphasis" },
  corners: { sharp: "Square", soft: "Slightly rounded", round: "Very rounded" },
  align: { left: "Left", center: "Centred" },
  photo: { natural: "Natural", warm: "Warm film", vivid: "Vivid", mono: "Black and white", duotone: "Brand-colour duotone" },
  surface: { mixed: "Mix of light and dark", dark: "Dark", light: "Light", colour: "Brand colour" },
  texture: { none: "Plain", grid: "Grid", dots: "Dots", grain: "Film grain", lines: "Diagonal lines" },
  labels: { solid: "Solid tags", outline: "Outlined tags", plain: "Plain text" },
  logo: { bottom: "Bottom", top: "Top" },
  spacing: { bold: "Big and bold", airy: "Smaller, airier" },
  video: { bold: "Bold cards", clean: "Clean and minimal", tech: "Dark tech", paper: "Paper and marker", punch: "Brand-colour punch" },
} as const;
type Opt<K extends keyof typeof LOOK_OPTIONS> = keyof (typeof LOOK_OPTIONS)[K];
const opt = <K extends keyof typeof LOOK_OPTIONS>(k: K, d: string) =>
  z.enum(Object.keys(LOOK_OPTIONS[k]) as [Opt<K> & string, ...(Opt<K> & string)[]]).describe(d);

export const LookSchema = z.object({
  name: z.string().describe("A two- or three-word name for this look, e.g. 'Night editorial'."),
  type: opt("type", "Headline treatment: heavy (tight, very bold), editorial (lighter weight, more line spacing), caps (uppercase, tracked), light (thin and large)."),
  emphasis: opt("emphasis", "How the *key phrase* in a headline stands out."),
  corners: opt("corners", "Corner style for tags, cards, frames and bubbles."),
  align: opt("align", "Text alignment for headlines and copy."),
  photo: opt("photo", "Colour treatment for every photo."),
  surface: opt("surface", "Background of graphic posts. mixed (recommended: each post picks light, dark, brand or accent colour, for variety), or always dark, always light, or always the brand colour for a very strict brand."),
  texture: opt("texture", "Background texture on graphic posts."),
  labels: opt("labels", "Style of small labels and kickers."),
  logo: opt("logo", "Where the logo sits."),
  spacing: opt("spacing", "Overall scale: big and bold, or smaller type with more space."),
  video: opt("video", "The motion style of explainer videos. bold: outlined cards with hard shadows (friendly, punchy). clean: white, soft shadows, lots of space (premium, calm). tech: near-black with a fine grid, thin lines and monospace labels (software, finance, technical). paper: grid paper, marker highlights, cards taped on askew (playful, craft, food, education). punch: the brand colour fills the screen with white cards (loud, youthful, retail). Pick what suits the brand, not the most common.").optional(),
  templates: z.array(z.enum(TEMPLATE_IDS)).describe("4-8 post designs this brand leans on most, best first. Others are still used now and then."),
  headlines: z.string().describe("How this brand writes headlines, in one or two sentences: structure, tone, length, whether to use questions, numbers, wordplay or a highlighted phrase."),
});
export type Look = z.infer<typeof LookSchema>;

export type VideoStyle = keyof (typeof LOOK_OPTIONS)["video"];
/** The explainer style for a look: the one picked, else the one that suits the rest of the look. */
export function videoStyleFor(look: Partial<Look> | null | undefined): VideoStyle {
  if (look?.video) return look.video;
  if (!look) return "bold";
  if (look.surface === "dark") return "tech";
  if (look.surface === "colour") return "punch";
  if (look.type === "editorial" || look.type === "light" || look.spacing === "airy") return "clean";
  if (look.texture === "grain" || look.texture === "lines" || look.labels === "outline") return "paper";
  return "bold";
}

/** The look brands had before looks existed. New brands get one chosen for them. */
export const DEFAULT_LOOK: Look = {
  name: "Classic bold", type: "heavy", emphasis: "classic", corners: "soft", align: "left", photo: "natural", surface: "mixed", texture: "grid",
  labels: "solid", logo: "bottom", spacing: "bold", templates: [], headlines: "",
};


/** Everything Buzzbite knows about a brand. Stored as JSON on brands.profile. */
export const BrandProfileSchema = z.object({
  name: z.string(),
  oneLiner: z.string().describe("One sentence: what the business is and why it matters to customers."),
  offerings: z.array(z.object({ name: z.string(), description: z.string() })),
  audience: z.array(z.string()).describe("Who the content is for, most important first."),
  pillars: z.array(z.object({ name: z.string(), description: z.string() })).describe("3-6 recurring content themes."),
  series: z.array(z.object({ name: z.string(), description: z.string() })).describe("4-6 signature series: recurring post formats only this brand would make, each with a memorable name and what one post in it looks like (e.g. 'Red Flag Diaries: one real-life red flag, how it shows up and the boundary that answers it'). Built from the brand's own products, audience, world and voice, never generic social-media formats like checklists, myth vs fact, hot takes or 'X tips'."),
  voice: z.object({ traits: z.array(z.string()), do: z.array(z.string()), dont: z.array(z.string()) }),
  facts: z.array(z.string()).describe("Verified facts, numbers and claims that posts may use. Nothing invented."),
  ctas: z.array(z.string()).describe("Calls to action, e.g. 'Book a demo at example.com'."),
  hashtags: z.array(z.string()),
  website: z.string(),
  colors: z.object({
    primary: z.string().describe("Lead accent colour as #RRGGBB."),
    dark: z.string().describe("Dark background colour as #RRGGBB."),
    light: z.string().describe("Light background colour as #RRGGBB."),
    supporting: z.array(z.string()).describe("0-4 supporting colours as #RRGGBB."),
  }),
  imageStyle: z.string().describe("Art direction for photos: subjects, setting, light, mood. No text in images."),
  fonts: z.object({
    display: z.string().describe("Google Fonts family for headlines."),
    body: z.string().describe("Google Fonts family for body text."),
  }),
  look: LookSchema,
});
export type BrandProfile = z.infer<typeof BrandProfileSchema>;


/** The posting plan: which weekdays to post on (0 = Monday) and at what time. */
/** A photo of the brand's real product, copied by the image model whenever a post shows the product. */
export type ProductReference = { url: string; note: string };
export type BrandSettings = { days: number[]; time: string; /** "best": each post at the best time for its day (learned); "fixed": always `time`. */ timeMode: "best" | "fixed"; /** IANA time zone posts go out in. */ tz: string; references: ProductReference[]; /** Narrator for reels. */ voice: string; /** Where post photos come from: real stock photos first with AI when needed ("mix"), AI only, or real photos only. */ photoSource: "mix" | "ai" | "stock" };

/** Narrator voices for reels (ElevenLabs voices on fal.ai). */
export const VOICES: { id: string; label: string }[] = [
  { id: "Rachel", label: "Rachel: calm, warm (female)" }, { id: "Aria", label: "Aria: expressive (female)" },
  { id: "Sarah", label: "Sarah: soft, confident (female)" }, { id: "Charlotte", label: "Charlotte: seductive, smooth (female)" },
  { id: "Jessica", label: "Jessica: young, upbeat (female)" }, { id: "Roger", label: "Roger: confident (male)" },
  { id: "George", label: "George: warm, British (male)" }, { id: "Brian", label: "Brian: deep (male)" },
  { id: "Chris", label: "Chris: casual (male)" }, { id: "Will", label: "Will: friendly (male)" },
];

export const PLATFORMS = ["instagram", "linkedin", "tiktok"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_NAMES: Record<Platform, string> = { instagram: "Instagram", linkedin: "LinkedIn", tiktok: "TikTok" };

/**
 * TikTok asks the person to choose these for every post, with nothing pre-chosen for them, and to
 * confirm they saw the post and agree to TikTok's terms. Saved on the post when they confirm.
 */
export const TIKTOK_PRIVACY = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"] as const;
export type TikTokChoice = {
  privacy: (typeof TIKTOK_PRIVACY)[number];
  comments: boolean; duet: boolean; stitch: boolean;
  /** Commercial content disclosure: none, the brand's own promotion, or a paid partnership. */
  promo: "none" | "brand_organic" | "brand_content";
  /** When the person ticked the consent box. */
  confirmedAt: string;
};

/** A connected social account (held by the posting service, Zernio). */
export type SocialAccount = { id: string; platform: Platform; name: string; username: string; picture: string | null };
/** The Meta ad account a brand runs ads from (connected through Zernio). */
export type MetaAdsAccount = { accountId: string; adAccountId: string; name: string; currency: string; minDaily: number };
export type BrandSocial = { profileId: string | null; accounts: SocialAccount[]; ads?: MetaAdsAccount | null };

/** A final file made from a post when it is approved, hosted on Vercel Blob. */
/** `cover`: for a video, the still shown as its thumbnail (Instagram grid, LinkedIn). */
export type PublishFile = { url: string; type: "image" | "video" | "document"; title?: string; cover?: string };
/** preparing: approved, waiting for the browser to make its files (it is scheduled as soon as they arrive). */
export type PublishState = "preparing" | "scheduled" | "publishing" | "published" | "partial" | "failed" | "cancelled";
export type Publishing = {
  /** Platforms this post goes to. Null means every connected account. */
  targets: Platform[] | null;
  /** Older posts have no tiktok files: TikTok then uses the Instagram ones (the same images or video). */
  files: Partial<Record<Platform, PublishFile[]>> | null;
  /** Fingerprint of the design the files were made from; files are stale when it changes. */
  filesKey: string | null;
  zernioId: string | null;
  state: PublishState | null;
  error: string | null;
  urls: Partial<Record<Platform, string>>;
  scheduledFor: string | null;
  /** The TikTok settings the person confirmed for this post; TikTok is skipped without them. */
  tiktok?: TikTokChoice | null;
  /** Comment-to-DM on Instagram: "comment GUIDE and we'll send it to you". */
  dm?: DmOffer | null;
  /** Web research on the moment a topical post is about, kept so revisions and the editor use it too. */
  research?: string | null;
};

/**
 * A lead post's comment-to-DM offer (Instagram). Someone who comments the keyword gets one DM with a
 * button to the freebie, and a short public reply. Run by Zernio, bound to the post when it's scheduled.
 */
export type DmOffer = {
  on: boolean;
  /** The word people comment, e.g. GUIDE. Matched as a whole word, close misspellings too. */
  keyword: string;
  /** The DM. {{first_name}} is filled in from the commenter. */
  message: string;
  /** The DM button's label (20 characters at most). */
  button: string;
  /** pdf: the carousel's slides as a PDF (carousels only). link: the link below. */
  freebie: "pdf" | "link";
  link: string;
  /** The public reply under their comment. */
  reply: string;
  /** Zernio's automation, once the post is scheduled. */
  automationId?: string | null;
  /** Why the automation couldn't be set up, when it couldn't. */
  error?: string | null;
};
export const DM_BUTTON_MAX = 20;
export const DM_MESSAGE_MAX = 640;
/** A keyword people can type: letters and digits, one word. */
export const cleanKeyword = (k: string) => k.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 20).toUpperCase();
export const EMPTY_PUBLISHING: Publishing = { targets: null, files: null, filesKey: null, zernioId: null, state: null, error: null, urls: {}, scheduledFor: null, tiktok: null };

/** Fingerprint of everything that changes how a post looks, so files made from an older design are not posted. */
export function designKey(spec: PostSpec, brandUpdatedAt: string): string {
  const { media, clip, ...rest } = spec;
  const text = JSON.stringify([rest, media?.url ?? null, clip?.url ?? null, brandUpdatedAt]);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + text.length.toString(36);
}

/**
 * A fictional AI presenter a brand owns, for talking videos: always labelled as AI, never presented
 * as a real customer. `image` is the reference portrait that keeps the face the same in every video.
 */
export type Presenter = {
  id: string; name: string; description: string; image: string; voice: string; created_at: string;
  /** "self": the account holder's own face and voice, with their consent; "ai" (or missing): a fictional presenter. */
  kind?: "ai" | "self";
  /** Self presenters: the uploaded photos of their face (the first is `image`). */
  photos?: string[];
  /** A recording of their voice; talking videos then speak in it (voice cloning). */
  voiceRef?: string | null;
  consent?: { by: string; at: string } | null;
};

export type Brand = {
  id: string;
  name: string;
  presenters: Presenter[];
  profile: BrandProfile;
  settings: BrandSettings;
  logo_on_light: string | null;
  logo_on_dark: string | null;
  social: BrandSocial;
  created_at: string;
  updated_at: string;
};


export const TEMPLATES: Record<TemplateId, { name: string; usesPhoto: boolean; video: boolean; guide: string }> = {
  photo: { name: "Photo", usesPhoto: true, video: false, guide: "Full-bleed photo, kicker label top-left, big headline at the bottom." },
  photo_band: { name: "Photo + band", usesPhoto: true, video: false, guide: "Photo on the top 60%, a solid accent-colour band below with the headline." },
  photo_frame: { name: "Framed photo", usesPhoto: true, video: false, guide: "Headline at the top on a light background, the photo framed below, a short note tag on the photo." },
  photo_stat: { name: "Photo + figure", usesPhoto: true, video: false, guide: "Full-bleed photo with a big figure in a circle (big + bigLabel) and a headline. Only when the figure is a real brand fact." },
  video: { name: "Video", usesPhoto: true, video: true, guide: "A 5-second video clip made from the photo, with 2-3 short lines appearing one by one. Use for energy, places and movement." },
  statement: { name: "Statement", usesPhoto: false, video: false, guide: "One bold headline with a highlighted phrase on a plain background." },
  stat: { name: "Big number", usesPhoto: false, video: false, guide: "One striking figure from the brand facts with a label." },
  list: { name: "Checklist", usesPhoto: false, video: false, guide: "A headline and 3-4 numbered points. Good for how-tos and buyer education." },
  chat: { name: "Chat", usesPhoto: false, video: false, guide: "4-6 chat bubbles that dramatise the customer's problem, then a headline." },
  poster: { name: "Poster", usesPhoto: false, video: false, guide: "Huge 1-2 word title (big), bold colour shapes, a short line under it. Good for seasons and greetings." },
  motion: { name: "Route animation", usesPhoto: false, video: true, guide: "A line draws a route with a marker moving along it while 2-3 lines appear, then an end card. For journeys, routes, deliveries and step-by-step processes." },
  explainer: { name: "Explainer", usesPhoto: false, video: true, guide: "A fast-paced vertical 9:16 animated explainer of 15-30 seconds: a voice-over explains while bold cards, big numbers, checklists and simple drawn product screens (a chat, a form filling itself in, a list being ticked off, a dashboard, notifications) animate in, with subtitles (and a chapter bar along the top when the topic has distinct stages). No photos. Best for how it works, why choose us, 3 tips, the numbers behind a result, myth vs fact, or showing what a product or app does. Fill explainerBrief (the script is written next); headline is its title; cta is the end card line." },
  reel: { name: "Reel", usesPhoto: false, video: true, guide: "A vertical 9:16 video of 3-4 scenes, about 5 seconds each: every scene has its own photo animated into a clip, an on-screen caption and a voice-over line, with subtitles and background music. Best for stories, behind the scenes, launches, quick tips and anything worth narrating. Fill scenes and music; headline is the reel's title shown at the start." },
  carousel: { name: "Carousel", usesPhoto: true, video: false, guide: "5-8 swipeable slides: a cover that hooks, one point per slide, then a call-to-action slide. Best for how-tos, checklists, myths vs facts, step-by-step explainers and buyer education. The cover may use a photo (imagePrompt), or leave imagePrompt empty for a graphic cover." },
  quote: { name: "Quote", usesPhoto: false, video: false, guide: "A big pull quote with quotation marks and who said it (sub). For opinions, principles, customer words the brand has on record, or a line worth remembering." },
  split: { name: "Split photo", usesPhoto: true, video: false, guide: "Photo on one half, a colour panel with the headline and a line on the other. For introducing a product, a place or a person with a short message." },
  versus: { name: "Versus", usesPhoto: false, video: false, guide: "Two columns side by side: myth vs fact, before vs after, the usual way vs the brand's way (items: exactly 2). For contrasts and myth-busting." },
  note: { name: "Note", usesPhoto: false, video: false, guide: "A phone note or to-do list on a colour background: a title (headline) and 3-5 short lines (items). For checklists, reminders, relatable to-dos and quick tips." },
  magazine: { name: "Magazine cover", usesPhoto: true, video: false, guide: "A magazine cover: the brand's name as the masthead over a full-bleed photo, an issue line (kicker), the cover story as the headline and 2-3 cover lines (items: title, optional detail). For features, launches, a season or 'the December issue'." },
  polaroid: { name: "Polaroid", usesPhoto: true, video: false, guide: "An instant photo taped onto the background, tilted, with a short handwritten caption (headline, under 8 words) and an optional line under it (sub). For moments, people, places and behind the scenes." },
  ticket: { name: "Ticket", usesPhoto: false, video: false, guide: "A ticket with a tear-off stub: the event or offer as the headline, 2-4 detail rows (items: title is the label like Date, Time, Where, Code; detail the value, from the brand facts only) and the stub text (big, 1-3 words like 'Admit one', '20% off', 'Free'; bigLabel optional). For events, launches, openings and real offers." },
  receipt: { name: "Receipt", usesPhoto: false, video: false, guide: "A shop receipt: a headline on top, 3-6 line items (items: title is the thing, detail the 'price', which can be wry, like '2 hrs', 'priceless', '0 regrets'), a total (bigLabel + big) and a thank-you line (sub). Witty and specific to the brand; never invented real prices." },
  sticky: { name: "Sticky notes", usesPhoto: false, video: false, guide: "Three sticky notes pinned on a board under a headline: each note a short handwritten thought (items: title under 7 words, optional detail). For ideas, reminders, three-part thoughts and 'notes to self'." },
  bigword: { name: "Big word", usesPhoto: false, video: false, guide: "One giant word (big, a single word) bleeding off the edges, with a headline and an optional line under it. For one bold idea, a mood, a season or a value." },
  timeline: { name: "Timeline", usesPhoto: false, video: false, guide: "A vertical timeline: a headline and 3-5 moments (items: title is the when or step, like '7am', 'Week 1', '2019', 'Step 2'; detail what happens, under 10 words). For journeys, how it works, a day in the life and the brand's story." },
  search: { name: "Search bar", usesPhoto: false, video: false, guide: "A search box with the query typed in (headline: what the audience would really search, lower case, no asterisks) and 3-4 suggestions dropping down (items: title only), with an optional answer line (sub). For the questions customers really ask." },
  poll: { name: "This or that", usesPhoto: false, video: false, guide: "A question (headline) with 2-3 options to pick (items: title, optional detail), lettered A, B, C, and an invitation to answer (sub, e.g. 'Tell us in the comments'). No percentages or results. For engagement and playful choices." },
  letter: { name: "Letter", usesPhoto: false, video: false, guide: "A handwritten letter on lined paper: the greeting (kicker, e.g. 'Dear Santa,', 'Dear January,', 'Dear future me,'), the letter itself (quote, 25-45 words, warm and specific) and the sign-off (sub, e.g. 'Love, every busy owner'). For wishes, thank-yous, confessions and open letters." },
  gifttag: { name: "Gift tag", usesPhoto: false, video: false, guide: "A gift tag on a ribbon: 'To: …' (kicker), the gift as the message (headline, under 12 words) and 'From: …' (sub). For seasonal greetings, thank-yous, offers framed as a gift and 'what we're giving you'." },
  tree: { name: "Christmas tree", usesPhoto: false, video: false, guide: "December only. A drawn Christmas tree with 3-5 baubles, each labelled with a short wish, idea or gift (items: title under 5 words), under a headline. For Christmas wish lists and festive round-ups." },
  postcard: { name: "Postcard", usesPhoto: false, video: false, guide: "The back of a postcard: a handwritten message (headline, under 22 words), an optional greeting line (kicker, e.g. 'Greetings from January'), sign-off (sub), the stamp text (big, 1-2 words) and an address line (note, e.g. 'To: you, finally on holiday'). For notes from the future, a place or a season." },
  nowplaying: { name: "Now playing", usesPhoto: false, video: false, guide: "A music player: the 'track' is the idea (headline, like a song title, under 8 words), the 'artist' (sub, e.g. 'Buzzbite ft. your calendar'), an optional 'up next' list (items: 1-2 titles). Uses the post's photo as album art when it has one. For moods, playlists, routines and playful takes." },
  calendar: { name: "Calendar page", usesPhoto: false, video: false, guide: "A tear-off calendar page: the day number or word (big, e.g. '25'), the month (bigLabel), the weekday or occasion (kicker) and a handwritten note for the day (headline, under 10 words), optional line (sub). For dates that matter, deadlines, holidays and 'mark your calendar'." },
  forecast: { name: "Forecast", usesPhoto: false, video: false, guide: "A weather app card: where (kicker, e.g. 'Your week'), the forecast as the idea (headline, under 10 words, e.g. 'Clear inbox, light posting'), optional line (sub) and 3-4 'days' (items: title the day, detail the playful condition, 2-3 words). No real temperatures or percentages. For moods, weeks, seasons and what's coming." },
  venn: { name: "Venn diagram", usesPhoto: false, video: false, guide: "Two overlapping circles under a headline: each circle a group or idea (items: exactly 2, title under 4 words) and the overlap (big, 1-3 words, often the brand or the sweet spot), optional line (sub). For 'where X meets Y', who it's for and witty overlaps." },
  newspaper: { name: "Newspaper", usesPhoto: false, video: false, guide: "A newspaper front page ('The [brand] Times'): the story as the headline (under 10 words, newsy), a standfirst (sub), the section (kicker) and 2 side stories (items: title + one-line detail). Uses the post's photo when it has one. For announcements, milestones and playful 'breaking news'." },
  social: { name: "Post card", usesPhoto: false, video: false, guide: "Looks like a social post from the brand (logo, name, the text in quote). For hot takes, observations and opinions written in a personal voice." },
};

/** The visual part of a post. Every template reads the fields it needs and ignores the rest. */
export const ExplainerSchema = z.object({
    chapters: z.array(z.string()).describe("explainer only: labels for an optional chapter bar along the top, 1 word each in capitals, e.g. PROBLEM, HOW, PROOF, START. Use 3-5 chapters only when the video moves through distinct stages the viewer benefits from tracking: a step-by-step how-it-works, numbered tips, a problem → solution → proof journey, or a before/during/after. Leave it empty (no bar) for one simple idea, a single tip, a quick announcement, a story, a myth vs fact, or anything under about 20 seconds. Empty for other templates."),
    beats: z.array(z.object({
      chapter: z.number().int().describe("Index of the chapter this beat belongs to (0-based); beats go through the chapters in order."),
      title: z.string().describe("A section title (2-5 words, capitals) on the first beat of each chapter; empty on the others."),
      voiceover: z.string().describe("What the voice says during this beat: 5-12 words, natural spoken English, one idea. The beats read as one script: hook first, call to action last."),
      subtitle: z.string().describe("The on-screen subtitle for this beat: 3-7 words taken from the voiceover, with the key word wrapped in *asterisks*."),
      visual: z.string().describe("One of: cards, stats, checklist, mockup, quote, cta. What appears: cards (1-3 icon cards), stats (1-3 big numbers from the brand facts only), checklist (1-3 ticked lines), mockup (a simple drawn product screen), quote (one short line), cta (the call to action, last beat only)."),
      items: z.array(z.object({
        icon: z.string().describe("A simple icon, one of: document, mail, person, people, chart, check, clock, money, calendar, star, heart, phone, chat, search, bell, cart, rocket, shield, bolt, pin, camera, play, briefcase, home, gear, trend, target, gift, lock, globe, image, video, share, comment, thumbsup, music, sparkle, send."),
        text: z.string().describe("cards: the headline, 1-4 words. stats: the number with its unit, e.g. 740 or 3x or 48h (brand facts only). checklist: the line. quote: the quote. cta: the button text, 1-4 words."),
        sub: z.string().describe("cards: a short line under the headline, 2-6 words. stats: what it counts, 1-3 words. cta: the website or next step. Else empty."),
      })).describe("1-3 items for cards, stats and checklist; 1 for quote and cta; empty for mockup."),
      mockup: z.object({
        screen: z.string().describe("One of: chat, form, list, dashboard, notification, inbox, calendar, checkout, search, profile, video, feed, gallery, reel, composer. The kind of screen: a simple illustration of the product doing the thing being said. video: a video player that starts playing (lines: title, then comments). feed: a social post getting likes (lines: account name, caption, comments). gallery: a grid of photos filling in (lines: album or file labels). reel: a full-screen short video with floating hearts (lines: caption, then the sound or hashtags). composer: writing and scheduling a post (lines: the post text, the schedule time, then the channels)."),
        title: z.string().describe("The screen's title bar, 1-3 words, e.g. the product's name or the feature."),
        lines: z.array(z.string()).describe("2-4 short labels shown on the screen (chat messages, form fields, list items, notification texts, chart labels...), 2-6 words each."),
      }).describe("Only for visual mockup; otherwise screen chat, title and lines empty."),
    })).describe("explainer only: 7-10 beats in order. Empty for other templates."),
  });
export type Explainer = z.infer<typeof ExplainerSchema>;

export const PostSpecSchema = z.object({
  template: z.enum(TEMPLATE_IDS),
  theme: z.enum(["light", "dark", "brand", "accent"]).describe("Background for graphic designs: light, dark, brand (the brand's main colour) or accent (a supporting colour). Vary it from post to post."),
  kicker: z.string().describe("Short label, 1-4 words."),
  headline: z.string().describe("Six words or fewer, in the brand's headline style. Where the style uses emphasis, wrap 1-3 key words in *asterisks*."),
  sub: z.string().describe("Optional line under the headline, under 12 words, or empty."),
  note: z.string().describe("photo_frame/poster: a short tag line, under 8 words. postcard: the address line. Else empty."),
  big: z.string().describe("photo_stat/stat/poster: the big figure or 1-2 word title. bigword: one word. ticket: the stub text. receipt: the total. postcard: the stamp. calendar: the day. venn: the overlap. Figures must come from the brand facts."),
  bigLabel: z.string().describe("photo_stat: 2-5 words under the figure. ticket: under the stub text. receipt: the total's label. calendar: the month. Else empty."),
  quote: z.string().describe("quote: the quote itself, under 25 words, from a real customer or the brand's own point of view (never invented customer quotes; use sub for who said it, e.g. 'The Buzzbite team'). social: the post text, under 35 words, written like a sharp post. Empty for other templates."),
  items: z.array(z.object({ title: z.string(), detail: z.string() })).describe("list: 3-4 items. versus: exactly 2, title is the column label (Myth / Fact, Before / After, Usually / With us) and detail the text, under 16 words. note: 3-5 short lines in title, detail empty. Empty for other templates. magazine: 2-3 cover lines. ticket: 2-4 label/value rows. receipt: 3-6 line items with a wry price. sticky: 3 notes. timeline: 3-5 moments. search: 3-4 suggestions. poll: 2-3 options. tree: 3-5 baubles. nowplaying: 0-2 up next. forecast: 3-4 days. venn: exactly 2 circles. newspaper: 2 side stories."),
  bubbles: z.array(z.object({ fromCustomer: z.boolean(), text: z.string() })).describe("chat only."),
  lines: z.array(z.string()).describe("video/motion: 2-3 short lines that appear one by one."),
  endline: z.string().describe("motion only: closing line on the end card."),
  cta: z.string().describe("motion only: call to action on the end card."),
  imagePrompt: z
    .string()
    .describe("Photo templates and video: a concrete photo to generate in the brand's art direction (subject, place, light, composition). No text in the image. Empty for other templates."),
  stockQuery: z.string().describe("Photo templates and video: a short search (2-5 words) for a real stock photo of the scene, e.g. 'founder packing orders', 'hair stylist with client', 'small team laptop'. Empty when the photo must show the brand's own product or is illustrated."),
  motionPrompt: z.string().describe("video only: how the photo should move in the clip (camera, subject motion), or empty."),
  illustrated: z.boolean().describe("Photo templates: true to make the image an illustration in the brand's colours instead of a photo. Good for ideas, seasons, metaphors and feelings; about one photo post in four. False for real scenes, products and video."),
  showsProduct: z.boolean().describe("True when the photo shows the brand's own physical product (for example its screens or vehicles), so the brand's product reference photos are used to draw it correctly."),
  slides: z
    .array(
      z.object({
        layout: z.enum(["cover", "point", "stat", "quote", "cta"]),
        kicker: z.string().describe("Short label, 1-4 words, or empty."),
        headline: z.string().describe("Under 9 words, in the brand's headline style. Where the style uses emphasis, wrap 1-3 key words in *asterisks*."),
        body: z.string().describe("Under 30 words, or empty. cover: a one-line promise; cta: the call to action."),
        big: z.string().describe("stat: the figure (brand facts only). point: leave empty (slides are numbered automatically)."),
      }),
    )
    .describe("carousel only: 5-8 slides, first is cover, last is cta. Empty for other templates."),
  scenes: z
    .array(
      z.object({
        imagePrompt: z.string().describe("A vertical 9:16 photo for this scene in the brand's art direction: subject, place, light, composition. No text."),
        motionPrompt: z.string().describe("How the photo moves in this scene's clip: camera or subject motion."),
        caption: z.string().describe("Optional on-screen text for this scene, under 6 words, or empty."),
        voiceover: z.string().describe("The narration for this scene: 6-14 words, about 4 seconds spoken, in the brand's voice."),
      }),
    )
    .describe("reel only: 3-4 scenes in order; the voice-over lines read as one script with a hook first and a call to action last. Empty for other templates."),
  music: z.string().describe("reel only: background music in a few words: genre, mood, tempo, instrumental. Empty for other templates."),
  explainerBrief: z.string().describe("explainer only: 1-3 sentences on what the explainer covers and in what order (its stages, the product screens worth showing, the numbers or tips). Its script is written next from this. Empty for other templates."),
  talk: z.boolean().describe("reel only: true for a TALKING VIDEO (a UGC-style video): the brand's AI presenter films themselves on their phone and talks to camera. Then use exactly 1 scene: its voiceover is the whole script (35-75 words, 15-30 seconds), its imagePrompt says where the presenter is (an ordinary real place where someone would film themselves on their phone (a parked car, a kitchen counter, behind the shop counter, at a desk, in the workshop or studio, walking down a street), with everyday clutter, not a studio), what they are wearing (an everyday outfit that suits the setting, season and topic; vary it from video to video) and what they hold or show (the brand's product if it fits), motionPrompt empty, caption empty; music empty. Write it the way people really talk to their phone camera: contractions, short sentences, plain words, straight into it (e.g. \"Okay, so...\", \"Quick one.\", \"If you run a salon, listen.\"), one casual aside at most; no ad slogans, no hashtags, no spelling out web addresses (say the plain name or \"link in bio\"), no discount codes unless the brief gives one. The presenter speaks for the brand (\"we\", or as the brand's presenter), never as a customer: no invented personal experiences, reviews or results. Hook in the first sentence, one idea, call to action last. False for every other post."),
  animated: z.boolean().describe("Graphic designs only (statement, stat, list, chat, poster, quote, versus, note, social): true to post it as a short animation where the words and shapes move in. False for photo, video, carousel, reel and motion."),
  moment: z.object({
    name: z.string().describe("What the colours come from, 2-4 words, e.g. 'Doomsday green'."),
    primary: z.string().describe("The moment's signature accent colour, #RRGGBB."),
    dark: z.string().describe("A very dark shade that goes with it, #RRGGBB (near-black)."),
    light: z.string().describe("A very light tint that goes with it, #RRGGBB (near-white)."),
  }).describe("Moment colours: only for a topical post whose moment has a famous colour signature (a film, team, event or season people recognise by its colours). The post then borrows those colours; the brand's logo and fonts stay. Every other post: all four strings empty."),
});
export type Slide = PostSpec["slides"][number];
/** Where to crop a photo: the centre of what must stay in view (faces, product), in % of width and height. */
export const FocusSchema = z.object({ x: z.number(), y: z.number() });
export type Focus = z.infer<typeof FocusSchema>;
/** Who took a stock photo, for the credit Unsplash asks for. */
export const CreditSchema = z.object({ id: z.string(), name: z.string(), profile: z.string(), page: z.string() });
export type Credit = z.infer<typeof CreditSchema>;
export const MediaRefSchema = z.object({ id: z.string(), url: z.string(), kind: z.enum(["image", "video"]), focus: FocusSchema.nullable().optional(), credit: CreditSchema.nullable().optional() });
export type MediaRef = z.infer<typeof MediaRefSchema>;
/** The spec as stored: Claude's design plus the photo and clip made for it. */
/** The finished files for a reel: per scene a photo, its clip and its voice-over, plus the music. */
export const ReelAssetsSchema = z.object({
  scenes: z.array(z.object({ image: z.string().nullable(), clip: z.string().nullable(), voice: z.string().nullable() })),
  music: z.string().nullable(),
  /** UGC-style videos: the brand's own photos to cut away to while the presenter talks. */
  broll: z.array(z.string()).optional(),
  /** UGC-style videos: the avatar (presenter id) the frame and voice were made with. */
  presenter: z.string().optional(),
});
export type ReelAssets = z.infer<typeof ReelAssetsSchema>;
export const StoredPostSpecSchema = PostSpecSchema.extend({
  /** Explainers: the script, chapters and screens (written in a follow-up step). */
  explainer: ExplainerSchema,
  media: MediaRefSchema.nullable().optional(),
  clip: MediaRefSchema.nullable().optional(),
  reel: ReelAssetsSchema.nullable().optional(),
  /** Explainers: the voice line of each beat, in order (null while it is being made). */
  explainerAudio: z.array(z.string().nullable()).nullable().optional(),
  /** Explainers: the background music bed (optional; the video works without it). */
  explainerMusic: z.string().nullable().optional(),
  /** Explainers: each beat's illustration (SVG drawn by Claude), with the line it was drawn for. */
  explainerScenes: z.array(z.object({ say: z.string(), svg: z.string() }).nullable()).nullable().optional(),
  /** UGC-style videos: the avatar (presenter id) chosen for this video; the brand's first one when unset. */
  presenterId: z.string().nullable().optional(),
  /** Designs this post has been shown in by "Different design", so it moves on to new ones. */
  triedDesigns: z.array(z.string()).optional(),
  /** Older posts have no moment colours; off: the person switched back to the brand's colours. */
  moment: z.object({ name: z.string(), primary: z.string(), dark: z.string(), light: z.string(), off: z.boolean().optional() }).optional(),
});
export type PostSpec = z.infer<typeof StoredPostSpecSchema>;

const HEX = /^#[0-9a-f]{6}$/i;
const luminance = (h: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** True when the post borrows a topical moment's colours (and they haven't been switched off). */
export const hasMoment = (spec: Pick<PostSpec, "moment">) => Boolean(spec.moment && !spec.moment.off && HEX.test(spec.moment.primary));
/**
 * The brand as this post draws it: with a topical moment's colours in place of the brand's. A dark or
 * light that isn't dark or light enough keeps the brand's, so the logo versions still sit right.
 */
export function withMoment<B extends { colors: BrandProfile["colors"] }>(brand: B, spec: Pick<PostSpec, "moment">): B {
  if (!hasMoment(spec)) return brand;
  const m = spec.moment!;
  const dark = HEX.test(m.dark) && luminance(m.dark) < 0.03 ? m.dark : brand.colors.dark;
  const light = HEX.test(m.light) && luminance(m.light) > 0.75 ? m.light : brand.colors.light;
  return { ...brand, colors: { primary: m.primary, dark, light, supporting: [] } };
}

export type PostStatus = "making" | "review" | "approved" | "posted";
export type Post = {
  id: string;
  brand_id: string;
  idea_id: string | null;
  publish_on: string | null;
  status: PostStatus;
  /** Why the photo or video could not be made, shown on the post with a retry. */
  issue: string | null;
  title: string;
  pillar: string;
  spec: PostSpec;
  linkedin: string;
  instagram: string;
  /** TikTok caption; empty on older posts, which then use the Instagram one. */
  tiktok: string;
  publishing: Publishing;
  created_at: string;
  updated_at: string;
};

/** True when the post exports as an MP4. */
/** Graphic designs that can also go out as a short animation. */
export const ANIMATABLE = new Set<TemplateId>(["statement", "stat", "list", "chat", "poster", "quote", "versus", "note", "social", "ticket", "receipt", "sticky", "bigword", "timeline", "search", "poll", "letter", "gifttag", "tree", "postcard", "calendar", "forecast", "venn"]);
export const isAnimated = (spec: PostSpec) => !!spec.animated && ANIMATABLE.has(spec.template);
export const isVideoPost = (spec: PostSpec) => spec.template === "motion" || spec.template === "video" || spec.template === "reel" || spec.template === "explainer" || isAnimated(spec);
export const isExplainer = (spec: PostSpec) => spec.template === "explainer";
/** An explainer is ready once every beat has its voice line. */
export const explainerReady = (spec: PostSpec) => isExplainer(spec) && spec.explainer.beats.length > 0 && (spec.explainerAudio ?? []).length === spec.explainer.beats.length && (spec.explainerAudio ?? []).every(Boolean);
export const isReel = (spec: PostSpec) => spec.template === "reel";
/** A reel is ready to play once every scene has its clip and voice-over. Music is optional. */
export const reelReady = (spec: PostSpec) => isReel(spec) && !!spec.reel && spec.reel.scenes.length > 0 && spec.reel.scenes.every((x) => x.clip && x.voice);

export type Media = {
  id: string;
  brand_id: string;
  post_id: string | null;
  /** image | video for a post's photo and clip; for reels, "scene:<n>:image|video|voice" and "music". */
  role: string | null;
  kind: "image" | "video" | "audio";
  status: "ready" | "pending" | "failed";
  source: "upload" | "ai" | "stock";
  /** Stock photos: the photographer, for the credit. */
  credit?: Credit | null;
  url: string | null;
  /** Uploaded videos: a still frame for thumbnails, and what Claude looks at to describe the clip. */
  poster_url: string | null;
  /** Where to crop the photo so faces and products stay in view (images only, once known). */
  focus?: Focus | null;
  description: string;
  error: string | null;
  created_at: string;
};

export type Idea = {
  id: string;
  brand_id: string;
  title: string;
  angle: string;
  pillar: string;
  format: "image" | "video";
  status: "new" | "used" | "dismissed";
  created_at: string;
};

export const TrendItemSchema = z.object({
  title: z.string().describe("The post idea, in under 12 words."),
  whyNow: z.string().describe("1-2 sentences: what is happening and why it matters to this brand's audience now."),
  recommendation: z.string().describe("The post to make: hook and angle, 1-2 sentences."),
  pillar: z.string().describe("Exactly one of the brand's pillar names."),
  format: z.enum(["photo", "video", "graphic"]),
  urgency: z.enum(["this week", "this month", "any time"]),
  sources: z.array(z.object({ title: z.string(), url: z.string() })).describe("Only URLs that appear in the research notes."),
});
export type TrendItem = z.infer<typeof TrendItemSchema> & { addedPostId?: string };
export const TrendReportSchema = z.object({
  summary: z.string().describe("2-3 sentences: what dominates this brand's market right now."),
  items: z.array(TrendItemSchema),
});
export type TrendReport = { id: string; brand_id: string; summary: string; items: TrendItem[]; created_at: string };

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** A photo or clip on the media page: which post uses it, and whether it is an older AI version. */
export type LibraryItem = Media & { usedBy: { postId: string; title: string } | null; older: boolean };

// ---------------------------------------------------------------------------
// Ad creative: a set of 3 ad variants for one thing to promote, each built on a different
// persuasion angle, in the 4 sizes Meta and LinkedIn ads use, with copy for each platform.

export const AD_GOALS = { sales: "Sell", leads: "Get enquiries or sign-ups", traffic: "Get website visits", awareness: "Get known" } as const;
export type AdGoal = keyof typeof AD_GOALS;

/** Sizes: Meta feed square and portrait, Stories/Reels, and link ads (Meta and LinkedIn). */
export const AD_SIZES = {
  square: { w: 1080, h: 1080, label: "Square 1:1", use: "Facebook and Instagram feed, LinkedIn" },
  portrait: { w: 1080, h: 1350, label: "Portrait 4:5", use: "Facebook and Instagram feed (most space on phones)" },
  story: { w: 1080, h: 1920, label: "Story 9:16", use: "Instagram and Facebook Stories and Reels" },
  landscape: { w: 1200, h: 628, label: "Landscape 1.91:1", use: "LinkedIn and Facebook link ads" },
} as const;
export type AdSize = keyof typeof AD_SIZES;

/** The call-to-action buttons Meta and LinkedIn offer, so the image's button matches the platform's. */
export const AD_CTAS = ["Shop now", "Order now", "Book now", "Get offer", "Get quote", "Sign up", "Subscribe", "Apply now", "Contact us", "Learn more", "Download"] as const;

export const AdVariantSchema = z.object({
  angle: z.enum(["benefit", "pain", "proof", "offer", "objection", "how"]).describe(
    "The persuasion angle: benefit (the outcome they get), pain (the problem it removes), proof (a real result, number or review from the brand facts), offer (a real offer the owner gave), objection (answers the main reason people hesitate), how (shows how simple it is)."),
  layout: z.enum(["hero", "split", "proof", "note"]).describe(
    "hero: full-bleed photo with the hook over it. split: photo beside a colour panel with the hook. proof: the proof line big on the brand colour, photo smaller (only when proof is filled). note: text-first, looks like a native social post with the photo below; feels like a recommendation, not an ad."),
  hook: z.string().describe("On-image headline: 3-7 words, the single message of this ad, specific and concrete. Wrap one key phrase in *asterisks* to highlight it, or none."),
  support: z.string().describe("Optional supporting line on the image, at most 10 words, or empty. Never repeat the hook."),
  proof: z.string().describe("A real proof line from the brand facts only (a rating, a number of customers, a result, an award), at most 8 words, or empty. Never invent one."),
  badge: z.string().describe("A short offer badge (at most 4 words) only when the owner gave an offer, e.g. '20% off this week', or empty."),
  cta: z.enum(AD_CTAS).describe("The call-to-action button, matching the goal."),
  meta: z.object({
    primaryText: z.string().describe("Facebook/Instagram primary text: 1-3 short sentences. The hook must land in the first 125 characters (the rest is hidden behind 'See more'). Plain, specific, one idea, one call to action. No hashtags, at most one emoji."),
    headline: z.string().describe("Shown under the image: at most 40 characters, the benefit or offer."),
    description: z.string().describe("At most 30 characters, a reason to click now, or empty."),
  }),
  linkedin: z.object({
    introText: z.string().describe("LinkedIn intro text: at most 150 characters so none of it is cut off, professional, specific."),
    headline: z.string().describe("Under the image: at most 70 characters."),
  }),
  why: z.string().describe("One sentence for the owner: why this angle should work for this audience."),
});
export type AdVariant = z.infer<typeof AdVariantSchema>;

export const AdSpecSchema = z.object({
  title: z.string().describe("Short internal name for this ad set, under 8 words."),
  audience: z.string().describe("Who these ads are for, in one line (the buyer, their situation)."),
  imagePrompt: z.string().describe("A concrete, believable photo for the ads in the brand's art direction: the product in use or the outcome, people where it fits, one clear subject, uncluttered, strong contrast, room for a headline. Never text or logos in the image. Empty when a photo is already given."),
  showsProduct: z.boolean().describe("True when the photo shows the brand's own physical product."),
  variants: z.array(AdVariantSchema).describe("Exactly 3 variants, each a different angle and a different layout where it fits."),
});
export type AdSpec = z.infer<typeof AdSpecSchema>;

export type AdSet = {
  id: string; brand_id: string; post_id: string | null; goal: AdGoal; brief: string; offer: string; link: string;
  spec: AdSpec; image_url: string | null; video_url: string | null; photo_focus?: Focus | null; media_id: string | null; issue: string | null; launch: AdLaunch | null; photo_status: "ready" | "pending" | "failed" | null;
  created_at: string;
};

/** An ad set running on Meta: one campaign, one ad set, one ad per variant. Budgets in whole currency units. */
export type AdLaunch = {
  platform: "meta"; adAccountId: string; accountId: string; currency: string;
  campaignId: string; adSetId: string; ads: { variant: number; adId: string; platformAdId: string }[];
  dailyBudget: number; days: number; endDate: string; countries: string[]; ageMin: number; ageMax: number;
  objective: string; status: "paused" | "active"; launchedAt: string; placementSizes: boolean;
};
export type AdResult = { variant: number; status: string; review: string; spend: number; impressions: number; clicks: number; conversions: number };

/**
 * What a customer sees for a problem on our side (an AI provider out of credit, a wrong key, a
 * missing model): a plain message, never the provider's raw error. The raw text stays stored for
 * the admin's Operations page and alerts.
 */
export function friendlyIssue(issue: string | null): string | null {
  if (!issue) return issue;
  if (/fal\.ai|FAL_|Vercel|API key|balance|top up|refused the request|does not know the model|Zernio plan|key is wrong/i.test(issue)) {
    return "We couldn't make this just now because of a problem on our side. We've been alerted and are fixing it: tap Try again in a little while.";
  }
  return issue;
}
