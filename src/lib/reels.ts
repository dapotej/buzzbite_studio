import "server-only";
import { countPendingMedia, getPost, hasPendingMedia, insertMedia, listMedia, setReelPart, updatePost } from "./db";
import { LimitError, assertReelAllowed, assertTalkAllowed } from "./limits";
import { describeFalError, queueClonedVoice, queueMusic, queueReferenceImage, queueTalk, queueVideo, queueVoice } from "./media";
import { queuePhoto } from "./pipeline";
import { pickCutaways } from "./ai";
import { reelReady, type Brand, type Post, type PostSpec, type Presenter, type ReelAssets } from "./types";

// Reels: per scene a vertical photo, animated into a clip, plus a voice-over line;
// one instrumental music bed for the whole reel. Assembled into an MP4 in the browser.
export const SCENE_SECONDS = 5;
const MAX_SCENES = 4;

type Outcome = { state: "done"; url: string } | { state: "failed"; error: string } | { state: "pending" };

const sceneRole = (i: number, part: "image" | "video" | "voice") => `scene:${i}:${part}`;

/**
 * Queues whatever a reel is missing. With `previous` (the reel before a revision), a scene keeps its
 * photo and clip while its imagePrompt is unchanged, and its voice while its voice-over is unchanged.
 */
export async function startReelMedia(brand: Brand, post: Post, previous?: PostSpec): Promise<Post> {
  if (post.spec.talk) return startTalkMedia(brand, post, previous);
  const scenes = post.spec.scenes.slice(0, MAX_SCENES);
  if (!scenes.length) return (await updatePost(post.id, { status: "review", issue: "This reel has no scenes yet. Ask for a change, e.g. \"make this a reel\"." }))!;
  const old = previous?.reel ?? post.spec.reel ?? null;
  const prevScenes = previous?.scenes ?? post.spec.scenes;
  const assets: ReelAssets = {
    scenes: scenes.map((s, i) => {
      const was = old?.scenes[i];
      const p = prevScenes[i];
      const sameVisual = !!p && p.imagePrompt === s.imagePrompt && p.motionPrompt === s.motionPrompt;
      const sameVoice = !!p && p.voiceover === s.voiceover;
      return { image: sameVisual ? was?.image ?? null : null, clip: sameVisual ? was?.clip ?? null : null, voice: sameVoice ? was?.voice ?? null : null };
    }),
    music: previous && previous.music !== post.spec.music ? null : old?.music ?? null,
  };

  // A reel that still needs clips counts against the plan's reels for the month (once per reel).
  if (assets.scenes.some((a) => !a.clip)) {
    try {
      await assertReelAllowed(post.id);
    } catch (e) {
      if (e instanceof LimitError) return (await updatePost(post.id, { spec: { ...post.spec, reel: assets }, status: "review", issue: e.message }))!;
      throw e;
    }
  }

  const problems: string[] = [];
  let queued = 0;
  const queue = async (role: string, kind: "image" | "video" | "audio", description: string, start: () => Promise<{ endpoint: string; requestId: string }>) => {
    try {
      const job = await start();
      await insertMedia({ brand_id: brand.id, post_id: post.id, role, kind, status: "pending", source: "ai", url: null, description: description.slice(0, 300), fal_endpoint: job.endpoint, fal_request_id: job.requestId });
      queued++;
    } catch (e) {
      problems.push(describeFalError(e));
    }
  };
  for (const [i, s] of scenes.entries()) {
    const a = assets.scenes[i];
    if (!a.image) await queue(sceneRole(i, "image"), "image", s.imagePrompt, () => queuePhoto(brand, s.imagePrompt, post.spec.showsProduct, "9:16"));
    else if (!a.clip) await queue(sceneRole(i, "video"), "video", `${s.imagePrompt} (animated)`, () => queueVideo(s.motionPrompt || "Slow, subtle camera push-in with natural movement.", a.image!, post.id));
    if (!a.voice) await queue(sceneRole(i, "voice"), "audio", s.voiceover, () => queueVoice(s.voiceover, brand.settings.voice));
  }
  if (!assets.music && post.spec.music.trim()) await queue("music", "audio", post.spec.music, () => queueMusic(post.spec.music, scenes.length * SCENE_SECONDS + 3));

  const spec = { ...post.spec, reel: assets };
  if (queued) return (await updatePost(post.id, { spec, status: "making", issue: problems[0] ?? null }))!;
  return (await updatePost(post.id, { spec, status: "review", issue: problems[0] ?? (reelReady(spec) ? null : "Some parts of this reel are missing. Try again.") }))!;
}

/** Stores a finished reel part, queues the clip once a scene's photo is ready, and moves the reel to review when it is complete. */
export async function advanceReelMedia(brand: Brand, post: Post, role: string, out: Outcome): Promise<void> {
  if (out.state === "pending") return;
  if (post.spec.talk) return advanceTalkMedia(post, role, out);
  const fresh = (await getPost(post.id)) ?? post;
  const assets: ReelAssets = fresh.spec.reel ?? { scenes: fresh.spec.scenes.map(() => ({ image: null, clip: null, voice: null })), music: null };
  let issue: string | null = fresh.issue;

  if (role === "music") {
    if (out.state === "done") assets.music = out.url;
    else issue = issue ?? `The music could not be made (${out.error}). The reel works without it.`;
  } else {
    const [, n, part] = role.split(":");
    const i = Number(n);
    const scene = assets.scenes[i];
    const s = fresh.spec.scenes[i];
    if (!scene || !s) return;
    if (out.state === "failed") {
      issue = `Scene ${i + 1}'s ${part === "voice" ? "voice-over" : part === "video" ? "clip" : "photo"} could not be made: ${out.error}`;
    } else if (part === "image") {
      scene.image = out.url;
      try {
        const job = await queueVideo(s.motionPrompt || "Slow, subtle camera push-in with natural movement.", out.url, post.id);
        await insertMedia({ brand_id: brand.id, post_id: post.id, role: sceneRole(i, "video"), kind: "video", status: "pending", source: "ai", url: null, description: `${s.imagePrompt} (animated)`.slice(0, 300), fal_endpoint: job.endpoint, fal_request_id: job.requestId });
      } catch (e) {
        issue = `Scene ${i + 1}'s clip could not be started. ${describeFalError(e)}`;
      }
    } else if (part === "video") scene.clip = out.url;
    else if (part === "voice") scene.voice = out.url;
  }

  // Save just this part, then read the reel back: two parts finishing together can't overwrite each other.
  if (out.state === "done") {
    if (role === "music") await setReelPart(post.id, "music", out.url);
    else {
      const [, n, part] = role.split(":");
      await setReelPart(post.id, { scene: Number(n), key: part === "video" ? "clip" : (part as "image" | "voice") }, out.url);
    }
  }
  const latest = (await getPost(post.id)) ?? fresh;
  const spec = latest.spec.reel ? latest.spec : { ...fresh.spec, reel: assets };
  const ready = reelReady(spec); // every scene has its clip and voice; only music can still be pending
  const pending = await countPendingMedia(post.id);
  const finished = ready || pending === 0;
  await updatePost(post.id, {
    // The reel's parts are already saved one by one above; only write the whole spec for an old reel without them.
    ...(latest.spec.reel ? {} : { spec }),
    issue: ready ? (issue?.startsWith("The music") ? issue : null) : issue,
    status: latest.status === "making" && finished ? "review" : latest.status,
  });
}

// ---------- Talking videos ----------
// A talking video (shown to people as a "UGC-style video") is a one-scene reel: the brand's AI
// presenter, filming themselves on a phone, speaks the script; HeyGen lip-syncs the photo to the
// voice line. The reel player cuts it like a creator would: jump cuts, cut-aways to the brand's
// photos and plain captions. The AI disclosure goes in the caption (and TikTok's AI label).

/** The avatar for a UGC-style video: the one chosen for it, else the first one in the Brand kit. */
export const presenterFor = (brand: Brand, spec?: PostSpec): Presenter | null =>
  brand.presenters.find((x) => x.id === spec?.presenterId) ?? brand.presenters[0] ?? null;

// Outfits to rotate through when the script's setting doesn't say what the presenter wears.
const OUTFITS = [
  "a smart-casual blazer over a plain tee", "a soft knit jumper", "a crisp white shirt", "a denim jacket over a simple top",
  "a patterned shirt", "a plain polo shirt", "a relaxed hoodie", "a linen shirt", "a fitted turtleneck", "a casual cardigan",
];
const outfitFor = (seed: string) => OUTFITS[[...seed].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % OUTFITS.length];

/**
 * Photos to cut away to while the presenter talks, as a person editing their own video would:
 * from the brand's product photos and its own uploads, Claude picks the ones that show what the
 * script talks about. If that fails, product photos then uploads, rotated by post.
 */
async function brollFor(brand: Brand, post: Post): Promise<string[]> {
  const uploads = (await listMedia(brand.id)).filter((m) => m.kind === "image" && m.source === "upload" && m.status === "ready" && m.url && m.role !== "presenter:look");
  const photos = [
    ...brand.settings.references.map((r) => ({ url: r.url, note: r.note ? `product photo: ${r.note}` : "product photo" })),
    ...uploads.map((m) => ({ url: m.url!, note: m.description ?? "" })),
  ].filter((x, i, all) => all.findIndex((y) => y.url === x.url) === i).slice(0, 12);
  if (photos.length <= 2) return photos.map((x) => x.url);
  const script = post.spec.scenes[0]?.voiceover ?? "";
  try {
    return (await pickCutaways(brand.profile, script, photos, 2)).map((i) => photos[i].url);
  } catch (e) {
    console.error("pick cut-aways failed:", e instanceof Error ? e.message : e);
    const n = [...post.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 3);
    return [photos[n % photos.length], photos[(n + 1) % photos.length]].map((x) => x.url);
  }
}

/**
 * The opening frame of a UGC-style video: the presenter (from their reference photos) filming
 * themselves on a phone in an ordinary, real place. Real-looking means imperfect: off-centre,
 * window light, everyday clutter, unretouched skin.
 */
function framePrompt(p: Presenter, setting: string, product: boolean, notes: string[], seed: string): string {
  const saysClothes = /\b(wear|wears|wearing|dressed|outfit|shirt|jumper|sweater|jacket|blazer|dress|top|hoodie|suit)\b/i.test(setting);
  return [
    "A vertical 9:16 still from a casual video a person is filming of themselves on their phone's front camera, held at arm's length slightly above eye level: a little off-centre and not perfectly level, with the slight wide-angle look of a phone selfie camera.",
    p.kind === "self"
      ? `The person is exactly the person in the ${p.photos && p.photos.length > 1 ? "first two reference photos" : "first reference photo"}: the same face, hair, skin tone, age and build. Keep their likeness faithful.`
      : `The person is exactly the person in the first reference photo: the same face, hair, skin tone, age and build (${p.description}).`,
    `Setting and action: ${setting || "a bright, tidy place that suits the brand"}.`,
    "Only their face, hair and build come from the reference photos: their clothes are different, as described here" + (saysClothes ? "." : `: they wear ${outfitFor(seed)}.`),
    "An ordinary, real, lived-in place, not a studio and not staged: everyday things in the background, a little untidy.",
    "They look into the lens, relaxed and mid-sentence as if talking to a friend, not posing and not a big smile; head and shoulders in frame, face in the upper half.",
    "Unretouched: real skin texture with pores and small imperfections, a few flyaway hairs, no makeup glow. Uneven natural light from a window or daylight with soft shadows, slight phone-camera softness and grain, ordinary colours (not cinematic, not colour graded). Their mouth and face are fully visible and unobstructed.",
    product ? `If they hold or show the product, it must match the other reference photo${notes.length > 1 ? "s" : ""} exactly: identical shape, materials, proportions, colour and every detail.${notes.length ? ` ${notes.join(" ")}` : ""}` : "",
    "No text, labels, logos or graphics anywhere in the image.",
  ].filter(Boolean).join(" ");
}

async function startTalkMedia(brand: Brand, post: Post, previous?: PostSpec): Promise<Post> {
  const p = presenterFor(brand, post.spec);
  if (!p) return (await updatePost(post.id, { status: "review", issue: "UGC-style videos need an avatar. Add one in the Brand kit (Avatars), then press Try again." }))!;
  const scene = post.spec.scenes[0];
  if (!scene?.voiceover.trim()) return (await updatePost(post.id, { status: "review", issue: "This UGC-style video has no script yet. Ask for a change, e.g. \"write the script\"." }))!;
  const oldReel = previous?.reel ?? post.spec.reel;
  const was = oldReel?.scenes[0];
  const prev = (previous ?? post.spec).scenes[0];
  // The frame and voice belong to one avatar: made with another one (or unknown when the brand
  // has several), they are made again.
  const samePerson = oldReel?.presenter ? oldReel.presenter === p.id : brand.presenters.length <= 1;
  const sameFrame = samePerson && !!prev && prev.imagePrompt === scene.imagePrompt;
  const sameVoice = samePerson && !!prev && prev.voiceover === scene.voiceover;
  const assets: ReelAssets = {
    scenes: [{ image: sameFrame ? was?.image ?? null : null, voice: sameVoice ? was?.voice ?? null : null, clip: sameFrame && sameVoice ? was?.clip ?? null : null }],
    music: null,
    broll: await brollFor(brand, post),
    presenter: p.id,
  };
  const spec = { ...post.spec, scenes: [scene], music: "", reel: assets };
  if (assets.scenes[0].clip) return (await updatePost(post.id, { spec, status: "review", issue: null }))!;

  try {
    await assertTalkAllowed(post.id);
  } catch (e) {
    if (e instanceof LimitError) return (await updatePost(post.id, { spec, status: "review", issue: e.message }))!;
    throw e;
  }
  const a = assets.scenes[0];
  try {
    if (!a.image) {
      const refs = post.spec.showsProduct ? brand.settings.references : [];
      const job = await queueReferenceImage(framePrompt(p, scene.imagePrompt, refs.length > 0, refs.map((r) => r.note).filter(Boolean), post.id), [...(p.photos?.length ? p.photos.slice(0, 2) : [p.image]), ...refs.map((r) => r.url)].slice(0, 4), "9:16");
      await insertMedia({ brand_id: brand.id, post_id: post.id, role: "scene:0:image", kind: "image", status: "pending", source: "ai", url: null, description: scene.imagePrompt.slice(0, 300), fal_endpoint: job.endpoint, fal_request_id: job.requestId });
    }
    if (!a.voice) {
      const job = p.voiceRef ? await queueClonedVoice(scene.voiceover, p.voiceRef) : await queueVoice(scene.voiceover, p.voice);
      await insertMedia({ brand_id: brand.id, post_id: post.id, role: "scene:0:voice", kind: "audio", status: "pending", source: "ai", url: null, description: scene.voiceover.slice(0, 300), fal_endpoint: job.endpoint, fal_request_id: job.requestId });
    }
    if (a.image && a.voice) await startTalk(post.id, a.image, a.voice);
    return (await updatePost(post.id, { spec, status: "making", issue: null }))!;
  } catch (e) {
    return (await updatePost(post.id, { spec, status: "review", issue: describeFalError(e) }))!;
  }
}

/**
 * Sends the frame and the voice line to the talking-face model, unless that job is already running.
 * A finished clip from an earlier frame or script doesn't count: the post needs a new one.
 */
async function startTalk(postId: string, image: string, voice: string): Promise<void> {
  if (await hasPendingMedia(postId, "scene:0:video")) return;
  const post = await getPost(postId);
  if (!post) return;
  const job = await queueTalk(image, voice, postId);
  await insertMedia({ brand_id: post.brand_id, post_id: postId, role: "scene:0:video", kind: "video", status: "pending", source: "ai", url: null, description: "Talking video", fal_endpoint: job.endpoint, fal_request_id: job.requestId });
}

async function advanceTalkMedia(post: Post, role: string, out: Outcome): Promise<void> {
  const part = role.split(":")[2] as "image" | "voice" | "video";
  if (out.state === "failed") {
    await updatePost(post.id, { status: "review", issue: `The video's ${part === "image" ? "opening frame" : part === "voice" ? "voice line" : "video"} could not be made: ${out.error}` });
    return;
  }
  if (out.state !== "done") return;
  await setReelPart(post.id, { scene: 0, key: part === "video" ? "clip" : part }, out.url);
  const latest = (await getPost(post.id)) ?? post;
  const a = latest.spec.reel?.scenes[0];
  if (part !== "video" && a?.image && a.voice && !a.clip) {
    try {
      await startTalk(post.id, a.image, a.voice);
    } catch (e) {
      await updatePost(post.id, { status: "review", issue: `The UGC-style video could not be started: ${describeFalError(e)}` });
    }
    return;
  }
  if (part === "video") await updatePost(post.id, { status: latest.status === "making" ? "review" : latest.status, issue: null });
}
