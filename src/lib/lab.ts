import "server-only";
import { fal } from "@fal-ai/client";
import { put } from "@vercel/blob";
import { neon } from "@neondatabase/serverless";
import { checkJob, queueImage, queueVoice } from "./media";

// Model lab (internal only): finds fal.ai's talking-face models, then runs one presenter photo and
// one voice line through the ones picked, so we can compare lip-sync, realism, speed and price.

const sql = () => neon(process.env.DATABASE_URL!);
const KEY = () => process.env.FAL_KEY ?? "";

/** Talking-face models to look for (ids are checked against fal; unknown ones are reported missing). */
export const CANDIDATES = [
  "fal-ai/kling-video/ai-avatar/v2/standard", "fal-ai/kling-video/ai-avatar/v2/pro", "fal-ai/kling-video/v1/standard/ai-avatar", "fal-ai/kling-video/v1/pro/ai-avatar",
  "fal-ai/bytedance/omnihuman", "fal-ai/bytedance/omnihuman/v1.5",
  "veed/fabric-1.0", "veed/fabric-1.0/fast",
  "fal-ai/infinitalk", "fal-ai/infinitalk/single-text",
  "fal-ai/wan/v2.2-14b/speech-to-video", "fal-ai/wan-s2v",
  "fal-ai/sync-lipsync/v2", "fal-ai/hedra/character-3", "creatify/aurora", "fal-ai/multitalk",
];

export type LabModel = { id: string; exists: boolean; title?: string; image?: string; audio?: string; prompt?: string; required: string[]; fields: string[]; price?: string; note?: string };
export type LabJob = { model: string; requestId?: string; state: "queued" | "done" | "failed"; url?: string; error?: string; startedAt: string; finishedAt?: string; seconds?: number; price?: string };
export type LabRun = {
  id: string; created_at: string; kind: "models" | "test" | "voice";
  state: {
    models?: LabModel[]; found?: { id: string; title: string; category?: string }[]; searchNote?: string;
    stage?: "assets" | "videos" | "done"; script?: string; imagePrompt?: string;
    image?: { endpoint: string; requestId: string; url?: string; error?: string };
    voice?: { endpoint: string; requestId: string; url?: string; error?: string };
    jobs?: LabJob[]; picked?: string[]; reference?: string; missing?: string[];
  };
};

async function ensureTable() {
  await sql()`create table if not exists lab_runs (id uuid primary key default gen_random_uuid(), kind text not null, state jsonb not null, created_at timestamptz not null default now())`;
}
export async function listRuns(): Promise<LabRun[]> {
  await ensureTable();
  return (await sql()`select * from lab_runs order by created_at desc limit 10`).map((r) => ({ id: r.id as string, kind: r.kind as LabRun["kind"], state: r.state as LabRun["state"], created_at: new Date(r.created_at as string).toISOString() }));
}
async function save(id: string, state: LabRun["state"]) {
  await sql()`update lab_runs set state = ${JSON.stringify(state)}::jsonb where id = ${id}`;
}

type Schema = { properties?: Record<string, { type?: string; description?: string; enum?: unknown[]; default?: unknown; allOf?: { $ref?: string }[] }>; required?: string[] };

/** The model's input fields, from fal's per-model OpenAPI document. */
async function inputSchema(id: string): Promise<{ title?: string; schema: Schema } | null> {
  const res = await fetch(`https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=${encodeURIComponent(id)}`, { cache: "no-store" });
  if (!res.ok) return null;
  const doc = (await res.json().catch(() => null)) as { info?: { title?: string }; components?: { schemas?: Record<string, Schema> }; paths?: Record<string, { post?: { requestBody?: { content?: Record<string, { schema?: { $ref?: string } }> } } }> } | null;
  if (!doc?.components?.schemas) return null;
  const post = Object.values(doc.paths ?? {}).find((p) => p.post?.requestBody)?.post;
  const ref = post?.requestBody?.content?.["application/json"]?.schema?.$ref?.split("/").pop();
  const schema = (ref && doc.components.schemas[ref]) || Object.entries(doc.components.schemas).find(([n]) => /input$/i.test(n))?.[1];
  return schema ? { title: doc.info?.title, schema } : null;
}

/**
 * Values for required settings the lab doesn't set itself (e.g. resolution): the model's default,
 * else 720p when offered, else the first allowed value.
 */
async function requiredFill(id: string, set: string[]): Promise<Record<string, unknown>> {
  const s = await inputSchema(id).catch(() => null);
  const fill: Record<string, unknown> = {};
  for (const f of s?.schema.required ?? []) {
    if (set.includes(f)) continue;
    const p = s?.schema.properties?.[f];
    if (p?.default !== undefined) fill[f] = p.default;
    else if (p?.enum?.length) fill[f] = p.enum.includes("720p") ? "720p" : p.enum[0];
    else if (/resolution/.test(f)) fill[f] = "720p";
  }
  return fill;
}

let priceNote = "";
/** Prices from fal's platform API (needs the key). */
async function prices(ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  try {
    const q = ids.map((id) => `endpoint_id=${encodeURIComponent(id)}`).join("&");
    const res = await fetch(`https://api.fal.ai/v1/models/pricing?${q}`, { headers: { Authorization: `Key ${KEY()}` }, cache: "no-store" });
    const text = await res.text();
    const data = (() => { try { return JSON.parse(text); } catch { return {}; } })() as { prices?: { endpoint_id: string; unit_price: number; unit: string; currency: string }[] };
    for (const p of data.prices ?? []) out[p.endpoint_id] = `${p.unit_price} ${p.currency} per ${p.unit}`;
    if (!Object.keys(out).length) priceNote = `Price lookup returned ${res.status}: ${text.slice(0, 200)}`;
  } catch (e) { priceNote = `Price lookup failed: ${e instanceof Error ? e.message : e}`; }
  return out;
}

/** fal's own model search, to catch models newer than the list above. */
async function search(): Promise<{ found: { id: string; title: string; category?: string }[]; note?: string }> {
  const found = new Map<string, { id: string; title: string; category?: string }>();
  let note: string | undefined;
  for (const q of ["avatar", "lipsync", "talking", "speech to video", "lip sync"]) {
    try {
      const res = await fetch(`https://api.fal.ai/v1/models?q=${encodeURIComponent(q)}&limit=40`, { headers: { Authorization: `Key ${KEY()}` }, cache: "no-store" });
      if (!res.ok) { note = `Model search returned ${res.status}.`; continue; }
      const data = (await res.json().catch(() => ({}))) as { models?: { endpoint_id: string; metadata?: { display_name?: string; category?: string } }[] };
      for (const m of data.models ?? []) found.set(m.endpoint_id, { id: m.endpoint_id, title: m.metadata?.display_name ?? m.endpoint_id, category: m.metadata?.category });
    } catch (e) { note = `Model search failed: ${e instanceof Error ? e.message : e}`; }
  }
  return { found: [...found.values()], note };
}

const pick = (fields: string[], re: RegExp) => fields.find((f) => re.test(f));

/** Checks which talking-face models exist on fal, and how to call them. */
export async function checkModels(): Promise<LabRun> {
  await ensureTable();
  const { found, note } = await search();
  const extra = found.filter((f) => /avatar|lip|talk|speech-to-video|s2v|omnihuman|fabric|infinitalk|hedra/i.test(f.id)).map((f) => f.id);
  const ids = [...new Set([...CANDIDATES, ...extra])];
  const priced = await prices(ids);
  const models: LabModel[] = [];
  for (const id of ids) {
    const s = await inputSchema(id).catch(() => null);
    if (!s) { models.push({ id, exists: false, required: [], fields: [] }); continue; }
    const fields = Object.keys(s.schema.properties ?? {});
    models.push({
      id, exists: true, title: s.title, fields, required: s.schema.required ?? [],
      image: pick(fields, /^(image_url|image|face_image_url|reference_image_url|input_image_url|avatar_image_url|start_image_url)$/) ?? pick(fields, /image/),
      audio: pick(fields, /^(audio_url|audio|speech_url|input_audio_url|driving_audio_url)$/) ?? pick(fields, /audio/),
      prompt: pick(fields, /^prompt$/),
      price: priced[id],
      note: fields.some((f) => /video_url/.test(f)) && !fields.some((f) => /image/.test(f)) ? "Needs a video, not a photo (lip-sync onto footage)." : undefined,
    });
  }
  const searchNote = [note, priceNote].filter(Boolean).join(" ") || undefined;
  const [row] = await sql()`insert into lab_runs (kind, state) values ('models', ${JSON.stringify({ models, found, searchNote })}::jsonb) returning *`;
  return { id: row.id as string, kind: "models", state: row.state as LabRun["state"], created_at: new Date(row.created_at as string).toISOString() };
}

const SCRIPT = "Here's the thing about social media. You know you should post every week, but who has the time? Buzzbite plans your posts, makes them in your brand's style, and posts them for you. You just approve. Try it free for fourteen days.";
const IMAGE_PROMPT = "A vertical selfie-style frame from a creator video, shot on a phone front camera with a slight wide-angle lens look. A fictional friendly woman in her early thirties, a small business owner, films herself in a bright, tidy home office: a plant, a shelf of folders and a window with soft daylight behind her. She looks straight into the lens with a warm, natural expression as if mid-sentence, head and shoulders in frame, face centred in the upper half. Natural skin texture, casual everyday look, realistic smartphone video quality. Her mouth and face are fully visible and unobstructed. No text, logos or graphics anywhere.";

/** Starts a test: one presenter photo and one voice line, then each picked model. */
export async function startTest(picked: string[], voice = "Rachel"): Promise<string> {
  await ensureTable();
  const [img, vox] = await Promise.all([queueImage(IMAGE_PROMPT, "9:16"), queueVoice(SCRIPT, voice)]);
  const state: LabRun["state"] = { stage: "assets", script: SCRIPT, imagePrompt: IMAGE_PROMPT, image: img, voice: vox, picked, jobs: [] };
  const [row] = await sql()`insert into lab_runs (kind, state) values ('test', ${JSON.stringify(state)}::jsonb) returning id`;
  return row.id as string;
}

/** Moves a test on: waits for the photo and voice, submits to each model, collects the videos. */
export async function advanceTest(id: string): Promise<void> {
  const [row] = await sql()`select * from lab_runs where id = ${id}`;
  if (!row) return;
  const state = row.state as LabRun["state"];
  if (state.stage === "done") return;
  fal.config({ credentials: KEY() });
  if (state.stage === "assets") {
    for (const [key, kind] of [["image", "image"], ["voice", "audio"]] as const) {
      const a = state[key];
      if (!a || a.url || a.error) continue;
      const out = await checkJob(a.endpoint, a.requestId, kind, "lab", { vertical: true });
      if (out.state === "done") a.url = out.url;
      if (out.state === "failed") a.error = out.error;
    }
    if (state.image?.error || state.voice?.error) { state.stage = "done"; await save(id, state); return; }
    if (state.image?.url && state.voice?.url) {
      const models = ((await listRuns()).find((r) => r.kind === "models")?.state.models ?? []).filter((m) => state.picked?.includes(m.id) && m.exists);
      state.jobs = [];
      for (const m of models) {
        const job: LabJob = { model: m.id, state: "queued", startedAt: new Date().toISOString(), price: m.price };
        try {
          if (!m.image || !m.audio) throw new Error(`Couldn't tell which fields take the photo and audio (fields: ${m.fields.join(", ")}).`);
          job.requestId = await submitTo(m, state.image.url, state.voice.url);
        } catch (e) {
          job.state = "failed";
          job.error = describe(e);
        }
        state.jobs.push(job);
      }
      state.stage = "videos";
    }
    await save(id, state);
    return;
  }
  for (const job of state.jobs ?? []) {
    if (job.state !== "queued" || !job.requestId) continue;
    try {
      const st = await fal.queue.status(job.model, { requestId: job.requestId });
      if (st.status !== "COMPLETED") continue;
      const { data } = await fal.queue.result(job.model, { requestId: job.requestId });
      const src = (data as { video?: { url?: string } }).video?.url;
      if (!src) throw new Error(`Finished but returned no video: ${JSON.stringify(data).slice(0, 200)}`);
      const file = await fetch(src);
      const blob = await put(`lab/${job.model.replace(/\W+/g, "-")}-${job.requestId}.mp4`, file.body!, { access: "public", contentType: "video/mp4", addRandomSuffix: true });
      job.url = blob.url;
      job.state = "done";
    } catch (e) {
      job.state = "failed";
      job.error = describe(e);
    }
    job.finishedAt = new Date().toISOString();
    job.seconds = Math.round((Date.parse(job.finishedAt) - Date.parse(job.startedAt)) / 1000);
  }
  if ((state.jobs ?? []).every((j) => j.state !== "queued")) state.stage = "done";
  await save(id, state);
}

async function submitTo(m: LabModel, image: string, audio: string): Promise<string> {
  if (!m.image || !m.audio) throw new Error(`Couldn't tell which fields take the photo and audio (fields: ${m.fields.join(", ")}).`);
  const input: Record<string, unknown> = { [m.image]: image, [m.audio]: audio };
  if (m.prompt) input[m.prompt] = "A person talking naturally to the camera, selfie style, subtle natural head movement and expressions.";
  Object.assign(input, await requiredFill(m.id, Object.keys(input)));
  const res = await fal.queue.submit(m.id, { input });
  return res.request_id;
}

/** Sends the same photo and voice to one model again. */
export async function retryJob(id: string, model: string): Promise<void> {
  const [row] = await sql()`select * from lab_runs where id = ${id}`;
  if (!row) return;
  const state = row.state as LabRun["state"];
  const m = ((await listRuns()).find((r) => r.kind === "models")?.state.models ?? []).find((x) => x.id === model);
  if (!m || !state.image?.url || !state.voice?.url) return;
  fal.config({ credentials: KEY() });
  const job: LabJob = { model, state: "queued", startedAt: new Date().toISOString(), price: m.price };
  try {
    job.requestId = await submitTo(m, state.image.url, state.voice.url);
  } catch (e) {
    job.state = "failed";
    job.error = describe(e);
  }
  state.jobs = [...(state.jobs ?? []).filter((j) => j.model !== model), job];
  if (job.state === "queued") state.stage = "videos";
  await save(id, state);
}

function describe(e: unknown): string {
  const err = e as { status?: number; body?: { detail?: unknown }; message?: string };
  const d = err.body?.detail;
  return `${err.status ?? ""} ${typeof d === "string" ? d : d ? JSON.stringify(d).slice(0, 300) : err.message ?? String(e)}`.trim();
}

// ---------- Voice cloning comparison ----------
// One line of script spoken in the voice of a presenter's recording, by every cloning model fal offers.

export const VOICE_CANDIDATES = [
  "fal-ai/chatterbox/text-to-speech", "resemble-ai/chatterboxhd/text-to-speech", "fal-ai/index-tts-2/text-to-speech",
  "fal-ai/f5-tts", "fal-ai/dia-tts/voice-clone", "fal-ai/vibevoice", "fal-ai/vibevoice/7b", "fal-ai/minimax/speech-2.6-hd",
  "fal-ai/qwen-3-tts/voice-clone", "fal-ai/zonos", "fal-ai/orpheus-tts", "fal-ai/kokoro",
];
const VOICE_LINE = "Here's a quick tip for your business. Post a little every week, answer your customers' questions, and make it easy for them to say yes. Try it this week, and tell me how it goes.";

/** Starts a voice comparison: every cloning model that takes a text and a reference recording. */
export async function startVoiceTest(reference: string): Promise<void> {
  await ensureTable();
  fal.config({ credentials: KEY() });
  const jobs: LabJob[] = [];
  const missing: string[] = [];
  for (const id of VOICE_CANDIDATES) {
    const s = await inputSchema(id).catch(() => null);
    const fields = Object.keys(s?.schema.properties ?? {});
    const text = ["text", "gen_text", "prompt", "input"].find((f) => fields.includes(f));
    const ref = ["audio_url", "ref_audio_url", "reference_audio_url", "voice_url", "speaker_audio_url", "audio_prompt_url"].find((f) => fields.includes(f));
    if (!s || !text || !ref) { missing.push(id); continue; }
    const job: LabJob = { model: id, state: "queued", startedAt: new Date().toISOString() };
    try {
      const input: Record<string, unknown> = { [text]: VOICE_LINE, [ref]: reference };
      Object.assign(input, await requiredFill(id, Object.keys(input)));
      job.requestId = (await fal.queue.submit(id, { input })).request_id;
    } catch (e) {
      job.state = "failed";
      job.error = describe(e);
    }
    jobs.push(job);
  }
  await sql()`insert into lab_runs (kind, state) values ('voice', ${JSON.stringify({ stage: "videos", reference, script: VOICE_LINE, jobs, missing })}::jsonb)`;
}

/** Collects finished voice lines. */
export async function advanceVoiceTest(id: string): Promise<void> {
  const [row] = await sql()`select * from lab_runs where id = ${id}`;
  if (!row) return;
  const state = row.state as LabRun["state"];
  fal.config({ credentials: KEY() });
  for (const job of state.jobs ?? []) {
    if (job.state !== "queued" || !job.requestId) continue;
    try {
      const st = await fal.queue.status(job.model, { requestId: job.requestId });
      if (st.status !== "COMPLETED") continue;
      const { data } = await fal.queue.result(job.model, { requestId: job.requestId });
      const d = data as { audio?: { url?: string }; audio_file?: { url?: string }; audio_url?: string | { url?: string } };
      const src = d.audio?.url ?? d.audio_file?.url ?? (typeof d.audio_url === "string" ? d.audio_url : d.audio_url?.url);
      if (!src) throw new Error(`Finished but returned no audio: ${JSON.stringify(data).slice(0, 200)}`);
      const file = await fetch(src);
      const blob = await put(`lab/voice-${job.model.replace(/\W+/g, "-")}-${job.requestId}.${(file.headers.get("content-type") ?? "").includes("wav") ? "wav" : "mp3"}`, file.body!, { access: "public", contentType: file.headers.get("content-type") ?? "audio/mpeg", addRandomSuffix: true });
      job.url = blob.url;
      job.state = "done";
    } catch (e) {
      job.state = "failed";
      job.error = describe(e);
    }
    job.finishedAt = new Date().toISOString();
    job.seconds = Math.round((Date.parse(job.finishedAt) - Date.parse(job.startedAt)) / 1000);
  }
  if ((state.jobs ?? []).every((j) => j.state !== "queued")) state.stage = "done";
  await save(id, state);
}
