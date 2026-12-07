import "server-only";
import { fal } from "@fal-ai/client";
import { putFile } from "./files";
import sharp from "sharp";
import { signValue } from "./auth";
import { assertSpendAllowed, assertTalkAllowed, assertVideoAllowed } from "./limits";

// Model endpoints are settings, so a newer model can be swapped in without a code change.
// Defaults: FLUX 3 for 4:5 photos; Kling 2.1 (standard) to animate a still into a 5-second clip.
export const IMAGE_MODEL = process.env.FAL_IMAGE_MODEL || "blackforestlabs/flux-3/text-to-image";
// Photos that show the brand's own product are drawn from its reference photos with an image-editing model.
export const REFERENCE_MODEL = process.env.FAL_REFERENCE_MODEL || "openai/gpt-image-2/edit";
// Reels: narration and background music (ElevenLabs on fal by default).
export const VOICE_MODEL = process.env.FAL_VOICE_MODEL || "fal-ai/elevenlabs/tts/eleven-v3";
export const MUSIC_MODEL = process.env.FAL_MUSIC_MODEL || "fal-ai/elevenlabs/music";
// UGC-style videos: a photo of the avatar plus the voice line, brought to life. OmniHuman moves the
// head, shoulders and hands with the speech (HeyGen keeps the head nearly still), so it is the
// default; HeyGen is the fallback if OmniHuman refuses a request.
export const TALK_MODEL = process.env.FAL_TALK_MODEL || "fal-ai/bytedance/omnihuman/v1.5";
const TALK_FALLBACK = "heygen/avatar-6/image-to-video";
const TALK_MOTION = "A person filming themselves on their phone, talking casually to the camera like they would to a friend. Natural, lively movement that follows the speech: the head turns, tilts and nods, the shoulders shift, an occasional hand gesture into frame, eyebrows raise on key words, a brief glance away and back, natural blinking. The hand-held phone sways slightly. Not presenting, not performing, not smiling the whole time.";

/** Each talking model names its inputs differently. */
function talkInput(model: string, imageUrl: string, audioUrl: string): Record<string, unknown> {
  if (model.includes("omnihuman")) return { image_url: imageUrl, audio_url: audioUrl, prompt: TALK_MOTION, resolution: "720p" };
  if (model.includes("heygen")) return { image_url: imageUrl, audio_url: audioUrl, motion_prompt: TALK_MOTION };
  return { image_url: imageUrl, audio_url: audioUrl, prompt: TALK_MOTION };
}
export const VIDEO_MODEL = process.env.FAL_VIDEO_MODEL || "fal-ai/kling-video/v2.1/standard/image-to-video";

export class MediaError extends Error {}

/** Turns a fal.ai failure into a sentence the owner can act on. */
export function describeFalError(e: unknown): string {
  const err = e as { status?: number; body?: { detail?: unknown }; message?: string };
  const detail = err?.body?.detail;
  const text = typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map((d) => (d as { msg?: string }).msg ?? JSON.stringify(d)).join("; ") : "";
  if (err?.status === 401) return "fal.ai rejected the API key. Check FAL_KEY in Vercel.";
  if (err?.status === 403) return `fal.ai refused the request${text ? `: ${text}` : ""}. This usually means the fal.ai account has no credit left (top up at fal.ai/dashboard/billing) or the key is wrong.`;
  if (err?.status === 404) return `fal.ai does not know the model ${IMAGE_MODEL}. Set FAL_IMAGE_MODEL in Vercel.`;
  if (err?.status === 422) return `fal.ai could not use the request${text ? `: ${text}` : ""}.`;
  if (e instanceof MediaError || (e instanceof Error && e.name === "LimitError")) return e.message;
  return `fal.ai error${err?.status ? ` ${err.status}` : ""}${text ? `: ${text}` : err?.message ? `: ${err.message}` : ""}.`;
}

// When a job finishes, fal calls the app back so the post moves on without anyone's browser open.
// Only in production, where fal can reach the app. The token keeps strangers from calling it.
async function hook(): Promise<{ webhookUrl?: string }> {
  if (process.env.VERCEL_ENV !== "production" && process.env.FAL_WEBHOOKS !== "1") return {};
  const base = (process.env.APP_URL || "https://app.buzzbite.io").replace(/\/$/, "");
  return { webhookUrl: `${base}/api/public/fal?token=${await signValue("fal")}` };
}

function setupFal() {
  if (!process.env.FAL_KEY) throw new MediaError("AI images need a fal.ai key. Add FAL_KEY in Vercel's environment variables.");
  fal.config({ credentials: process.env.FAL_KEY });
}

/**
 * Sends a job to fal.ai. When fal refuses because the account is out of credit or the key is wrong,
 * Buzzbite's own team is told straight away (once a day), since nothing can be made until it's fixed.
 */
async function submit(...args: Parameters<typeof fal.queue.submit>) {
  try {
    return await fal.queue.submit(...args);
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 401 || status === 403) await tellTeamFalIsDown(describeFalError(e));
    throw e;
  }
}

async function tellTeamFalIsDown(reason: string) {
  try {
    const { neon } = await import("@neondatabase/serverless");
    const { notifyWorkspace } = await import("./notify");
    const admins = await neon(process.env.DATABASE_URL!)`select id from workspaces where plan = 'internal'`;
    const day = new Date().toISOString().slice(0, 10);
    for (const a of admins) {
      await notifyWorkspace(a.id as string, {
        kind: "failed", dedupe: `fal-down:${day}`, link: "/admin/ops",
        title: "Photos and videos can't be made: fal.ai refused",
        body: `${reason}\n\nNo customer can get new photos, videos, voice-overs or music until this is fixed. Top up at fal.ai/dashboard/billing.`,
      });
    }
  } catch (err) {
    console.error("could not tell the team about fal.ai", err);
  }
}

/** Every paid job checks the plan's spending ceiling first. */
async function configure() {
  await assertSpendAllowed();
  setupFal();
}

/** Queues an image generation and returns fal's request id. */
export async function queueImage(prompt: string, aspect: "4:5" | "9:16" = "4:5"): Promise<{ endpoint: string; requestId: string }> {
  await configure();
  // A fresh seed every time, stated rather than left to the model.
  const res = await submit(IMAGE_MODEL, { input: { prompt, aspect_ratio: aspect, num_images: 1, seed: Math.floor(Math.random() * 2_147_483_647) }, ...(await hook()) });
  return { endpoint: IMAGE_MODEL, requestId: res.request_id };
}

/** Queues a 4:5 photo drawn from reference photos of the brand's product. */
export async function queueReferenceImage(prompt: string, referenceUrls: string[], aspect: "4:5" | "9:16" = "4:5"): Promise<{ endpoint: string; requestId: string }> {
  await configure();
  const res = await submit(REFERENCE_MODEL, {
    input: { prompt, image_urls: referenceUrls.slice(0, 4), image_size: aspect === "9:16" ? { width: 1024, height: 1824 } : { width: 1024, height: 1280 }, quality: "high", num_images: 1, output_format: "jpeg" },
    ...(await hook()),
  });
  return { endpoint: REFERENCE_MODEL, requestId: res.request_id };
}

/** Queues a 5-second clip animated from an existing image. */
/** Queues a voice-over line. */
export async function queueVoice(text: string, voice: string): Promise<{ endpoint: string; requestId: string }> {
  await configure();
  const res = await submit(VOICE_MODEL, { input: { text, voice }, ...(await hook()) });
  return { endpoint: VOICE_MODEL, requestId: res.request_id };
}

/** Queues an instrumental music bed of about `seconds`. */
export async function queueMusic(prompt: string, seconds: number): Promise<{ endpoint: string; requestId: string }> {
  await configure();
  const res = await submit(MUSIC_MODEL, { input: { prompt: `${prompt}. Instrumental only, no vocals, suitable under a voice-over.`, music_length_ms: Math.round(Math.min(60, Math.max(10, seconds)) * 1000) }, ...(await hook()) });
  return { endpoint: MUSIC_MODEL, requestId: res.request_id };
}

export async function queueVideo(prompt: string, imageUrl: string, postId?: string): Promise<{ endpoint: string; requestId: string }> {
  await assertVideoAllowed(postId); // plan limit: AI videos per month (a reel counts once)
  await configure();
  const res = await submit(VIDEO_MODEL, { input: { prompt, image_url: imageUrl, duration: "5", aspect_ratio: "9:16" }, ...(await hook()) });
  return { endpoint: VIDEO_MODEL, requestId: res.request_id };
}

// Voice cloning from a short recording (zero-shot: no training step). The first of these that fal
// offers is used; FAL_CLONE_MODEL picks one directly.
const CLONE_CANDIDATES = ["fal-ai/chatterbox/text-to-speech", "resemble-ai/chatterboxhd/text-to-speech", "fal-ai/index-tts-2/text-to-speech", "fal-ai/f5-tts", "fal-ai/dia-tts/voice-clone"];
type CloneModel = { id: string; text: string; ref: string };
let cloneModel: CloneModel | null = null;

/** Finds a voice-cloning model on fal and which fields take the text and the recording. */
async function findCloneModel(): Promise<CloneModel> {
  if (cloneModel) return cloneModel;
  const ids = process.env.FAL_CLONE_MODEL ? [process.env.FAL_CLONE_MODEL] : CLONE_CANDIDATES;
  for (const id of ids) {
    try {
      const res = await fetch(`https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!res.ok) continue;
      const doc = (await res.json()) as { components?: { schemas?: Record<string, { properties?: Record<string, unknown> }> } };
      const fields = Object.entries(doc.components?.schemas ?? {}).filter(([n]) => /input$/i.test(n)).flatMap(([, s]) => Object.keys(s.properties ?? {}));
      const text = ["text", "gen_text", "prompt", "input"].find((f) => fields.includes(f));
      const ref = ["audio_url", "ref_audio_url", "reference_audio_url", "voice_url", "speaker_audio_url", "audio_prompt_url"].find((f) => fields.includes(f));
      if (text && ref) return (cloneModel = { id, text, ref });
    } catch { /* try the next one */ }
  }
  throw new MediaError("Speaking in your own voice isn't available right now (no voice-cloning model found). Choose one of the stock voices for now.");
}

/** Queues speech in the voice of a recording (the account holder's own, with their consent). */
export async function queueClonedVoice(text: string, referenceUrl: string): Promise<{ endpoint: string; requestId: string }> {
  await configure();
  const m = await findCloneModel();
  const res = await submit(m.id, { input: { [m.text]: text, [m.ref]: referenceUrl }, ...(await hook()) });
  return { endpoint: m.id, requestId: res.request_id };
}

/** Queues a talking video: the presenter's photo speaking the voice line. */
export async function queueTalk(imageUrl: string, audioUrl: string, postId: string): Promise<{ endpoint: string; requestId: string }> {
  await assertTalkAllowed(postId); // plan limit: talking videos per month
  await configure();
  const webhook = await hook();
  try {
    const res = await submit(TALK_MODEL, { input: talkInput(TALK_MODEL, imageUrl, audioUrl), ...webhook });
    return { endpoint: TALK_MODEL, requestId: res.request_id };
  } catch (e) {
    // A refused request (unknown model, an input it won't take) falls back; no credit or a bad key doesn't.
    const status = (e as { status?: number }).status;
    if (TALK_MODEL === TALK_FALLBACK || (status !== 404 && status !== 422)) throw e;
    const res = await submit(TALK_FALLBACK, { input: talkInput(TALK_FALLBACK, imageUrl, audioUrl), ...webhook });
    return { endpoint: TALK_FALLBACK, requestId: res.request_id };
  }
}

type Outcome = { state: "pending" } | { state: "done"; url: string; contentType: string } | { state: "failed"; error: string };

/** Checks a queued job. When it has finished, copies the file into Vercel Blob (fal's URLs expire). */
export async function checkJob(endpoint: string, requestId: string, kind: "image" | "video" | "audio", brandId: string, opts: { vertical?: boolean } = {}): Promise<Outcome> {
  setupFal(); // checking on a job already paid for is never blocked
  let status;
  try {
    status = await fal.queue.status(endpoint, { requestId });
  } catch (e) {
    return { state: "failed", error: `fal.ai could not report on this job: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (status.status !== "COMPLETED") return { state: "pending" };
  let data: Record<string, unknown>;
  try {
    data = (await fal.queue.result(endpoint, { requestId })).data as Record<string, unknown>;
  } catch (e) {
    // fal puts the reason in the error's body (e.g. a safety refusal); say it in plain words.
    const why = describeFalError(e);
    const refused = /safety|content|policy|nsfw|moderat|flagged|not allowed/i.test(why + JSON.stringify((e as { body?: unknown }).body ?? ""));
    return { state: "failed", error: refused ? "The image service declined this request under its safety rules." : `The generation failed: ${why}` };
  }
  const src =
    kind === "image"
      ? (data.images as { url?: string }[] | undefined)?.[0]?.url ?? (data.image as { url?: string } | undefined)?.url
      : kind === "audio"
        ? (data.audio as { url?: string } | undefined)?.url ?? (data.audio_file as { url?: string } | undefined)?.url ?? (data.audio_url as string | undefined)
        : (data.video as { url?: string } | undefined)?.url;
  if (!src) return { state: "failed", error: "The model finished but returned no file." };
  const file = await fetch(src);
  if (!file.ok) return { state: "failed", error: "Could not download the generated file." };
  if (kind === "image") {
    // Store photos at post size as a compact JPEG: generated files are often several MB.
    const jpeg = await sharp(Buffer.from(await file.arrayBuffer()))
      .rotate()
      .resize(opts.vertical ? { width: 1080, height: 1920, fit: "cover", position: "attention" } : { width: 1080, height: 1350, fit: "cover", position: "attention" })
      .jpeg({ quality: 84, mozjpeg: true })
      .toBuffer();
    const url = await putFile(`brands/${brandId}/ai-${requestId}.jpg`, jpeg, "image/jpeg");
    return { state: "done", url, contentType: "image/jpeg" };
  }
  if (kind === "audio") {
    const type = file.headers.get("content-type") || "audio/mpeg";
    const ext = /wav/.test(type) ? "wav" : /ogg/.test(type) ? "ogg" : "mp3";
    const url = await putFile(`brands/${brandId}/ai-${requestId}.${ext}`, file.body!, type);
    return { state: "done", url, contentType: type };
  }
  const contentType = file.headers.get("content-type") || "video/mp4";
  const url = await putFile(`brands/${brandId}/ai-${requestId}.mp4`, file.body!, contentType);
  return { state: "done", url, contentType };
}
