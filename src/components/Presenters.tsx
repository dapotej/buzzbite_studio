"use client";
import { useEffect, useRef, useState } from "react";
import { VOICES, type Brand, type Media, type Presenter } from "@/lib/types";

const viaApp = (src: string) => (/^https:\/\/[^/]+\.public\.blob\.vercel-storage\.com\//.test(src) ? `/_next/image?url=${encodeURIComponent(src)}&w=384&q=75` : src);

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
  async function save() {
    setBusy("save"); setError("");
    try {
      setList((await api("PUT", { name, description, lookId: chosen, voice })).presenters);
      setAdding(false); setLooks([]); setChosen(null); setName(""); setDescription(""); setSample([]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }
  async function change(presenterId: string, action: "main" | "delete") {
    if (action === "delete" && !confirm("Delete this presenter? Talking videos already made keep it.")) return;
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
          A presenter is a fictional AI character who speaks for {brand.name} in selfie-style talking videos: tips, answers to common questions, your product or offer.
          They always speak as your brand&rsquo;s presenter, never as a customer, and every talking video is labelled as AI on the video and in the caption.
        </p>
        {list.length > 0 && (
          <div className="presenters">
            {list.map((p, i) => (
              <div key={p.id} className="presenter">
                <img src={viaApp(p.image)} alt={p.name} />
                <div className="stack" style={{ gap: 4, minWidth: 0 }}>
                  <strong>{p.name}{i === 0 && <span className="chip chip-acc" style={{ marginLeft: 6 }}>Main</span>}</strong>
                  <span className="small muted">{voiceLabel(p.voice)}</span>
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
          <label className="field">Name<span className="hint">Used in Buzzbite only, e.g. &ldquo;Ada&rdquo;.</span><input type="text" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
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
        </section>
      )}
      {!adding && error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
