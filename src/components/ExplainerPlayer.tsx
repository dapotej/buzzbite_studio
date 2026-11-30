"use client";
import { useEffect, useRef, useState } from "react";
import { EX_H, EX_W, drawExplainerFrame, loadExplainer, mixExplainer, type LoadedExplainer } from "@/lib/explainer";
import { explainerReady, type BrandProfile, type PostSpec } from "@/lib/types";

/** Plays an explainer in the review screen: the same drawing as the exported MP4, with sound. */
export function ExplainerPlayer({ spec, brand, logo }: { spec: PostSpec; brand: BrandProfile; logo: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ex = useRef<LoadedExplainer | null>(null);
  const audio = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null);
  const raf = useRef(0);
  const [state, setState] = useState<"loading" | "ready" | "playing" | "error">("loading");
  const [progress, setProgress] = useState(0);
  const ready = explainerReady(spec);
  const voices = (spec.explainerAudio ?? []).filter(Boolean).length;
  const key = JSON.stringify([spec.explainer, spec.explainerAudio, spec.cta, brand.colors, brand.fonts]);

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    loadExplainer({ spec, brand, logo }).then((loaded) => {
      if (cancelled) return;
      ex.current = loaded;
      const ctx = canvas.current?.getContext("2d");
      // The still shows the first beat once its visual has landed.
      if (ctx) drawExplainerFrame(ctx, loaded, Math.min(1.6, loaded.beats[0]?.dur ?? 1), { spec, brand, logo });
      setState("ready");
    }).catch(() => !cancelled && setState("error"));
    return () => { cancelled = true; stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  function stop() {
    cancelAnimationFrame(raf.current);
    if (audio.current) { try { audio.current.src.stop(); } catch { /* already stopped */ } void audio.current.ctx.close(); audio.current = null; }
  }

  async function play() {
    const loaded = ex.current;
    const ctx2d = canvas.current?.getContext("2d");
    if (!loaded || !ctx2d) return;
    stop();
    const ctx = new AudioContext();
    const src = ctx.createBufferSource();
    src.buffer = await mixExplainer(loaded, ctx.sampleRate);
    src.connect(ctx.destination);
    const startedAt = ctx.currentTime + 0.05;
    src.start(startedAt);
    audio.current = { ctx, src };
    setState("playing");
    const tick = () => {
      const t = Math.max(0, ctx.currentTime - startedAt);
      if (t >= loaded.total) { stop(); setState("ready"); setProgress(0); return; }
      drawExplainerFrame(ctx2d, loaded, t, { spec, brand, logo });
      setProgress(t / loaded.total);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }

  if (!spec.explainer.beats.length) {
    return <div className="reel-frame reel-wait"><div><strong>No script yet</strong><span>Ask for a change, e.g. &ldquo;make this an explainer&rdquo;.</span></div></div>;
  }
  return (
    <div className="reel-player">
      <div className="reel-frame">
        <canvas ref={canvas} width={EX_W} height={EX_H} aria-label="Explainer preview" />
        {state !== "playing" && (
          <button type="button" className="reel-play" onClick={play} disabled={state !== "ready"} aria-label={ready ? "Play the explainer with sound" : "Play the explainer (no voice yet)"}>
            {state === "loading" ? "Loading…" : state === "error" ? "Couldn't load" : <svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" /></svg>}
          </button>
        )}
        {state === "playing" && <button type="button" className="reel-stop" onClick={() => { stop(); setState("ready"); }} aria-label="Stop">Stop</button>}
      </div>
      <div className="reel-bar" aria-hidden="true"><div style={{ width: `${progress * 100}%` }} /></div>
      {!ready && <p className="muted small">Recording the voice-over: {voices} of {spec.explainer.beats.length} lines ready. You can watch the animation now; the voice joins when it&rsquo;s done.</p>}
    </div>
  );
}
