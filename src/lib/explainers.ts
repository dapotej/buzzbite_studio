import "server-only";
import { after } from "next/server";
import { drawExplainerScene } from "./ai";
import { countPendingMedia, getPost, insertMedia, setExplainerAudio, setExplainerMusic, setExplainerScenes, updatePost } from "./db";
import { VOICE_MODEL, describeFalError, queueMusic, queueVoice } from "./media";
import { explainerReady, videoStyleFor, type Brand, type Post, type PostSpec } from "./types";

// Explainers: animated cards, numbers and drawn product screens over a voice-over. The only paid part
// is one voice line per beat; the animation is drawn and recorded to MP4 in the browser.
const MAX_BEATS = 10;
const beatRole = (i: number) => `beat:${i}:voice`;

/** Queues the voice lines an explainer is missing; with `previous`, a beat keeps its voice while its words are unchanged. */
export async function startExplainerMedia(brand: Brand, post: Post, previous?: PostSpec): Promise<Post> {
  const beats = post.spec.explainer.beats.slice(0, MAX_BEATS);
  if (!beats.length) return (await updatePost(post.id, { status: "review", issue: "This explainer has no script yet. Ask for a change, e.g. \"make this an explainer\"." }))!;
  const oldBeats = previous?.explainer?.beats ?? post.spec.explainer.beats;
  const oldAudio = previous?.explainerAudio ?? post.spec.explainerAudio ?? [];
  const audio = beats.map((b, i) => (oldBeats[i]?.voiceover === b.voiceover ? oldAudio[i] ?? null : null));
  const music = previous?.explainerMusic ?? post.spec.explainerMusic ?? null;
  // A beat keeps its illustration while its line is unchanged.
  const oldScenes = previous?.explainerScenes ?? post.spec.explainerScenes ?? [];
  const scenes = beats.map((b) => oldScenes.find((x) => x?.say === b.voiceover) ?? null);
  const spec: PostSpec = { ...post.spec, explainer: { ...post.spec.explainer, beats }, explainerAudio: audio, explainerMusic: music, explainerScenes: scenes };
  // The illustrations are drawn after the response, while the voices are made; until they land the
  // video shows the style's built-in cards.
  if (scenes.some((x) => !x)) {
    try { after(() => drawScenes(brand, post.id)); }
    catch { void drawScenes(brand, post.id).catch((e) => console.error("explainer scenes failed:", e)); } // outside a request (e.g. in a background job)
  }

  const problems: string[] = [];
  let queued = 0;
  for (const [i, b] of beats.entries()) {
    if (audio[i]) continue;
    try {
      // ElevenLabs v3 takes delivery tags: an upbeat read suits short explainers.
      const job = await queueVoice(VOICE_MODEL.includes("v3") ? `[cheerfully] ${b.voiceover}` : b.voiceover, brand.settings.voice);
      await insertMedia({ brand_id: brand.id, post_id: post.id, role: beatRole(i), kind: "audio", status: "pending", source: "ai", url: null, description: b.voiceover.slice(0, 300), fal_endpoint: job.endpoint, fal_request_id: job.requestId });
      queued++;
    } catch (e) {
      problems.push(describeFalError(e));
    }
  }
  // A light music bed under the voice, made once per explainer (it isn't remade on edits).
  if (!music) {
    const words = beats.reduce((n, b) => n + b.voiceover.split(/\s+/).length, 0);
    try {
      const job = await queueMusic(post.spec.music.trim() || `Light, upbeat, modern instrumental for a short product explainer that suits this brand (${brand.profile.voice.traits.join(", ")}). Steady tempo, warm and positive, unobtrusive`, words * 0.4 + 6);
      await insertMedia({ brand_id: brand.id, post_id: post.id, role: "explainer:music", kind: "audio", status: "pending", source: "ai", url: null, description: "Explainer music", fal_endpoint: job.endpoint, fal_request_id: job.requestId });
      queued++;
    } catch (e) {
      console.error("explainer music failed:", describeFalError(e));
    }
  }
  if (queued) return (await updatePost(post.id, { spec, status: "making", issue: problems[0] ?? null }))!;
  return (await updatePost(post.id, { spec, status: "review", issue: problems[0] ?? (explainerReady(spec) ? null : "Some voice lines are missing. Try again.") }))!;
}

/** Draws the missing scene illustrations of an explainer (a few at a time) and saves them. */
export async function drawScenes(brand: Brand, postId: string): Promise<void> {
  const post = await getPost(postId);
  if (!post || post.spec.template !== "explainer") return;
  const beats = post.spec.explainer.beats;
  const style = videoStyleFor(brand.profile.look);
  const scenes = beats.map((b) => (post.spec.explainerScenes ?? []).find((x) => x?.say === b.voiceover) ?? null);
  const todo = beats.map((_, i) => i).filter((i) => !scenes[i] && (beats[i].visual || "").trim().toLowerCase() !== "cta");
  for (let k = 0; k < todo.length; k += 4) {
    await Promise.all(todo.slice(k, k + 4).map(async (i) => {
      try {
        const svg = cleanSvg(await drawExplainerScene(brand.profile, style, post.spec.explainer, i));
        if (svg) scenes[i] = { say: beats[i].voiceover, svg };
      } catch (e) {
        console.error("explainer scene failed:", e instanceof Error ? e.message : e);
      }
    }));
  }
  // Only save if the script hasn't changed while drawing.
  const latest = await getPost(postId);
  if (!latest || latest.spec.explainer.beats.map((b) => b.voiceover).join("|") !== beats.map((b) => b.voiceover).join("|")) return;
  await setExplainerScenes(postId, scenes);
}

/**
 * Keeps an SVG to plain drawing: no scripts, event handlers, foreign content, embedded images or
 * outside links. (It is only ever drawn as an image, where none of these would run, but it is
 * stored and so kept clean.)
 */
export function cleanSvg(svg: string): string | null {
  let s = svg.trim().replace(/^```(?:svg|xml)?\s*|```$/g, "").trim();
  const start = s.indexOf("<svg"), end = s.lastIndexOf("</svg>");
  if (start < 0 || end < 0 || s.length > 40000) return null;
  s = s.slice(start, end + 6)
    .replace(/<script[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, "")
    .replace(/<(image|iframe|embed|object|a|use)\b[^>]*\/?>(?:[\s\S]*?<\/\1\s*>)?/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, "")
    .replace(/\s(?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*')/gi, "")
    .replace(/@import[^;]*;?/gi, "")
    .replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, "none");
  return /data-step/.test(s) ? s : null;
}

type Outcome = { state: "done"; url: string } | { state: "failed"; error: string } | { state: "pending" };

/** Saves a finished voice line; the explainer moves to review once nothing is still being made. */
export async function advanceExplainerMedia(post: Post, role: string, out: Outcome): Promise<void> {
  if (role === "explainer:music") {
    if (out.state === "done") await setExplainerMusic(post.id, out.url);
  } else if (out.state === "done") await setExplainerAudio(post.id, Number(role.split(":")[1]), out.url);
  const latest = (await getPost(post.id)) ?? post;
  const ready = explainerReady(latest.spec);
  const pending = await countPendingMedia(post.id);
  const issue = out.state === "failed" && role !== "explainer:music" ? `A voice line could not be made: ${out.error}` : latest.issue;
  await updatePost(post.id, {
    issue: ready ? null : issue,
    status: latest.status === "making" && (ready || pending === 0) ? "review" : latest.status,
  });
}
