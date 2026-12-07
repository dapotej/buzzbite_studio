"use client";
import { useEffect, useRef, useState } from "react";
import { REEL_H, REEL_W, drawReelFrame, loadReel, mixAudio, sceneAt, type LoadedReel } from "@/lib/reel";
import { soundtrack } from "@/lib/playback";
import { reelReady, type BrandProfile, type PostSpec } from "@/lib/types";

/** Plays a reel in the review screen: the same drawing as the exported MP4, with sound. */
export function ReelPlayer({ spec, brand, logo }: { spec: PostSpec; brand: BrandProfile; logo: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reel = useRef<LoadedReel | null>(null);
  const sound = useRef<ReturnType<typeof soundtrack> | null>(null);
  const raf = useRef(0);
  const [state, setState] = useState<"loading" | "ready" | "playing" | "paused" | "error">("loading");
  // Where playback is, in seconds: kept on pause so play carries on from there.
  const pos = useRef(0);
  const [progress, setProgress] = useState(0);
  const ready = reelReady(spec);
  const key = JSON.stringify(spec.reel) + spec.headline + spec.kicker;

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setState("loading");
    loadReel({ spec, brand, logo }).then(async (r) => {
      if (cancelled) return;
      reel.current = r;
      // Mixed now, so play starts the sound straight from the tap (phones require that).
      sound.current?.release();
      sound.current = soundtrack(await mixAudio(r, 44100));
      if (cancelled) return;
      const first = r.scenes[0];
      if (first) { first.video.currentTime = 0.4; await new Promise((res) => first.video.addEventListener("seeked", res, { once: true })); }
      const ctx = canvas.current?.getContext("2d");
      if (ctx) drawReelFrame(ctx, r, 0.4, { spec, brand, logo });
      setState("ready");
    }).catch(() => !cancelled && setState("error"));
    return () => { cancelled = true; stop(); sound.current?.release(); sound.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);

  function stop() {
    cancelAnimationFrame(raf.current);
    sound.current?.audio.pause();
    reel.current?.scenes.forEach((s) => s.video.pause());
  }

  function play() {
    const r = reel.current;
    const ctx2d = canvas.current?.getContext("2d");
    if (!r || !ctx2d) return;
    stop();
    const audio = sound.current?.audio;
    const from = pos.current;
    const started = performance.now() - from * 1000;
    if (audio) { audio.currentTime = from; void audio.play().catch(() => undefined); }
    setState("playing");
    let current = -1;
    const tick = () => {
      const t = audio && !audio.paused && audio.currentTime > 0 ? audio.currentTime : (performance.now() - started) / 1000;
      if (t >= r.total) { stop(); pos.current = 0; setState("ready"); setProgress(0); return; }
      pos.current = t;
      const at = sceneAt(r, t);
      if (at) {
        if (at.index !== current) {
          r.scenes.forEach((s, i) => i !== at.index && s.video.pause());
          at.scene.video.currentTime = Math.min(at.local, (at.scene.video.duration || 5) - 0.05);
          void at.scene.video.play().catch(() => undefined);
          current = at.index;
        } else if (at.local > (at.scene.video.duration || 5) - 0.06) {
          at.scene.video.pause(); // hold the last frame when the voice-over runs past the clip
        }
      }
      drawReelFrame(ctx2d, r, t, { spec, brand, logo });
      setProgress(t / r.total);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }

  function pause() { stop(); setState("paused"); }
  function restart() { pos.current = 0; play(); }

  if (!ready) {
    const first = spec.reel?.scenes.find((s) => s.image)?.image;
    const parts = spec.reel?.scenes ?? [];
    const done = parts.filter((s) => s.clip && s.voice).length;
    return (
      <div className="reel-frame reel-wait" style={first ? { backgroundImage: `url(${first})` } : undefined}>
        {spec.talk
          ? <div><strong>Making your UGC-style video</strong><span>{!parts[0]?.image ? "Taking the avatar's photo" : !parts[0]?.voice ? "Recording the voice" : "Bringing your avatar to life"}… This usually takes 3–5 minutes, and it carries on if you leave.</span>
              <div className="make-bar"><div style={{ width: `${!parts[0]?.image ? 15 : !parts[0]?.voice ? 35 : !parts[0]?.clip ? 60 : 95}%` }} /></div></div>
          : <div><strong>Making your reel</strong><span>{parts.length ? `${done} of ${parts.length} scenes ready` : "Starting…"}. Photos, clips and voice-overs take a few minutes.</span>
              <div className="make-bar"><div style={{ width: `${Math.max(5, parts.length ? (parts.reduce((n, s) => n + (s.image ? 1 : 0) + (s.clip ? 1 : 0) + (s.voice ? 1 : 0), 0) / (parts.length * 3)) * 100 : 0)}%` }} /></div></div>}
      </div>
    );
  }
  return (
    <div className="reel-player">
      <div className="reel-frame">
        <canvas ref={canvas} width={REEL_W} height={REEL_H} aria-label="Reel preview" />
        {state === "playing" && <button type="button" className="reel-hit" onClick={pause} aria-label="Pause" />}
        {state !== "playing" && (
          <button type="button" className="reel-play" onClick={play} disabled={state !== "ready" && state !== "paused"} aria-label={state === "paused" ? "Carry on playing" : "Play the reel with sound"}>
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
    </div>
  );
}
