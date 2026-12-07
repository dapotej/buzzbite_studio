"use client";
import { useEffect, useState } from "react";

/**
 * An estimated progress bar for work the server does in one go (rewrites, redesigns): it moves by
 * typical times and stops short of the end until the answer arrives.
 */
export function WorkProgress({ label, seconds }: { label: string; seconds: number }) {
  const [t, setT] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setT((Date.now() - start) / 1000), 200);
    return () => clearInterval(id);
  }, []);
  const f = Math.min(0.95, 1 - Math.exp(-2.2 * (t / seconds)));
  return (
    <div className="create-progress work-progress" role="status" aria-live="polite">
      <div className="create-progress-head"><span>{label}…</span><span>{Math.round(f * 100)}%</span></div>
      <div className="make-bar" style={{ marginTop: 0 }}><div style={{ width: `${Math.max(3, f * 100)}%` }} /></div>
    </div>
  );
}

/** What each change is doing, and about how long it takes. */
export const WORK: Record<string, [string, number]> = {
  different_design: ["Redesigning the post", 25],
  shorter: ["Shortening the caption", 15],
  new_photo: ["Writing a new photo brief", 15],
  make_video: ["Starting the video", 10],
  make_carousel: ["Turning it into a carousel", 40],
  make_reel: ["Writing the reel", 40],
  make_talk: ["Writing the UGC-style video", 30],
  make_explainer: ["Writing the explainer script", 60],
  ask: ["Making your change", 25],
};
