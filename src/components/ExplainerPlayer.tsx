"use client";
import { useEffect, useRef, useState } from "react";
import { EX_H, EX_W, drawExplainerFrame, loadExplainer, mixExplainer, type LoadedExplainer } from "@/lib/explainer";
import { soundtrack } from "@/lib/playback";
import { explainerReady, type BrandProfile, type PostSpec } from "@/lib/types";

/** Plays an explainer in the review screen: the same drawing as the exported MP4, with sound. */
export function ExplainerPlayer({ spec, brand, logo }: { spec: PostSpec; brand: BrandProfile; logo: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ex = useRef<LoadedExplainer | null>(null);
  const sound = useRef<ReturnType<typeof soundtrack> | null>(null);
  const raf = useRef(0);
  const [state, setState] = useState<"loading" | "ready" | "playing" | "paused" | "error">("loading");
  // Where playback is, in seconds: kept on pause so play carries on from there.
  const pos = useRef(0);
  const [progress, setProgress] = useState(0);
  const ready = explainerReady(spec);
  const total = spec.explainer.beats.length;
  const voices = (spec.explainerAudio ?? []).filter(Boolean).length;
  const key = JSON.stringify([spec.explainer, spec.explainerAudio, spec.explainerMusic, spec.explainerScenes, spec.cta, brand.colors, brand.fonts, brand.look]);

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    loadExplainer({ spec, brand, logo }).then(async (loaded) => {
      if (cancelled) return;
      ex.current = loaded;
      // Mix the soundtrack now, so pressing play starts it at once (phones only allow sound
      // that starts straight from the tap).
      sound.current?.release();
      sound.current = loaded.beats.some((b) => b.voice) || loaded.music ? soundtrack(await mixExplainer(loaded, 44100)) : null;
      if (cancelled) return;
      const ctx = canvas.current?.getContext("2d");
      if (ctx) drawExplainerFrame(ctx, loaded, loaded.beats[0] ? Math.max(0.9, Math.min(loaded.beats[0].dur - 0.25, loaded.beats[0].speech.end + 0.1)) : 1, { spec, brand, logo });
      setState("ready");
    }).catch(() => !cancelled && setState("error"));
    return () => { cancelled = true; stop(); sound.current?.release(); sound.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  function stop() {
    cancelAnimationFrame(raf.current);
    sound.current?.audio.pause();
  }

  function play() {
    const loaded = ex.current;
    const ctx2d = canvas.current?.getContext("2d");
    if (!loaded || !ctx2d) return;
    stop();
    const audio = sound.current?.audio;
    const from = pos.current;
    const started = performance.now() - from * 1000;
    if (audio) { audio.currentTime = from; void audio.play().catch(() => undefined); }
    setState("playing");
    const tick = () => {
      // Follow the sound's clock while it plays, so pictures and voice stay together.
      const t = audio && !audio.paused && audio.currentTime > 0 ? audio.currentTime : (performance.now() - started) / 1000;
      if (t >= loaded.total) { stop(); pos.current = 0; setState("ready"); setProgress(0); return; }
      pos.current = t;
      drawExplainerFrame(ctx2d, loaded, t, { spec, brand, logo });
      setProgress(t / loaded.total);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }

  function pause() { stop(); setState("paused"); }
  function restart() { pos.current = 0; play(); }

  if (!total) {
    return <div className="reel-frame reel-wait"><div><strong>No script yet</strong><span>Ask for a change, e.g. &ldquo;make this an explainer&rdquo;.</span></div></div>;
  }
  return (
    <div className="reel-player">
      <div className="reel-frame">
        <canvas ref={canvas} width={EX_W} height={EX_H} aria-label="Explainer preview" />
        {state === "playing" && <button type="button" className="reel-hit" onClick={pause} aria-label="Pause" />}
        {state !== "playing" && (
          <button type="button" className="reel-play" onClick={play} disabled={state !== "ready" && state !== "paused"} aria-label={state === "paused" ? "Carry on playing" : ready ? "Play the explainer with sound" : "Play the explainer (no voice yet)"}>
            {state === "loading" ? "Loading…" : state === "error" ? "Couldn't load" : <svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" /></svg>}
          </button>
        )}
        {state === "playing" && (
          <button type="button" className="reel-stop" onClick={pause} aria-label="Pause">
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" /></svg>
          </button>
        )}
        {state === "paused" && <button type="button" className="reel-again" onClick={restart} aria-label="Start again" title="Start again"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v5h5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></button>}
      </div>
      <div className="reel-bar" aria-hidden="true"><div style={{ width: `${progress * 100}%` }} /></div>
      {!ready && (
        <div className="make-progress" role="status">
          <div className="make-progress-head"><strong>Recording the voice-over</strong><span>{voices} of {total} lines</span></div>
          <div className="make-bar"><div style={{ width: `${Math.max(4, (voices / total) * 100)}%` }} /></div>
          <span className="small muted">You can watch the animation now; the voice joins when it&rsquo;s done. It carries on if you leave.</span>
        </div>
      )}
    </div>
  );
}
