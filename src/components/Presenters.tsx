"use client";
import { isOurFile } from "@/lib/fileHosts";
import { uploadFile as storeFile } from "@/lib/uploadFile";
import { useEffect, useRef, useState } from "react";
import { VOICES, type Brand, type Media, type Presenter } from "@/lib/types";

const viaApp = (src: string) => (isOurFile(src) ? `/_next/image?url=${encodeURIComponent(src)}&w=384&q=75` : src);

/** Waits for pending media (looks, voice samples) to finish, checking every 4 seconds. */
function usePending(items: Media[], set: (items: Media[]) => void) {
  const ref = useRef(items);
  ref.current = items;
  useEffect(() => {
    if (!items.some((m) => m.status === "pending")) return;
    const t = setTimeout(async () => {
      const next = await Promise.all(ref.current.map((m) => (m.status === "pending" ? fetch(`/api/media/${m.id}`).then((r) => (r.ok ? r.json() : m)).catch(() => m) : m)));
      set(next);
    }, 4000);
    return () => clearTimeout(t);
  }, [items, set]);
}

/**
 * The brand's AI presenters: fictional characters who speak in talking videos. Describe one,
 * pick one of four looks, pick a voice. The first presenter is the one talking videos use.
 */
const READ_ALOUD = "Hi, I run this business, and I'm going to share a quick tip with you today. The best way to keep your customers coming back is to show up consistently, answer their questions, and make it easy for them to say yes. Thanks for watching, and I'll see you in the next one.";

/** Records the microphone in the browser; returns the recording as a file. */
function useRecorder() {
  const rec = useRef<MediaRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);
  async function start() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const type = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
    const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const mime = (r.mimeType || type || "audio/webm").split(";")[0];
      setFile(new File(chunks, `voice.${mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm"}`, { type: mime }));
    };
    rec.current = r;
    setFile(null); setSeconds(0); setRecording(true);
    r.start();
  }
  function stop() { rec.current?.stop(); setRecording(false); }
  return { recording, seconds, file, setFile, start, stop };
}

export function Presenters({ brand }: { brand: Brand }) {
  const [list, setList] = useState<Presenter[]>(brand.presenters);
  const [adding, setAdding] = useState(brand.presenters.length === 0);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [voice, setVoice] = useState(brand.settings.voice || "Rachel");
  const [looks, setLooks] = useState<Media[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [sample, setSample] = useState<Media[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"ai" | "self">("ai");
  const [photos, setPhotos] = useState<string[]>([]);
  const [voiceRef, setVoiceRef] = useState<string | null>(null);
  const [ownVoice, setOwnVoice] = useState(true);
  const [consent, setConsent] = useState(false);
  const recorder = useRecorder();
  usePending(looks, setLooks);
  usePending(sample, setSample);

  async function api(method: string, body: unknown) {
    const res = await fetch(`/api/brands/${brand.id}/presenters`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
    return data;
  }
  async function makeLooks() {
    setBusy("looks"); setError(""); setChosen(null);
    try { setLooks((await api("POST", { action: "looks", description })).items); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }
  async function hear() {
    setBusy("voice"); setError("");
    try { setSample([(await api("POST", { action: "voice", voice })).item]); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }
  async function uploadFile(file: File, kind: "photo" | "voice"): Promise<string> {
    const safe = file.name.replace(/[^\w.-]+/g, "-");
    return (await storeFile(`brands/${brand.id}/presenter/${kind}-${safe}`, file, { contentType: file.type || undefined })).url;
  }
  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setBusy("photos"); setError("");
    try {
      const urls: string[] = [];
      for (const f of Array.from(files).slice(0, 3 - photos.length)) urls.push(await uploadFile(f, "photo"));
      setPhotos([...photos, ...urls]);
    } catch (e) { setError(e instanceof Error ? e.message : "Upload failed."); }
    setBusy(null);
  }
  async function useVoiceFile(file: File | null) {
    if (!file) return;
    setBusy("voice-up"); setError(""); setSample([]);
    try { setVoiceRef(await uploadFile(file, "voice")); } catch (e) { setError(e instanceof Error ? e.message : "Upload failed."); }
    setBusy(null);
  }
  useEffect(() => { if (recorder.file) void useVoiceFile(recorder.file); }, [recorder.file]); // eslint-disable-line react-hooks/exhaustive-deps
  async function hearMine() {
    if (!voiceRef) return;
    setBusy("voice"); setError("");
    try { setSample([(await api("POST", { action: "clone", voiceRef })).item]); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }
  async function saveSelf() {
    setBusy("save"); setError("");
    try {
      setList((await api("PUT", { kind: "self", name, photos, voiceRef: ownVoice ? voiceRef : null, voice, consent: true })).presenters);
      setAdding(false); setPhotos([]); setVoiceRef(null); setConsent(false); setName(""); setSample([]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }
  async function save() {
    setBusy("save"); setError("");
    try {
      setList((await api("PUT", { kind: "ai", name, description, lookId: chosen, voice })).presenters);
      setAdding(false); setLooks([]); setChosen(null); setName(""); setDescription(""); setSample([]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }
  async function change(presenterId: string, action: "main" | "delete") {
    if (action === "delete" && !confirm("Delete this presenter? UGC-style videos already made keep it.")) return;
    setBusy(presenterId); setError("");
    try { setList((await api("PATCH", { presenterId, action })).presenters); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }
  const voiceLabel = (id: string) => VOICES.find((v) => v.id === id)?.label ?? id;
  const sampleUrl = sample[0]?.status === "ready" ? sample[0].url : null;

  return (
    <div className="stack">
      <section className="card stack">
        <h2>Presenters</h2>
        <p className="small muted" style={{ margin: 0 }}>
          A presenter speaks for {brand.name} in UGC-style videos, filmed like a creator on their phone: tips, answers to common questions, your product or offer. It can be a fictional AI character, or you, from your own photos and voice.
          Presenters always speak for your brand, never as a customer, and every UGC-style video says it was made with AI in its caption (and carries TikTok's AI label there).
        </p>
        {list.length > 0 && (
          <div className="presenters">
            {list.map((p, i) => (
              <div key={p.id} className="presenter">
                <img src={viaApp(p.image)} alt={p.name} />
                <div className="stack" style={{ gap: 4, minWidth: 0 }}>
                  <strong>{p.name}{i === 0 && <span className="chip chip-acc" style={{ marginLeft: 6 }}>Main</span>}</strong>
                  <span className="small muted">{p.kind === "self" ? `You · ${p.voiceRef ? "your own voice" : voiceLabel(p.voice)}` : voiceLabel(p.voice)}</span>
                  <span className="small muted presenter-desc">{p.description}</span>
                  <div className="row" style={{ gap: 6 }}>
                    {i > 0 && <button type="button" className="btn btn-ghost" onClick={() => change(p.id, "main")} disabled={busy !== null}>Make main</button>}
                    <button type="button" className="btn btn-ghost btn-danger" onClick={() => change(p.id, "delete")} disabled={busy !== null}>Delete</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        {!adding && list.length < 3 && <div><button type="button" className="btn" onClick={() => setAdding(true)}>Add a presenter</button></div>}
      </section>

      {adding && (
        <section className="card stack">
          <h2>New presenter</h2>
          <div className="seg" role="group" aria-label="Kind of presenter" style={{ alignSelf: "flex-start" }}>
            <button type="button" aria-pressed={mode === "ai"} onClick={() => setMode("ai")}>A fictional presenter</button>
            <button type="button" aria-pressed={mode === "self"} onClick={() => setMode("self")}>Use yourself</button>
          </div>
          <label className="field">Name<span className="hint">Used in Buzzbite only, e.g. &ldquo;Ada&rdquo;.</span><input type="text" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
          {mode === "self" ? (
            <div className="stack">
              <div className="stack" style={{ gap: 6 }}>
                <strong style={{ fontSize: 14 }}>Your photos</strong>
                <span className="small muted">1–3 clear photos of your face: facing the camera, good light, no sunglasses or hat. One smiling and one neutral works best.</span>
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  {photos.map((u) => (
                    <span key={u} className="selfphoto"><img src={viaApp(u)} alt="" /><button type="button" aria-label="Remove photo" onClick={() => setPhotos(photos.filter((x) => x !== u))}>×</button></span>
                  ))}
                  {photos.length < 3 && (
                    <label className="selfphoto selfphoto-add">{busy === "photos" ? "Uploading…" : "+ Add photo"}
                      <input type="file" hidden accept="image/png,image/jpeg,image/webp" multiple onChange={(e) => addPhotos(e.target.files)} disabled={busy !== null} />
                    </label>
                  )}
                </div>
              </div>
              <div className="stack" style={{ gap: 6 }}>
                <strong style={{ fontSize: 14 }}>Your voice</strong>
                <label className="metacheck"><input type="checkbox" checked={ownVoice} onChange={(e) => setOwnVoice(e.target.checked)} /><span className="small">Speak in my own voice (otherwise a stock voice reads the scripts)</span></label>
                {ownVoice ? (
                  <>
                    <span className="small muted">Record 20–40 seconds somewhere quiet, reading this out naturally (or upload a clean recording of yourself speaking):</span>
                    <blockquote className="readaloud">{READ_ALOUD}</blockquote>
                    <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      {recorder.recording
                        ? <button type="button" className="btn btn-ink" onClick={recorder.stop}>■ Stop ({recorder.seconds}s)</button>
                        : <button type="button" className="btn" onClick={() => recorder.start().catch(() => setError("Couldn't use the microphone. Allow it in your browser, or upload a recording."))} disabled={busy !== null}>● {voiceRef ? "Record again" : "Record"}</button>}
                      <label className="btn btn-ghost">Upload a recording<input type="file" hidden accept="audio/*" onChange={(e) => useVoiceFile(e.target.files?.[0] ?? null)} /></label>
                      {busy === "voice-up" && <span className="small muted">Uploading…</span>}
                      {voiceRef && !recorder.recording && <audio src={voiceRef} controls />}
                    </div>
                    {voiceRef && <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <button type="button" className="btn btn-ghost" onClick={hearMine} disabled={busy !== null}>{busy === "voice" || sample[0]?.status === "pending" ? "Making a sample…" : "Hear Buzzbite speak as you"}</button>
                      {sampleUrl && <audio src={sampleUrl} controls autoPlay />}
                      {sample[0]?.status === "failed" && <span className="small error">{sample[0].error}</span>}
                    </div>}
                  </>
                ) : (
                  <label className="field" style={{ maxWidth: 360 }}>Stock voice
                    <select value={voice} onChange={(e) => setVoice(e.target.value)}>{VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
                  </label>
                )}
              </div>
              <label className="metacheck"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span className="small">These photos{ownVoice ? " and this recording are" : " are"} of me, and I agree to Buzzbite making videos{ownVoice ? " and speech" : ""} in my likeness for {brand.name}. Every video is labelled as made with AI, and I can delete this presenter at any time.</span></label>
              {error && <p className="error" role="alert">{error}</p>}
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn btn-ink" onClick={saveSelf} disabled={busy !== null || !name.trim() || !photos.length || !consent || (ownVoice && !voiceRef)}>{busy === "save" ? "Saving…" : "Save presenter"}</button>
                {list.length > 0 && <button type="button" className="btn btn-ghost" onClick={() => setAdding(false)}>Cancel</button>}
              </div>
            </div>
          ) : (<>
          <label className="field">What they look like<span className="hint">Age, face, hair, clothing style and personality, as you&rsquo;d brief a presenter. Describe a fictional person, never a real or famous one. Descriptions of body shape or revealing clothing are declined by the image service.</span>
            <textarea rows={3} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="A friendly Nigerian woman in her early thirties, natural curly hair, smart-casual blazer, warm and upbeat" />
          </label>
          <div><button type="button" className="btn btn-ink" onClick={makeLooks} disabled={busy !== null || description.trim().length < 10}>{busy === "looks" ? "Starting…" : looks.length ? "Make four new looks" : "Make four looks"}</button></div>
          {looks.length > 0 && (
            <div className="stack" style={{ gap: 6 }}>
              <span className="small muted">Choose the look you like. It becomes their reference photo, so their face stays the same in every video.</span>
              <div className="looks">
                {looks.map((m) => (
                  <button key={m.id} type="button" className={`look ${chosen === m.id ? "is-on" : ""}`} disabled={m.status !== "ready"} onClick={() => setChosen(m.id)} aria-pressed={chosen === m.id}>
                    {m.status === "ready" && m.url ? <img src={viaApp(m.url)} alt="" /> : <span className="look-wait">{m.status === "failed" ? "Couldn't make this one" : "Making…"}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
          {looks.length > 0 && looks.every((m) => m.status === "failed") && (
            <p className="error" role="alert">
              {looks[0].error?.includes("safety")
                ? "The image service declined this description under its safety rules. Describe their face, hair, age, clothing style and personality, without body shape or revealing clothing, then make four new looks."
                : `The looks couldn't be made: ${looks[0].error ?? "unknown error"}. Try again in a minute.`}
            </p>
          )}
          <div className="row" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
            <label className="field" style={{ minWidth: 240 }}>Voice
              <select value={voice} onChange={(e) => { setVoice(e.target.value); setSample([]); }}>
                {VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
            </label>
            <button type="button" className="btn btn-ghost" onClick={hear} disabled={busy !== null}>{busy === "voice" || sample[0]?.status === "pending" ? "Making a sample…" : "Hear this voice"}</button>
            {sampleUrl && <audio src={sampleUrl} controls autoPlay />}
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-ink" onClick={save} disabled={busy !== null || !chosen || !name.trim() || description.trim().length < 10}>{busy === "save" ? "Saving…" : "Save presenter"}</button>
            {list.length > 0 && <button type="button" className="btn btn-ghost" onClick={() => setAdding(false)}>Cancel</button>}
          </div>
          </>)}
        </section>
      )}
      {!adding && error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
