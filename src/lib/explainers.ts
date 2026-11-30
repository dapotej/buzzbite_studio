import "server-only";
import { countPendingMedia, getPost, insertMedia, setExplainerAudio, updatePost } from "./db";
import { describeFalError, queueVoice } from "./media";
import { explainerReady, type Brand, type Post, type PostSpec } from "./types";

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
  const spec: PostSpec = { ...post.spec, explainer: { ...post.spec.explainer, beats }, explainerAudio: audio };

  const problems: string[] = [];
  let queued = 0;
  for (const [i, b] of beats.entries()) {
    if (audio[i]) continue;
    try {
      const job = await queueVoice(b.voiceover, brand.settings.voice);
      await insertMedia({ brand_id: brand.id, post_id: post.id, role: beatRole(i), kind: "audio", status: "pending", source: "ai", url: null, description: b.voiceover.slice(0, 300), fal_endpoint: job.endpoint, fal_request_id: job.requestId });
      queued++;
    } catch (e) {
      problems.push(describeFalError(e));
    }
  }
  if (queued) return (await updatePost(post.id, { spec, status: "making", issue: problems[0] ?? null }))!;
  return (await updatePost(post.id, { spec, status: "review", issue: problems[0] ?? (explainerReady(spec) ? null : "Some voice lines are missing. Try again.") }))!;
}

type Outcome = { state: "done"; url: string } | { state: "failed"; error: string } | { state: "pending" };

/** Saves a finished voice line; the explainer moves to review once nothing is still being made. */
export async function advanceExplainerMedia(post: Post, role: string, out: Outcome): Promise<void> {
  const beat = Number(role.split(":")[1]);
  if (out.state === "done") await setExplainerAudio(post.id, beat, out.url);
  const latest = (await getPost(post.id)) ?? post;
  const ready = explainerReady(latest.spec);
  const pending = await countPendingMedia(post.id);
  const issue = out.state === "failed" ? `A voice line could not be made: ${out.error}` : latest.issue;
  await updatePost(post.id, {
    issue: ready ? null : issue,
    status: latest.status === "making" && (ready || pending === 0) ? "review" : latest.status,
  });
}
